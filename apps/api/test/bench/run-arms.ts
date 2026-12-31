/**
 * E1 and E5 — the arms that need no model, as report rows: XO through the real API, and the automation tool. The benchmark script
 * and the test that checks the committed report build them the same way.
 */
import { score, type BenchMonth, type TruthParty } from '../../../../packages/evaluation/sets/reconcile-bench/bench.js';
import type { TestServer } from '../test-helpers.js';
import { buildFlow, runFlow } from './automation-arm.js';
import type { BenchRow } from './baseline-report.js';
import { runXoArm } from './xo-arm.js';

export const BENCH_GOAL = 'Reconcile the brokerage statements against our premium register';

/** Several months reconciled together: each insurer's records and totals added up. */
export const together = (months: readonly (readonly TruthParty[])[]): TruthParty[] =>
  months[0]!.map((t) => ({
    ...t,
    records: months.flatMap((m) => m.find((x) => x.insurer === t.insurer)!.records),
    reportedTotal: months.reduce((n, m) => n + m.find((x) => x.insurer === t.insurer)!.reportedTotal, 0),
  }));

export async function xoRows(server: TestServer, months: readonly BenchMonth[], trial: number): Promise<BenchRow[]> {
  const xo = await runXoArm(server, months, BENCH_GOAL);
  return xo.map((m, i) => ({
    trial,
    arm: 'xo' as const,
    month: m.label,
    // XO reconciles cumulatively: month i is scored against every month so far
    score: score(together(months.slice(0, i + 1).map((x) => x.truth)), m.answer),
    modelCalls: m.modelCalls,
    personSteps: m.questions + m.relationshipConfirmations,
    latencyMs: m.latencyMs,
    bytesSentToModel: 0,
  }));
}

export function automationRows(months: readonly BenchMonth[], trial: number): BenchRow[] {
  const flow = buildFlow(months[0]!);
  return months.map((m, i) => {
    const r = runFlow(flow, m);
    return {
      trial,
      arm: 'automation' as const,
      month: m.label,
      score: score(m.truth, r.answer),
      modelCalls: 0,
      personSteps: i === 0 ? flow.configurationSteps : 0,
      latencyMs: r.latencyMs,
      bytesSentToModel: 0,
      failures: [...r.failedSteps, ...r.notPickedUp.map((f) => `${f}: no flow picked it up`)],
    };
  });
}
