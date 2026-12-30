/**
 * G2d — independent branches of a plan run at the same time.
 *
 * A read waits only for the reads whose columns it reads; reads that do not depend on each other run together, and so do the
 * branches after them (a draft, an alert, filing, a report) and, after an approval, each change and the send. Each step keeps
 * what it did in the run's one record without undoing another's (one change at a time, applied to the record as it is now). The
 * register's gate: two independent branches run at once, and together take within 10% of the longer one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import type { CapabilityUse } from '@xo/capability-registry';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { RunStore } from '@xo/workflow-runtime';
import { readsBefore, runTogether } from '../src/capabilities/operations.js';
import { lowerGoalPlan, PLAN_CONCURRENCY, stepConcurrency } from '../src/constructed/engine.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { claimsReviewPackage } from './xo-fixtures.js';

const use = (
  id: string,
  inputs: CapabilityUse['inputs'],
  outputs: Record<string, string>,
  extra: Partial<CapabilityUse> = {},
): CapabilityUse =>
  ({
    id,
    capability: `judgments.x__${id}.judge`,
    title: id,
    clause: id,
    means: { via: 'package', providerId: 'p', name: 'p' },
    inputs,
    outputs,
    kind: 'read',
    sideEffect: 'none',
    approval: 'never',
    verification: { kind: 'none', why: '' },
    ...extra,
  }) as unknown as CapabilityUse;

test('a read waits only for the reads whose columns it reads', () => {
  const a = use('a', { d: { column: 'Damage Description' } }, { Covered: 'Covered' });
  const b = use('b', { c: { column: 'Claimant' } }, { Urgent: 'Urgent' });
  const onA = use('c', { covered: { column: 'Covered' } }, { Payout: 'Payout' });
  const derived = use('d', { age: { derived: { kind: 'days_since', column: 'Urgent' } } }, { Late: 'Late' });
  const when = use('e', { c: { column: 'Claimant' } }, { Letter: 'Letter' }, { when: { column: 'Covered', is: 'yes' } });
  const whole = use('f', { row: { row: true } }, { Summary: 'Summary' });
  assert.deepEqual(readsBefore([a], b), [], 'independent: runs with it');
  assert.deepEqual(
    readsBefore([a, b], onA).map((x) => x.id),
    ['a'],
  );
  assert.deepEqual(
    readsBefore([a, b], derived).map((x) => x.id),
    ['b'],
    'a column a computed fact is computed from',
  );
  assert.deepEqual(
    readsBefore([a, b], when).map((x) => x.id),
    ['a'],
    'the column it runs only where',
  );
  assert.deepEqual(
    readsBefore([a, b, onA], whole).map((x) => x.id),
    ['a', 'b', 'c'],
    'the whole row: everything before it',
  );
  // what a design says runs together: a and b; c and e both wait for a (so they run together after it); f waits for all
  assert.deepEqual(runTogether([a, b, onA, when, whole]), [
    ['a', 'b'],
    ['c', 'e'],
  ]);
});

test('the plan runs independent branches together: reads, the branches after them, and each change after the approval', () => {
  const c = lowerGoalPlan({
    drafts: true,
    sends: true,
    report: true,
    alert: true,
    capabilities: {
      reads: [
        { id: 'read_a', use: 'a', connector: 'xo', operation: 'judge', after: [] },
        { id: 'read_b', use: 'b', connector: 'xo', operation: 'judge', after: [], confirm: true },
        { id: 'read_c', use: 'c', connector: 'xo', operation: 'decide', after: ['read_b'] },
      ],
      effects: [
        { use: 'u1', connector: 'xo', operation: 'invoke_capability', sideEffect: 'irreversible' },
        { use: 'u2', connector: 'xo', operation: 'invoke_capability', sideEffect: 'irreversible' },
      ],
    },
  }) as unknown as { workflows: { steps: { id: string; needs?: string[] }[]; maxConcurrency: number }[] };
  const wf = c.workflows[0]!;
  const needs = Object.fromEntries(wf.steps.map((s) => [s.id, (s.needs ?? []).join('+')]));
  assert.equal(needs['read_a'], 'gather');
  assert.equal(needs['read_b'], 'gather', 'read_a and read_b run at the same time');
  assert.equal(needs['read_c'], 'settle_b', 'a read of a confirmed judgment’s columns waits for its settling');
  assert.equal(needs['prepare'], 'read_a+settle_b+read_c');
  assert.equal(needs['draft'], 'read_a+settle_b+read_c');
  assert.equal(needs['alert'], 'read_a+settle_b+read_c', 'the alert runs beside the draft, after every read');
  assert.equal(needs['report'], 'draft');
  assert.equal(needs['send'], 'approve');
  assert.equal(needs['do_u1'], 'approve');
  assert.equal(needs['do_u2'], 'approve', 'the send and each change run together after the one approval');
  assert.equal(wf.maxConcurrency, PLAN_CONCURRENCY);
  assert.deepEqual(
    ['', '1', '16', '17', 'x'].map((v) => stepConcurrency({ XO_STEP_CONCURRENCY: v })),
    [undefined, 1, 16, undefined, undefined],
  );
});

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/** A second judgment, on another column: whether a claim is urgent. */
async function urgencyPackage(): Promise<Buffer> {
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'urgency_check', version: '1.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['knowledge_graph', 'safety_rules'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'claims', description: 'Urgency', scope: ['claims'], limitations: ['a test package'] })
    .setCapabilities([
      {
        id: 'urgent_check',
        name: 'Urgent',
        description: 'Judge whether the claim is urgent',
        providerCompatibility: ['generic'],
        requiredComponents: ['knowledge_graph'],
        estimatedCost: { currency: 'USD', amount: 0.01 },
        estimatedLatencyMs: 1000,
        confidence: { score: 0.7, basis: 'self_reported' },
        execution: { mode: 'model', inputSchema: { type: 'object', properties: { claimant: { type: 'string' } }, required: ['claimant'] } },
      } as never,
    ])
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({ nodes: [{ id: 'K-urgent', label: 'Urgent', text: 'A claim from a person without a home is urgent.' }], edges: [] }),
      required: true,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ items: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

/** A model that takes its time: 240 ms for each cover question, 160 ms for each urgency question. */
class SlowModel implements ModelProvider {
  readonly id = 'ollama' as const;
  describeCapabilities() {
    return {
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const all = JSON.stringify(request.messages);
    const urgent = all.includes('Judge whether the claim is urgent');
    await new Promise((r) => setTimeout(r, urgent ? 160 : 240));
    const text = all.includes('professional expert package')
      ? JSON.stringify({ verdict: 'yes', answer: urgent ? 'Urgent.' : 'Covered.', basis: urgent ? '[K-urgent]' : '[K-storm]' })
      : '{}';
    return { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' } as ProviderResponse;
  }
}

const CLAIMS =
  'Claim Ref,Claimant,Email,Damage Description\n' +
  'C-1,Asha Rao,asha@mail.example,roof tiles blown off; wind 55 knots\n' +
  'C-2,Ben Ortiz,ben@mail.example,kitchen flooded by river\n' +
  'C-3,Chen Wei,chen@mail.example,fence blown down in the storm\n';

async function twoJudgments(env: Record<string, string>) {
  return withTempDir('xo-g2d-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: () => new SlowModel(), env });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=claims.csv`, Buffer.from(CLAIMS))).status, 201);
      for (const b of [await claimsReviewPackage(), await urgencyPackage()]) {
        const p = await server.request('POST', `${base}/registry/packages`, b);
        assert.equal(p.status, 201, p.bodyText);
        assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: p.json<{ id: string }>().id })).status, 201);
      }
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } });
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'For each claim, judge whether the damage described is covered, and whether the claim is urgent',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: { designId: string; digest: string; trace: { capabilities?: { uses: { id: string }[]; together?: string[][] } } }[];
      }>().designs[0]!;
      assert.equal(d.trace.capabilities?.uses.length, 2);
      // the design says so before anyone approves it
      assert.deepEqual(d.trace.capabilities?.together, [['u1', 'u2']]);
      const approved = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(approved.status, 201, approved.bodyText);
      const wf = approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const run = (await server.request('POST', `${base}/constructed-workflows/${wf}/runs`, {})).json<{
        run: { runId: string; state: string };
      }>().run;
      assert.equal(run.state, 'completed', JSON.stringify(run));
      // when each read ran, from the run's own record
      const journal = await new RunStore(join(dir, ws, 'engine', 'constructed', wf, 'runs')).read(run.runId);
      const at = (type: string, step: string) => Date.parse(journal.find((e) => e.type === type && e.data['step'] === step)!.ts);
      const span = (step: string) => ({ from: at('step_started', step), to: at('step_succeeded', step) });
      const cdir = join(dir, ws, 'engine', 'constructed', wf, 'capabilities');
      const file = (await readdir(cdir)).find((f) => f.startsWith(run.runId) && f.endsWith('.json'))!;
      const added = (JSON.parse(await readFile(join(cdir, file), 'utf8')) as { added: Record<string, Record<string, string>> }).added;
      return { a: span('read_u1'), b: span('read_u2'), added };
    } finally {
      await server.stop();
    }
  });
}

test('G2d: two independent judgments run at once, take within 10% of the longer one, and both keep their answers', async () => {
  const { a, b, added } = await twoJudgments({});
  const longer = Math.max(a.to - a.from, b.to - b.from);
  const together = Math.max(a.to, b.to) - Math.min(a.from, b.from);
  assert.ok(a.from < b.to && b.from < a.to, `they overlap (${JSON.stringify({ a, b })})`);
  assert.ok(together <= longer * 1.1, `together ${together} ms, the longer one ${longer} ms`);
  assert.ok(longer >= 700, `the longer branch is three 240 ms answers (${longer} ms)`);
  // neither step undid the other's columns
  for (const k of ['0', '1', '2']) {
    assert.equal(added[k]!['Damage covered'], 'yes', JSON.stringify(added[k]));
    assert.equal(added[k]!['Urgent'], 'yes', JSON.stringify(added[k]));
    assert.match(added[k]!['Judged by'] ?? '', /^claims_review 2\.0\.0/);
    assert.match(added[k]!['Judged by (urgency_check)'] ?? '', /^urgency_check 1\.0\.0/);
  }
});

test('G2d: a host that holds runs to one step at a time runs the same branches one after the other', async () => {
  const { a, b, added } = await twoJudgments({ XO_STEP_CONCURRENCY: '1' });
  const first = a.from < b.from ? a : b;
  const second = first === a ? b : a;
  assert.ok(second.from >= first.to, `one after the other (${JSON.stringify({ a, b })})`);
  assert.equal(added['0']!['Urgent'], 'yes');
  assert.equal(added['0']!['Damage covered'], 'yes');
});
