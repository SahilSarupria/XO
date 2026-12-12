/**
 * ADR 0093 — the same goal against Stripe itself, in test mode. Runs only when `XO_SANDBOX_STRIPE_KEY` holds a Stripe TEST secret
 * key (`sk_test_…`); a live key (`sk_live_…`, `rk_live_…`) is refused before anything is sent. No money moves in test mode.
 *
 *   XO_SANDBOX_STRIPE_KEY=sk_test_… npx tsx --test apps/api/test/stripe-sandbox.test.ts
 *
 * It creates four PaymentIntents with Stripe's test card (`pm_card_visa`): three confirmed for 12.75, 9.15 and 9000.00, one left
 * unconfirmed. Then XO is given the four ids in a list, Stripe's key, and the goal in plain words; it reads each PaymentIntent,
 * a person approves, and XO refunds the two paid ones under the cap through Stripe's API, never the unpaid one, never the one over
 * the cap, and nothing on a second run. Each refund is then read back from Stripe by this test, not by XO.
 *
 * This workspace (where the code was written) cannot reach api.stripe.com, so the test has been run against the fake in
 * stripe-fake.test.ts only; the first run against Stripe is the owner's.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withTempDir } from './test-helpers.js';
import { stripeFlow } from './stripe-flow.js';

const KEY = (process.env['XO_SANDBOX_STRIPE_KEY'] ?? '').trim();
const live = /^(?:sk|rk)_live_/.test(KEY);
const usable = /^sk_test_[A-Za-z0-9]{10,}$/.test(KEY);

async function stripe(method: 'GET' | 'POST', path: string, form?: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers: { authorization: `Bearer ${KEY}`, ...(form !== undefined ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    ...(form !== undefined ? { body: new URLSearchParams(form).toString() } : {}),
  });
  const body = (await r.json()) as Record<string, unknown>;
  if (!r.ok) throw new Error(`Stripe ${method} ${path}: ${r.status} ${JSON.stringify(body['error'])}`);
  return body;
}

test('refuses a live Stripe key', { skip: !live ? 'no live key given (good)' : false }, () => {
  assert.fail('XO_SANDBOX_STRIPE_KEY holds a LIVE key; this test only ever runs in Stripe test mode. Use an sk_test_ key.');
});

test(
  'Stripe test mode: read each PaymentIntent, approve, refund the paid ones under the cap, never twice',
  { skip: usable ? false : 'set XO_SANDBOX_STRIPE_KEY to a Stripe test-mode secret key (sk_test_…) to run', timeout: 120_000 },
  async () => {
    const tag = `xo-sandbox-${Date.now()}`;
    const intent = (amount: number, confirm: boolean) =>
      stripe('POST', '/v1/payment_intents', {
        amount: String(amount),
        currency: 'usd',
        payment_method: 'pm_card_visa',
        'payment_method_types[0]': 'card',
        confirm: confirm ? 'true' : 'false',
        'metadata[run]': tag,
      });
    const [a, b, c, d] = await Promise.all([intent(1275, true), intent(915, true), intent(500, false), intent(900_000, true)]);
    const id = (x: Record<string, unknown>) => String(x['id']);
    assert.equal(a!['status'], 'succeeded');
    assert.notEqual(c!['status'], 'succeeded');
    await withTempDir('xo-stripe-sandbox-', async (dir) => {
      const r = await stripeFlow({
        dataDir: dir,
        baseUrl: 'https://api.stripe.com',
        key: KEY,
        sample: id(a!),
        rows: [
          { payment: id(a!), customer: 'Asha Rao', email: 'asha@mail.example' },
          { payment: id(b!), customer: 'Ben Ortiz', email: 'ben@mail.example' },
          { payment: id(c!), customer: 'Chen Wei', email: 'chen@mail.example' },
          { payment: id(d!), customer: 'Dina Shah', email: 'dina@mail.example' },
        ],
        maxAmount: 5000,
        maxRunTotal: 10000,
      });
      assert.equal(r.finalState, 'completed', r.approvalSummary);
      assert.equal(r.secondRunState, 'completed');
      assert.match(r.approvalSummary, /2 rows \(2190 in all\)/);
    });
    // what Stripe itself says happened, read by this test
    const refunds = async (pi: Record<string, unknown>) =>
      (await stripe('GET', `/v1/refunds?payment_intent=${id(pi)}`))['data'] as { amount: number; metadata: Record<string, string> }[];
    const ra = await refunds(a!);
    const rb = await refunds(b!);
    assert.deepEqual(
      ra.map((x) => [x.amount, x.metadata['source']]),
      [[1275, 'xo']],
    );
    assert.deepEqual(
      rb.map((x) => x.amount),
      [915],
    );
    assert.deepEqual(await refunds(c!), []);
    assert.deepEqual(await refunds(d!), []);
  },
);
