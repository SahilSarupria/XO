import { settle } from './fold.js';
import { knowledgeHealth, type KnowledgeHealth } from './health.js';
import { TIERS, type LedgerRecord, type Tier } from './types.js';

/**
 * What the decisions in a period cost, what they sent out, how often a person had to step in, and how that changed over time.
 *
 * The comparison with "a model on every document" is an ESTIMATE on stated assumptions, never a measurement: it supposes the whole
 * subject is sent to a model once per decision, at `tokensPerByte` and the given prices. The assumptions are returned with it, in
 * words, so the reader can judge them. Without prices it gives bytes, calls and tokens, and no money.
 */
export interface Counterfactual {
  /** Tokens per byte of a subject sent whole (about 0.25 for plain text). */
  readonly tokensPerByte: number;
  /** Tokens a model writes per decision. */
  readonly outputTokensPerDecision: number;
  /** Price per million input and output tokens, in millionths of the currency unit; omit both for no money figures. */
  readonly pricePerMillionInput?: number;
  readonly pricePerMillionOutput?: number;
  readonly currency?: string;
}

export interface TierCounts {
  readonly rule: number;
  readonly knowledge: number;
  readonly model: number;
  readonly person: number;
}

export interface ValueReport {
  readonly from?: string;
  readonly to?: string;
  readonly decisions: number;
  readonly byTier: TierCounts;
  /** Decided by a rule or by knowledge: no model, no person. */
  readonly withoutModelOrPerson: number;
  /** Still waiting for a person to answer. */
  readonly waiting: number;
  readonly model: {
    readonly calls: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costMicros: number;
    readonly latencyMs: number;
    readonly bytesSent: number;
    /** Calls with no configured price: their cost is unknown, not zero. */
    readonly unpricedCalls: number;
  };
  /** Answers a person confirmed that became knowledge, so they are never asked again. */
  readonly compiled: number;
  /** Of the decisions a person later checked: how many stood and how many they corrected. */
  readonly checked: { readonly confirmed: number; readonly corrected: number };
  readonly knowledge: readonly KnowledgeHealth[];
  readonly trend: readonly {
    readonly period: string;
    readonly decisions: number;
    readonly byTier: TierCounts;
    readonly modelCalls: number;
  }[];
  readonly comparison?: {
    readonly assumptions: readonly string[];
    readonly calls: number;
    readonly bytesSent: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costMicros?: number;
    readonly currency?: string;
    /** What XO did not send, did not call and did not spend, against the estimate. */
    readonly saved: { readonly bytes: number; readonly calls: number; readonly costMicros?: number };
  };
}

const zero = (): Record<Tier, number> => ({ rule: 0, knowledge: 0, model: 0, person: 0 });

function periodOf(at: string, bucket: 'month' | 'week'): string {
  if (bucket === 'month') return at.slice(0, 7);
  // ISO week: Thursday of the week decides the year
  const d = new Date(`${at.slice(0, 10)}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const year = d.getUTCFullYear();
  const first = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((d.getTime() - first.getTime()) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

export function valueOf(
  records: readonly LedgerRecord[],
  opts: { readonly from?: string; readonly to?: string; readonly bucket?: 'month' | 'week'; readonly counterfactual?: Counterfactual } = {},
): ValueReport {
  const inPeriod = (at: string): boolean => (opts.from === undefined || at >= opts.from) && (opts.to === undefined || at < opts.to);
  const all = settle(records).filter((s) => inPeriod(s.decision.at));
  // what a model was paid counts for every decision; what stands, waits or was checked counts once per subject
  const settled = all.filter((s) => !s.superseded);
  const byTier = zero();
  const model = { calls: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, latencyMs: 0, bytesSent: 0, unpricedCalls: 0 };
  let waiting = 0;
  let confirmed = 0;
  let corrected = 0;
  let subjectBytes = 0;
  const trend = new Map<string, { decisions: number; byTier: Record<Tier, number>; modelCalls: number }>();
  // every decision a person judged counts, including one a later decision replaced: a wrong decision is not forgotten
  for (const s of all) {
    if (s.outcome?.outcome === 'confirmed') confirmed++;
    if (s.outcome?.outcome === 'corrected') corrected++;
  }
  for (const s of all) {
    const d = s.decision;
    if (d.model === undefined) continue;
    {
      model.calls += d.model.calls;
      model.inputTokens += d.model.inputTokens;
      model.outputTokens += d.model.outputTokens;
      model.costMicros += d.model.costMicros;
      model.latencyMs += d.model.latencyMs;
      model.bytesSent += d.model.bytesSent;
      if (d.model.priced === false) model.unpricedCalls += d.model.calls;
    }
  }
  for (const s of settled) {
    const d = s.decision;
    byTier[d.tier]++;
    if (!d.decided && s.outcome === undefined) waiting++;
    subjectBytes += d.subjectBytes ?? 0;
    const p = periodOf(d.at, opts.bucket ?? 'month');
    const t = trend.get(p) ?? { decisions: 0, byTier: zero(), modelCalls: 0 };
    t.decisions++;
    t.byTier[d.tier]++;
    trend.set(p, t);
  }
  for (const s of all) {
    const t = trend.get(periodOf(s.decision.at, opts.bucket ?? 'month'));
    if (t !== undefined) t.modelCalls += s.decision.model?.calls ?? 0;
  }
  const compiled = records.filter((r) => r.type === 'outcome' && r.compiled !== undefined && inPeriod(r.at)).length;
  const report: ValueReport = {
    ...(opts.from !== undefined ? { from: opts.from } : {}),
    ...(opts.to !== undefined ? { to: opts.to } : {}),
    decisions: settled.length,
    byTier,
    withoutModelOrPerson: byTier.rule + byTier.knowledge,
    waiting,
    model,
    compiled,
    checked: { confirmed, corrected },
    knowledge: knowledgeHealth(records.filter((r) => r.type === 'outcome' || inPeriod(r.at))),
    trend: [...trend.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, t]) => ({ period, ...t })),
  };
  const cf = opts.counterfactual;
  if (cf === undefined || settled.length === 0) return report;
  const inputTokens = Math.round(subjectBytes * cf.tokensPerByte);
  const outputTokens = settled.length * cf.outputTokensPerDecision;
  const priced = cf.pricePerMillionInput !== undefined && cf.pricePerMillionOutput !== undefined;
  const costMicros = priced
    ? Math.round((inputTokens * cf.pricePerMillionInput! + outputTokens * cf.pricePerMillionOutput!) / 1_000_000)
    : undefined;
  const assumptions = [
    `each of the ${settled.length} decisions sends its whole subject to a model once`,
    `${cf.tokensPerByte} tokens per byte of the stored subject (a spreadsheet's text is often larger than its file, so this likely understates)`,
    `${cf.outputTokensPerDecision} tokens written per decision`,
    priced ? `prices as configured for this instance, per million tokens` : 'no prices configured: no money figures',
    'no retries, no checking calls, and no time of a person counted on either side',
  ];
  return {
    ...report,
    comparison: {
      assumptions,
      calls: settled.length,
      bytesSent: subjectBytes,
      inputTokens,
      outputTokens,
      ...(costMicros !== undefined ? { costMicros } : {}),
      ...(cf.currency !== undefined ? { currency: cf.currency } : {}),
      saved: {
        bytes: Math.max(0, subjectBytes - model.bytesSent),
        calls: Math.max(0, settled.length - model.calls),
        ...(costMicros !== undefined ? { costMicros: Math.max(0, costMicros - model.costMicros) } : {}),
      },
    },
  };
}

export { TIERS };
