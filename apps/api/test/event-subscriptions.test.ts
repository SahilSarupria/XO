/**
 * D4 — subscriptions to XO's own events: a subscribed endpoint receives signed events for runs and approvals, in order; a failing
 * endpoint is retried on the schedule and then given up and disabled; a rotated secret signs beside the old one; payloads carry
 * ids and counts only; nothing crosses workspaces.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { TestServer, withTempDir } from './test-helpers.js';
import { verifySvixSignature } from '../src/lifecycle/system-mail-providers.js';
import {
  BACKOFF_MS,
  MAX_ATTEMPTS,
  addSubscription,
  changeSubscription,
  deliverDue,
  emitEvent,
  listDeliveries,
  listSubscriptions,
  safeData,
  sweepOutbox,
} from '../src/events/outbound.js';

interface Received {
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}

async function receiver(answer: () => number = () => 204) {
  const got: Received[] = [];
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      got.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.statusCode = answer();
      res.end('a body XO never reads');
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { got, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/xo-events`, close: () => new Promise((r) => srv.close(r)) };
}

const until = async (f: () => boolean, ms = 10_000): Promise<void> => {
  const t0 = Date.now();
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};
const credentials = () => ({
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example/cb',
});
const verify = (secret: string, r: Received) =>
  verifySvixSignature(
    secret,
    {
      id: r.headers['webhook-id'] as string,
      timestamp: r.headers['webhook-timestamp'] as string,
      signature: r.headers['webhook-signature'] as string,
    },
    r.body,
  );

test('D4: a subscribed endpoint receives signed events for runs and approvals, in order, with ids and counts only', async () => {
  await withTempDir('xo-d4-', async (dir) => {
    const hook = await receiver();
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: credentials(),
      env: { ...process.env, XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;

      const types = (await server.request('GET', `${base}/event-types`)).json<{ types: { type: string }[] }>().types.map((t) => t.type);
      for (const t of ['run.started', 'run.finished', 'approval.requested', 'approval.decided', 'rule.blocked', 'question.asked'])
        assert.ok(types.includes(t), t);

      assert.equal((await server.request('POST', `${base}/event-subscriptions`, { url: hook.url, events: ['run.nope'] })).status, 400);
      assert.equal((await server.request('POST', `${base}/event-subscriptions`, { url: 'ftp://x.example/', events: ['*'] })).status, 400);
      assert.equal(
        (await server.request('POST', `${base}/event-subscriptions`, { url: 'https://u:p@x.example/', events: ['*'] })).status,
        400,
        'no credentials in the address',
      );
      const made = await server.request('POST', `${base}/event-subscriptions`, { url: hook.url, events: ['*'], description: 'ops' });
      assert.equal(made.status, 201, made.bodyText);
      const { subscription, secret } = made.json<{ subscription: { subscriptionId: string; enabled: boolean }; secret: string }>();
      assert.match(secret, /^whsec_/);
      assert.equal(subscription.enabled, true);
      const listed = (await server.request('GET', `${base}/event-subscriptions`)).bodyText;
      assert.ok(!listed.includes(secret.slice(6)) && !listed.includes('sealed'), 'the secret is never shown again');

      // a ping first
      const ping = await server.request('POST', `${base}/event-subscriptions/${subscription.subscriptionId}/test`, {});
      assert.equal(ping.json<{ delivery: { outcome: string } }>().delivery.outcome, 'test_delivered', ping.bodyText);
      assert.equal(hook.got.length, 1);
      assert.ok(verify(secret, hook.got[0]!), 'signed the Standard Webhooks way');
      assert.equal(JSON.parse(hook.got[0]!.body).type, 'ping');

      // a plan whose run waits for a person, then is approved
      await server.request(
        'POST',
        `${base}/sources?filename=customers.csv`,
        Buffer.from('Customer No,Customer,Email,Balance\nC-1,Corner Cafe,cafe@corner.example,1200\nC-2,Hill Deli,deli@hill.example,800\n'),
      );
      const designs = await server.request('POST', `${base}/workflow-designs`, { goal: 'Email every customer their balance' });
      assert.equal(designs.status, 201, designs.bodyText);
      const d = designs.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{
        run: { runId: string; state: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };
      }>().run;
      assert.equal(run.state, 'waiting', JSON.stringify(run));
      const a = run.waitingFor[0]!;
      const dec = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
      assert.equal(dec.status, 200, dec.bodyText);

      const typesSeen = () => hook.got.map((g) => JSON.parse(g.body) as { type: string; id: string; data: Record<string, unknown> });
      // both are sent; the decision's event is emitted once the decision returns, which on a busy machine can be after the run's end
      await until(() => typesSeen().some((e) => e.type === 'run.finished') && typesSeen().some((e) => e.type === 'approval.decided'));
      const seen = typesSeen().filter((e) => e.type !== 'ping');
      const order = seen.map((e) => e.type);
      assert.ok(order.indexOf('run.started') < order.indexOf('approval.requested'), order.join(' '));
      assert.ok(order.indexOf('approval.requested') < order.indexOf('run.finished'), order.join(' '));
      assert.ok(order.includes('approval.decided'), order.join(' '));
      const fin = seen.find((e) => e.type === 'run.finished')!;
      assert.deepEqual(fin.data, { workflowId: wf, runId: run.runId, state: 'completed' });
      const req = seen.find((e) => e.type === 'approval.requested')!;
      assert.equal(req.data['approvalId'], a.approvalId);
      for (const g of hook.got) {
        assert.ok(verify(secret, g), 'every delivery is signed');
        assert.ok(!/Corner Cafe|cafe@corner|1200/.test(g.body), 'no name, address or value leaves in an event');
      }
      assert.equal(new Set(seen.map((e) => e.id)).size, seen.length, 'each event once');

      // the delivery log
      const log = (await server.request('GET', `${base}/event-subscriptions/${subscription.subscriptionId}/deliveries`)).json<{
        deliveries: { eventId: string; outcome: string; status: number }[];
      }>().deliveries;
      assert.ok(log.some((x) => x.eventId === fin.id && x.outcome === 'delivered' && x.status === 204));

      // redelivered on request: the same id again
      const n = hook.got.length;
      const again = await server.request('POST', `${base}/event-subscriptions/${subscription.subscriptionId}/redeliver`, {
        eventId: fin.id,
      });
      assert.equal(again.json<{ delivery: { outcome: string } }>().delivery.outcome, 'redelivered', again.bodyText);
      assert.equal(hook.got.length, n + 1);
      assert.equal(JSON.parse(hook.got.at(-1)!.body).id, fin.id);

      // a rotated secret: both sign for a day
      const rot = await server.request('POST', `${base}/event-subscriptions/${subscription.subscriptionId}/rotate-secret`, {});
      const fresh = rot.json<{ secret: string }>().secret;
      assert.notEqual(fresh, secret);
      await server.request('POST', `${base}/event-subscriptions/${subscription.subscriptionId}/test`, {});
      const last = hook.got.at(-1)!;
      assert.equal((last.headers['webhook-signature'] as string).split(' ').length, 2);
      assert.ok(verify(fresh, last) && verify(secret, last));

      // another workspace sees none of it
      const other = await TestServer.start({ workspaceDataDir: dir, credentials: credentials() }, 'someone-else');
      try {
        assert.equal((await other.request('GET', `${base}/event-subscriptions`)).status, 404);
      } finally {
        await other.stop();
      }

      // narrowed to one type, then disabled by a person: nothing more arrives
      const patched = await server.request('PATCH', `${base}/event-subscriptions/${subscription.subscriptionId}`, {
        events: ['run.finished'],
      });
      assert.equal(patched.status, 200, patched.bodyText);
      assert.equal(
        (await server.request('PATCH', `${base}/event-subscriptions/${subscription.subscriptionId}`, { enabled: false })).status,
        200,
      );
      const before = hook.got.length;
      await server.request('POST', `${W}/runs`, {});
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(hook.got.length, before);
      assert.equal((await server.request('DELETE', `${base}/event-subscriptions/${subscription.subscriptionId}`)).status, 200);
      assert.equal(
        (await server.request('GET', `${base}/event-subscriptions`)).json<{ subscriptions: unknown[] }>().subscriptions.length,
        0,
      );
    } finally {
      await server.stop();
      await hook.close();
    }
  });
});

test('D4: a failing endpoint is retried on the schedule, then given up; three given up in a row disable it; a 410 disables at once', async () => {
  await withTempDir('xo-d4r-', async (dir) => {
    let status = 500;
    const hook = await receiver(() => status);
    const creds = credentials();
    const ctx = {
      workspace: { workspaceId: 'ws_retry' },
      dataConfig: { dataRootDir: dir, credentials: async () => creds } as never,
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    };
    const w = { dataRootDir: dir, workspaceId: 'ws_retry' };
    try {
      assert.equal(await emitEvent(w, { type: 'run.finished', data: {} }), undefined, 'no subscription: nothing is written');
      const { subscription } = await addSubscription(ctx, { url: hook.url, events: ['run.finished'], by: 'u' });
      assert.equal(await emitEvent(w, { type: 'run.started', data: {} }), undefined, 'a type nobody wants is not written');
      const e1 = (await emitEvent(w, { type: 'run.finished', key: 'finished:r1', data: { runId: 'r1' } }))!;
      assert.equal(
        await emitEvent(w, { type: 'run.finished', key: 'finished:r1', data: { runId: 'r1' } }),
        undefined,
        'a repeat is dropped',
      );
      await emitEvent(w, { type: 'run.finished', key: 'finished:r2', data: { runId: 'r2' } });

      let clock = Date.parse('2026-12-14T00:00:00Z');
      const now = () => new Date(clock);
      assert.equal(await deliverDue(ctx, { now }), 0);
      assert.equal(hook.got.length, 1, 'the head event is tried; the next waits behind it (order)');
      assert.equal(await deliverDue(ctx, { now }), 0);
      assert.equal(hook.got.length, 1, 'not again before its time');
      for (let i = 0; i < BACKOFF_MS.length; i++) {
        clock += BACKOFF_MS[i]!;
        await deliverDue(ctx, { now });
      }
      const tries = hook.got.filter((g) => JSON.parse(g.body).id === e1.id).length;
      assert.equal(tries, MAX_ATTEMPTS, 'first try plus one per backoff step');
      const log = await listDeliveries(ctx, subscription.subscriptionId);
      assert.equal(log.find((x) => x.eventId === e1.id)?.outcome, 'gave_up', 'given up and recorded');
      assert.ok(
        hook.got.some((g) => JSON.parse(g.body).data.runId === 'r2'),
        'then the next event is tried',
      );

      // the endpoint recovers: what follows is delivered, and the run of failures is reset
      status = 200;
      clock += 86_400_000 * 2;
      await deliverDue(ctx, { now });
      assert.equal((await listDeliveries(ctx, subscription.subscriptionId))[0]?.outcome, 'delivered');

      // three events given up in a row: disabled as failing; a person re-enables it
      status = 503;
      for (const k of ['f1', 'f2', 'f3']) await emitEvent(w, { type: 'run.finished', key: k, data: {} });
      for (let round = 0; round < 3; round++) {
        await deliverDue(ctx, { now });
        for (const b of BACKOFF_MS) {
          clock += b;
          await deliverDue(ctx, { now });
        }
      }
      assert.equal((await listSubscriptions(ctx))[0]?.disabledReason, 'failing');
      await changeSubscription(ctx, subscription.subscriptionId, { enabled: true });
      status = 200;

      // 410 Gone: disabled at once, and says why
      status = 410;
      await emitEvent(w, { type: 'run.finished', key: 'finished:r3', data: {} });
      await deliverDue(ctx, { now });
      const s = (await listSubscriptions(ctx))[0]!;
      assert.equal(s.enabled, false);
      assert.equal(s.disabledReason, 'endpoint_gone');
      assert.equal(await emitEvent(w, { type: 'run.finished', data: {} }), undefined, 'a disabled subscription collects nothing');
      await sweepOutbox(w, new Date(clock + 8 * 86_400_000));
    } finally {
      await hook.close();
    }
  });
});

test('D4: an event carries numbers, booleans and short ids only', () => {
  assert.deepEqual(
    safeData({
      rows: 3,
      ok: true,
      workflowId: 'cwf_1',
      who: 'cafe@corner.example',
      note: 'Corner Cafe',
      digest: 'a'.repeat(64),
      ids: [1, 2],
    }),
    { rows: 3, ok: true, workflowId: 'cwf_1', idsCount: 2 },
  );
});
