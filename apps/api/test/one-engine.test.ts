/**
 * ADR 0082 end to end, in domains no pack describes: one engine for every workflow XO runs, and the two families XO now constructs
 * on it.
 *
 *   - An extension's run is a Workflow IR run: journaled, with its engine run id, and held by an emergency stop like any workflow.
 *   - An approval workflow: who approves what comes from the goal's own sentences (or approved knowledge), never from the data;
 *     each request is routed by the rule that covers its amount; a person's decision is signed and verified; every outcome is
 *     recorded; a request already decided is not asked again.
 *   - A procedure of several steps over a ledger: bring it up to date, draft chasers, a person approves exactly what will be sent,
 *     then send. What the goal asks that XO cannot do is named, not built.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const FEES = xlsx('Fees', [
  ['Fee Ref', 'Member', 'Amount', 'Billed On', 'Due Date'],
  ['FR-1001', 'Avery Club', 120, '01/04/2026', '15/04/2026'],
  ['FR-1002', 'Avery Club', 80, '02/04/2026', '16/04/2026'],
  ['FR-1003', 'Birch Hall', 200, '03/04/2026', '17/04/2026'],
  ['FR-1004', 'Cedar Court', 55.5, '04/04/2026', '18/04/2026'],
  ['FR-1005', 'Cedar Court', 60, '05/04/2026', '19/04/2026'],
]);
const MONEY_IN = xlsx('In', [
  ['Date Paid', 'Paid For', 'Received', 'From'],
  ['14/04/2026', 'FR-1001', 120, 'Avery Club'],
  ['20/04/2026', 'FR-1003', 200, 'Birch Hall'],
  ['21/04/2026', 'FR-1004', 55.5, 'Cedar Court'],
]);
const CONTACTS = xlsx('Members', [
  ['Member', 'Email', 'Phone'],
  ['Avery Club', 'accounts@avery.example', '0100'],
  ['Birch Hall', 'office@birch.example', '0101'],
]);
const REQUESTS = xlsx('Requests', [
  ['Request No', 'Raised By', 'Item', 'Amount'],
  ['PR-201', 'Dana', 'Gloves', 300],
  ['PR-202', 'Eli', 'Lathe parts', 12500],
  ['PR-203', 'Dana', 'Saw blades', 4200],
  ['PR-204', 'Fen', 'Compressor', 65000],
]);

async function workspace(dir: string) {
  const server = await TestServer.start({ workspaceDataDir: dir });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const upload = async (name: string, bytes: Uint8Array) =>
    assert.equal((await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(bytes))).status, 201);
  return { server, ws, base, upload };
}

/** The club's ledger, constructed and approved (ADR 0081). */
async function clubLedger(server: TestServer, base: string) {
  const c = (
    await server.request('POST', `${base}/compositions`, { goal: 'Keep track of what our members owe and chase what is overdue' })
  ).json<{
    composition: { compositionId: string; candidates: { digest: string; from: string }[] };
  }>().composition;
  const built = c.candidates.find((x) => x.from === 'constructed')!;
  const ap = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
    digest: built.digest,
    acceptUnscored: true,
    acknowledgeWarnings: true,
  });
  assert.equal(ap.status, 201, ap.bodyText);
  return ap.json<{ extension: { extensionId: string; ledgerId: string } }>().extension;
}

test('one engine: an extension’s run is a journaled Workflow IR run, and an emergency stop holds it', async () => {
  await withTempDir('xo-engine-ext-', async (dir) => {
    const { server, ws, base, upload } = await workspace(dir);
    try {
      await upload('member_fees_2026.xlsx', FEES);
      await upload('money_in_april.xlsx', MONEY_IN);
      const ext = await clubLedger(server, base);
      const run = await server.request('POST', `${base}/extensions/${ext.extensionId}/run?asOf=2026-04-30`, {});
      assert.equal(run.status, 200, run.bodyText);
      const engine = run.json<{ engine: { runId: string; state: string }; recorded: number }>();
      assert.equal(engine.engine.state, 'completed');
      assert.ok(engine.recorded > 0);
      const runs = join(dir, ws, 'engine', 'extensions', ext.extensionId, 'runs');
      assert.ok(existsSync(runs) && readdirSync(runs).some((f) => f.includes(engine.engine.runId)), 'the run is in the engine’s journal');

      const stop = await server.request('POST', `${base}/emergency-stops`, { scope: 'workflow', target: ext.extensionId, reason: 'test' });
      assert.equal(stop.status, 201, stop.bodyText);
      const held = await server.request('POST', `${base}/extensions/${ext.extensionId}/run?asOf=2026-04-30`, {});
      assert.equal(held.status, 412);
      assert.match(held.bodyText, /an emergency stop holds this workflow: nothing was run/);
      await server.request('POST', `${base}/emergency-stops/release`, { scope: 'workflow', target: ext.extensionId });
      // XO's own operations can be stopped too, without any binding
      const op = await server.request('POST', `${base}/emergency-stops`, { scope: 'capability', target: 'xo.run_extension' });
      assert.equal(op.status, 201, op.bodyText);
      assert.equal((await server.request('POST', `${base}/extensions/${ext.extensionId}/run`, {})).status, 412);
      await server.request('POST', `${base}/emergency-stops/release`, { scope: 'capability', target: 'xo.run_extension' });
      assert.equal((await server.request('POST', `${base}/extensions/${ext.extensionId}/run`, {})).status, 200);
    } finally {
      await server.stop();
    }
  });
});

type Design = {
  designId: string;
  digest: string;
  name: string;
  trace: { kind: string; steps: string[]; evidence: string[]; warnings: string[]; notBuilt: string[] };
};
type Run = {
  runId: string;
  state: string;
  outputs?: Record<string, unknown>;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
};

test('approval workflow: who approves what from the goal’s own words, routed per request, signed, recorded, never asked twice', async () => {
  await withTempDir('xo-engine-approval-', async (dir) => {
    const { server, base, upload } = await workspace(dir);
    try {
      await upload('purchase_requests_may.xlsx', REQUESTS);
      // no rule stated: XO asks, it does not guess
      const none = await server.request('POST', `${base}/workflow-designs`, { goal: 'Route our purchase requests for approval' });
      assert.equal(none.status, 412);
      assert.match(none.bodyText, /nothing XO knows says who approves what/);

      const goal =
        'Route our purchase requests for approval. Up to 500 needs no approval. Anything over 500 needs approval from the team lead. Anything over 50,000 needs approval from the director.';
      const made = await server.request('POST', `${base}/workflow-designs`, { goal });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: Design[] }>().designs[0]!;
      assert.equal(d.trace.kind, 'approval');
      assert.ok(
        d.trace.evidence.includes("1 of today's requests fall under “up to 500: no approval needed”"),
        JSON.stringify(d.trace.evidence),
      );
      assert.ok(d.trace.evidence.includes("1 of today's requests fall under “over 50000: approved by director”"));
      assert.ok(d.trace.warnings.some((w) => w.includes('give that role to that person')));
      assert.equal((await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest })).status, 412);
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow;

      const started = await server.request('POST', `${base}/constructed-workflows/${wf.workflowId}/runs`, {});
      assert.equal(started.status, 201, started.bodyText);
      const run = started.json<{ run: Run }>().run;
      assert.equal(run.state, 'waiting');
      // PR-201 (300) went through under its rule; the other three wait for a person, each saying who the rules name
      const summaries = run.waitingFor.map((x) => x.summary).sort();
      assert.deepEqual(summaries, [
        'Approve request PR-202 for 12500? The rules say: team lead.',
        'Approve request PR-203 for 4200? The rules say: team lead.',
        'Approve request PR-204 for 65000? The rules say: director.',
      ]);
      const decideOn = async (id: string, action: string) => {
        const a = run.waitingFor.find((x) => x.summary.includes(id))!;
        const r = await server.request('POST', `${base}/constructed-workflows/${wf.workflowId}/runs/${a.runId}/approvals/${a.approvalId}`, {
          action,
          digest: a.digest,
        });
        assert.equal(r.status, 200, r.bodyText);
      };
      await decideOn('PR-202', 'approve');
      await decideOn('PR-203', 'reject');
      await decideOn('PR-204', 'approve');
      const after = (await server.request('GET', `${base}/constructed-workflows/${wf.workflowId}/runs/${run.runId}`)).json<{ run: Run }>()
        .run;
      assert.equal(after.state, 'completed');
      const register = (await server.request('GET', `${base}/constructed-workflows/${wf.workflowId}/decisions`)).json<{
        decisions: { id: string; outcome: string; approver: string }[];
      }>().decisions;
      assert.deepEqual(register.map((x) => [x.id, x.outcome]).sort(), [
        ['PR-201', 'through: no approval needed under the rule'],
        ['PR-202', 'approved'],
        ['PR-203', 'rejected'],
        ['PR-204', 'approved'],
      ]);
      // a request already decided is not asked again
      const again = await server.request('POST', `${base}/constructed-workflows/${wf.workflowId}/runs`, {});
      assert.equal(again.status, 200);
      assert.match(again.bodyText, /no requests XO has not decided yet/);
    } finally {
      await server.stop();
    }
  });
});

test('procedure: the goal’s steps on the engine; a person approves exactly what would be sent; nothing goes while sending is off', async () => {
  await withTempDir('xo-engine-procedure-', async (dir) => {
    const { server, base, upload } = await workspace(dir);
    try {
      // a procedure works on a workflow XO already keeps: without one, it says so
      const early = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Reconcile, chase what is overdue, let me approve, then send',
      });
      assert.equal(early.status, 412);
      assert.match(early.bodyText, /no installed workflow has a ledger with follow-up/);
      await upload('member_fees_2026.xlsx', FEES);
      await upload('money_in_april.xlsx', MONEY_IN);
      await upload('member_contacts.xlsx', CONTACTS);
      const ext = await clubLedger(server, base);

      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Each month update what members owe, draft chasers for what is overdue, let me approve them, then send them, then order flowers',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: Design[] }>().designs[0]!;
      assert.equal(d.trace.kind, 'procedure');
      assert.equal(d.trace.steps.length, 4);
      assert.match(d.trace.steps[3]!, /^send exactly the approved chasers/);
      assert.deepEqual(d.trace.notBuilt, ['“order flowers”: XO has no operation for it']);
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow;

      const started = await server.request('POST', `${base}/constructed-workflows/${wf.workflowId}/runs`, { asOf: '2026-04-30' });
      assert.equal(started.status, 201, started.bodyText);
      const run = started.json<{ run: Run }>().run;
      assert.equal(run.state, 'waiting');
      assert.equal(run.waitingFor.length, 1);
      // the approval shows exactly what would go: one chaser, its party and how many recipients; and what was not drafted, and why
      assert.match(
        run.waitingFor[0]!.summary,
        /1 chaser: Avery Club \(1 recipient\)\. Not drafted: Cedar Court \(no address is set for Cedar Court/,
      );
      const a = run.waitingFor[0]!;
      const decided = await server.request(
        'POST',
        `${base}/constructed-workflows/${wf.workflowId}/runs/${a.runId}/approvals/${a.approvalId}`,
        {
          action: 'approve',
          digest: a.digest,
        },
      );
      assert.equal(decided.status, 200, decided.bodyText);
      const after = decided.json<{ run: Run }>().run;
      assert.equal(after.state, 'completed');
      // sending is off for this ledger: the approved draft is stopped, not sent
      const cases = (await server.request('GET', `${base}/ledgers/${ext.ledgerId}/cases`)).json<{
        cases: { party: string; sentMessageIds: string[]; drafts: unknown[]; chasersSent: number }[];
      }>().cases;
      const avery = cases.find((x) => x.party === 'Avery Club')!;
      assert.equal(avery.drafts.length, 1, 'one draft, made by the procedure');
      assert.equal(avery.chasersSent, 0);
      assert.deepEqual(avery.sentMessageIds, []);
    } finally {
      await server.stop();
    }
  });
});
