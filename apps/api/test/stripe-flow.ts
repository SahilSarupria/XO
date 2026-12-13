/**
 * ADR 0093 — one goal against Stripe's API, as a business would set it up: declare Stripe with its secret key, declare two
 * operations against Stripe's real paths and wire format (a PaymentIntent read; a refund sent as a form, amounts in the smallest
 * currency unit), check each, then ask in plain words and run what XO built on the one engine. Shared by the fake-Stripe test that
 * runs everywhere and the sandbox test that runs only with a Stripe test-mode key.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { TestServer } from './test-helpers.js';

export const STRIPE_GOAL = 'Verify each payment in Stripe, then refund the payment in Stripe for those who have paid';

type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  outputs?: Record<string, unknown>;
};

export interface StripeFlowResult {
  readonly approvalSummary: string;
  readonly finalState: string;
  readonly uses: readonly { capability: string; when?: { column: string; is: string }; inputs: Record<string, unknown> }[];
  readonly secondRunState: string;
}

/**
 * Runs the whole flow. `rows` are the payments the business's list names: the PaymentIntent id, a customer, an email. The
 * refund is capped at `maxAmount` per call and `maxRunTotal` per run (smallest currency unit).
 */
export async function stripeFlow(i: {
  readonly dataDir: string;
  readonly baseUrl: string;
  readonly key: string;
  readonly rows: readonly { readonly payment: string; readonly customer: string; readonly email: string }[];
  readonly sample: string;
  readonly allowPrivate?: { readonly port: number };
  readonly maxAmount: number;
  readonly maxRunTotal: number;
}): Promise<StripeFlowResult> {
  const server = await TestServer.start({
    workspaceDataDir: i.dataDir,
    credentials: { masterKey: randomBytes(32), clients: { google: undefined, microsoft: undefined }, redirectUri: 'https://xo.example/cb' },
    ...(i.allowPrivate !== undefined
      ? { emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [i.allowPrivate.port] } } }
      : {}),
  });
  try {
    const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
    const base = `/workspaces/${ws}`;
    const csv = `Payment,Customer,Email\n${i.rows.map((r) => `${r.payment},${r.customer},${r.email}`).join('\n')}\n`;
    assert.equal((await server.request('POST', `${base}/sources?filename=payments.csv`, Buffer.from(csv))).status, 201);
    const added = await server.request('POST', `${base}/integrations`, {
      name: 'Stripe',
      system: 'payments',
      url: i.baseUrl,
      auth: { kind: 'bearer' },
      key: i.key,
    });
    assert.equal(added.status, 201, added.bodyText);
    assert.ok(!added.bodyText.includes(i.key), 'the key is never shown back');
    const I = `${base}/integrations/${added.json<{ integration: { integrationId: string } }>().integration.integrationId}`;
    const put = async (b: Record<string, unknown>) => {
      const r = await server.request('PUT', `${I}/operations`, b);
      assert.equal(r.status, 201, r.bodyText);
      return r.json<{ operation: { operationId: string } }>().operation.operationId;
    };
    const read = await put({
      capability: 'finance.payment.verify',
      label: 'Retrieve a PaymentIntent',
      method: 'GET',
      path: '/v1/payment_intents/{reference}',
      outputs: { Paid: '/status', 'Amount paid': '/amount_received', 'Payment id': '/id' },
    });
    const refund = await put({
      capability: 'finance.refund.initiate',
      label: 'Create a refund',
      method: 'POST',
      path: '/v1/refunds',
      bodyFormat: 'form',
      body: { payment_intent: '{payment}', amount: '{amount}', 'metadata[source]': 'xo' },
      outputs: { 'Refund id': '/id' },
      maxAmount: i.maxAmount,
      maxRunTotal: i.maxRunTotal,
    });
    // the read is checked by one live call; the refund by confirming the exact form XO would send (nothing is sent)
    const v = await server.request('POST', `${I}/operations/${read}/verify`, { sample: { reference: i.sample } });
    assert.equal(v.status, 200, v.bodyText);
    assert.equal(v.json<{ verified: boolean; result: { outputs: Record<string, string> } }>().result.outputs['Paid'], 'yes', v.bodyText);
    const sample = { payment: i.sample, amount: '100' };
    const ask = (await server.request('POST', `${I}/operations/${refund}/verify`, { sample })).json<{
      digest: string;
      request: { body: Record<string, unknown>; format?: string };
    }>();
    assert.equal(ask.request.format, 'form');
    assert.deepEqual(ask.request.body, { payment_intent: i.sample, amount: 100, 'metadata[source]': 'xo' });
    const ok = await server.request('POST', `${I}/operations/${refund}/verify`, { sample, confirm: ask.digest });
    assert.equal(ok.json<{ verified: boolean }>().verified, true, ok.bodyText);

    const made = await server.request('POST', `${base}/workflow-designs`, { goal: STRIPE_GOAL });
    assert.equal(made.status, 201, made.bodyText);
    const d = made.json<{
      designs: {
        designId: string;
        digest: string;
        trace: { capabilities?: { uses: StripeFlowResult['uses'] } };
      }[];
    }>().designs[0]!;
    const uses = d.trace.capabilities?.uses ?? [];
    const wf = (
      await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
    ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
    const W = `${base}/constructed-workflows/${wf}`;
    const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    assert.equal(run.state, 'waiting', JSON.stringify(run));
    const a = run.waitingFor[0]!;
    const done = (
      await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
    ).json<{
      run: Run;
    }>().run;
    // run again: what was refunded is never refunded twice
    const again = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    return { approvalSummary: a.summary, finalState: done.state, uses, secondRunState: again.state };
  } finally {
    await server.stop();
  }
}
