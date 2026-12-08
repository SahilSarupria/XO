/**
 * ADR 0086 — XO against a model on the same reconciliation, on generated data. Run with a provider key:
 *
 *   XO_BENCH_PROVIDER=gemini XO_BENCH_MODEL=gemini-3.1-flash-lite GEMINI_API_KEY=... \
 *   XO_MODEL_PRICING='{"gemini":{"gemini-3.1-flash-lite":{"input":0.1,"output":0.4}}}' \
 *   npm run bench:vs-model -w @xo/api
 *
 * Optional: XO_BENCH_TRIALS (seeds, default 3), XO_BENCH_OUT (report file, default evaluation/reports/reconcile-vs-model.json).
 * Without a provider it runs the XO arm alone and says so. Only generated data is ever sent to the provider.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { AnthropicProvider, GeminiProvider, OpenAiProvider, type ModelProvider } from '@xo/ai-core';
import { generateBench, score, type Score, type TruthParty } from '../../../packages/evaluation/sets/reconcile-bench/bench.js';
import { runModelArm } from '../test/bench/model-arm.js';
import { runXoArm } from '../test/bench/xo-arm.js';
import { TestServer, withTempDir } from '../test/test-helpers.js';

const env = process.env;
const trials = Math.max(1, Math.min(10, Number(env['XO_BENCH_TRIALS'] ?? '3') || 3));
const out = resolve(env['XO_BENCH_OUT'] ?? join(import.meta.dirname, '../../../evaluation/reports/reconcile-vs-model.json'));

function providerOf(): { provider: ModelProvider; id: string; model: string } | undefined {
  const id = env['XO_BENCH_PROVIDER'];
  const model = env['XO_BENCH_MODEL'];
  if (id === undefined || model === undefined) return undefined;
  if (id === 'gemini')
    return { provider: new GeminiProvider({ apiKey: env['GEMINI_API_KEY'] ?? env['XO_GEMINI_API_KEY'] ?? '' }), id, model };
  if (id === 'openai') return { provider: new OpenAiProvider({ apiKey: env['OPENAI_API_KEY'] ?? '' }), id, model };
  if (id === 'anthropic') return { provider: new AnthropicProvider({ apiKey: env['ANTHROPIC_API_KEY'] ?? '' }), id, model };
  throw new Error('XO_BENCH_PROVIDER is gemini, openai or anthropic');
}

function priceOf(id: string, model: string): { input: number; output: number } | undefined {
  try {
    const t = JSON.parse(env['XO_MODEL_PRICING'] ?? '{}') as Record<string, Record<string, { input: number; output: number }>>;
    return t[id]?.[model];
  } catch {
    return undefined;
  }
}

const together = (months: readonly (readonly TruthParty[])[]): TruthParty[] =>
  months[0]!.map((t) => ({
    ...t,
    records: months.flatMap((m) => m.find((x) => x.insurer === t.insurer)!.records),
    reportedTotal: months.reduce((n, m) => n + m.find((x) => x.insurer === t.insurer)!.reportedTotal, 0),
  }));

interface Row {
  readonly trial: number;
  readonly arm: 'xo' | 'model';
  readonly month: string;
  readonly score: Score;
  readonly modelCalls: number;
  readonly personQuestions?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cost?: number;
  readonly latencyMs: number;
  readonly bytesSentToModel: number;
  readonly parsed?: boolean;
}

const live = providerOf();
const rows: Row[] = [];
for (let trial = 0; trial < trials; trial++) {
  const months = generateBench({ seed: 31337 + trial });
  await withTempDir('xo-bench-run-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const xo = await runXoArm(server, months, 'Reconcile the brokerage statements against our premium register');
      xo.forEach((m, i) =>
        rows.push({
          trial,
          arm: 'xo',
          month: m.label,
          // XO reconciles cumulatively: month i is scored against every month so far
          score: score(together(months.slice(0, i + 1).map((x) => x.truth)), m.answer),
          modelCalls: m.modelCalls,
          personQuestions: m.questions + m.relationshipConfirmations,
          latencyMs: m.latencyMs,
          bytesSentToModel: 0,
        }),
      );
    } finally {
      await server.stop();
    }
  });
  if (live !== undefined)
    for (const m of months) {
      const r = await runModelArm(live.provider, live.model, m);
      const p = priceOf(live.id, live.model);
      rows.push({
        trial,
        arm: 'model',
        month: m.label,
        score: score(m.truth, r.answer),
        modelCalls: r.calls,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        ...(p !== undefined ? { cost: (r.inputTokens * p.input + r.outputTokens * p.output) / 1_000_000 } : {}),
        latencyMs: r.latencyMs,
        bytesSentToModel: r.bytesSent,
        parsed: r.parsed,
      });
    }
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const summary = (arm: 'xo' | 'model') => {
  const rs = rows.filter((r) => r.arm === arm);
  if (rs.length === 0) return undefined;
  return {
    runs: rs.length,
    exactRuns: rs.filter((r) => r.score.exact).length,
    recordAccuracy: sum(rs.map((r) => r.score.correct)) / Math.max(1, sum(rs.map((r) => r.score.total))),
    wrongClaims: sum(rs.map((r) => r.score.wrongClaims)),
    fabricated: sum(rs.map((r) => r.score.fabricated)),
    totalsRight: `${sum(rs.map((r) => r.score.totalsRight))} of ${sum(rs.map((r) => r.score.parties))}`,
    modelCalls: sum(rs.map((r) => r.modelCalls)),
    personQuestions: arm === 'xo' ? rs.map((r) => `${r.month}: ${r.personQuestions}`) : undefined,
    tokens: arm === 'model' ? sum(rs.map((r) => (r.inputTokens ?? 0) + (r.outputTokens ?? 0))) : 0,
    cost: rs.some((r) => r.cost !== undefined) ? sum(rs.map((r) => r.cost ?? 0)) : undefined,
    bytesSentToModel: sum(rs.map((r) => r.bytesSentToModel)),
    medianLatencyMs: [...rs.map((r) => r.latencyMs)].sort((a, b) => a - b)[Math.floor(rs.length / 2)],
  };
};
const report = {
  at: new Date().toISOString(),
  trials,
  data: 'generated (packages/evaluation/sets/reconcile-bench): 6 invented insurers, 3 covered by the register, 2 months',
  model:
    live === undefined
      ? 'none: set XO_BENCH_PROVIDER, XO_BENCH_MODEL and the provider key to run the model arm'
      : `${live.id}:${live.model}`,
  note: 'XO is scored cumulatively (all months so far); the model one month at a time, given that month’s files whole. Person questions are XO asking what a document is and which column holds what; the model arm is not asked anything and is not told when it is wrong.',
  xo: summary('xo'),
  modelArm: summary('model'),
  rows,
};
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ xo: report.xo, model: report.modelArm ?? report.model }, null, 2));
console.log(`report: ${out}`);
