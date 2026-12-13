/**
 * ADR 0090 end to end, in a domain no pack describes (a bakery):
 *
 *   - Each incoming enquiry is read by the workspace's model and sorted into categories; each row goes to a destination a manager
 *     named (a webhook), only after a person approves; the next run takes only new enquiries, and nothing is sent twice.
 *   - The model saw each enquiry as a record of its own and filled only the column it was asked for.
 *   - A plan that runs on a schedule is started by the scheduler at its slot (and not before), and its digest goes to the person
 *     who asked; with sending off, the run says it was not emailed.
 *   - A destination's address is never shown back; only a manager adds one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ScriptableTestProvider, type ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';
import { runDuePlans, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';

const reply = (text: string) => ({ text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' as const });

/** Plans nothing (so the goal's own words are used) and sorts enquiries by what they say. */
class Bakery extends ScriptableTestProvider {
  override async complete(request: ProviderRequest) {
    this.callLog.push(request);
    const text = request.messages.map((m) => m.content).join('\n');
    if (!text.includes('You do one task for each item')) return reply('{}');
    const answers = [...text.matchAll(/Record "item_(\d+)"[^\n]*:\n(\{[^\n]*\})/g)].map((m) => {
      const r = JSON.parse(m[2]!) as { documents?: string };
      const d = (r.documents ?? '').toLowerCase();
      return { key: Number(m[1]), column: 'Category', value: d.includes('price') ? 'sales' : d.includes('broken') ? 'support' : 'spam' };
    });
    return reply(JSON.stringify({ answers }));
  }
}

type Design = {
  designId: string;
  digest: string;
  name: string;
  trace: { steps: string[]; evidence: string[]; warnings: string[]; plan?: { stages: { op: string }[] } };
};
type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  outputs?: Record<string, unknown>;
};

test('goal plan: incoming enquiries sorted by the model and posted to a webhook, approved first, new ones only, never twice', async () => {
  const got: { event: string; record: Record<string, string> }[] = [];
  const hook = createServer((req: IncomingMessage, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      got.push(JSON.parse(b) as never);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', () => r()));
  const port = (hook.address() as AddressInfo).port;
  const model = new Bakery('ollama', []);
  try {
    await withTempDir('xo-goal-wide-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/oauth/callback',
        },
        chatProviderFactory: (id) => (id === 'ollama' ? model : undefined),
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        const up = async (name: string, text: string) =>
          assert.equal(
            (await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(text))).status,
            201,
          );
        await up('enquiry_1.txt', 'Customer enquiry. Hello, what is the price of 50 sourdough loaves a week?');
        await up('enquiry_2.txt', 'Customer enquiry. Our order arrived broken this morning.');
        await up('enquiry_3.txt', 'Customer enquiry. You win money, click here.');
        await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });

        // a destination: added by a manager; its address is never shown back
        const added = await server.request('POST', `${base}/destinations`, {
          name: 'Order Desk',
          kind: 'webhook',
          url: `http://127.0.0.1:${port}/hook`,
        });
        assert.equal(added.status, 201, added.bodyText);
        assert.ok(!added.bodyText.includes(`${port}/hook`), 'the address is not shown back');
        assert.ok(!(await server.request('GET', `${base}/destinations`)).bodyText.includes('/hook'));

        const made = await server.request('POST', `${base}/workflow-designs`, {
          goal: 'Sort each incoming enquiry into sales, support or spam, and post each one to the Order Desk',
        });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{ designs: Design[] }>().designs[0]!;
        assert.deepEqual(
          d.trace.plan?.stages.map((s) => s.op),
          ['documents', 'judge'],
        );
        assert.ok(
          d.trace.steps.some((s) => s.includes('sorts each row into “sales”, “support”, “spam”')),
          d.trace.steps.join(' | '),
        );
        assert.ok(d.trace.steps.some((s) => s.startsWith('A person approves exactly what would leave the workspace')));
        assert.ok(
          d.trace.evidence.some((e) => e.includes('the model answered 3 of the first 3 rows')),
          d.trace.evidence.join(' | '),
        );
        // the model saw each enquiry on its own, as a record
        const judged = model.callLog.find((r) => r.messages.some((m) => m.content.includes('You do one task for each item')))!;
        assert.match(JSON.stringify(judged.messages), /item_0/);

        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        const run1 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run1.state, 'waiting', JSON.stringify(run1));
        assert.match(run1.waitingFor[0]!.summary, /3 rows to Order Desk/);
        assert.equal(got.length, 0, 'nothing goes before approval');
        const a = run1.waitingFor[0]!;
        const done = (
          await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
        ).json<{
          run: Run;
        }>().run;
        assert.equal(done.state, 'completed', JSON.stringify(done));
        assert.equal(got.length, 3);
        assert.deepEqual(got.map((g) => [g.record['File'], g.record['Category']]).sort(), [
          ['enquiry_1.txt', 'sales'],
          ['enquiry_2.txt', 'support'],
          ['enquiry_3.txt', 'spam'],
        ]);
        // new ones only: the next run takes nothing it took, and waits for no one
        const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run2.state, 'completed', JSON.stringify(run2));
        await up('enquiry_4.txt', 'Customer enquiry. What is the price of croissants?');
        const run3 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.match(run3.waitingFor[0]!.summary, /1 row to Order Desk/);
        const a3 = run3.waitingFor[0]!;
        await server.request('POST', `${W}/runs/${a3.runId}/approvals/${a3.approvalId}`, { action: 'approve', digest: a3.digest });
        assert.equal(got.length, 4);
        const runs = (await server.request('GET', `${W}/runs`)).json<{ runs: { trigger: string }[] }>().runs;
        assert.equal(runs.length, 3);
        assert.ok(runs.every((r) => r.trigger === 'person'));
        assert.equal((await server.request('GET', `${W}/triggers`)).json<{ triggers: { onNew: boolean } }>().triggers.onNew, true);
      } finally {
        await server.stop();
      }
    });
  } finally {
    hook.close();
  }
});

test('goal plan: a digest on a schedule is started by the scheduler at its slot, for the person who asked', async () => {
  await withTempDir('xo-goal-sched-', async (dataDir) => {
    await withTempDir('xo-goal-sched-ws-', async (workspacesDir) => {
      const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir }, 'owner@bakery.example');
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        await server.request(
          'POST',
          `${base}/sources?filename=orders.csv`,
          Buffer.from('Order No,Customer,Order Value\nB-1,Corner Cafe,1200\nB-2,Hill Deli,800\nB-3,Corner Cafe,600\n'),
        );
        const made = await server.request('POST', `${base}/workflow-designs`, {
          goal: 'Every day at 7am, tell me the total order value per customer',
          timezone: 'UTC',
        });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{ designs: Design[] }>().designs[0]!;
        assert.ok(
          d.trace.steps.some((s) => s.startsWith('Runs every day at 07:00 (UTC)')),
          d.trace.steps.join(' | '),
        );
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const deps = schedulerDepsFrom(workspacesDir, dataDir, {
          permissionManager: undefined as never,
          audit: { tryRecord: async () => true } as never,
          packageTrustPolicy: undefined as never,
        });
        const at = (iso: string) => new Date(iso);
        // the first look records where things stand; 06:59 is before the slot; 07:01 fires once
        assert.equal(await runDuePlans(deps, at('2026-07-01T07:30:00Z')), 0);
        assert.equal(await runDuePlans(deps, at('2026-07-02T06:59:00Z')), 0);
        assert.equal(await runDuePlans(deps, at('2026-07-02T07:01:00Z')), 1);
        assert.equal(await runDuePlans(deps, at('2026-07-02T07:30:00Z')), 0, 'one run per slot');
        const runs = (await server.request('GET', `${base}/constructed-workflows/${wf}/runs`)).json<{
          runs: { trigger: string; outputs?: Record<string, unknown> }[];
        }>().runs;
        assert.equal(runs.length, 1);
        assert.equal(runs[0]!.trigger, 'schedule');
        assert.match(String(runs[0]!.outputs?.['alert']), /not emailed: sending is switched off/);
        // paused: no automatic run, though a person can still run it
        assert.equal((await server.request('PUT', `${base}/constructed-workflows/${wf}/triggers`, { paused: true })).status, 200);
        assert.equal(await runDuePlans(deps, at('2026-07-03T07:01:00Z')), 0);
      } finally {
        await server.stop();
      }
    });
  });
});
