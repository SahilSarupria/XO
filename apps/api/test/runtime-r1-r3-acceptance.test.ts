/**
 * RT17 — acceptance of runtime roadmap items R1 to R3, through the API, on both execution paths a customer reaches:
 *
 *   - an approved capability run on its own (`POST /executions`, the capability adapter of ADR 0011), and
 *   - the canonical engine (`@xo/workflow-runtime`): an approval workflow built from a goal, run over a file of requests.
 *
 * R1  execution metadata and the strategy decision point: every step records what decided it and what it used.
 * R2  input contracts: an input that does not meet its contract is refused, never given a stand-in and run.
 * R3  confidence and authorisation gating: low-confidence and unauthorised work is refused or held for a person, never done.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toJson } from '@xo/xoir';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { FIXTURE_CAPABILITY_IDS as IDS, buildFixtureGraph, storeFixtureCompilation } from './workflow-fixtures.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';

// ---- the capability path --------------------------------------------------------------------------------------------------------

type NodeJson = { id: string; metadata?: { confidence: number }; confidence?: number };
interface Execution {
  executionId: string;
  status: string;
  strategy?: string;
  contractId?: string;
  bindingId?: string;
  graphHash?: string;
  contractContentHash?: string;
  sourceXoirNodeIds?: string[];
  initiator?: { id: string; kind: string };
  errorCode?: string;
  errorMessage?: string;
}
interface CapEnv {
  readonly server: TestServer;
  readonly base: string;
  run(cap: string, input: Record<string, unknown>): Promise<{ status: number; bodyText: string; json<T>(): T }>;
  executions(): Promise<Execution[]>;
}

async function withCapabilities(confidences: Readonly<Record<string, number>>, fn: (env: CapEnv) => Promise<void>): Promise<void> {
  await withTempDir('xo-rt17-cap-', async (dataDir) => {
    await withTempDir('xo-rt17-ws-', async (workspacesDir) => {
      const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir });
      try {
        const workspace = (await server.request('POST', '/workspaces', {})).json<WorkspaceRecord>();
        const graph = JSON.parse(JSON.stringify(toJson(buildFixtureGraph()))) as { nodes: NodeJson[] };
        for (const node of graph.nodes) {
          const c = confidences[node.id];
          if (c === undefined) continue;
          if (node.metadata !== undefined) node.metadata.confidence = c;
          else node.confidence = c;
        }
        const { compilationId } = await storeFixtureCompilation(workspace, dataDir, graph as unknown as ReturnType<typeof toJson>);
        const base = `/workspaces/${workspace.workspaceId}`;
        await fn({
          server,
          base,
          async run(cap, input) {
            const a = await server.request('POST', `${base}/compilations/${compilationId}/capabilities/${cap}/approve`);
            assert.ok(a.status === 200 || a.status === 201, a.bodyText);
            return server.request('POST', `${base}/executions`, { compilationId, capabilityId: cap, input });
          },
          async executions() {
            return (await server.request('GET', `${base}/executions`)).json<{ executions: Execution[] }>().executions;
          },
        });
      } finally {
        await server.stop();
      }
    });
  });
}

// ---- the canonical engine -----------------------------------------------------------------------------------------------------

const REQUESTS = xlsx('Requests', [
  ['Request No', 'Raised By', 'Item', 'Amount'],
  ['PR-201', 'Dana', 'Gloves', 300],
  ['PR-202', 'Eli', 'Lathe parts', 12500],
  ['PR-203', 'Dana', 'Saw blades', 65000],
  ['PR-204', 'Fen', 'Compressor', ''],
]);
const GOAL =
  'Route our purchase requests for approval. Up to 500 needs no approval. Anything over 500 needs approval from the team lead. Anything over 50,000 needs approval from the director.';

interface Waiting {
  runId: string;
  approvalId: string;
  step: string;
  summary: string;
  digest: string;
}
interface Step {
  step: string;
  type: string;
  determinism: string;
  state: string;
  attempts: number;
  outputs?: Record<string, unknown>;
  modelCalls: number;
  rulesFired: string[];
  method?: string;
  failure?: { code: string; message: string };
  call?: { connector: string; operation: string; requestHash: string; responseHash?: string; idempotencyKey: string };
}
interface Steps {
  run: {
    runId: string;
    workflow: string;
    version: string;
    state: string;
    steps: Step[];
    approvals: { step: string; action: string; reviewerId: string; role: string }[];
    batch?: { parent: string; index: number; item: Record<string, unknown> };
    escalation?: { step?: string; code: string; message: string };
    journalEntries: number;
  };
  items?: { index: number; runId: string; state: string }[];
}
interface Flow {
  readonly server: TestServer;
  readonly base: string;
  /** The workflow's base path. */
  readonly A: string;
  /** Each step id with the type its declaration gives it. */
  readonly declared: ReadonlyMap<string, string>;
  readonly batch: { runId: string; waitingFor: Waiting[] };
  /** Each request's own run, by request number. */
  readonly items: ReadonlyMap<string, string>;
  steps(runId: string): Promise<Steps>;
}

async function withApprovalFlow(fn: (flow: Flow) => Promise<void>): Promise<void> {
  await withTempDir('xo-rt17-flow-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=purchase_requests.xlsx`, Buffer.from(REQUESTS))).status, 201);
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: GOAL });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: { designId: string; digest: string; component: { workflows: { steps: { id: string; type: string }[] }[] } }[];
      }>().designs[0]!;
      const declared = new Map(d.component.workflows[0]!.steps.map((s) => [s.id, s.type]));
      const ok = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ok.status, 201, ok.bodyText);
      const A = `${base}/constructed-workflows/${ok.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
      const started = await server.request('POST', `${A}/runs`, {});
      assert.equal(started.status, 201, started.bodyText);
      const batch = started.json<{ run: { runId: string; waitingFor: Waiting[] } }>().run;
      const steps = async (runId: string): Promise<Steps> => {
        const r = await server.request('GET', `${A}/runs/${runId}/steps`);
        assert.equal(r.status, 200, r.bodyText);
        return r.json<Steps>();
      };
      const parent = await steps(batch.runId);
      const items = new Map<string, string>();
      for (const it of parent.items ?? []) {
        const s = await steps(it.runId);
        assert.equal(s.run.batch?.parent, batch.runId);
        assert.equal(s.run.batch?.index, it.index);
        items.set(String(s.run.batch?.item['id']), it.runId);
      }
      assert.deepEqual([...items.keys()].sort(), ['PR-201', 'PR-202', 'PR-203', 'PR-204']);
      await fn({ server, base, A, declared, batch, items, steps });
    } finally {
      await server.stop();
    }
  });
}

const HEX64 = /^[a-f0-9]{64}$/;
const DIGEST = /^(?:sha256:)?[a-f0-9]{64}$/;

// ---- R1 -----------------------------------------------------------------------------------------------------------------------

test('R1: every step records what decided it and what it used, on both execution paths', async () => {
  await withCapabilities({}, async (env) => {
    // the strategy decision point picks how a capability runs from its contract's binding, and the record says which
    const rule = await env.run(IDS.flowA, { claim_amount: 15000 });
    assert.ok(rule.status === 200 || rule.status === 201, rule.bodyText);
    const r = rule.json<Execution>();
    assert.equal(r.status, 'succeeded');
    assert.equal(r.strategy, 'deterministic_rule');
    assert.match(r.graphHash ?? '', DIGEST);
    assert.match(r.contractContentHash ?? '', DIGEST);
    assert.ok((r.contractId ?? '') !== '' && (r.bindingId ?? '') !== '');
    assert.ok((r.sourceXoirNodeIds ?? []).length > 0);
    assert.equal(r.initiator?.id, 'test-identity');
    const human = (await env.run(IDS.hitlB, {})).json<Execution>();
    assert.equal(human.status, 'waiting_for_human');
    assert.equal(human.strategy, 'human_in_the_loop');
    // what the response said is what was kept
    const kept = await env.server.request('GET', `${env.base}/executions/${r.executionId}`);
    assert.equal(kept.json<Execution>().strategy, 'deterministic_rule');
  });

  await withApprovalFlow(async (flow) => {
    const parent = await flow.steps(flow.batch.runId);
    assert.equal(parent.items?.length, 4);
    // decide the two that wait, so every kind of step has run somewhere
    for (const w of flow.batch.waitingFor) {
      const decided = await flow.server.request('POST', `${flow.A}/runs/${w.runId}/approvals/${w.approvalId}`, {
        action: w.summary.includes('PR-202') ? 'approve' : 'reject',
        digest: w.digest,
      });
      assert.equal(decided.status, 200, decided.bodyText);
    }
    const seen = new Set<string>();
    for (const [request, runId] of flow.items) {
      const { run } = await flow.steps(runId);
      assert.ok(run.journalEntries > 2, `${request}: the journal was read and verified`);
      assert.equal(run.workflow, 'approval');
      for (const s of run.steps) {
        // the strategy is the step's declared type, never chosen at run time
        assert.equal(s.type, flow.declared.get(s.step), `${request}/${s.step}`);
        assert.ok(['deterministic', 'human', 'model', 'external'].includes(s.determinism), `${request}/${s.step}: ${s.determinism}`);
        assert.ok(s.state !== '', `${request}/${s.step}`);
        if (s.state === 'skipped') continue;
        seen.add(s.type);
        assert.ok(s.attempts >= 1, `${request}/${s.step}`);
        if (s.type === 'decide' && s.state === 'succeeded') {
          assert.equal(s.method, 'rules');
          assert.equal(s.rulesFired.length, 1);
          assert.equal(s.modelCalls, 0);
        }
        if (s.type === 'act' && s.state === 'succeeded') {
          assert.equal(s.call?.connector, 'xo');
          assert.equal(s.call?.operation, 'record_decision');
          assert.match(s.call?.requestHash ?? '', HEX64);
          assert.match(s.call?.responseHash ?? '', HEX64);
          assert.ok((s.call?.idempotencyKey ?? '').length > 10);
        }
      }
      if (request === 'PR-202' || request === 'PR-203') {
        assert.equal(run.approvals.length, 1, JSON.stringify(run.approvals));
        assert.equal(run.approvals[0]!.action, request === 'PR-202' ? 'approve' : 'reject');
        assert.equal(run.approvals[0]!.reviewerId, 'test-identity');
      }
    }
    assert.deepEqual([...seen].sort(), ['act', 'approve', 'decide']);
  });
});

// ---- R2 -----------------------------------------------------------------------------------------------------------------------

test('R2: an input that does not meet its contract is refused, never given a stand-in and run', async () => {
  await withCapabilities({}, async (env) => {
    for (const input of [{ claim_amount: 'lots' }, {}]) {
      const res = await env.run(IDS.flowA, input);
      const rec = res.json<Execution>();
      assert.equal(rec.status, 'failed', res.bodyText);
      assert.equal(rec.errorCode, 'XO_RUNTIME_CAPABILITY_INPUT_INVALID', res.bodyText);
      assert.match(rec.errorMessage ?? '', /claim_amount/);
      assert.equal(rec.strategy, undefined, 'nothing ran: no strategy was used');
    }
    const ok = (await env.run(IDS.flowA, { claim_amount: 15000 })).json<Execution>();
    assert.equal(ok.status, 'succeeded');
  });

  await withApprovalFlow(async (flow) => {
    // a request with no amount has nothing the rules can be applied to: it is held for a person, not passed under the lowest band
    const { run } = await flow.steps(flow.items.get('PR-204')!);
    assert.equal(run.state, 'escalated', JSON.stringify(run));
    const route = run.steps.find((s) => s.step === 'route')!;
    assert.equal(route.state, 'failed');
    assert.match(route.failure?.message ?? '', /expects a number, got null/);
    assert.equal(run.steps.find((s) => s.type === 'act')?.state ?? 'not run', 'not run', 'nothing was recorded for it');
    const decisions = (await flow.server.request('GET', `${flow.A}/decisions`)).json<{ decisions: { id: string }[] }>().decisions;
    assert.ok(!decisions.some((x) => x.id === 'PR-204'), JSON.stringify(decisions));
    const items = (await flow.steps(flow.batch.runId)).items ?? [];
    assert.deepEqual(
      items.map((i) => i.state),
      ['completed', 'waiting', 'waiting', 'escalated'],
    );
  });
});

// ---- R3 -----------------------------------------------------------------------------------------------------------------------

test('R3: low-confidence and unauthorised work is refused or held for a person, never done', async () => {
  await withCapabilities({ [IDS.flowA]: 0.5, [IDS.hitlB]: 0.45 }, async (env) => {
    // an automated step below the platform's floor is refused before anything runs, and leaves no record
    const low = await env.run(IDS.flowA, { claim_amount: 15000 });
    assert.equal(low.status, 422, low.bodyText);
    assert.equal(low.json<{ error: { code: string } }>().error.code, 'XO_RUNTIME_CONFIDENCE_BELOW_THRESHOLD');
    // a low-confidence step a person decides is held for that person
    const held = (await env.run(IDS.hitlB, {})).json<Execution>();
    assert.equal(held.status, 'waiting_for_human');
    // a step needing a permission nobody granted is refused, and leaves no record
    const denied = await env.run(IDS.perm, { file_size: 50 });
    assert.equal(denied.status, 403, denied.bodyText);
    const kept = await env.executions();
    assert.deepEqual(
      kept.map((e) => e.status),
      ['waiting_for_human'],
    );
  });

  await withApprovalFlow(async (flow) => {
    // a request above a band waits for a person; one without the right to decide cannot move it
    const wait = flow.batch.waitingFor.find((w) => w.summary.includes('PR-203'))!;
    assert.match(wait.summary, /director/);
    await flow.server.request('POST', `${flow.base}/members`, { identityId: 'viewer-rt17', role: 'viewer' });
    const viewer = await flow.server.issueAdditionalIdentity('viewer-rt17');
    const refused = await flow.server.request(
      'POST',
      `${flow.A}/runs/${wait.runId}/approvals/${wait.approvalId}`,
      { action: 'approve', digest: wait.digest },
      TestServer.authHeader(viewer.apiKey),
    );
    assert.equal(refused.status, 403, refused.bodyText);
    const still = await flow.steps(wait.runId);
    assert.equal(still.run.state, 'waiting');
    assert.equal(still.run.steps.find((s) => s.type === 'approve')?.state, 'waiting');
    assert.equal(still.run.steps.find((s) => s.type === 'act')?.state ?? 'not run', 'not run');
    assert.equal(still.run.approvals.length, 0);
    const decisions = (await flow.server.request('GET', `${flow.A}/decisions`)).json<{ decisions: { id: string }[] }>().decisions;
    assert.deepEqual(
      decisions.map((x) => x.id),
      ['PR-201'],
      'only the request under the lowest band was recorded without a person',
    );
  });
});
