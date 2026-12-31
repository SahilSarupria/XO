/**
 * ADR 0086 and 0106 (E1, E5) — XO next to a model, a general agent and an automation tool, on the same reconciliation of generated
 * data. Run with a provider key to measure the model and agent arms:
 *
 *   XO_BENCH_PROVIDER=gemini XO_BENCH_MODEL=gemini-3.1-flash-lite GEMINI_API_KEY=... \
 *   XO_MODEL_PRICING='{"gemini":{"gemini-3.1-flash-lite":{"input":0.1,"output":0.4}}}' \
 *   npm run bench:vs-model -w @xo/api
 *
 * Optional: XO_BENCH_TRIALS (seeds, default 3), XO_BENCH_ARMS (comma list of model,agent; default both),
 * XO_BENCH_OUT (report file, default evaluation/reports/reconcile-vs-model.json; a Markdown copy is written next to it).
 * Without a provider it runs XO and the automation tool, which need no model, and says so. With XO_BENCH_TRIALS=1 and no provider
 * it writes exactly the committed `evaluation/reports/reconcile-baselines.md` (pass XO_BENCH_OUT to put it there).
 * Only generated data is ever sent to the provider.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { AnthropicProvider, GeminiProvider, OllamaProvider, OpenAiProvider, type ModelProvider } from '@xo/ai-core';
import { generateBench, score } from '../../../packages/evaluation/sets/reconcile-bench/bench.js';
import { runAgentArm } from '../test/bench/agent-arm.js';
import { deterministicSummary, renderBaselines, summariseArm, type BenchRow } from '../test/bench/baseline-report.js';
import { runModelArm } from '../test/bench/model-arm.js';
import { automationRows, xoRows } from '../test/bench/run-arms.js';
import { TestServer, withTempDir } from '../test/test-helpers.js';

const env = process.env;
const trials = Math.max(1, Math.min(10, Number(env['XO_BENCH_TRIALS'] ?? '3') || 3));
const out = resolve(env['XO_BENCH_OUT'] ?? join(import.meta.dirname, '../../../evaluation/reports/reconcile-vs-model.json'));
const arms = new Set((env['XO_BENCH_ARMS'] ?? 'model,agent').split(',').map((s) => s.trim()));

function providerOf(): { provider: ModelProvider; id: string; model: string } | undefined {
  const id = env['XO_BENCH_PROVIDER'];
  const model = env['XO_BENCH_MODEL'];
  if (id === undefined || model === undefined) return undefined;
  if (id === 'gemini')
    return { provider: new GeminiProvider({ apiKey: env['GEMINI_API_KEY'] ?? env['XO_GEMINI_API_KEY'] ?? '' }), id, model };
  if (id === 'openai') return { provider: new OpenAiProvider({ apiKey: env['OPENAI_API_KEY'] ?? '' }), id, model };
  if (id === 'anthropic') return { provider: new AnthropicProvider({ apiKey: env['ANTHROPIC_API_KEY'] ?? '' }), id, model };
  if (id === 'ollama')
    return {
      provider: new OllamaProvider({ ...(env['OLLAMA_BASE_URL'] ? { baseUrl: env['OLLAMA_BASE_URL'] } : {}), timeoutMs: 600_000 }),
      id,
      model,
    };
  throw new Error('XO_BENCH_PROVIDER is gemini, openai, anthropic or ollama');
}

function priceOf(id: string, model: string): { input: number; output: number } | undefined {
  try {
    const t = JSON.parse(env['XO_MODEL_PRICING'] ?? '{}') as Record<string, Record<string, { input: number; output: number }>>;
    return t[id]?.[model];
  } catch {
    return undefined;
  }
}

const live = providerOf();
const rows: BenchRow[] = [];
const seeds: number[] = [];
let monthLabels: string[] = [];
for (let trial = 0; trial < trials; trial++) {
  const seed = 31337 + trial;
  seeds.push(seed);
  const months = generateBench({ seed, drift: true });
  monthLabels = months.map((m) => m.label);
  await withTempDir('xo-bench-run-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      rows.push(...(await xoRows(server, months, trial)));
    } finally {
      await server.stop();
    }
  });
  rows.push(...automationRows(months, trial));
  if (live !== undefined) {
    const p = priceOf(live.id, live.model);
    const cost = (i: number, o: number) => (p !== undefined ? { cost: (i * p.input + o * p.output) / 1_000_000 } : {});
    for (const m of months) {
      if (arms.has('model')) {
        const r = await runModelArm(live.provider, live.model, m);
        rows.push({
          trial,
          arm: 'model',
          month: m.label,
          score: score(m.truth, r.answer),
          modelCalls: r.calls,
          personSteps: 0,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          ...cost(r.inputTokens, r.outputTokens),
          latencyMs: r.latencyMs,
          bytesSentToModel: r.bytesSent,
          parsed: r.parsed,
        });
      }
      if (arms.has('agent')) {
        const r = await runAgentArm(live.provider, live.model, m);
        rows.push({
          trial,
          arm: 'agent',
          month: m.label,
          score: score(m.truth, r.answer),
          modelCalls: r.calls,
          personSteps: 0,
          toolCalls: r.toolCalls,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          ...cost(r.inputTokens, r.outputTokens),
          latencyMs: r.latencyMs,
          bytesSentToModel: r.bytesSent,
          parsed: r.parsed,
          ...(r.stoppedBy !== undefined ? { failures: [`${m.label}: the agent stopped (${r.stoppedBy})`] } : {}),
        });
      }
    }
  }
}

const deterministic = live === undefined;
const report = {
  at: new Date().toISOString(),
  trials,
  seeds,
  data: 'generated (packages/evaluation/sets/reconcile-bench): 6 invented insurers, 3 covered by the register, 3 months; in June one insurer changes its statement layout',
  model:
    live === undefined
      ? 'none: set XO_BENCH_PROVIDER, XO_BENCH_MODEL and the provider key to run the model and agent arms'
      : `${live.id}:${live.model}`,
  note: 'XO is scored cumulatively (all months so far); the others one month at a time. Person steps: the questions XO asks (what a document is, which column holds what), and the mappings and rules a person configures in the automation tool. The model and agent arms are not asked anything and are not told when they are wrong.',
  xo: summariseArm(rows, 'xo'),
  automation: summariseArm(rows, 'automation'),
  modelArm: summariseArm(rows, 'model'),
  agent: summariseArm(rows, 'agent'),
  rows,
};
const markdown = renderBaselines({
  rows,
  seeds,
  months: monthLabels,
  ...(live !== undefined ? { model: `${live.id}:${live.model}` } : {}),
  deterministic,
});
await mkdir(dirname(out), { recursive: true });
if (out.endsWith('.md')) {
  await writeFile(out, markdown);
  // the deterministic arms as data, for the comparison page (M9): only what is the same on every run of the seed
  if (deterministic)
    await writeFile(
      out.replace(/\.md$/, '.json'),
      `${JSON.stringify(deterministicSummary({ rows, seeds, months: monthLabels }), null, 2)}\n`,
    );
} else {
  await writeFile(out, JSON.stringify(report, null, 2));
  await writeFile(out.replace(/\.json$/, '.md'), markdown);
}
console.log(markdown);
console.log(`report: ${out}`);
