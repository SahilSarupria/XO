/**
 * ADR 0097 end to end: a person's control over the runs of workflows XO constructed, on the one engine.
 *
 *   - RT4: what a person approves is exactly what XO sends. A decision names the digest of what was shown; a decision on anything
 *     else is refused and moves nothing; the digest is signed into the journal, and the send is refused if what it would send no
 *     longer has it.
 *   - RT3: 3 of 400 emails refused by the mail system: the run says partially done, which 3, and a retry runs only those 3, with
 *     its own approval; nothing that went is sent again. A batch's cancelled items are retried the same way.
 *   - RT1: a run is cancelled through the engine: before its next step or call, what completed stands, audited; a batch
 *     cancelled half-way keeps what was decided. A cancel while another runner drives the run is applied at its next checkpoint.
 *   - RT2: a run whose process ended in the middle of a step is found (no live lease), recorded as interrupted and picked up by
 *     the engine: a write the destination dedupes is sent again with the same key, one that may have taken effect and cannot be
 *     checked goes to a person and is never repeated, a run someone is driving is left alone, a held workflow stays held.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EgressDeps, EgressResponse, VettedRequest, Connector, Json } from '@xo/connectors';
import { RunStore } from '@xo/workflow-runtime';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { fakeGraph, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { planGuard } from '../src/constructed/approval-binding.js';
import { checkComponent, engineDir, engineRunner, type EngineContext, type XoImplementation } from '../src/constructed/engine.js';
import { failureOf, readInterruptions, recoverRuns } from '../src/constructed/run-control.js';
import { recordRun } from '../src/goals/runs.js';
import { recoverConstructedRuns, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';
import { TestServer, withTempDir } from './test-helpers.js';

type Run = {
  runId: string;
  state: string;
  outputs?: Record<string, unknown>;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  cancellation?: { by: string; at: string; reason?: string; applied: boolean };
  interrupted?: { at: string; steps: string[]; lastActivityAt: string; outcome?: string; reason?: string };
  failure?: { step: string; code: string; message: string };
  items?: { total: number; completed: number; failed: number; escalated: number; cancelled: number; notStarted: number };
  delivery?: { sent: number; notSent: number; inDoubt: number; outcome: string };
  retryOf?: string;
  retries?: string[];
  retriable?: number;
};
type Design = { designId: string; digest: string; trace: { kind: string } };

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims })}.sig`;
const oauth: EgressDeps = {
  resolve: async () => ['20.190.160.1'],
  transport: async (_req: VettedRequest): Promise<EgressResponse> => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      access_token: 'fake-token',
      refresh_token: 'r',
      expires_in: 3599,
      token_type: 'Bearer',
      scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Send',
      id_token: idToken({
        iss: `https://login.microsoftonline.com/${TID}/v2.0`,
        tid: TID,
        aud: 'ms-client',
        oid: 'o-1',
        sub: 's-1',
        email: 'desk@club.example',
      }),
    }),
  }),
};
const HEX64 = /^[a-f0-9]{64}$/;
const addressIn = (raw: string, a: string) => new RegExp(`(^|[^a-z0-9.])${a.replace(/\./g, '\\.')}`, 'im').test(raw);

async function members(server: TestServer, base: string, n: number) {
  const rows = ['Member No,Member,Email'];
  for (let i = 1; i <= n; i++) rows.push(`M-${1000 + i},Member ${i},m${i}@club.example`);
  assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(rows.join('\n')))).status, 201);
}

async function thankYouPlan(server: TestServer, base: string): Promise<string> {
  const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Email every member a thank-you note' });
  assert.equal(made.status, 201, made.bodyText);
  const d = made.json<{ designs: Design[] }>().designs[0]!;
  assert.equal(d.trace.kind, 'plan');
  const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
    digest: d.digest,
    acknowledgeWarnings: true,
  });
  assert.equal(ap.status, 201, ap.bodyText);
  return ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
}

async function sendingOn(server: TestServer, base: string, W: string) {
  const start = await server.request('POST', `${base}/credentials/oauth`, { provider: 'microsoft', capabilities: ['message.send'] });
  const state = new URL(start.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;
  assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
  const credentialId = (await server.request('GET', `${base}/credentials`)).json<{ credentials: { credentialId: string }[] }>()
    .credentials[0]!.credentialId;
  assert.equal((await server.request('PUT', `${W}/sending`, { state: 'on', credentialId })).status, 200);
}

test('RT4 + RT3: a decision is bound to what was shown; 3 of 400 emails refused → partially done, and a retry sends only those 3', async () => {
  const box = newMailbox();
  const refused = ['m7@club.example', 'm150@club.example', 'm399@club.example'];
  const gopts: { refuse?: (raw: string) => boolean } = { refuse: (raw) => refused.some((a) => addressIn(raw, a)) };
  const graph = await fakeGraph(box, gopts);
  try {
    await withTempDir('xo-run-control-plan-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
          redirectUri: 'https://xo.club.example/oauth/callback',
          oauth,
        },
        emailEndpoints: {
          graph: graph.baseUrl,
          egress: { allowPrivateNetwork: true, allowedPorts: [Number(new URL(graph.baseUrl).port)] },
        },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        await members(server, base, 400);
        const wf = await thankYouPlan(server, base);
        const W = `${base}/constructed-workflows/${wf}`;
        await sendingOn(server, base, W);

        const run1 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run1.state, 'waiting', JSON.stringify(run1));
        const a = run1.waitingFor[0]!;
        assert.match(a.digest, HEX64);
        assert.match(a.summary, /^Send these\? 400 emails:/);

        // ---- RT4: no digest, or another digest, decides nothing
        const none = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve' });
        assert.equal(none.status, 400, none.bodyText);
        const other = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, {
          action: 'approve',
          digest: '0'.repeat(64),
        });
        assert.equal(other.status, 412, other.bodyText);
        assert.match(other.bodyText, /changed since you looked/);
        assert.equal(box.messages.length, 0);

        // a draft rewritten after the person looked: their decision is refused; the run shows the new digest
        const batchFile = join(dir, ws, 'engine', 'constructed', wf, 'batches', `${run1.runId}.json`);
        const original = await readFile(batchFile, 'utf8');
        const changed = JSON.parse(original) as { drafts: { body: string; subject: string }[] };
        changed.drafts[0]!.body = 'Please pay into account 0000';
        await writeFile(batchFile, JSON.stringify(changed));
        const stale = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, {
          action: 'approve',
          digest: a.digest,
        });
        assert.equal(stale.status, 412, stale.bodyText);
        assert.equal(box.messages.length, 0, 'a refused decision sends nothing');
        const seen = (await server.request('GET', `${W}/runs/${run1.runId}`)).json<{ run: Run }>().run;
        assert.equal(seen.state, 'waiting');
        assert.notEqual(seen.waitingFor[0]!.digest, a.digest);
        // put back as it was: the digest is of the content, so it is the one the person saw again
        await writeFile(batchFile, original);
        assert.equal((await server.request('GET', `${W}/runs/${run1.runId}`)).json<{ run: Run }>().run.waitingFor[0]!.digest, a.digest);
        const refusedAudit = (await server.request('GET', `${base}/audit/events?event=constructed_workflow.decision_refused`)).bodyText;
        assert.match(refusedAudit, /changed_since_shown/);

        // ---- the decision, on what was shown: 397 go, 3 are refused by the mail system
        const dec = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
        assert.equal(dec.status, 200, dec.bodyText);
        assert.equal(dec.json<{ run: Run }>().run.state, 'completed');
        assert.equal(box.messages.length, 397);
        const journal = await new RunStore(join(dir, ws, 'engine', 'constructed', wf, 'runs')).read(run1.runId);
        const decided = journal.find((e) => e.type === 'approval_decided')!;
        assert.equal((decided.data['payload'] as { subject?: string }).subject, a.digest, 'the digest is signed into the journal');

        // the send is bound to the signed digest: unchanged it goes on; a change after the decision refuses the step
        const pc = { workspace: { workspaceId: ws } as never, dataConfig: { dataRootDir: dir } as never, env: {}, by: 'test' };
        const guard = planGuard(pc, wf);
        const call = { runId: run1.runId, stepId: 'send', connector: 'xo', operation: 'send_messages' };
        assert.equal(await guard(call), undefined);
        const after = JSON.parse(await readFile(batchFile, 'utf8')) as { drafts: { to: string[] }[] };
        after.drafts[3]!.to = ['someone.else@elsewhere.example'];
        await writeFile(batchFile, JSON.stringify(after));
        assert.match((await guard(call)) ?? '', /differs from what was approved/);
        assert.equal(await guard({ ...call, stepId: 'report' }), undefined, 'only the steps that act on the approval are bound');
        await writeFile(batchFile, original);
        assert.equal(await guard(call), undefined);

        // ---- RT3: partially done, which 3, and a retry of only those
        const v1 = (await server.request('GET', `${W}/runs/${run1.runId}`)).json<{ run: Run }>().run;
        assert.equal(v1.state, 'completed');
        assert.deepEqual(v1.delivery, { sent: 397, notSent: 3, inDoubt: 0, outcome: 'partially_completed' });
        assert.equal(v1.retriable, 3);
        const msgs = (await server.request('GET', `${W}/runs/${run1.runId}/messages`)).json<{
          messages: { drafts: { status: string; to: string[] }[] };
        }>().messages;
        assert.deepEqual(
          msgs.drafts
            .filter((d) => d.status === 'failed')
            .map((d) => d.to[0])
            .sort(),
          [...refused].sort(),
        );

        // a run still open cannot be retried; a retry is a new run that waits for its own approval
        const retried = await server.request('POST', `${W}/runs/${run1.runId}/retry`, {});
        assert.equal(retried.status, 201, retried.bodyText);
        const run2 = retried.json<{ run: Run }>().run;
        assert.equal(run2.state, 'waiting', JSON.stringify(run2));
        assert.equal(run2.retryOf, run1.runId);
        assert.match(run2.waitingFor[0]!.summary, /^Send these\? 3 emails:/);
        for (const r of refused) assert.ok(run2.waitingFor[0]!.summary.includes(r), r);
        assert.equal((await server.request('POST', `${W}/runs/${run1.runId}/retry`, {})).status, 412, 'one open retry at a time');
        const early = await server.request('POST', `${W}/runs/${run2.runId}/retry`, {});
        assert.equal(early.status, 412);
        assert.match(early.bodyText, /only a finished run can be retried/);

        gopts.refuse = undefined;
        const a2 = run2.waitingFor[0]!;
        const done = await server.request('POST', `${W}/runs/${a2.runId}/approvals/${a2.approvalId}`, {
          action: 'approve',
          digest: a2.digest,
        });
        assert.equal(done.status, 200, done.bodyText);
        assert.equal(box.messages.length, 400);
        for (const r of refused) assert.equal(box.messages.filter((m) => addressIn(m.data, r)).length, 1, `${r} got exactly one email`);
        const v2 = (await server.request('GET', `${W}/runs/${run2.runId}`)).json<{ run: Run }>().run;
        assert.deepEqual(v2.delivery, { sent: 3, notSent: 0, inDoubt: 0, outcome: 'all_completed' });
        const v1b = (await server.request('GET', `${W}/runs/${run1.runId}`)).json<{ run: Run }>().run;
        assert.deepEqual(v1b.retries, [run2.runId]);
        assert.equal(v1b.retriable, 0, 'nothing that went is retried again');
        const nothing = await server.request('POST', `${W}/runs/${run1.runId}/retry`, {});
        assert.equal(nothing.status, 412);
        assert.match(nothing.bodyText, /nothing in this run failed/);
        const retriedAudit = (await server.request('GET', `${base}/audit/events?event=constructed_workflow.run_retried`)).bodyText;
        assert.ok(retriedAudit.includes(run2.runId));

        // G14 and C7: 400 sent today is the connection's daily cap (the 3 refused sends gave their places back), so a new run is
        // refused at its start, saying when sending resumes
        const run3 = await server.request('POST', `${W}/runs`, {});
        assert.equal(run3.status, 412, run3.bodyText);
        assert.match(run3.bodyText, /daily_cap/);
        assert.equal(box.messages.length, 400);
      } finally {
        await server.stop();
      }
    });
  } finally {
    await graph.close();
  }
});

const REQUESTS = xlsx('Requests', [
  ['Request No', 'Raised By', 'Item', 'Amount'],
  ['PR-201', 'Dana', 'Gloves', 300],
  ['PR-202', 'Eli', 'Lathe parts', 12500],
  ['PR-203', 'Dana', 'Saw blades', 4200],
  ['PR-204', 'Fen', 'Compressor', 65000],
]);

test('RT1: a plan run is cancelled before anything is sent; a batch cancelled half-way keeps what was decided, and a retry runs the rest', async () => {
  await withTempDir('xo-run-control-cancel-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await members(server, base, 3);
      const wf = await thankYouPlan(server, base);
      const W = `${base}/constructed-workflows/${wf}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      assert.equal(run.state, 'waiting');
      const a = run.waitingFor[0]!;

      assert.equal((await server.request('POST', `${W}/runs/${run.runId}/cancel`, { reason: 'x'.repeat(501) })).status, 400);
      assert.equal((await server.request('POST', `${W}/runs/run_${'0'.repeat(32)}/cancel`, {})).status, 404);
      const cancelled = await server.request('POST', `${W}/runs/${run.runId}/cancel`, { reason: 'wrong list' });
      assert.equal(cancelled.status, 200, cancelled.bodyText);
      const c = cancelled.json<{ run: Run; cancelRecorded: boolean }>();
      assert.equal(c.cancelRecorded, true);
      assert.equal(c.run.state, 'cancelled');
      assert.equal(c.run.cancellation?.applied, true);
      assert.equal(c.run.cancellation?.reason, 'wrong list');
      assert.equal(c.run.waitingFor.length, 0, 'nothing waits for a person any more');
      // the approval is gone, and a second cancel has nothing to do
      assert.equal(
        (await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })).status,
        404,
      );
      const again = await server.request('POST', `${W}/runs/${run.runId}/cancel`, {});
      assert.equal(again.status, 412);
      assert.match(again.bodyText, /already ended \(cancelled\)/);
      const listed = (await server.request('GET', `${W}/runs`)).json<{ runs: Run[] }>().runs;
      assert.equal(listed.find((r) => r.runId === run.runId)?.state, 'cancelled');
      const msgs = (await server.request('GET', `${W}/runs/${run.runId}/messages`)).json<{ messages: { drafts: { status: string }[] } }>()
        .messages;
      assert.ok(
        msgs.drafts.every((d) => d.status === 'drafted'),
        'nothing was sent',
      );
      assert.match(
        (await server.request('GET', `${base}/audit/events?event=constructed_workflow.run_cancelled`)).bodyText,
        new RegExp(run.runId),
      );

      // ---- a batch: one request goes through, three wait; one is decided, then the batch is cancelled
      assert.equal((await server.request('POST', `${base}/sources?filename=purchase_requests.xlsx`, Buffer.from(REQUESTS))).status, 201);
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Route our purchase requests for approval. Up to 500 needs no approval. Anything over 500 needs approval from the team lead. Anything over 50,000 needs approval from the director.',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: Design[] }>().designs[0]!;
      assert.equal(d.trace.kind, 'approval');
      const awf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const A = `${base}/constructed-workflows/${awf}`;
      const batch = (await server.request('POST', `${A}/runs`, {})).json<{ run: Run }>().run;
      assert.equal(batch.waitingFor.length, 3);
      const p202 = batch.waitingFor.find((x) => x.summary.includes('PR-202'))!;
      assert.equal(
        (await server.request('POST', `${A}/runs/${p202.runId}/approvals/${p202.approvalId}`, { action: 'approve', digest: p202.digest }))
          .status,
        200,
      );
      const stopped = (await server.request('POST', `${A}/runs/${batch.runId}/cancel`, {})).json<{ run: Run }>().run;
      assert.equal(stopped.state, 'cancelled', JSON.stringify(stopped));
      assert.deepEqual(stopped.items, { total: 4, completed: 2, failed: 0, escalated: 0, cancelled: 2, notStarted: 0 });
      const register = () =>
        server.request('GET', `${A}/decisions`).then((r) =>
          r
            .json<{ decisions: { id: string; outcome: string }[] }>()
            .decisions.map((x) => `${x.id}:${x.outcome}`)
            .sort(),
        );
      assert.deepEqual(await register(), ['PR-201:through: no approval needed under the rule', 'PR-202:approved']);

      // RT3 for a batch: the retry runs only the two cancelled requests
      const viewed = (await server.request('GET', `${A}/runs/${batch.runId}`)).json<{ run: Run }>().run;
      assert.equal(viewed.retriable, 2);
      const retry = await server.request('POST', `${A}/runs/${batch.runId}/retry`, {});
      assert.equal(retry.status, 201, retry.bodyText);
      const r2 = retry.json<{ run: Run }>().run;
      assert.equal(r2.retryOf, batch.runId);
      assert.deepEqual(r2.waitingFor.map((x) => x.summary.match(/PR-\d+/)![0]).sort(), ['PR-203', 'PR-204']);
      for (const x of r2.waitingFor)
        assert.equal(
          (await server.request('POST', `${A}/runs/${x.runId}/approvals/${x.approvalId}`, { action: 'reject', digest: x.digest })).status,
          200,
        );
      assert.equal((await server.request('GET', `${A}/runs/${r2.runId}`)).json<{ run: Run }>().run.state, 'completed');
      assert.deepEqual(await register(), [
        'PR-201:through: no approval needed under the rule',
        'PR-202:approved',
        'PR-203:rejected',
        'PR-204:rejected',
      ]);
      const none = await server.request('POST', `${A}/runs/${batch.runId}/retry`, {});
      assert.equal(none.status, 412);
      assert.match(none.bodyText, /each has been decided since/);
    } finally {
      await server.stop();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The engine underneath: two runners, a lapsed lease, a guard

const twoSteps = (first: { connector: string; operation: string; sideEffect: 'write' | 'irreversible' }): WorkflowComponent =>
  checkComponent({
    formatVersion: '1.0',
    semanticsVersion: '1.0',
    connectors: [
      {
        id: 'xo',
        kind: 'http',
        operations: [
          { name: 'run_extension', sideEffect: 'write' },
          { name: 'record_decision', sideEffect: 'write' },
        ],
      },
      ...(first.connector !== 'xo'
        ? [{ id: first.connector, kind: 'http', operations: [{ name: first.operation, sideEffect: first.sideEffect }] }]
        : []),
    ],
    workflows: [
      {
        id: 'w',
        version: '1.0.0',
        triggers: [{ id: 'api', kind: 'api' }],
        inputs: { asOf: { type: 'string', required: true } },
        steps: [
          {
            id: 'first',
            type: 'act',
            determinism: 'deterministic',
            timeoutMs: 60_000,
            connector: first.connector,
            operation: first.operation,
            sideEffect: first.sideEffect,
            idempotencyKey: 'first:{{run.id}}',
            inputs: { asOf: { from: 'input.asOf' } },
            outputs: { n: { type: 'integer' } },
          },
          {
            id: 'second',
            type: 'act',
            determinism: 'deterministic',
            needs: ['first'],
            timeoutMs: 60_000,
            connector: 'xo',
            operation: 'record_decision',
            sideEffect: 'write',
            idempotencyKey: 'second:{{run.id}}',
            inputs: { asOf: { from: 'input.asOf' } },
            outputs: { n: { type: 'integer' } },
          },
        ],
        maxConcurrency: 1,
        runTimeoutMs: 3_600_000,
        cancellation: { onCancel: 'abandon' },
      },
    ],
  } as unknown as WorkflowComponent);

const until = async (f: () => Promise<boolean>) => {
  for (let i = 0; i < 500; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out waiting');
};
const ctxOf = (dir: string): EngineContext => ({
  workspace: { workspaceId: 'ws_runcontrol' } as never,
  dataConfig: { dataRootDir: dir } as never,
  env: {},
});
/** The process that drove a run ended: its lease lapses (as it would once its last heartbeat expired). */
async function lapse(ctx: EngineContext, scope: string, runId: string) {
  const f = join(engineDir(ctx, scope), 'leases', `${runId}.lease.json`);
  const cur = JSON.parse(await readFile(f, 'utf8')) as { token: number };
  await writeFile(f, JSON.stringify({ owner: null, token: cur.token, expiresAt: 0 }));
}

test('RT1 underneath: a cancel while another runner drives the run is recorded, and applied before its next step', async () => {
  await withTempDir('xo-run-control-engine-cancel-', async (dir) => {
    const ctx = ctxOf(dir);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let second = 0;
    const ops: XoImplementation = {
      run_extension: async () => (await gate, { n: 1 }),
      record_decision: async () => (second++, { n: 2 }),
    };
    const component = twoSteps({ connector: 'xo', operation: 'run_extension', sideEffect: 'write' });
    const spec = { scope: 'constructed/cwf_cancel', definitionId: 'cwf_cancel', component, operations: ops };
    const a = await engineRunner(ctx, spec);
    const driving = a.runner.start({ inputs: { asOf: '2026-01-01' }, runId: 'run_cancel_one' });
    await until(async () => (await a.store.read('run_cancel_one').catch(() => [])).some((e) => e.type === 'call_intent'));
    const b = await engineRunner(ctx, spec);
    const c = await b.runner.cancel('run_cancel_one', { by: 'person-1', reason: 'not today' });
    assert.equal(c.recorded, true);
    assert.equal(c.cancellation?.applied, false, 'the runner driving it applies it, at its next checkpoint');
    release();
    const r = await driving;
    assert.equal(r.state, 'cancelled');
    assert.equal(second, 0, 'no step started after the cancel');
    assert.equal((await b.runner.status('run_cancel_one')).cancellation?.applied, true);
  });
});

test('RT2: a run stopped mid-step is found, recorded as interrupted and picked up: a keyed write again with its key, anything unsure to a person', async () => {
  await withTempDir('xo-run-control-interrupted-', async (dir) => {
    const ctx = ctxOf(dir);
    // ---- a write the destination dedupes on a key: sent again with the same key, and the run completes
    const keys: string[] = [];
    let hang!: () => void;
    const hung = new Promise<void>((r) => (hang = r));
    const component = twoSteps({ connector: 'xo', operation: 'run_extension', sideEffect: 'write' });
    const scope = 'constructed/cwf_keyed';
    const before = await engineRunner(ctx, {
      scope,
      definitionId: 'cwf_keyed',
      component,
      operations: {
        run_extension: async (_a, c) => (keys.push(c.idempotencyKey ?? ''), await hung, { n: 1 }),
        record_decision: async () => ({ n: 2 }),
      },
    });
    const crashed = before.runner.start({ inputs: { asOf: '2026-01-01' }, runId: 'run_keyed' }).then(
      () => 'finished',
      (e: unknown) => (e instanceof Error ? e.name : 'error'),
    );
    await until(async () => keys.length === 1);
    const after = await engineRunner(ctx, {
      scope,
      definitionId: 'cwf_keyed',
      component,
      operations: {
        run_extension: async (_a, c) => (keys.push(c.idempotencyKey ?? ''), { n: 1 }),
        record_decision: async () => ({ n: 2 }),
      },
    });
    const sweep = () =>
      recoverRuns({
        ctx,
        workflowId: 'cwf_keyed',
        component,
        runner: after.runner,
        store: after.store,
        authority: after.authority,
        held: async () => false,
      });
    // while its process lives (its lease is live), nobody else touches it
    assert.deepEqual(await sweep(), []);
    await lapse(ctx, scope, 'run_keyed');
    const found = await sweep();
    assert.deepEqual(found, [{ runId: 'run_keyed', interrupted: true, steps: ['first'], state: 'completed' }]);
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1], 'sent again with the same idempotency key');
    const rec = (await readInterruptions(ctx, 'cwf_keyed')).get('run_keyed')!;
    assert.deepEqual(rec.steps, ['first']);
    assert.equal(rec.outcome, 'completed');
    // the old process, had it lived, can no longer write to the run
    hang();
    assert.equal(await crashed, 'LeaseError');
    assert.equal((await after.runner.status('run_keyed')).state, 'completed');
    assert.deepEqual(await sweep(), [], 'a finished run is not picked up again');

    // ---- a call to a system with no duplicate protection: never repeated, a person decides, and the reason is kept
    let pushes = 0;
    let hang2!: () => void;
    const hung2 = new Promise<void>((r) => (hang2 = r));
    const component2 = twoSteps({ connector: 'ext', operation: 'push', sideEffect: 'irreversible' });
    const scope2 = 'constructed/cwf_unsure';
    const ext = (f: () => Promise<Json>): Record<string, Connector> => ({
      ext: { kind: 'http', operations: { push: { sideEffect: 'irreversible', idempotency: 'none', execute: f } } },
    });
    const first = await engineRunner(ctx, {
      scope: scope2,
      definitionId: 'cwf_unsure',
      component: component2,
      operations: { record_decision: async () => ({ n: 2 }) },
      connectors: ext(async () => (pushes++, await hung2, { n: 1 })),
    });
    const crashed2 = first.runner.start({ inputs: { asOf: '2026-01-01' }, runId: 'run_unsure' }).catch(() => undefined);
    await until(async () => pushes === 1);
    await lapse(ctx, scope2, 'run_unsure');
    const second = await engineRunner(ctx, {
      scope: scope2,
      definitionId: 'cwf_unsure',
      component: component2,
      operations: { record_decision: async () => ({ n: 2 }) },
      connectors: ext(async () => (pushes++, { n: 1 })),
    });
    const held = await recoverRuns({
      ctx,
      workflowId: 'cwf_unsure',
      component: component2,
      runner: second.runner,
      store: second.store,
      authority: second.authority,
      held: async () => true,
    });
    assert.deepEqual(held, [], 'a held workflow stays where it is');
    const [unsure] = await recoverRuns({
      ctx,
      workflowId: 'cwf_unsure',
      component: component2,
      runner: second.runner,
      store: second.store,
      authority: second.authority,
      held: async () => false,
    });
    assert.equal(unsure?.interrupted, true);
    assert.equal(unsure?.state, 'escalated');
    assert.match(unsure?.reason ?? '', /may have taken effect/);
    assert.equal(pushes, 1, 'never repeated');
    assert.equal((await readInterruptions(ctx, 'cwf_unsure')).get('run_unsure')?.outcome, 'escalated');
    hang2();
    await crashed2;
  });
});

test('RT4 underneath: a guard refusal stops the step before its call, and the run says why', async () => {
  await withTempDir('xo-run-control-guard-', async (dir) => {
    const ctx = ctxOf(dir);
    let second = 0;
    const r = await engineRunner(ctx, {
      scope: 'constructed/cwf_guard',
      definitionId: 'cwf_guard',
      component: twoSteps({ connector: 'xo', operation: 'run_extension', sideEffect: 'write' }),
      operations: { run_extension: async () => ({ n: 1 }), record_decision: async () => (second++, { n: 2 }) },
      guard: async (call) => (call.stepId === 'second' ? 'what this step would send differs from what was approved' : undefined),
    });
    const out = await r.runner.start({ inputs: { asOf: '2026-01-01' }, runId: 'run_guarded' });
    assert.equal(out.state, 'failed');
    assert.equal(second, 0, 'the refused call was never made');
    const f = failureOf(await r.store.read('run_guarded'));
    assert.deepEqual(f, { step: 'second', code: 'DENIED', message: 'what this step would send differs from what was approved' });
  });
});

test('RT2 on the scheduler: a plan run whose process ended while it gathered is picked up, shown as interrupted, and audited', async () => {
  await withTempDir('xo-run-control-sched-', async (dataDir) => {
    await withTempDir('xo-run-control-sched-ws-', async (workspacesDir) => {
      const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        await members(server, base, 3);
        const wf = await thankYouPlan(server, base);
        const W = `${base}/constructed-workflows/${wf}`;
        // a run whose process ended in the middle of its first step: its start and the step's call are in the journal, no outcome
        const runId = `run_${randomBytes(16).toString('hex')}`;
        const store = new RunStore(join(dataDir, ws, 'engine', 'constructed', wf, 'runs'));
        await store.create(runId);
        await store.append(runId, 'run_started', {
          workflow: 'plan',
          version: '1.0.0',
          inputs: { asOf: '2026-05-01' },
          triggerId: null,
          dryRun: false,
          shadow: false,
          startedAtMs: Date.now(),
        });
        await store.append(runId, 'step_started', { step: 'gather', attempt: 1 });
        await store.append(runId, 'call_intent', {
          step: 'gather',
          connector: 'xo',
          operation: 'gather_records',
          requestHash: '0'.repeat(64),
        });
        await recordRun({ workspace: { workspaceId: ws } as never, dataConfig: { dataRootDir: dataDir } as never, env: {} }, wf, {
          runId,
          at: new Date().toISOString(),
          trigger: 'schedule',
          by: 'trigger-schedule',
        });
        assert.equal((await server.request('GET', `${W}/runs/${runId}`)).json<{ run: Run }>().run.state, 'running');

        const deps = schedulerDepsFrom(workspacesDir, dataDir, {
          permissionManager: undefined as never,
          audit: { tryRecord: async () => true } as never,
          packageTrustPolicy: undefined as never,
        });
        const picked = await recoverConstructedRuns(deps);
        assert.deepEqual(
          picked.map((p) => [p.workflowId, p.runId, p.interrupted, p.state]),
          [[wf, runId, true, 'waiting']],
        );
        const v = (await server.request('GET', `${W}/runs/${runId}`)).json<{ run: Run }>().run;
        assert.equal(v.state, 'waiting', 'it gathered again and now waits for a person, as any run does');
        assert.deepEqual(v.interrupted?.steps, ['gather']);
        assert.equal(v.interrupted?.outcome, 'waiting');
        assert.match(v.waitingFor[0]!.summary, /^Send these\? 3 emails:/);
        assert.match(
          (await server.request('GET', `${base}/audit/events?event=constructed_workflow.run_interrupted`)).bodyText,
          new RegExp(runId),
        );
        // picked up once: the next sweep leaves the waiting run where it is
        assert.deepEqual(
          (await recoverConstructedRuns(deps)).filter((p) => p.interrupted),
          [],
        );
      } finally {
        await server.stop();
      }
    });
  });
});
