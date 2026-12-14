/**
 * G9 — an event's fields reach the run it starts: a signed webhook's body (nested JSON, flattened) is the run's inputs, a message
 * says `{event.data.object.amount}`, and the run's record shows the event. A run a person starts has no event fields, and a
 * message that needs one is held with the reason, never sent with a hole.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { TestServer, withTempDir } from './test-helpers.js';
import { signWebhook } from '../src/lifecycle/system-mail-providers.js';
import { eventFields } from '../src/goals/operations.js';

function deliver(server: TestServer, path: string, body: string, headers: Record<string, string>) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      `${server.baseUrl}${path}`,
      { method: 'POST', headers: { 'content-type': 'application/json', ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

test('G9: a webhook’s fields are the run’s inputs, appear in its messages and in its record', async () => {
  await withTempDir('xo-g9-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=customers.csv`,
        Buffer.from('Customer No,Customer,Email\nC-1,Corner Cafe,cafe@corner.example\n'),
      );
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Email every customer a thank-you note' });
      assert.equal(made.status, 201, made.bodyText);
      const d0 = made.json<{ designs: { designId: string }[] }>().designs[0]!;
      const re = await server.request('POST', `${base}/workflow-designs/${d0.designId}/wording`, {
        subject: 'Payment received: {event.type}',
        body: 'Hello {Customer},\nWe received {event.data.object.amount:money} from you.\n',
      });
      assert.equal(re.status, 201, re.bodyText);
      const d = re.json<{ design: { designId: string; digest: string } }>().design;
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;

      // a person's run: no event, so the message that needs one is held with the reason
      const own = (await server.request('POST', `${W}/runs`, {})).json<{ run: { runId: string; state: string; event?: unknown } }>().run;
      const ownMsgs = (await server.request('GET', `${W}/runs/${own.runId}/messages`)).json<{
        messages: { drafts: unknown[]; notDrafted: { why: string }[] };
      }>().messages;
      assert.equal(ownMsgs.drafts.length, 0);
      assert.match(JSON.stringify(ownMsgs.notDrafted), /event\.type|event\.data\.object\.amount/);
      const ownRun = (await server.request('GET', `${W}/runs/${own.runId}`)).json<{ run: { event?: unknown; state: string } }>().run;
      assert.equal(ownRun.event, undefined);
      // let it finish so the webhook's run is not queued behind it
      if (ownRun.state === 'waiting') {
        const r = (await server.request('GET', `${W}/runs/${own.runId}`)).json<{
          run: { waitingFor: { runId: string; approvalId: string; digest: string }[] };
        }>().run;
        for (const a of r.waitingFor)
          await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'reject', digest: a.digest });
      }

      const hook = (await server.request('POST', `${base}/inbound-hooks`, { name: 'payments', scheme: 'xo', workflowId: wf })).json<{
        path: string;
        secret: string;
      }>();
      const body = JSON.stringify({
        id: 'evt_9',
        type: 'invoice.paid',
        data: { object: { amount: 4200, customer: 'cus_1', lines: [1, 2] } },
      });
      const sent = await deliver(server, hook.path, body, { 'x-xo-signature': signWebhook(hook.secret, body) });
      assert.equal(sent.status, 202, sent.body);
      const runId = JSON.parse(sent.body).started as string;
      assert.ok(runId, sent.body);

      const run = (await server.request('GET', `${W}/runs/${runId}`)).json<{
        run: { event: { source: string; fields: Record<string, unknown> } };
      }>().run;
      assert.equal(run.event.source, 'webhook');
      assert.deepEqual(run.event.fields, {
        id: 'evt_9',
        type: 'invoice.paid',
        'data.object.amount': 4200,
        'data.object.customer': 'cus_1',
      });
      const msgs = (await server.request('GET', `${W}/runs/${runId}/messages`)).json<{
        messages: { drafts: { subject: string; body: string }[] };
      }>().messages;
      assert.equal(msgs.drafts.length, 1, JSON.stringify(msgs));
      assert.equal(msgs.drafts[0]!.subject, 'Payment received: invoice.paid');
      assert.match(msgs.drafts[0]!.body, /We received 4,200\.00 from you/);
    } finally {
      await server.stop();
    }
  });
});

test('G9: event fields are flattened scalars, bounded in number, depth and length', () => {
  const deep = { a: { b: { c: { d: { e: 1 } } } }, s: 'x'.repeat(1001), ok: true, n: null, 'bad key': 1, list: [1] };
  assert.deepEqual(eventFields(deep), { ok: true, n: null });
  assert.equal(Object.keys(eventFields(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i])))).length, 100);
  assert.deepEqual(eventFields('not an object'), {});
});
