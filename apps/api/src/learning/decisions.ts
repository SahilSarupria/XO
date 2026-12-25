/**
 * ADR 0084 — the decision ledger in the API: every document a workflow places is one decision, recorded with how it was made
 * (a rule, approved knowledge, a model's proposal, or a person) and what any model call cost and carried. A person's answer is an
 * outcome on it, and the layout it becomes is what that answer compiled. Records hold ids, digests and counts only.
 */
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { ModelCallUsage } from '@xo/blueprints';
import {
  casesOf,
  FileDecisionLedger,
  replay,
  settle,
  toReview,
  valueOf,
  type Case,
  type Counterfactual,
  type DecisionRecord,
  type LedgerRecord,
  type ModelUse,
  type Replay,
  type Tier,
  type ValueReport,
} from '@xo/decision-ledger';
import { fingerprintOf, type DocumentProfile } from '@xo/understanding';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const PLACEMENT = 'placement';
/** The answer a person gives when a document does not belong to the work. */
export const SET_ASIDE = 'set_aside';

export function decisionLedger(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): FileDecisionLedger {
  return new FileDecisionLedger(join(dataConfig.dataRootDir, w.workspaceId, 'learning', 'decisions.jsonl'));
}

const newId = (prefix: string): string => `${prefix}_${randomBytes(10).toString('hex')}`;

/** The digest of a document's structure: its widest table's header fingerprint (no value is in it). */
export function structureOf(profile: DocumentProfile): string | undefined {
  const widest = [...profile.tables].sort((a, b) => b.columns.length - a.columns.length)[0];
  return widest === undefined ? undefined : fingerprintOf(widest).id;
}

/**
 * Prices per million tokens, from `XO_MODEL_PRICING` (`{"gemini": {"gemini-3.1-flash-lite": {"input": 0.1, "output": 0.4}}}`) in the
 * currency `XO_MODEL_PRICING_CURRENCY` (USD by default). Set by whoever runs the instance from the provider's price page; XO ships no
 * prices, because a stale price is worse than none. Absent or malformed: no prices.
 */
export interface Prices {
  readonly table: Readonly<Record<string, Readonly<Record<string, { readonly input: number; readonly output: number }>>>>;
  readonly currency: string;
}

export function pricesFrom(env: Readonly<Record<string, string | undefined>>): Prices | undefined {
  const raw = env['XO_MODEL_PRICING'];
  if (raw === undefined || raw.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const table: Record<string, Record<string, { input: number; output: number }>> = {};
    for (const [provider, models] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof models !== 'object' || models === null) continue;
      for (const [model, p] of Object.entries(models as Record<string, unknown>)) {
        const q = p as { input?: unknown; output?: unknown };
        if (typeof q.input !== 'number' || typeof q.output !== 'number' || q.input < 0 || q.output < 0) continue;
        (table[provider] ??= {})[model] = { input: q.input, output: q.output };
      }
    }
    const currency = env['XO_MODEL_PRICING_CURRENCY'];
    return { table, currency: currency !== undefined && /^[A-Z]{3}$/.test(currency) ? currency : 'USD' };
  } catch {
    return undefined;
  }
}

/** One or more model calls as a ledger entry. Cost in millionths of the currency: tokens × price per million tokens. */
export function modelUseOf(calls: readonly ModelCallUsage[], prices: Prices | undefined): ModelUse | undefined {
  if (calls.length === 0) return undefined;
  let costMicros = 0;
  let priced = true;
  for (const c of calls) {
    const p = prices?.table[c.provider]?.[c.model];
    if (p === undefined || !c.known) priced = false;
    else costMicros += Math.round(c.inputTokens * p.input + c.outputTokens * p.output);
  }
  const first = calls[0]!;
  const sameModel = calls.every((c) => c.provider === first.provider && c.model === first.model);
  return {
    provider: first.provider,
    ...(sameModel && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,127}$/.test(first.model) ? { model: first.model } : {}),
    priced,
    calls: calls.length,
    inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0),
    outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
    costMicros: priced ? costMicros : 0,
    latencyMs: calls.reduce((n, c) => n + c.latencyMs, 0),
    bytesSent: calls.reduce((n, c) => n + c.bytesSent, 0),
  };
}

export interface PlacementDecision {
  readonly scope: string;
  readonly subject: string;
  readonly tier: Tier;
  readonly decided: boolean;
  readonly answer?: string;
  readonly knowledge?: readonly string[];
  readonly model?: ModelUse;
  readonly fingerprint?: string;
  readonly subjectBytes?: number;
  readonly at: string;
}

export function placementRecord(p: PlacementDecision): DecisionRecord {
  return {
    type: 'decision',
    id: newId('dec'),
    at: p.at,
    kind: PLACEMENT,
    scope: p.scope,
    subject: p.subject,
    tier: p.tier,
    decided: p.decided,
    ...(p.answer !== undefined ? { answer: p.answer } : {}),
    ...(p.knowledge !== undefined && p.knowledge.length > 0 ? { knowledge: p.knowledge } : {}),
    ...(p.model !== undefined ? { model: p.model } : {}),
    ...(p.fingerprint !== undefined ? { fingerprint: p.fingerprint } : {}),
    ...(p.subjectBytes !== undefined ? { subjectBytes: p.subjectBytes } : {}),
  };
}

/** The latest placement decision for each document of a workflow. */
export function latestPlacements(records: readonly LedgerRecord[], scope: string): Map<string, ReturnType<typeof settle>[number]> {
  const out = new Map<string, ReturnType<typeof settle>[number]>();
  for (const s of settle(records)) if (s.decision.kind === PLACEMENT && s.decision.scope === scope) out.set(s.decision.subject, s);
  return out;
}

/**
 * What a person's answer about a document settles: the decision that asked them (confirmed when they took XO's first proposal as it
 * was, corrected otherwise), and, when a document had been placed by knowledge and was reopened, that knowledge's decision too.
 * Without an open decision (a document from before the ledger), a person's own decision is recorded and confirmed.
 */
export function answerRecords(
  records: readonly LedgerRecord[],
  i: {
    readonly scope: string;
    readonly subject: string;
    readonly answer: string;
    /** The person changed XO's proposed columns. */
    readonly changedColumns: boolean;
    readonly compiled?: string;
    readonly fingerprint?: string;
    readonly at: string;
  },
): LedgerRecord[] {
  const out: LedgerRecord[] = [];
  const latest = latestPlacements(records, i.scope).get(i.subject);
  const verdict = (d: DecisionRecord): LedgerRecord => ({
    type: 'outcome',
    id: newId('out'),
    at: i.at,
    decision: d.id,
    ...(d.answer === i.answer && !i.changedColumns
      ? { outcome: 'confirmed' as const }
      : { outcome: 'corrected' as const, answer: i.answer }),
    ...(i.compiled !== undefined ? { compiled: i.compiled } : {}),
  });
  // a document knowledge placed and a person reopened: the knowledge's decision is judged by what the person now says
  const all = settle(records).filter(
    (s) => s.decision.kind === PLACEMENT && s.decision.scope === i.scope && s.decision.subject === i.subject,
  );
  const byKnowledge = [...all].reverse().find((s) => s.decision.tier === 'knowledge' && s.outcome === undefined);
  if (byKnowledge !== undefined && byKnowledge.decision.id !== latest?.decision.id) out.push(verdict(byKnowledge.decision));
  if (latest !== undefined && latest.outcome === undefined && !latest.decision.decided) {
    out.push(verdict(latest.decision));
    return out;
  }
  const own = placementRecord({
    scope: i.scope,
    subject: i.subject,
    tier: 'person',
    decided: true,
    answer: i.answer,
    ...(i.fingerprint !== undefined ? { fingerprint: i.fingerprint } : {}),
    at: i.at,
  });
  out.push(own, {
    type: 'outcome',
    id: newId('out'),
    at: i.at,
    decision: own.id,
    outcome: 'confirmed',
    ...(i.compiled !== undefined ? { compiled: i.compiled } : {}),
  });
  return out;
}

/** The past placements of a workflow as cases for replay. */
export function placementCases(records: readonly LedgerRecord[], scope: string): Case[] {
  return casesOf(
    records.filter((r) => r.type === 'outcome' || r.scope === scope),
    PLACEMENT,
  );
}

export { replay, type Replay };

/** The counterfactual for the value report: the instance's prices for the model XO used most, else `XO_VALUE_COMPARE_MODEL`. */
export function counterfactualFor(env: Readonly<Record<string, string | undefined>>, records: readonly LedgerRecord[]): Counterfactual {
  const prices = pricesFrom(env);
  const tokensPerByte = Number(env['XO_VALUE_TOKENS_PER_BYTE'] ?? '0.25');
  const base: Counterfactual = {
    tokensPerByte: Number.isFinite(tokensPerByte) && tokensPerByte > 0 && tokensPerByte < 10 ? tokensPerByte : 0.25,
    outputTokensPerDecision: 500,
  };
  if (prices === undefined) return base;
  const used = new Map<string, number>();
  for (const r of records)
    if (r.type === 'decision' && r.model?.model !== undefined)
      used.set(`${r.model.provider}:${r.model.model}`, (used.get(`${r.model.provider}:${r.model.model}`) ?? 0) + r.model.calls);
  const named = env['XO_VALUE_COMPARE_MODEL'];
  const pick = [...used.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? named;
  if (pick === undefined) return base;
  const [provider = '', model = ''] = pick.split(':');
  const p = prices.table[provider]?.[model];
  if (p === undefined) return base;
  return {
    ...base,
    pricePerMillionInput: Math.round(p.input * 1_000_000),
    pricePerMillionOutput: Math.round(p.output * 1_000_000),
    currency: prices.currency,
  };
}

export interface WorkflowValue extends ValueReport {
  /** Approved knowledge a person has corrected since: proposed for review, never retired silently. */
  readonly toReview: readonly string[];
  /** Ledger lines that could not be read (a torn write); counted, never guessed at. */
  readonly unreadableRecords: number;
}

export async function valueReport(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  opts: { readonly scope?: string; readonly from?: string; readonly to?: string; readonly bucket?: 'month' | 'week' } = {},
): Promise<WorkflowValue> {
  const { records: all, skipped } = await decisionLedger(w, dataConfig).read();
  // ADR 0100: judgments answered in batches have their own report; here one decision is compared with one model call
  const records = all.filter((r) => r.type === 'outcome' || r.kind !== 'judgment');
  const scoped = opts.scope === undefined ? records : records.filter((r) => r.type === 'outcome' || r.scope === opts.scope);
  const report = valueOf(scoped, {
    ...(opts.from !== undefined ? { from: opts.from } : {}),
    ...(opts.to !== undefined ? { to: opts.to } : {}),
    ...(opts.bucket !== undefined ? { bucket: opts.bucket } : {}),
    counterfactual: counterfactualFor(env, scoped),
  });
  return { ...report, toReview: toReview(report.knowledge).map((k) => k.knowledge), unreadableRecords: skipped };
}
