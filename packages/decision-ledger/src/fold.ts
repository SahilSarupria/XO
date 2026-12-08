import type { DecisionRecord, LedgerRecord, OutcomeRecord, Tier } from './types.js';

/** A decision with how it turned out, if a person has said. */
export interface Settled {
  readonly decision: DecisionRecord;
  readonly outcome?: OutcomeRecord;
  /** What the decision finally is: the correction's answer, else the decision's own. Absent while a person has not answered. */
  readonly final?: string;
  /** A later decision of the same kind about the same subject replaced this one (for example knowledge placed a document a person
   *  was still being asked about). Its cost still counts; it is no longer a decision that stands or waits. */
  readonly superseded: boolean;
}

/** Decisions with their latest outcome, in order. An outcome for a decision the ledger never saw is ignored. */
export function settle(records: readonly LedgerRecord[]): Settled[] {
  const decisions: DecisionRecord[] = [];
  const outcomes = new Map<string, OutcomeRecord>();
  for (const r of records) {
    if (r.type === 'decision') decisions.push(r);
    else outcomes.set(r.decision, r);
  }
  const latest = new Map<string, string>();
  for (const d of decisions) latest.set(`${d.kind}\u0000${d.subject}`, d.id);
  return decisions.map((d) => {
    const o = outcomes.get(d.id);
    const final = o?.outcome === 'corrected' ? o.answer : (d.answer ?? o?.answer);
    const superseded = latest.get(`${d.kind}\u0000${d.subject}`) !== d.id;
    return { decision: d, superseded, ...(o !== undefined ? { outcome: o } : {}), ...(final !== undefined ? { final } : {}) };
  });
}

/** One past case of a kind of decision, for replay: its structure's digest and the answer that stands for it. */
export interface Case {
  readonly subject: string;
  readonly fingerprint: string;
  readonly answer: string;
  /** A person stood behind this answer (confirmed it, corrected to it, or decided it themselves). */
  readonly confirmed: boolean;
  readonly tier: Tier;
}

/** The latest case for each subject of `kind` that has a fingerprint and a standing answer. */
export function casesOf(records: readonly LedgerRecord[], kind: string): Case[] {
  const latest = new Map<string, Case>();
  for (const s of settle(records)) {
    const d = s.decision;
    // an open question is not an answer: only decided decisions and answered ones stand
    if (d.kind !== kind || d.fingerprint === undefined || s.final === undefined || s.superseded || (!d.decided && s.outcome === undefined))
      continue;
    const confirmed = s.outcome !== undefined || (d.tier === 'person' && d.decided);
    latest.set(d.subject, { subject: d.subject, fingerprint: d.fingerprint, answer: s.final, confirmed, tier: d.tier });
  }
  return [...latest.values()];
}
