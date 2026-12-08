/**
 * ADR 0086 — the reconciliation benchmark's XO arm, in CI: on two generated months, XO must be exact (every record's category and
 * amounts right, no invented reconciliation for an insurer the register does not cover), with no model call, and must not ask the
 * second month what the first month taught it. The model arm needs a live provider and runs from `npm run bench:vs-model`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateBench, score, truthAsAnswer, type TruthParty } from '../../../packages/evaluation/sets/reconcile-bench/bench.js';
import { runXoArm } from './bench/xo-arm.js';
import { TestServer, withTempDir } from './test-helpers.js';

/** Several months reconciled together: each insurer's records and totals added up. */
const together = (months: readonly (readonly TruthParty[])[]): TruthParty[] =>
  months[0]!.map((t) => ({
    ...t,
    records: months.flatMap((m) => m.find((x) => x.insurer === t.insurer)!.records),
    reportedTotal: months.reduce((n, m) => n + m.find((x) => x.insurer === t.insurer)!.reportedTotal, 0),
  }));

test('benchmark: the scorer scores the truth as exact', () => {
  for (const m of generateBench()) assert.equal(score(m.truth, truthAsAnswer(m.truth)).exact, true);
});

test('benchmark, XO arm: exact on both months, nothing invented, no model, and nothing asked twice', async () => {
  const months = generateBench({ seed: 31337 });
  await withTempDir('xo-bench-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const r = await runXoArm(server, months, 'Reconcile the brokerage statements against our premium register');
      const april = score(months[0]!.truth, r[0]!.answer);
      const both = score(together([months[0]!.truth, months[1]!.truth]), r[1]!.answer);
      assert.equal(april.exact, true, `April: ${JSON.stringify(april)}`);
      assert.equal(both.exact, true, `April and May: ${JSON.stringify(both)}`);
      assert.equal(both.fabricated, 0);
      assert.equal(r[0]!.modelCalls + r[1]!.modelCalls, 0);
      // the first month a person answers once per layout (three statement layouts and the register), not once per file: a second
      // insurer with a layout already answered is placed by it
      assert.equal(r[0]!.questions, 4);
      assert.equal(r[1]!.questions, 0, 'the second month, every layout is known');
      assert.equal(r[1]!.relationshipConfirmations, 0);
    } finally {
      await server.stop();
    }
  });
});

test('benchmark, model arm plumbing: a scripted provider answering the truth scores exact, and its usage is measured', async () => {
  const { runModelArm, MODEL_ARM_SYSTEM } = await import('./bench/model-arm.js');
  const month = generateBench({ seed: 7 })[0]!;
  let sent = '';
  const provider = {
    id: 'deterministic-replay',
    describeCapabilities: () => ({
      providerId: 'deterministic-replay',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 1e6,
    }),
    complete: async (r: { messages: { content: string }[] }) => {
      sent = r.messages.map((m) => m.content).join('\n');
      return {
        text: '```json\n' + JSON.stringify({ parties: truthAsAnswer(month.truth) }) + '\n```',
        usage: { inputTokens: 4000, outputTokens: 900 },
        modelUsed: 'm',
        finishReason: 'stop' as const,
      };
    },
  };
  const r = await runModelArm(provider as never, 'm', month);
  assert.equal(r.parsed, true);
  assert.equal(score(month.truth, r.answer).exact, true);
  assert.deepEqual([r.inputTokens, r.outputTokens, r.calls], [4000, 900, 1]);
  assert.ok(sent.includes(MODEL_ARM_SYSTEM.slice(0, 40)));
  // the model arm is given every value: that is what it sends
  assert.ok(sent.includes(month.truth[0]!.records[0]!.key));
  assert.ok(r.bytesSent > 3000);
});
