/**
 * E5 — the same goal through a general agent and an automation tool, reported next to XO's (ADR 0106).
 *
 * In CI, on three generated months whose last one changes an insurer's statement layout:
 *  - XO is exact every month, with no model call; it asks once about the new layout and nothing else;
 *  - the automation tool, built once from the first month, is exact while the layouts hold, then stops on the changed statement,
 *    loudly, and leaves that insurer unanswered;
 *  - the general agent's harness (its tools, its loop, its answer, its measurements) works, with a scripted model standing in;
 *  - the committed report is what the code produces.
 * The model and agent arms with a real model run from `npm run bench:vs-model -w @xo/api` with a provider key.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { DRIFT_INSURER, generateBench, score, truthAsAnswer } from '../../../packages/evaluation/sets/reconcile-bench/bench.js';
import { AGENT_TOOLS, agentTools, calculate, runAgentArm } from './bench/agent-arm.js';
import { buildFlow, runFlow } from './bench/automation-arm.js';
import { deterministicSummary, renderBaselines } from './bench/baseline-report.js';
import { automationRows, xoRows } from './bench/run-arms.js';
import { TestServer, withTempDir } from './test-helpers.js';

const REPORT = fileURLToPath(new URL('../../../evaluation/reports/reconcile-baselines.md', import.meta.url));
const REPORT_JSON = REPORT.replace(/\.md$/, '.json');

test('E5: the benchmark has a third month in which one insurer changes its layout; the scorer still scores the truth as exact', () => {
  const months = generateBench({ seed: 31337, drift: true });
  assert.deepEqual(
    months.map((m) => m.label),
    ['April', 'May', 'June'],
  );
  const before = months[1]!.files.find((f) => f.insurer === DRIFT_INSURER)!.rows[0];
  const after = months[2]!.files.find((f) => f.insurer === DRIFT_INSURER)!.rows[0];
  assert.notDeepEqual(before, after);
  for (const m of months) assert.equal(score(m.truth, truthAsAnswer(m.truth)).exact, true);
  assert.equal(generateBench({ seed: 31337 }).length, 2, 'without drift the benchmark is as it was (E1)');
});

test('E5: the automation tool is exact while the layouts hold, then stops on the changed statement, loudly', () => {
  const months = generateBench({ seed: 31337, drift: true });
  const flow = buildFlow(months[0]!);
  assert.equal(flow.configurationSteps, 4 + 6 * 3 + 2);
  const [april, may, june] = months.map((m) => runFlow(flow, m));
  assert.equal(score(months[0]!.truth, april!.answer).exact, true, JSON.stringify(score(months[0]!.truth, april!.answer)));
  assert.equal(score(months[1]!.truth, may!.answer).exact, true);
  assert.deepEqual([april!.failedSteps, may!.failedSteps], [[], []]);
  const j = score(months[2]!.truth, june!.answer);
  assert.equal(j.exact, false);
  assert.equal(j.fabricated, 0, 'it never guesses');
  assert.equal(j.wrongClaims, 0);
  assert.deepEqual(june!.failedSteps, ['Birch_Assurance_June_statement.xlsx: column "POLICY_NUMBER" not found']);
  assert.ok(!june!.answer.some((p) => p.party === DRIFT_INSURER), 'the insurer whose step stopped is left unanswered');
  assert.equal(june!.modelCalls, 0);
});

test('E5: XO is exact on all three months with no model call, and asks only about the layout that changed', async () => {
  const months = generateBench({ seed: 31337, drift: true });
  await withTempDir('xo-e5-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const xo = await xoRows(server, months, 0);
      assert.deepEqual(
        xo.map((r) => [r.month, r.score.exact, r.score.fabricated, r.modelCalls]),
        [
          ['April', true, 0, 0],
          ['May', true, 0, 0],
          ['June', true, 0, 0],
        ],
        JSON.stringify(xo.map((r) => r.score)),
      );
      assert.deepEqual(
        xo.map((r) => r.personSteps),
        [5, 0, 1],
        'the first month four layouts and the relationship between the files; none the second; the third, the layout that changed',
      );
      // the committed report is what the code produces (XO and the automation tool give the same result on every run of the seed)
      const rows = [...xo, ...automationRows(months, 0)];
      const expected = renderBaselines({ rows, seeds: [31337], months: months.map((m) => m.label), deterministic: true });
      const committed = await readFile(REPORT, 'utf8').catch(() => '');
      assert.equal(
        committed,
        expected,
        'evaluation/reports/reconcile-baselines.md is stale: XO_BENCH_TRIALS=1 XO_BENCH_OUT=../../evaluation/reports/reconcile-baselines.md npm run bench:vs-model -w @xo/api',
      );
      // the same arms as data, for the public comparison page (M9)
      const data = `${JSON.stringify(deterministicSummary({ rows, seeds: [31337], months: months.map((m) => m.label) }), null, 2)}\n`;
      assert.equal(
        await readFile(REPORT_JSON, 'utf8').catch(() => ''),
        data,
        'evaluation/reports/reconcile-baselines.json is stale (the same command writes it)',
      );
    } finally {
      await server.stop();
    }
  });
});

/** A scripted tool-using model: lists the files, reads every one, checks a total with the calculator, then answers. */
class ScriptedAgent implements ModelProvider {
  readonly id = 'deterministic-replay' as const;
  calls = 0;
  constructor(private readonly answer: string) {}
  describeCapabilities() {
    return {
      providerId: 'deterministic-replay',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      supportsToolCalling: true,
      maxContextTokens: 1e6,
    };
  }
  async complete(r: ProviderRequest): Promise<ProviderResponse> {
    this.calls++;
    const usage = { inputTokens: 1000, outputTokens: 100 };
    const tools = r.messages.filter((m) => m.role === 'tool');
    const done = (text: string): ProviderResponse => ({ text, usage, modelUsed: 'm', finishReason: 'stop' });
    const call = (name: string, input: Record<string, unknown>): ProviderResponse => ({
      text: '',
      usage,
      modelUsed: 'm',
      finishReason: 'tool_use',
      toolCalls: [{ id: `c${this.calls}`, name, input }],
    });
    if (!(r.tools ?? []).some((t) => t.name === 'read_rows')) return done('{}');
    if (tools.length === 0) return call('list_files', {});
    const listed = JSON.parse(tools[0]!.content) as { file: string }[];
    if (tools.length <= listed.length) return call('read_rows', { file: listed[tools.length - 1]!.file, start: 1, count: 200 });
    if (tools.length === listed.length + 1) return call('calculate', { expression: '(1200.50 + 99.5) * 2 - 1' });
    return done('```json\n' + this.answer + '\n```');
  }
}

test('E5: the general agent reads the files through its tools, answers in the shape asked, and is measured', async () => {
  const month = generateBench({ seed: 31337, drift: true })[2]!;
  const agent = new ScriptedAgent(JSON.stringify({ parties: truthAsAnswer(month.truth) }));
  const r = await runAgentArm(agent, 'm', month);
  assert.equal(r.parsed, true);
  assert.equal(score(month.truth, r.answer).exact, true);
  assert.equal(r.toolCalls, month.files.length + 2, 'list, every file, one calculation');
  assert.equal(r.calls, month.files.length + 3);
  assert.deepEqual([r.inputTokens, r.outputTokens], [1000 * r.calls, 100 * r.calls]);
  assert.ok(r.bytesSent > 10_000, 'every call carries the conversation so far, with the rows it read');
  // its tools are general ones, none of XO's
  assert.deepEqual(
    AGENT_TOOLS.map((t) => t.name),
    ['list_files', 'read_rows', 'calculate'],
  );
  const tools = agentTools(month);
  const statement = month.files.find((f) => f.role === 'statement')!;
  const page = tools('read_rows', { file: statement.filename, start: 1, count: 2 });
  assert.equal(page.content.split('\n').length, 3, 'the header and two rows');
  assert.equal(tools('read_rows', { file: 'nope.xlsx' }).isError, true);
  assert.equal(calculate('(1200.50 + 99.5) * 2 - 1'), 2599);
  assert.throws(() => calculate('process.exit()'), /only numbers/);
  assert.throws(() => calculate('(1+2'), /not closed/);
  // an answer that is not JSON scores as no answer, and says so
  const confused = await runAgentArm(new ScriptedAgent('I could not finish.'), 'm', month);
  assert.equal(confused.parsed, false);
  assert.equal(score(month.truth, confused.answer).correct, 0);
});
