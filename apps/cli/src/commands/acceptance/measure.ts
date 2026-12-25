/**
 * E11 — measure docs/ACCEPTANCE_CRITERIA.md rows 4 to 9 and 15 on the machine that runs this, so the reference host's numbers can be
 * read, compared and ratified rather than proposed.
 *
 *   4  latency of the deterministic path: structured cases through a durable workflow run (journal on disk), no model, no connector
 *   5  latency of one model-assisted extraction: free-text cases through the model extractor (only with a model provider configured)
 *   6  cost per successful task on the free-text path: from an `xo ab-eval` report on a real model (never a self-test)
 *   7  model calls on structured input: structured cases through a workflow whose extract step reads structured input first
 *   8  memoization: a traffic sample of repeated identical cases through the extract step with its memo
 *   9  CPU and memory: a child process sustaining a paced run rate, in normal and low-resource mode
 *   15 determinism ratio: declared per workflow, with each step's reason
 *
 * Every row says how it was measured and on what. A row this machine cannot measure (no model, no report) says what would, and is
 * never shown as met. The numbers belong to THIS host: the report carries its CPU, cores, memory, Node version and system.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { DecisionTree } from '@xo/capability-layer';
import type { ModelProvider } from '@xo/ai-core';
import { determinismReport, type WorkflowComponent } from '@xo/workflow-ir';
import { ConnectorHost, MapVault } from '@xo/connectors';
import { ModelExtractor, RunStore, WorkflowRunner, type Extractor } from '@xo/workflow-runtime';

export interface HostInfo {
  readonly cpu: string;
  readonly cores: number;
  readonly memoryGb: number;
  readonly node: string;
  readonly system: string;
  readonly at: string;
}

export interface RowResult {
  readonly row: number;
  readonly criterion: string;
  readonly target: string;
  /** In words, with the numbers; absent when not measured here. */
  readonly measured?: string;
  readonly values?: Readonly<Record<string, number | string>>;
  /** null: not measured on this host, or no target (row 15). */
  readonly met: boolean | null;
  readonly how: string;
}

export interface AcceptanceReport {
  readonly host: HostInfo;
  readonly rows: readonly RowResult[];
  readonly determinism: readonly {
    readonly workflow: string;
    readonly ratio: number;
    readonly counts: Readonly<Record<string, number>>;
    readonly steps: readonly { readonly step: string; readonly class: string; readonly reason?: string; readonly bypassable?: boolean }[];
  }[];
}

export interface ModelUnderTest {
  readonly provider: ModelProvider;
  readonly model: string;
  /** A local model (on this host) has the looser latency target. */
  readonly local: boolean;
}

export interface MeasureOptions {
  /** Cases for rows 4, 7 and 8 (default 1,000). */
  readonly runs?: number;
  /** Row 9: seconds to sustain the paced rate (default 30) and the rate (default 50 runs a second). */
  readonly sustainSeconds?: number;
  readonly rate?: number;
  /** Row 5: free-text cases through the model (default 20). */
  readonly modelCases?: number;
  readonly model?: ModelUnderTest;
  /** Row 6: an `xo ab-eval` report (its report.json, parsed). */
  readonly abReport?: unknown;
  /** Row 15: the workflows to report on (the bench workflows are always included). */
  readonly workflows?: readonly WorkflowComponent[];
  readonly onProgress?: (line: string) => void;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
export const quantile = (xs: readonly number[], q: number): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
};

export function hostInfo(now: Date = new Date()): HostInfo {
  const c = cpus();
  return {
    cpu: c[0]?.model.trim() ?? 'unknown',
    cores: c.length,
    memoryGb: round(totalmem() / 1024 ** 3, 1),
    node: process.version,
    system: `${platform()} ${release()} ${arch()}`,
    at: now.toISOString(),
  };
}

/** A small deterministic decision workflow: rules, then a decision tree, on structured inputs. No connector, no model. */
export const DECIDE_TREE: DecisionTree = {
  id: 'bench_tier',
  description: 'How closely a case is looked at',
  inputs: [
    { name: 'amount', type: 'number', description: 'the amount' },
    { name: 'days', type: 'number', description: 'days since it was raised' },
  ],
  start: 'big',
  nodes: {
    big: { type: 'branch', test: 'amount > 5000', then: 'high', else: 'old' },
    old: { type: 'branch', test: 'days > 30', then: 'medium', else: 'low' },
    high: { type: 'leaf', output: { tier: 'high' } },
    medium: { type: 'leaf', output: { tier: 'medium' } },
    low: { type: 'leaf', output: { tier: 'low' } },
  },
};

const common = {
  triggers: [{ id: 'api', kind: 'api' }],
  maxConcurrency: 4,
  runTimeoutMs: 60_000,
  cancellation: { onCancel: 'abandon' },
} as const;

export const BENCH_COMPONENT = {
  formatVersion: '1.0',
  semanticsVersion: '1.0',
  connectors: [],
  workflows: [
    {
      id: 'bench_decide',
      version: '1.0.0',
      description: 'Structured cases decided by rules and a tree: the deterministic path.',
      ...common,
      inputs: {
        amount: { type: 'number', required: true },
        days: { type: 'number', required: true },
        documented: { type: 'boolean', required: true },
      },
      steps: [
        {
          id: 'verdict',
          type: 'decide',
          determinism: 'deterministic',
          timeoutMs: 1000,
          inputs: { amount: { from: 'input.amount' }, documented: { from: 'input.documented' } },
          method: {
            kind: 'rules',
            rules: [
              { id: 'no_documents', when: 'documented == false', set: { verdict: 'hold' } },
              { id: 'small', when: 'amount <= 1000', set: { verdict: 'approve' } },
              { id: 'large', when: 'amount > 1000', set: { verdict: 'review' } },
            ],
            onNoMatch: 'escalate',
          },
          outputs: { verdict: { type: 'enum', enum: ['approve', 'review', 'hold'] } },
        },
        {
          id: 'tier',
          type: 'decide',
          determinism: 'deterministic',
          needs: ['verdict'],
          timeoutMs: 1000,
          inputs: { amount: { from: 'input.amount' }, days: { from: 'input.days' } },
          method: { kind: 'tree', treeId: 'bench_tier' },
          outputs: { tier: { type: 'enum', enum: ['high', 'medium', 'low'] } },
        },
      ],
      result: { verdict: { from: 'steps.verdict.verdict' }, tier: { from: 'steps.tier.tier' } },
      requiresFeatures: ['rules'],
    },
    {
      id: 'bench_read',
      version: '1.0.0',
      description: 'A case read from structured input when it is given, else from its text by a model.',
      ...common,
      inputs: { text: { type: 'string', maxBytes: 4096 }, facts: { type: 'json', maxBytes: 4096 } },
      steps: [
        {
          id: 'read',
          type: 'extract',
          determinism: 'model_assisted',
          instruction: 'Read the amount and the party from the case.',
          requires: ['structured_output'],
          structuredFirst: true,
          grounding: 'none',
          maxModelCalls: 1,
          inputs: { text: { from: 'input.text', optional: true }, structured: { from: 'input.facts', optional: true } },
          outputs: { amount: { type: 'number' }, party: { type: 'string' } },
          timeoutMs: 30_000,
          onError: 'escalate',
        },
      ],
      result: { amount: { from: 'steps.read.amount' }, party: { from: 'steps.read.party' } },
      requiresFeatures: ['model_extract'],
    },
  ],
} as unknown as WorkflowComponent;

const TREES = new Map([[DECIDE_TREE.id, DECIDE_TREE]]);
/** Deterministic pseudo-random numbers, so every host measures the same cases. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

export function runnerFor(
  workflowId: 'bench_decide' | 'bench_read',
  runsDir: string,
  o: { extractor?: Extractor; memoDir?: string; lowResource?: boolean } = {},
): WorkflowRunner {
  const store = new RunStore(runsDir, undefined, o.lowResource === true ? { segmentBytes: 1024 * 1024, maxTrackedRuns: 64 } : {});
  return new WorkflowRunner({
    component: BENCH_COMPONENT,
    workflowId,
    store,
    connectors: new ConnectorHost({ component: BENCH_COMPONENT, policy: { connectors: {} }, implementations: {}, vault: new MapVault({}) }),
    trees: TREES,
    ...(o.extractor !== undefined ? { extractor: o.extractor } : {}),
    ...(o.memoDir !== undefined ? { memoDir: o.memoDir } : {}),
    ...(o.lowResource === true ? { maxItemConcurrency: 1 } : {}),
  });
}

export const decideCase = (rand: () => number) => ({
  amount: Math.round(rand() * 10_000 * 100) / 100,
  days: Math.floor(rand() * 90),
  documented: rand() > 0.1,
});

/** A stand-in for a model that reads `amount` and `party` from the text and reports one call: memoization does not depend on what a model answers. */
export function countingReader(): { extractor: Extractor; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    extractor: {
      extract: async (req) => {
        calls++;
        const text = req.text ?? '';
        const amount = Number(/amount (\d+(?:\.\d+)?)/.exec(text)?.[1] ?? 0);
        const party = /from (\w+)/.exec(text)?.[1] ?? 'unknown';
        return { facts: { amount, party }, modelCalls: 1 };
      },
    },
  };
}

async function row4(runs: number, dir: string): Promise<RowResult> {
  const runner = runnerFor('bench_decide', join(dir, 'r4'));
  const rand = seeded(4);
  const times: number[] = [];
  let completed = 0;
  // warm the code paths (not counted)
  for (let i = 0; i < 20; i++) await runner.start({ runId: `warm-${i}`, inputs: decideCase(rand) });
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    const r = await runner.start({ runId: `c-${i}`, inputs: decideCase(rand) });
    times.push(performance.now() - t);
    if (r.state === 'completed') completed++;
  }
  const p95 = quantile(times, 0.95);
  return {
    row: 4,
    criterion: 'Latency, deterministic path (structured input, no model, local)',
    target: 'p95 <= 50 ms per run excluding connector time',
    measured: `p95 ${round(p95)} ms (median ${round(quantile(times, 0.5))}, p99 ${round(quantile(times, 0.99))}, max ${round(Math.max(...times))}) over ${runs} runs; ${completed} completed`,
    values: { p50Ms: round(quantile(times, 0.5)), p95Ms: round(p95), p99Ms: round(quantile(times, 0.99)), runs, completed },
    met: completed === runs && p95 <= 50,
    how: 'Structured cases through a durable two-step decision workflow (rules, then a decision tree), each run journaled to disk, one at a time; 20 warm-up runs not counted. No connector step, so no connector time.',
  };
}

async function row7(runs: number, dir: string): Promise<RowResult> {
  const reader = countingReader();
  const runner = runnerFor('bench_read', join(dir, 'r7'), { extractor: reader.extractor });
  const rand = seeded(7);
  let completed = 0;
  for (let i = 0; i < runs; i++) {
    const r = await runner.start({ runId: `s-${i}`, inputs: { facts: { amount: round(rand() * 1000), party: `p${i % 50}` } } });
    if (r.state === 'completed') completed++;
  }
  return {
    row: 7,
    criterion: 'Model calls on structured input',
    target: 'exactly 0',
    measured: `${reader.calls()} model calls over ${runs} structured cases; ${completed} completed`,
    values: { modelCalls: reader.calls(), runs, completed },
    met: reader.calls() === 0 && completed === runs,
    how: 'Structured cases through a workflow whose extract step reads structured input first, with a model reader that counts every call it is asked to make.',
  };
}

async function row8(runs: number, dir: string): Promise<RowResult> {
  const reader = countingReader();
  const runner = runnerFor('bench_read', join(dir, 'r8'), { extractor: reader.extractor, memoDir: join(dir, 'memo') });
  const distinct = Math.max(1, Math.floor(runs / 10));
  const rand = seeded(8);
  const order = Array.from({ length: runs }, (_, i) => i % distinct).sort(() => rand() - 0.5);
  let completed = 0;
  for (const [i, k] of order.entries()) {
    const r = await runner.start({ runId: `m-${i}`, inputs: { text: `Case ${k}: an amount ${100 + k} from party${k} was reported.` } });
    if (r.state === 'completed') completed++;
  }
  const repeated = runs - distinct;
  const servedFromMemo = runs - reader.calls();
  const share = repeated === 0 ? 1 : servedFromMemo / repeated;
  return {
    row: 8,
    criterion: 'Memoization effectiveness',
    target: '>= 90% of repeated identical cases served without a model call',
    measured: `${round(share * 100, 1)}% of ${repeated} repeated cases served without a model call (${reader.calls()} calls for ${distinct} distinct cases in ${runs}); ${completed} completed`,
    values: { share: round(share, 4), modelCalls: reader.calls(), distinct, runs, completed },
    met: share >= 0.9 && completed === runs,
    how: `A traffic sample of ${distinct} distinct free-text cases, each sent ${Math.round(runs / distinct)} times in a shuffled order, through the extract step with its memo; a counting stand-in answers for the model (memoization does not depend on its answer).`,
  };
}

/** Row 9: a child process sustaining the paced rate; its own RSS and CPU time are what is measured. */
export function sustain(
  seconds: number,
  rate: number,
  lowResource: boolean,
): Promise<{ maxRssMb: number; cores: number; achievedRate: number; runs: number; late: number }> {
  const here = fileURLToPath(import.meta.url);
  const child = here.endsWith('.ts') ? here.replace(/measure\.ts$/, 'sustain-child.ts') : here.replace(/measure\.js$/, 'sustain-child.js');
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [...process.execArgv, child, String(seconds), String(rate), lowResource ? 'low' : 'normal'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (c: Buffer) => (out += c.toString()));
    p.stderr.on('data', (c: Buffer) => (err += c.toString()));
    p.on('error', reject);
    p.on('close', (code) => {
      const line = out.trim().split('\n').at(-1) ?? '';
      try {
        if (code !== 0) throw new Error(err.trim() || `exited ${String(code)}`);
        resolve(JSON.parse(line) as { maxRssMb: number; cores: number; achievedRate: number; runs: number; late: number });
      } catch (e) {
        reject(new Error(`the sustained-load child failed: ${(e as Error).message}`));
      }
    });
  });
}

async function row9(seconds: number, rate: number): Promise<RowResult> {
  const normal = await sustain(seconds, rate, false);
  const low = await sustain(seconds, rate, true);
  const kept = (x: { achievedRate: number }) => x.achievedRate >= rate * 0.95;
  return {
    row: 9,
    criterion: 'CPU / RAM, local operation',
    target: `deterministic runner <= 256 MB RSS and <= 1 core sustained for ${rate} runs/s; low-resource mode <= 128 MB`,
    measured: `normal: ${normal.maxRssMb} MB at most, ${normal.cores} cores, ${normal.achievedRate} runs/s; low-resource: ${low.maxRssMb} MB at most, ${low.cores} cores, ${low.achievedRate} runs/s (${seconds} s each)`,
    values: {
      normalMaxRssMb: normal.maxRssMb,
      normalCores: normal.cores,
      normalRate: normal.achievedRate,
      lowMaxRssMb: low.maxRssMb,
      lowCores: low.cores,
      lowRate: low.achievedRate,
      seconds,
    },
    met: normal.maxRssMb <= 256 && normal.cores <= 1 && kept(normal) && low.maxRssMb <= 128 && kept(low),
    how: `A separate Node process runs the deterministic decision workflow at a paced ${rate} runs a second for ${seconds} seconds, journaling to disk, sampling its own resident memory every 250 ms; cores are its CPU time over wall time. Then again in low-resource mode (one batch item at a time, small journal segments).`,
  };
}

async function row5(m: ModelUnderTest | undefined, cases: number): Promise<RowResult> {
  const base = {
    row: 5,
    criterion: 'Latency, one model-assisted extraction',
    target: 'p95 <= 8 s with a hosted model, <= 20 s with a small local model',
  };
  if (m === undefined)
    return {
      ...base,
      met: null,
      how: 'Not measured here: no model provider is configured. Run with --provider and --model (and the provider’s key in the environment).',
    };
  const ex = new ModelExtractor({ provider: m.provider, model: m.model });
  const times: number[] = [];
  let read = 0;
  let failed = 0;
  for (let i = 0; i < cases; i++) {
    const t = performance.now();
    try {
      await ex.extract({
        instruction: 'Read the amount and the party from the case.',
        text: `Case ${i}. We received a claim of ${(1000 + i * 37).toFixed(2)} from Party ${String.fromCharCode(65 + (i % 26))} on the ${1 + (i % 27)}th.`,
        fields: { amount: { type: 'number' }, party: { type: 'string' } },
        grounding: 'quote_required',
        maxModelCalls: 1,
      });
      read++;
    } catch {
      failed++;
    }
    times.push(performance.now() - t);
  }
  const p95 = quantile(times, 0.95);
  const limit = m.local ? 20_000 : 8_000;
  return {
    ...base,
    measured: `p95 ${round(p95 / 1000, 2)} s (median ${round(quantile(times, 0.5) / 1000, 2)} s) over ${cases} extractions with ${m.provider.id} ${m.model}; ${read} read, ${failed} refused or failed`,
    values: { p95Ms: round(p95), p50Ms: round(quantile(times, 0.5)), cases, read, failed, provider: m.provider.id, model: m.model },
    met: p95 <= limit,
    how: `Free-text cases through the model extractor, one model call each, quotes required, timed from request to verified answer; the ${m.local ? 'local' : 'hosted'} target applies.`,
  };
}

interface ArmLike {
  readonly arm: string;
  readonly passRate: number;
  readonly meanModelCalls: number;
  readonly estimatedCostUsd: number | null;
}

/** Row 6 from an `xo ab-eval` report: XO's free-text arm against the plain-model arm. A self-test report is not a measurement. */
export function row6(report: unknown): RowResult {
  const base = {
    row: 6,
    criterion: 'Maximum cost per successful task, free-text path',
    target: "<= 1 model call per case; <= 20% of the plain-model arm's cost per correct answer",
  };
  const r = report as { meta?: { selfTest?: boolean; model?: string; provider?: string }; arms?: ArmLike[] } | undefined;
  if (r === undefined)
    return {
      ...base,
      met: null,
      how: 'Not measured here: give the report of `xo ab-eval --arms plain,xo_tools --price-in <usd/Mtok> --price-out <usd/Mtok> --out <dir>` on a real model with --ab-report <dir>/report.json.',
    };
  if (r.meta?.selfTest === true)
    return {
      ...base,
      met: null,
      how: 'The ab-eval report given is a self-test on simulated models, which is not a measurement: run it on a real model.',
    };
  const arms = r.arms ?? [];
  const plain = arms.find((a) => a.arm === 'plain');
  const xo = arms.filter((a) => a.arm.startsWith('xo_')).sort((a, b) => a.meanModelCalls - b.meanModelCalls)[0];
  if (plain === undefined || xo === undefined)
    return { ...base, met: null, how: 'The ab-eval report needs a plain arm and an xo_ arm (for example --arms plain,xo_tools).' };
  const perCorrect = (a: ArmLike) => (a.estimatedCostUsd === null || a.passRate === 0 ? undefined : a.estimatedCostUsd / a.passRate);
  const p = perCorrect(plain);
  const x = perCorrect(xo);
  if (p === undefined || x === undefined)
    return {
      ...base,
      met: null,
      how: 'The ab-eval report has no prices (run it with --price-in and --price-out), or an arm passed nothing.',
    };
  const share = x / p;
  return {
    ...base,
    measured: `${xo.arm}: ${round(xo.meanModelCalls, 2)} model calls a case, $${x.toFixed(5)} per correct answer against plain's $${p.toFixed(5)} (${round(share * 100, 1)}%), on ${r.meta?.provider ?? '?'} ${r.meta?.model ?? '?'}`,
    values: { arm: xo.arm, callsPerCase: round(xo.meanModelCalls, 3), xoPerCorrectUsd: x, plainPerCorrectUsd: p, share: round(share, 4) },
    met: xo.meanModelCalls <= 1 && share <= 0.2,
    how: 'From the ab-eval report given: the XO arm with the fewest model calls against the plain-model arm, each arm’s estimated cost divided by its pass rate.',
  };
}

function row15(components: readonly WorkflowComponent[]): { row: RowResult; determinism: AcceptanceReport['determinism'] } {
  const determinism = components.flatMap((c) =>
    c.workflows.map((w) => {
      const r = determinismReport(w);
      return {
        workflow: r.workflow,
        ratio: round(r.ratio, 3),
        counts: r.counts,
        steps: r.steps.map((s) => ({
          step: s.step,
          class: s.class,
          ...(s.reason !== undefined ? { reason: s.reason } : {}),
          ...(s.bypassable === true ? { bypassable: true } : {}),
        })),
      };
    }),
  );
  return {
    determinism,
    row: {
      row: 15,
      criterion: 'Determinism ratio',
      target: "reported per workflow with its reasons; no target is set because it depends on the organization's documents",
      measured: determinism.map((d) => `${d.workflow} ${Math.round(d.ratio * 100)}%`).join(', '),
      met: null,
      how: 'Declared by each workflow’s steps (`xo flow report`); the observed ratio comes from shadow runs on the organization’s own cases.',
    },
  };
}

export async function measureAcceptance(o: MeasureOptions = {}): Promise<AcceptanceReport> {
  const runs = o.runs ?? 1000;
  const say = o.onProgress ?? (() => undefined);
  const dir = await mkdtemp(join(tmpdir(), 'xo-acceptance-'));
  try {
    say(`row 4: ${runs} structured runs`);
    const r4 = await row4(runs, dir);
    say('row 5: model-assisted extraction');
    const r5 = await row5(o.model, o.modelCases ?? 20);
    const r6 = row6(o.abReport);
    say(`row 7: ${runs} structured cases through an extract step`);
    const r7 = await row7(runs, dir);
    say(`row 8: ${runs} cases with repeats through the memo`);
    const r8 = await row8(runs, dir);
    say(`row 9: ${o.sustainSeconds ?? 30} s at ${o.rate ?? 50} runs/s, twice`);
    const r9 = await row9(o.sustainSeconds ?? 30, o.rate ?? 50);
    const r15 = row15([BENCH_COMPONENT, ...(o.workflows ?? [])]);
    return { host: hostInfo(), rows: [r4, r5, r6, r7, r8, r9, r15.row], determinism: r15.determinism };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function renderMarkdown(r: AcceptanceReport): string {
  const h = r.host;
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const lines = [
    `# Acceptance measurements, ${h.at.slice(0, 10)}`,
    '',
    `Host: ${h.cpu}, ${h.cores} cores, ${h.memoryGb} GB, Node ${h.node}, ${h.system}. Measured ${h.at}.`,
    '',
    '| Row | Criterion | Target | Measured | Result |',
    '| --- | --- | --- | --- | --- |',
    ...r.rows.map(
      (x) =>
        `| ${x.row} | ${cell(x.criterion)} | ${cell(x.target)} | ${cell(x.measured ?? 'not measured here')} | ${x.met === null ? (x.row === 15 ? 'reported' : 'not measured') : x.met ? 'met' : 'not met'} |`,
    ),
    '',
    '## How each row was measured',
    '',
    ...r.rows.map((x) => `- **Row ${x.row}.** ${x.how}`),
    '',
    '## Determinism, per workflow (row 15)',
    '',
    ...r.determinism.flatMap((d) => [
      `- **${d.workflow}**: ${Math.round(d.ratio * 100)}% of steps deterministic (${Object.entries(d.counts)
        .map(([k, n]) => `${n} ${k.replace('_', ' ')}`)
        .join(', ')})`,
      ...d.steps.map(
        (s) =>
          `  - ${s.step}: ${s.class.replace('_', ' ')}${s.bypassable === true ? ', skipped when structured input is given' : ''}${s.reason !== undefined ? ` (${s.reason})` : ''}`,
      ),
    ]),
    '',
    '## Ratification',
    '',
    'These numbers are this host’s. A target becomes a release gate only when the owner ratifies it against the reference host’s run:',
    '',
    '| Row | Ratified target | By | On |',
    '| --- | --- | --- | --- |',
    ...r.rows.filter((x) => x.row !== 15).map((x) => `| ${x.row} | | | |`),
    '',
  ];
  return lines.join('\n');
}
