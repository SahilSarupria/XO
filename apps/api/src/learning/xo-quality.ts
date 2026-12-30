/**
 * X11 — how each installed XO does in production, from the decision ledger:
 *
 *   - every row an XO decides or judges in a run is a decision (`xo_decision`, scoped to the XO, about `<runId>.<row>`), decided or
 *     not (an abstention: a fact missing, withheld by a rule, not sure);
 *   - a person who approves the run agrees with what it carried; a person who overrides a row's decision corrects it;
 *   - per XO, over the last 30 days and the 30 before: decisions, agreement, overrides and abstentions, and an alert when
 *     agreement drops by 10 points or more (with at least 20 decisions people acted on in each window).
 *
 * The ledger takes ids, kinds and digests only: an XO's outputs are kept as a digest, never as values.
 */
import { createHash } from 'node:crypto';
import { settle, type DecisionRecord, type LedgerRecord, type OutcomeRecord } from '@xo/decision-ledger';
import { decisionLedger } from './decisions.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const XO_DECISION = 'xo_decision';
const safe = (s: string) => s.replace(/[^A-Za-z0-9_.:@-]/g, '.').slice(0, 100);
export const scopeOf = (packageName: string) => `xo:${safe(packageName)}`;
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24);

/** The decisions of one XO step over a run's rows, as ledger records. */
export function xoDecisionRecords(
  packageName: string,
  runId: string,
  useId: string,
  rows: readonly { readonly outputs: Readonly<Record<string, string>>; readonly decided: boolean }[],
  tier: 'rule' | 'model',
  at: string,
  /** The run's row number of the first of `rows` (a run decided in batches). */
  offset = 0,
): DecisionRecord[] {
  return rows.map((r, j) => {
    const k = offset + j;
    return {
      // a model-run judgment: one governed call per row judged; its price is accounted where the call is made, not here
      ...(tier === 'model'
        ? {
            model: {
              provider: 'governed',
              priced: false,
              calls: r.decided ? 1 : 0,
              inputTokens: 0,
              outputTokens: 0,
              costMicros: 0,
              latencyMs: 0,
              bytesSent: 0,
            },
          }
        : {}),
      type: 'decision',
      id: safe(`xd.${runId}.${useId}.${k}`),
      at,
      kind: XO_DECISION,
      scope: scopeOf(packageName),
      subject: safe(`${runId}.${k}`),
      tier,
      answer: digest(r.outputs),
      decided: r.decided,
    };
  });
}

/** A person approved the run: what its XO decisions said is agreed with (each once; one already overridden stays overridden). */
export async function agreeWithRun(w: WorkspaceRecord, dc: WorkspaceDataConfig, runId: string, at: string): Promise<number> {
  const l = decisionLedger(w, dc);
  const { records } = await l.read();
  const prefix = safe(`${runId}.`);
  const settled = settle(records).filter(
    (s) => s.decision.kind === XO_DECISION && s.decision.subject.startsWith(prefix) && s.decision.decided,
  );
  const out: OutcomeRecord[] = settled
    .filter((s) => s.outcome === undefined)
    .map((s) => ({ type: 'outcome', id: safe(`xo.${s.decision.id}.ok`), at, decision: s.decision.id, outcome: 'confirmed' }));
  if (out.length > 0) await l.append(out);
  return out.length;
}

/**
 * X9: a person confirming a judgment the model drafted changed some of its answers: those drafts are corrected (the rest are
 * agreed with when the confirmation is recorded). `rows` are the run's row numbers the person changed, for one step.
 */
export async function correctDrafts(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  runId: string,
  useId: string,
  rows: readonly number[],
  at: string,
): Promise<number> {
  if (rows.length === 0) return 0;
  const l = decisionLedger(w, dc);
  const { records } = await l.read();
  const ids = new Set(rows.map((k) => safe(`xd.${runId}.${useId}.${k}`)));
  const out: OutcomeRecord[] = settle(records)
    .filter((s) => ids.has(s.decision.id) && s.outcome === undefined)
    .map((s) => ({
      type: 'outcome',
      id: safe(`xo.${s.decision.id}.changed`),
      at,
      decision: s.decision.id,
      outcome: 'corrected',
      answer: 'changed',
    }));
  if (out.length > 0) await l.append(out);
  return out.length;
}

/** A person overrode an XO's decision on one row of a run. Returns how many decisions it corrected. */
export async function overrideRow(w: WorkspaceRecord, dc: WorkspaceDataConfig, runId: string, row: number, at: string): Promise<number> {
  const l = decisionLedger(w, dc);
  const { records } = await l.read();
  const subject = safe(`${runId}.${row}`);
  const settled = settle(records).filter((s) => s.decision.kind === XO_DECISION && s.decision.subject === subject);
  const out: OutcomeRecord[] = settled
    .filter((s) => s.outcome?.outcome !== 'corrected')
    .map((s) => ({
      type: 'outcome',
      id: safe(`xo.${s.decision.id}.override.${Date.parse(at)}`),
      at,
      decision: s.decision.id,
      outcome: 'corrected',
      answer: 'overridden',
    }));
  if (out.length > 0) await l.append(out);
  return out.length;
}

export interface Window {
  readonly decisions: number;
  readonly abstained: number;
  readonly agreed: number;
  readonly overridden: number;
  /** Of the decisions people acted on, the share agreed (0 to 1); absent with none acted on. */
  readonly agreementRate?: number;
  readonly overrideRate?: number;
  readonly abstentionRate?: number;
}

export interface XoQuality {
  readonly xo: string;
  readonly last: Window;
  readonly before: Window;
  /** Agreement fell by at least 10 points (each window with at least 20 decisions acted on). */
  readonly dropped: boolean;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

export function xoQuality(records: readonly LedgerRecord[], now: Date, days = 30): XoQuality[] {
  const span = days * 86_400_000;
  const cut1 = new Date(now.getTime() - span).toISOString();
  const cut2 = new Date(now.getTime() - 2 * span).toISOString();
  const by = new Map<
    string,
    { last: { d: number; a: number; ok: number; no: number }; before: { d: number; a: number; ok: number; no: number } }
  >();
  for (const s of settle(records)) {
    const d = s.decision;
    if (d.kind !== XO_DECISION || d.at < cut2 || d.at > now.toISOString()) continue;
    const e = by.get(d.scope) ?? { last: { d: 0, a: 0, ok: 0, no: 0 }, before: { d: 0, a: 0, ok: 0, no: 0 } };
    const w = d.at >= cut1 ? e.last : e.before;
    w.d++;
    if (!d.decided) w.a++;
    else if (s.outcome?.outcome === 'confirmed') w.ok++;
    else if (s.outcome?.outcome === 'corrected') w.no++;
    by.set(d.scope, e);
  }
  const win = (x: { d: number; a: number; ok: number; no: number }): Window => {
    const acted = x.ok + x.no;
    return {
      decisions: x.d,
      abstained: x.a,
      agreed: x.ok,
      overridden: x.no,
      ...(acted > 0 ? { agreementRate: round(x.ok / acted), overrideRate: round(x.no / acted) } : {}),
      ...(x.d > 0 ? { abstentionRate: round(x.a / x.d) } : {}),
    };
  };
  return [...by.entries()]
    .map(([xo, e]) => {
      const last = win(e.last);
      const before = win(e.before);
      const dropped =
        e.last.ok + e.last.no >= 20 &&
        e.before.ok + e.before.no >= 20 &&
        (before.agreementRate ?? 0) - (last.agreementRate ?? 0) >= 0.1 - 1e-9;
      return { xo, last, before, dropped };
    })
    .sort((a, b) => a.xo.localeCompare(b.xo));
}

export type { DecisionRecord };

/**
 * The daily check: every XO whose agreement dropped by 10 points raises an alert (an escalation, so the people who asked to
 * hear of escalations are told), at most once a week per XO. Returns the XOs it alerted on.
 */
export async function checkXoQuality(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  now: Date,
  record: (q: XoQuality) => Promise<void>,
): Promise<string[]> {
  const { readFile, writeFile, mkdir } = await import('node:fs/promises');
  const { join, dirname } = await import('node:path');
  const statePath = join(dc.dataRootDir, w.workspaceId, 'learning', 'xo-quality-alerts.json');
  const state: Record<string, string> = await readFile(statePath, 'utf8')
    .then((t) => JSON.parse(t) as Record<string, string>)
    .catch(() => ({}));
  const { records } = await decisionLedger(w, dc).read();
  const alerted: string[] = [];
  for (const q of xoQuality(records, now)) {
    if (!q.dropped) continue;
    const last = state[q.xo];
    if (last !== undefined && now.getTime() - Date.parse(last) < 7 * 86_400_000) continue;
    await record(q);
    state[q.xo] = now.toISOString();
    alerted.push(q.xo);
  }
  if (alerted.length > 0) {
    await mkdir(dirname(statePath), { recursive: true });
    await writeFile(statePath, JSON.stringify(state));
  }
  return alerted;
}

/** The audit entry an alert writes: names and rates only. */
export function qualityDropDetail(q: XoQuality): Record<string, string | number> {
  return {
    xo: q.xo,
    agreementBefore: q.before.agreementRate ?? 0,
    agreementNow: q.last.agreementRate ?? 0,
    acted: q.last.agreed + q.last.overridden,
  };
}

/**
 * V4: an application's decisions, asked with its own key, are recorded as the XO's decisions; each gets an id the application
 * reports the outcome against (`POST /apps/v1/outcomes`). Returns the ids, in the order of the results.
 */
export async function recordAppDecisions(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  applicationId: string,
  results: readonly {
    readonly package: string;
    readonly decided: boolean;
    readonly withheld?: string;
    readonly answer: Readonly<Record<string, string>>;
  }[],
  at: string,
): Promise<string[]> {
  const { randomBytes } = await import('node:crypto');
  const ask = randomBytes(8).toString('hex');
  const records: DecisionRecord[] = results.map((r, k) => ({
    type: 'decision',
    id: safe(`xa.${applicationId}.${ask}.${k}`),
    at,
    kind: XO_DECISION,
    scope: scopeOf(r.package),
    subject: safe(`app.${applicationId}.${ask}.${k}`),
    tier: 'rule',
    answer: digest(r.answer),
    decided: r.decided && r.withheld === undefined,
  }));
  await decisionLedger(w, dc).append(records);
  return records.map((r) => r.id);
}

export type AppOutcome = { readonly decisionId: string; readonly outcome: 'confirmed' | 'corrected' };

/**
 * V4: outcomes an application reports for decisions it asked for. A decision another application asked for, or one unknown, is
 * refused by id; the latest outcome stands (a decision confirmed then corrected counts as corrected).
 */
export async function recordAppOutcomes(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  applicationId: string,
  outcomes: readonly AppOutcome[],
  at: string,
): Promise<{ recorded: number; unknown: string[] }> {
  const l = decisionLedger(w, dc);
  const { records } = await l.read();
  const prefix = safe(`xa.${applicationId}.`);
  const mine = new Set(records.filter((r) => r.type === 'decision' && r.kind === XO_DECISION && r.id.startsWith(prefix)).map((r) => r.id));
  const unknown: string[] = [];
  const out: OutcomeRecord[] = [];
  const stamp = Date.parse(at);
  for (const o of outcomes) {
    if (!mine.has(o.decisionId)) {
      unknown.push(o.decisionId);
      continue;
    }
    out.push({
      type: 'outcome',
      id: safe(`xo.${o.decisionId}.${o.outcome}.${stamp}`),
      at,
      decision: o.decisionId,
      outcome: o.outcome,
      ...(o.outcome === 'corrected' ? { answer: 'application' } : {}),
    });
  }
  if (out.length > 0) await l.append(out);
  return { recorded: out.length, unknown };
}
