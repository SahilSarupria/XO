/**
 * ADR 0093 — XO against a fake that speaks Stripe's wire format exactly as the API documents it: `Authorization: Bearer sk_test_…`,
 * `GET /v1/payment_intents/:id`, `POST /v1/refunds` as `application/x-www-form-urlencoded` with an `Idempotency-Key`, amounts in
 * the smallest currency unit, errors as `{ "error": { "type", "message" } }`. The same flow runs against Stripe's own test mode in
 * stripe-sandbox.test.ts when a test key is given; this one runs everywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { withTempDir } from './test-helpers.js';
import { stripeFlow } from './stripe-flow.js';

const KEY = 'sk_test_51FakeFakeFakeFakeFakeFake';

function fakeStripe() {
  const intents = new Map<string, { id: string; status: string; amount_received: number; refunded: number }>([
    ['pi_3PaidA', { id: 'pi_3PaidA', status: 'succeeded', amount_received: 1275, refunded: 0 }],
    ['pi_3PaidB', { id: 'pi_3PaidB', status: 'succeeded', amount_received: 915, refunded: 0 }],
    ['pi_3Unpaid', { id: 'pi_3Unpaid', status: 'requires_payment_method', amount_received: 0, refunded: 0 }],
    ['pi_3TooBig', { id: 'pi_3TooBig', status: 'succeeded', amount_received: 900_000, refunded: 0 }],
  ]);
  const seen: { method: string; path: string; type?: string; body?: string; idempotencyKey?: string }[] = [];
  const byKey = new Map<string, string>();
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const key = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined;
      seen.push({
        method: req.method ?? '',
        path: url.pathname,
        ...(req.headers['content-type'] !== undefined ? { type: req.headers['content-type'] } : {}),
        ...(raw !== '' ? { body: raw } : {}),
        ...(key !== undefined ? { idempotencyKey: key } : {}),
      });
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      const error = (status: number, type: string, message: string) => send(status, { error: { type, message } });
      if (req.headers['authorization'] !== `Bearer ${KEY}`) return error(401, 'invalid_request_error', 'Invalid API Key provided');
      const pi = /^\/v1\/payment_intents\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && pi !== null) {
        const p = intents.get(pi[1]!);
        return p === undefined
          ? error(404, 'invalid_request_error', `No such payment_intent: '${pi[1]}'`)
          : send(200, { object: 'payment_intent', ...p });
      }
      if (req.method === 'POST' && url.pathname === '/v1/refunds') {
        if (key !== undefined && byKey.has(key)) return send(200, JSON.parse(byKey.get(key)!));
        if (!(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded'))
          return error(400, 'invalid_request_error', 'Invalid request: send a form');
        const form = new URLSearchParams(raw);
        const p = intents.get(form.get('payment_intent') ?? '');
        const amount = Number(form.get('amount'));
        if (p === undefined) return error(404, 'invalid_request_error', 'No such payment_intent');
        if (!(amount > 0) || amount > p.amount_received - p.refunded)
          return error(400, 'invalid_request_error', 'Refund amount is greater than unrefunded amount on charge');
        p.refunded += amount;
        const out = {
          id: `re_${p.id.slice(3)}`,
          object: 'refund',
          amount,
          status: 'succeeded',
          payment_intent: p.id,
          metadata: { source: form.get('metadata[source]') },
        };
        if (key !== undefined) byKey.set(key, JSON.stringify(out));
        return send(200, out);
      }
      error(404, 'invalid_request_error', 'Unrecognized request URL');
    });
  });
  return { server, seen, intents };
}

test('Stripe’s wire format: read each PaymentIntent, approve, refund the paid ones as forms, never twice, never over the cap', async () => {
  const fake = fakeStripe();
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  const port = (fake.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-stripe-fake-', async (dir) => {
      const r = await stripeFlow({
        dataDir: dir,
        baseUrl: `http://127.0.0.1:${port}`,
        key: KEY,
        allowPrivate: { port },
        sample: 'pi_3PaidA',
        rows: [
          { payment: 'pi_3PaidA', customer: 'Asha Rao', email: 'asha@mail.example' },
          { payment: 'pi_3PaidB', customer: 'Ben Ortiz', email: 'ben@mail.example' },
          { payment: 'pi_3Unpaid', customer: 'Chen Wei', email: 'chen@mail.example' },
          { payment: 'pi_3TooBig', customer: 'Dina Shah', email: 'dina@mail.example' },
        ],
        maxAmount: 5000,
        maxRunTotal: 10000,
      });
      // the plan: the read, then the refund for the rows the read says were paid, from what Stripe returned
      assert.deepEqual(
        r.uses.map((u) => [u.capability, u.when?.column ?? null, u.when?.is ?? null]),
        [
          ['finance.payment.verify', null, null],
          ['finance.refund.initiate', 'Paid', 'yes'],
        ],
      );
      const refund = r.uses[1]!;
      assert.deepEqual(refund.inputs['payment'], { column: 'Payment' });
      assert.deepEqual(refund.inputs['amount'], { column: 'Amount paid' });
      // the person approving reads exactly what will move, and what will not and why
      assert.match(r.approvalSummary, /Asha Rao/);
      assert.match(r.approvalSummary, /Ben Ortiz/);
      assert.doesNotMatch(r.approvalSummary, /Chen Wei \(/);
      assert.match(r.approvalSummary, /2 rows \(2190 in all\)/);
      assert.match(r.approvalSummary, /Left out: Dina Shah \(900000 is over the most one call may move \(5000\)\)/);
      assert.equal(r.finalState, 'completed');
      assert.equal(r.secondRunState, 'completed');
      const refunds = fake.seen.filter((s) => s.method === 'POST');
      // the over-cap payment is never sent; the two paid ones are, as forms, each with an idempotency key
      assert.equal(refunds.length, 2, JSON.stringify(fake.seen));
      for (const s of refunds) {
        assert.match(s.type ?? '', /^application\/x-www-form-urlencoded/);
        assert.match(s.body ?? '', /^payment_intent=pi_3Paid[AB]&amount=\d+&metadata%5Bsource%5D=xo$/);
        assert.ok((s.idempotencyKey ?? '').length > 8);
      }
      assert.equal(fake.intents.get('pi_3PaidA')!.refunded, 1275);
      assert.equal(fake.intents.get('pi_3PaidB')!.refunded, 915);
      assert.equal(fake.intents.get('pi_3TooBig')!.refunded, 0);
      assert.equal(fake.intents.get('pi_3Unpaid')!.refunded, 0);
      // a second run refunds nothing again
      assert.equal(fake.seen.filter((s) => s.method === 'POST').length, 2, r.secondRunState);
    });
  } finally {
    fake.server.close();
  }
});
