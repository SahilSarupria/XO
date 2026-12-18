/**
 * Workflow construction, third family (ADR 0082): an approval workflow built from what the workspace's approved knowledge (or the
 * goal) says about who approves what, applied to a dataset of requests in the workspace's own documents.
 *
 * Who approves what is never inferred from data or invented: it comes only from sentences a person approved as knowledge, or wrote
 * in the goal ("anything over 10,000 needs approval from the finance manager"; "up to 500 needs no approval"). With no such
 * sentence XO asks. An amount no rule covers is a question for a person, never an automatic approval: only a rule that says so
 * ("needs no approval") lets an amount through without a person.
 */
import { groupDatasets, type ConstructionDoc, type Dataset } from './construct.js';
import type { ColumnProfile } from './profile.js';
import { toMinor } from './reconcile.js';
import { wordSimilarity, wordsOf } from './text.js';

export interface ApprovalRule {
  /** Applies to amounts strictly above this. */
  readonly above?: number;
  /** Applies to amounts up to and including this. */
  readonly upTo?: number;
  /** Who approves, in the sentence's words; absent when the rule says no approval is needed. */
  readonly approver?: string;
  readonly evidence: string;
}

export interface ApprovalPlan {
  readonly requests: Dataset;
  /** Header keys. */
  readonly key: string;
  readonly amount: string;
  readonly requester?: string;
  /** K9: the column naming each request's team, when the requests have one (the directory finds that team's lead). */
  readonly team?: string;
  readonly rules: readonly ApprovalRule[];
  /** How the requests in the documents fall under the rules today. */
  readonly bands: readonly { readonly rule: ApprovalRule; readonly rows: number }[];
  /** Requests no rule covers: each is a question for a person. */
  readonly uncovered: number;
  readonly evidence: readonly string[];
  readonly warnings: readonly string[];
}

export type ApprovalOutcome =
  | { readonly outcome: 'composed'; readonly datasets: readonly Dataset[]; readonly plan: ApprovalPlan }
  | { readonly outcome: 'gap' | 'needs_clarification'; readonly datasets: readonly Dataset[]; readonly why: string; readonly next: string };

export const asksForApproval = (goal: string): boolean => /\b(?:approv\w*|sign[- ]?offs?|sign\s+off|authori[sz]\w*)\b/i.test(goal);

const NUM = String.raw`(?:[₹$€£]|rs\.?\s*|inr\s*|usd\s*|eur\s*|gbp\s*)?(\d[\d,]*(?:\.\d+)?)\s*(k|m|lakhs?|crores?)?\b`;
const OVER = String.raw`(?:over|above|more\s+than|exceeding|greater\s+than|in\s+excess\s+of)`;
const UPTO = String.raw`(?:up\s+to|under|below|less\s+than|not\s+exceeding|at\s+most|within)`;
const APPROVE = String.raw`(?:approv\w*|sign[- ]?off|signs?\s+off|authori[sz]\w*)`;
const WHO = String.raw`(?:by|from)\s+(?:the\s+|our\s+|a\s+|an\s+)?([a-z][a-z0-9 .'&-]{1,60}?)\s*(?:before\b|first\b|[.,;:!]|$)`;

const amountOf = (n: string, unit: string | undefined): number => {
  const v = Number(n.replace(/,/g, ''));
  const u = (unit ?? '').toLowerCase();
  return v * (u === 'k' ? 1e3 : u === 'm' ? 1e6 : u.startsWith('lakh') ? 1e5 : u.startsWith('crore') ? 1e7 : 1);
};

/** The approval rules a sentence states, or none. */
export function approvalRulesIn(text: string, evidence: string): ApprovalRule[] {
  const out: ApprovalRule[] = [];
  for (const raw of text.split(/(?<=[.!?;])\s+|\n+/)) {
    const s = raw.trim();
    if (s === '') continue;
    let m: RegExpExecArray | null;
    // "up to 500 needs no approval"
    if (
      (m = new RegExp(`${UPTO}\\s+${NUM}.*?\\b(?:needs?\\s+no|no|without|do(?:es)?\\s+not\\s+need|don'?t\\s+need)\\s+${APPROVE}`, 'i').exec(
        s,
      ))
    ) {
      out.push({ upTo: amountOf(m[1]!, m[2]), evidence });
      continue;
    }
    if ((m = new RegExp(`${UPTO}\\s+${NUM}.*?\\b(?:auto(?:matically)?[- ]?${APPROVE})`, 'i').exec(s))) {
      out.push({ upTo: amountOf(m[1]!, m[2]), evidence });
      continue;
    }
    // "anything over 10,000 needs approval from the finance manager"
    if ((m = new RegExp(`${OVER}\\s+${NUM}.*?\\b${APPROVE}\\b.*?\\b${WHO}`, 'i').exec(s))) {
      out.push({ above: amountOf(m[1]!, m[2]), approver: m[3]!.trim(), evidence });
      continue;
    }
    // "up to 10,000 can be approved by the team lead"
    if ((m = new RegExp(`${UPTO}\\s+${NUM}.*?\\b${APPROVE}\\b.*?\\b${WHO}`, 'i').exec(s))) {
      out.push({ upTo: amountOf(m[1]!, m[2]), approver: m[3]!.trim(), evidence });
      continue;
    }
    // "the director approves anything over 50,000"
    if (
      (m = new RegExp(
        `^(?:the\\s+|our\\s+)?([a-z][a-z0-9 .'&-]{1,60}?)\\s+(?:approves?|signs?\\s+off|authori[sz]es?)\\b.*?${OVER}\\s+${NUM}`,
        'i',
      ).exec(s))
    ) {
      out.push({ above: amountOf(m[2]!, m[3]), approver: m[1]!.trim(), evidence });
      continue;
    }
    if (
      (m = new RegExp(
        `^(?:the\\s+|our\\s+)?([a-z][a-z0-9 .'&-]{1,60}?)\\s+(?:approves?|signs?\\s+off|authori[sz]es?)\\b.*?${UPTO}\\s+${NUM}`,
        'i',
      ).exec(s))
    ) {
      out.push({ upTo: amountOf(m[2]!, m[3]), approver: m[1]!.trim(), evidence });
      continue;
    }
    // "every request needs approval from the owner" (no amount: all of them)
    if ((m = new RegExp(`\\b(?:all|every|each|any)\\b.*?\\b${APPROVE}\\b.*?\\b${WHO}`, 'i').exec(s)) && !/\d/.test(s))
      out.push({ approver: m[1]!.trim(), evidence });
  }
  return out;
}

const covers = (r: ApprovalRule, a: number): boolean => (r.above === undefined || a > r.above) && (r.upTo === undefined || a <= r.upTo);

/** The rule that decides an amount: of those that cover it, the one with the highest floor (the most senior); undefined if none. */
export function ruleFor(rules: readonly ApprovalRule[], amount: number): ApprovalRule | undefined {
  return rules.filter((r) => covers(r, amount)).sort((a, b) => (b.above ?? -Infinity) - (a.above ?? -Infinity))[0];
}

const keyLike = (c: ColumnProfile): boolean =>
  c.dominant === 'identifier' || ((c.dominant === 'integer' || c.dominant === 'code') && c.distinct >= 0.9);
const amountLike = (c: ColumnProfile): boolean => c.dominant === 'decimal' || c.dominant === 'integer';
const AMOUNT_WORDS = /\b(?:amount|value|total|cost|price|sum|spend|net|gross)\b/i;
const REQUESTER_WORDS = /\b(?:request\w*|raised|submitted|by|owner|employee|name|from|who)\b/i;
const TEAM_WORDS = /\b(?:team|department|dept|division|unit|group|function|squad|practice)\b/i;

export const amountNumber = (v: string): number | undefined => {
  const n = v.replace(/[^0-9.\-]/g, '');
  if (n === '' || n === '-' || n === '.') return undefined;
  const minor = toMinor(n);
  return minor === undefined ? undefined : minor / 100;
};

/**
 * An approval plan: the dataset of requests, its identifier and amount, the rules (from knowledge and the goal) and how today's
 * requests fall under them, with what a person must check.
 */
export function constructApproval(docs: readonly ConstructionDoc[], rules: readonly ApprovalRule[], goal = ''): ApprovalOutcome {
  const datasets = groupDatasets(docs);
  const candidates = datasets.filter((d) => d.profile.columns.some(keyLike) && d.profile.columns.some(amountLike));
  if (candidates.length === 0)
    return {
      outcome: 'gap',
      datasets,
      why: 'XO found no table of requests: one with an identifier and an amount on each row',
      next: 'Supply the requests to approve: one row each, with its identifier and its amount.',
    };
  if (rules.length === 0)
    return {
      outcome: 'needs_clarification',
      datasets,
      why: 'nothing XO knows says who approves what',
      next: 'Say it in the goal or approve it as knowledge, for example “anything over 10,000 needs approval from the finance manager; up to 10,000 needs no approval”.',
    };
  const gw = wordsOf(goal);
  const ranked = candidates
    .map((d) => ({ d, s: Math.max(...[d.label, ...d.documents.map((x) => x.filename)].map((n) => wordSimilarity(gw, wordsOf(n)))) }))
    .sort((a, b) => b.s - a.s || b.d.documents.reduce((n, x) => n + x.records, 0) - a.d.documents.reduce((n, x) => n + x.records, 0));
  const requests = ranked[0]!.d;
  const key = requests.profile.columns.find(keyLike)!;
  const amounts = requests.profile.columns.filter(amountLike).filter((c) => c.key !== key.key);
  const amount = amounts.find((c) => AMOUNT_WORDS.test(c.header)) ?? amounts[0];
  if (amount === undefined)
    return {
      outcome: 'gap',
      datasets,
      why: `${requests.label} has no amount column besides its identifier`,
      next: 'Supply the requests with an amount on each row.',
    };
  const team = requests.profile.columns.find(
    (c) => c.key !== key.key && c.key !== amount.key && (c.dominant === 'text' || c.dominant === 'code') && TEAM_WORDS.test(c.header),
  );
  const requester = requests.profile.columns.find(
    (c) =>
      c.key !== key.key &&
      c.key !== amount.key &&
      c.key !== team?.key &&
      (c.dominant === 'text' || c.dominant === 'code') &&
      REQUESTER_WORDS.test(c.header),
  );
  const values = (requests.values[amount.key] ?? []).map((v) => amountNumber(v.value));
  const sorted = [...rules].sort((a, b) => (a.above ?? -Infinity) - (b.above ?? -Infinity) || (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  const bands = sorted.map((rule) => ({ rule, rows: values.filter((a) => a !== undefined && ruleFor(sorted, a) === rule).length }));
  const uncovered = values.filter((a) => a === undefined || ruleFor(sorted, a) === undefined).length;
  const warnings: string[] = [];
  if (uncovered > 0)
    warnings.push(
      `${uncovered} of ${values.length} requests in ${requests.label} fall under no rule (or have no amount): each is a question for a person, never approved automatically`,
    );
  // two rules with the same floor and different approvers: which one decides is not stated
  for (const [i, a] of sorted.entries())
    for (const b of sorted.slice(i + 1))
      if ((a.above ?? -1) === (b.above ?? -1) && (a.upTo ?? -1) === (b.upTo ?? -1) && (a.approver ?? '') !== (b.approver ?? ''))
        warnings.push(
          `two rules cover the same amounts with different approvers (${a.approver ?? 'no approval'}; ${b.approver ?? 'no approval'}): the first stated decides; check which is right`,
        );
  if (ranked.length > 1 && ranked[0]!.s === 0)
    warnings.push(
      `${candidates.length} tables list amounts; XO took ${requests.label} as the requests because it is the largest: check it is the right one`,
    );
  const fmt = (r: ApprovalRule) =>
    `${r.above !== undefined ? `over ${r.above}` : ''}${r.above !== undefined && r.upTo !== undefined ? ' and ' : ''}${r.upTo !== undefined ? `up to ${r.upTo}` : ''}${r.above === undefined && r.upTo === undefined ? 'any amount' : ''}: ${r.approver !== undefined ? `approved by ${r.approver}` : 'no approval needed'}`;
  return {
    outcome: 'composed',
    datasets,
    plan: {
      requests,
      key: key.key,
      amount: amount.key,
      ...(requester !== undefined ? { requester: requester.key } : {}),
      ...(team !== undefined ? { team: team.key } : {}),
      rules: sorted,
      bands,
      uncovered,
      evidence: [
        `${requests.label} lists the requests: “${key.header}” identifies each and “${amount.header}” is its amount`,
        ...sorted.map((r) => `${fmt(r)} (${r.evidence})`),
        ...bands.map((b) => `${b.rows} of today's requests fall under “${fmt(b.rule)}”`),
      ],
      warnings,
    },
  };
}
