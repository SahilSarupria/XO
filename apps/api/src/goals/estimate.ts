/**
 * G5 — before approval, what one run of a design will cost and save: the rows it works on, the emails, the calls to other
 * systems, the model's work (calls, tokens, and money where the model's price is known), and people's minutes: those the run saves
 * and those its approvals take. A scheduled design also says the same per month. Every figure comes from the design's own dry
 * reading of today's rows (`batch`), and the assumptions behind the minutes are stated with it.
 *
 * After a run, `measured` is set beside it (the model's tokens from O6's per-run record, the emails and calls from the run), so
 * the estimate can be checked: within 30% is the bar.
 */
import { asPipeline, JUDGED_DOCUMENT_CHARS, type AnyBoundPlan, type PlanBatch, type PlanWorkspace } from '@xo/understanding';
import type { CapabilityUse } from '@xo/capability-registry';

export interface DesignEstimate {
  readonly perRun: {
    readonly rows: number;
    readonly emails: number;
    readonly externalCalls: { readonly reads: number; readonly changes: number; readonly destinationRows: number };
    readonly model: {
      readonly calls: number;
      readonly inputTokens: number;
      readonly outputTokens: number;
      /** Absent when no price is known for the workspace's model. */
      readonly spend?: { readonly amount: number; readonly currency: string; readonly model: string };
    };
    readonly personMinutes: { readonly saved: number; readonly reviewing: number };
  };
  readonly runsPerMonth?: number;
  readonly perMonth?: {
    readonly modelSpend?: number;
    readonly personMinutesSaved: number;
    readonly emails: number;
    readonly externalCalls: number;
  };
  readonly assumptions: readonly string[];
}

/** Minutes a person would spend doing one item by hand (stated with every estimate). */
export const MINUTES = Object.freeze({
  email: 3,
  change: 2,
  read: 1,
  destinationRow: 1,
  reportRow: 0.2,
  judge: { classify: 1, extract: 2, summarise: 3, draft: 5 } as Readonly<Record<string, number>>,
  /** Reading what one run will do before approving it, per item, and per run. */
  reviewPerItem: 10 / 60,
  reviewPerRun: 1,
});

/** The judgment step's batching and caps (`goals/judge.ts`). */
const JUDGE_BATCH = 8;
const TEMPLATE_TOKENS = 260;
const RECORD_OVERHEAD_TOKENS = 12;
const OUTPUT_PER_ANSWER: Readonly<Record<string, number>> = { classify: 18, extract: 28, summarise: 90, draft: 220 };
const chars = (s: string) => Math.ceil(s.length / 4);

const runsPerMonthOf = (plan: AnyBoundPlan): number | undefined => {
  const s = asPipeline(plan).triggers?.schedule;
  if (s === undefined) return undefined;
  return s.every === 'hour' ? 24 * 30 : s.every === 'day' ? 30 : s.every === 'week' ? 4.3 : 1;
};

export function estimatePlan(i: {
  readonly plan: AnyBoundPlan;
  readonly batch: PlanBatch;
  readonly uses?: readonly CapabilityUse[];
  readonly price?: {
    readonly inputPerMillion: number;
    readonly outputPerMillion: number;
    readonly currency: string;
    readonly model: string;
  };
  /** The average characters of a row's documents as a judgment reads them (measured by the caller on a sample of today's rows). */
  readonly docChars?: number;
}): DesignEstimate {
  const plan = asPipeline(i.plan);
  const b = i.batch;
  const rows = b.items.length;
  const emails = plan.message?.send === true ? b.messages.length : 0;
  const reads = (i.uses ?? []).filter((u) => u.kind === 'read').length * rows;
  const changes = (i.uses ?? [])
    .filter((u) => u.kind === 'effect')
    .reduce((n, u) => n + (u.when !== undefined ? Math.ceil(rows / 2) : rows), 0);
  const destinationRows = plan.destination !== undefined ? b.calls.length : 0;

  // the model's work: each judgment step asks about the rows that reach it, eight to a call
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let judgeMinutes = 0;
  const assumptions: string[] = [];
  plan.stages.forEach((s, k) => {
    if (s.op !== 'judge') return;
    const asked = k > 0 ? (b.counts[k - 1]?.rows ?? rows) : b.read;
    if (asked === 0) return;
    const from = s.from.length > 0 ? s.from : b.headers;
    // the rows' own values, as they would be sent (each capped as the judge caps them)
    const sample = b.items.slice(0, 200);
    const avgValues =
      sample.length === 0
        ? 40
        : sample.reduce(
            (n, r) =>
              n +
              chars(
                from
                  .map((c) => `${c}: ${(r.values[c] ?? '').slice(0, 2000)}`)
                  .join('\n')
                  .slice(0, 6000),
              ),
            0,
          ) / sample.length;
    const avgDocs = s.files ? chars(' '.repeat(Math.round(i.docChars ?? 6000))) + 8 : 0;
    // G2h: a call carries at most 60,000 characters of documents, so long documents mean fewer rows a call
    const docChars = s.files ? (i.docChars ?? 6000) : 0;
    const perCall = docChars > 0 ? Math.max(1, Math.min(JUDGE_BATCH, Math.floor(JUDGED_DOCUMENT_CHARS / docChars))) : JUDGE_BATCH;
    const n = Math.ceil(asked / perCall);
    calls += n;
    inputTokens += Math.round(n * (TEMPLATE_TOKENS + chars(s.instruction) + 20) + asked * (avgValues + avgDocs + RECORD_OVERHEAD_TOKENS));
    outputTokens += Math.round(asked * s.into.length * (OUTPUT_PER_ANSWER[s.task] ?? 40) + n * 10);
    judgeMinutes += asked * (MINUTES.judge[s.task] ?? 1);
    if (s.files && i.docChars === undefined) assumptions.push('a row’s documents are taken as about 6,000 characters each for the model');
  });
  const spend =
    i.price !== undefined && calls > 0
      ? {
          amount: Math.round(((inputTokens * i.price.inputPerMillion + outputTokens * i.price.outputPerMillion) / 1e6) * 10_000) / 10_000,
          currency: i.price.currency,
          model: i.price.model,
        }
      : undefined;
  if (calls > 0 && spend === undefined) assumptions.push('no price is known for the workspace’s model, so only tokens are given');

  const reportRows = plan.report !== undefined || plan.alert !== undefined ? rows : 0;
  const saved =
    emails * MINUTES.email +
    changes * MINUTES.change +
    reads * MINUTES.read +
    destinationRows * MINUTES.destinationRow +
    reportRows * MINUTES.reportRow +
    judgeMinutes;
  const approved = emails + changes + destinationRows;
  const reviewing = approved > 0 ? MINUTES.reviewPerRun + approved * MINUTES.reviewPerItem : 0;
  assumptions.push(
    `by hand: ${MINUTES.email} minutes an email, ${MINUTES.change} a change in another system, ${MINUTES.read} a look-up, ${MINUTES.destinationRow} a row sent on, ${MINUTES.judge['classify']} to ${MINUTES.judge['draft']} a judgment (classify to draft); reviewing a run: a minute plus ten seconds an item`,
  );
  const perRuns = runsPerMonthOf(i.plan);
  const round = (x: number) => Math.round(x * 10) / 10;
  return {
    perRun: {
      rows,
      emails,
      externalCalls: { reads, changes, destinationRows },
      model: { calls, inputTokens, outputTokens, ...(spend !== undefined ? { spend } : {}) },
      personMinutes: { saved: round(saved), reviewing: round(reviewing) },
    },
    ...(perRuns !== undefined
      ? {
          runsPerMonth: perRuns,
          perMonth: {
            ...(spend !== undefined ? { modelSpend: Math.round(spend.amount * perRuns * 100) / 100 } : {}),
            personMinutesSaved: Math.round((saved - reviewing) * perRuns),
            emails: Math.round(emails * perRuns),
            externalCalls: Math.round((reads + changes + destinationRows) * perRuns),
          },
          ...(perRuns > 1 ? {} : {}),
        }
      : {}),
    assumptions: [
      ...assumptions,
      ...(perRuns !== undefined
        ? ['each run is taken to see as many rows as today’s; a list that only grows new rows will see fewer']
        : []),
    ],
  };
}

/** How far a measured figure is from the estimate, as a fraction of the measured one (0.3 = 30%). */
export const divergence = (estimated: number, measured: number): number =>
  measured === 0 ? (estimated === 0 ? 0 : 1) : Math.abs(estimated - measured) / measured;

/** The average text a judgment reads for a row's documents (as the judge builds it: up to 3 files, `JUDGED_DOCUMENT_CHARS` in all), on up to 20 rows. */
export async function averageDocChars(ws: PlanWorkspace, batch: PlanBatch): Promise<number | undefined> {
  if (ws.textOf === undefined) return undefined;
  const sample = batch.items.slice(0, 20);
  if (sample.length === 0) return undefined;
  let total = 0;
  for (const r of sample) {
    const parts: string[] = [];
    for (const f of r.files.slice(0, 3)) {
      const t = await ws.textOf(f.sourceId);
      if (t !== undefined && t.trim() !== '') parts.push(`${f.name}:\n${t}`);
    }
    total += parts.join('\n\n').slice(0, JUDGED_DOCUMENT_CHARS).length;
  }
  return total / sample.length;
}
