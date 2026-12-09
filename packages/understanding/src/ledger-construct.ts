/**
 * Workflow construction, second family (ADR 0081): a ledger of what is owed and what was received, with due dates and chasers,
 * built from the workspace's own documents when no pack describes the work.
 *
 * It starts from the same evidence as a comparison (ADR 0080): two datasets that share identifiers. The dataset that holds the
 * other's identifiers lists what is owed (the expected items); the one that refers to them, with a date on each row, lists what was
 * received. On top of that it reads, from the data only:
 *   - the due date: a date column named as one, or the later of two dates on every row, or a stated payment term ("30 days")
 *     counted from a date column, where the goal or approved knowledge states it;
 *   - whose each item is: a column whose values the receipts or a contact table use too, or that is named as a party;
 *   - who to write to: an address column beside the party, in the owed items or in a table of the same parties.
 * What it cannot settle is a warning a person must acknowledge, never a guess: no due date (nothing is ever called overdue), no
 * party (nothing can be chased by party), parties with no address (their cases ask a person), dates that read either way, amounts
 * chosen by name only, and a direction the data does not decide.
 */
import { createHash } from 'node:crypto';
import { constructComparison, type ComparisonPlan, type ConstructionDoc, type ConstructionHint, type Dataset } from './construct.js';
import { keyOf } from './relate.js';
import type { ColumnProfile } from './profile.js';

export type DateOrder = 'DMY' | 'MDY' | 'YMD';

/** A payment term a goal or approved knowledge states: items fall due this many days after a date. */
export interface PaymentTerms {
  readonly days: number;
  readonly evidence: string;
}

export type DueRule =
  | { readonly column: string; readonly how: 'named' | 'later' }
  | { readonly from: string; readonly days: number; readonly evidence: string };

export interface LedgerPlan {
  /** What is owed: one row per item. */
  readonly expected: Dataset;
  /** What was received: one row per receipt, each referring to an owed item. */
  readonly received: Dataset;
  /** Header keys. */
  readonly key: { readonly expected: string; readonly received: string };
  readonly amount: { readonly expected: string; readonly received: string; readonly verified: boolean };
  /** The expected column that says whose each item is. */
  readonly party?: string;
  /** The received column that names the same parties. */
  readonly receivedParty?: string;
  readonly receivedDate: string;
  readonly due?: DueRule;
  readonly dateOrder: { readonly expected: DateOrder; readonly received: DateOrder };
  /** Addresses found in the documents for each party, with where they came from. */
  readonly contacts: readonly { readonly party: string; readonly addresses: readonly string[]; readonly from: string }[];
  readonly parties: readonly string[];
  readonly counts: ComparisonPlan['counts'];
  readonly score: number;
  readonly origins: ComparisonPlan['origins'];
  readonly evidence: readonly string[];
  readonly overruled: readonly string[];
  readonly warnings: readonly string[];
}

export type LedgerOutcome =
  | { readonly outcome: 'composed'; readonly datasets: readonly Dataset[]; readonly plans: readonly LedgerPlan[] }
  | { readonly outcome: 'gap' | 'needs_clarification'; readonly datasets: readonly Dataset[]; readonly why: string; readonly next: string };

/** Whether a goal asks to keep track of what is owed and follow it up (the work this constructor builds). */
export const asksToTrack = (goal: string): boolean =>
  /\b(?:owed?|owing|outstanding|overdue|unpaid|chase\w*|follow[- ]?ups?|remind\w*|dues?|falls?\s+due|still\s+to\s+pay)\b/i.test(goal) ||
  // "collect" only about money: "collect payments", "collect what customers owe", not "a collection of folders"
  /\bcollect(?:s|ed|ing)?\s+(?:the\s+)?(?:payments?|money|fees?|dues?|amounts?|receivables?|invoices?|what\b)/i.test(goal);

/** A payment term stated in words ("due 30 days after", "within 45 days", "net 30"), or nothing. */
export function termsIn(text: string, evidence: string): PaymentTerms | undefined {
  const m =
    /\b(?:due|terms?|within|payable|pay(?:ment)?\s+(?:in|within)|credit\s+period\s+of)\D{0,24}?(\d{1,3})\s*days?\b/i.exec(text) ??
    /\bnet\s*(\d{1,3})\b/i.exec(text);
  if (m === null) return undefined;
  const days = Number(m[1]);
  return days > 0 && days <= 365 ? { days, evidence } : undefined;
}

const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;
const MON: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** How a column's dates are written: settled when some value can only be read one way. */
export function dateOrderOf(values: readonly string[]): { readonly order: DateOrder; readonly settled: boolean } {
  let iso = 0;
  let named = 0;
  let dmy = 0;
  let mdy = 0;
  let numeric = 0;
  for (const v of values) {
    const s = v.trim();
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s)) iso++;
    else if (/[a-z]{3}/i.test(s)) named++;
    else {
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}$/.exec(s);
      if (m === null) continue;
      numeric++;
      if (Number(m[1]) > 12) dmy++;
      if (Number(m[2]) > 12) mdy++;
    }
  }
  if (numeric === 0) return { order: iso > 0 && named === 0 ? 'YMD' : 'DMY', settled: true };
  if (dmy > 0 && mdy === 0) return { order: 'DMY', settled: true };
  if (mdy > 0 && dmy === 0) return { order: 'MDY', settled: true };
  return { order: 'DMY', settled: false };
}

/** A date's day number, read in the given order, or undefined. */
export function dayNumber(v: string, order: DateOrder): number | undefined {
  const s = v.trim();
  let y: number;
  let mo: number;
  let d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m !== null) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s)) !== null) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    [d, mo] = order === 'MDY' ? [b, a] : [a, b];
    y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  } else if ((m = /^(\d{1,2})[ /.-]?([a-z]{3})[a-z]*[ /.,-]*(\d{2,4})$/i.exec(s)) !== null) {
    d = Number(m[1]);
    mo = MON[m[2]!.toLowerCase()] ?? 0;
    y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  } else return undefined;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  return Math.floor(Date.UTC(y, mo - 1, d) / 86_400_000);
}

const isDate = (c: ColumnProfile): boolean => c.dominant === 'date';
const isEmail = (d: Dataset, c: ColumnProfile): boolean => {
  const filled = (d.values[c.key] ?? []).map((v) => v.value.trim()).filter((v) => v !== '');
  return filled.length > 0 && filled.filter((v) => EMAIL.test(v)).length / filled.length >= 0.8;
};
const valuesOf = (d: Dataset, key: string): string[] => (d.values[key] ?? []).map((v) => v.value.trim());
const distinctKeys = (d: Dataset, key: string): Set<string> =>
  new Set(
    valuesOf(d, key)
      .filter((v) => v !== '')
      .map(keyOf),
  );
const share = (a: Set<string>, b: Set<string>): number => (a.size === 0 ? 0 : [...a].filter((x) => b.has(x)).length / a.size);

const DUE_WORDS = /\b(?:due|deadline|payable|expir\w*|pay\s*by|settle\s*by)\b/i;
const PAID_WORDS = /\b(?:paid|payment|value|receiv\w*|credit\w*|txn|transaction|settled|cleared)\b/i;
const PARTY_WORDS =
  /\b(?:party|parties|customer|client|account|vendor|supplier|company|payer|debtor|counterparty|member|tenant|buyer|name|from|to)\b/i;

/** The column that says when each owed item falls due, with its evidence, or nothing. */
function dueOf(d: Dataset, order: DateOrder, terms: PaymentTerms | undefined): { due?: DueRule; evidence: string[]; warnings: string[] } {
  const dates = d.profile.columns.filter(isDate);
  const named = dates.find((c) => DUE_WORDS.test(c.header));
  if (named !== undefined)
    return {
      due: { column: named.key, how: 'named' },
      evidence: [`“${named.header}” in ${d.label} is the due date (its header says so)`],
      warnings: [],
    };
  if (dates.length >= 2) {
    // the later of two dates on every row: the one items fall due on
    const days = dates.map((c) => valuesOf(d, c.key).map((v) => dayNumber(v, order)));
    for (const [i, c] of dates.entries()) {
      const others = dates.filter((_, j) => j !== i);
      const later = others.every((o) => {
        const j = dates.indexOf(o);
        let both = 0;
        let onOrAfter = 0;
        let after = 0;
        days[i]!.forEach((x, r) => {
          const y = days[j]![r];
          if (x === undefined || y === undefined) return;
          both++;
          if (x >= y) onOrAfter++;
          if (x > y) after++;
        });
        return both > 0 && onOrAfter / both >= 0.95 && after > 0;
      });
      if (later)
        return {
          due: { column: c.key, how: 'later' },
          evidence: [`“${c.header}” in ${d.label} is on or after its other dates on every row, so it is read as the due date`],
          warnings: [
            `“${c.header}” is taken as the due date only because it is the later date on every row: check that it is when items fall due`,
          ],
        };
    }
  }
  if (dates.length >= 1 && terms !== undefined) {
    const from = dates[0]!;
    return {
      due: { from: from.key, days: terms.days, evidence: terms.evidence },
      evidence: [`items fall due ${terms.days} days after “${from.header}”: ${terms.evidence}`],
      warnings:
        dates.length > 1
          ? [
              `the ${terms.days} days are counted from “${from.header}”, the first of ${d.label}'s ${dates.length} date columns: check that it is the right one`,
            ]
          : [],
    };
  }
  return {
    evidence: [],
    warnings: [
      dates.length === 0
        ? `${d.label} has no date, and no payment term was stated, so no item will ever be called overdue and nothing will be chased; state the term (for example “due 30 days after …”) in the goal or in approved knowledge`
        : `no column in ${d.label} is named as a due date and no payment term was stated, so no item will ever be called overdue and nothing will be chased; state the term (for example “due 30 days after ${dates[0]!.header}”) in the goal or in approved knowledge`,
    ],
  };
}

/** The expected column that says whose each item is, and the received column naming the same parties, with evidence. */
function partyOf(
  expected: Dataset,
  received: Dataset,
  key: string,
  others: readonly Dataset[],
): { party?: string; receivedParty?: string; evidence: string[] } {
  const candidates = expected.profile.columns.filter(
    (c) => c.key !== key && (c.dominant === 'text' || c.dominant === 'code') && c.distinct <= 0.6 && !isEmail(expected, c),
  );
  let best: { c: ColumnProfile; rc?: ColumnProfile; s: number; why: string } | undefined;
  for (const c of candidates) {
    const mine = distinctKeys(expected, c.key);
    if (mine.size === 0) continue;
    // the receipts name the same parties
    for (const rc of received.profile.columns.filter((x) => x.dominant === 'text' || x.dominant === 'code')) {
      const theirs = distinctKeys(received, rc.key);
      const s = share(theirs, mine);
      if (s >= 0.5 && (best === undefined || s + 1 > best.s))
        best = {
          c,
          rc,
          s: s + 1,
          why: `“${c.header}” in ${expected.label} and “${rc.header}” in ${received.label} name the same parties (${Math.round(s * 100)}% of ${received.label}'s)`,
        };
    }
    // a table of the same parties
    for (const o of others) {
      if (o.id === expected.id || o.id === received.id) continue;
      for (const oc of o.profile.columns.filter((x) => x.dominant === 'text' || x.dominant === 'code')) {
        const s = share(mine, distinctKeys(o, oc.key));
        if (s >= 0.5 && (best === undefined || s + 0.5 > best.s))
          best = { c, s: s + 0.5, why: `“${c.header}” in ${expected.label} names the parties ${o.label} lists (${Math.round(s * 100)}%)` };
      }
    }
    if (PARTY_WORDS.test(c.header) && (best === undefined || 0.4 > best.s))
      best = { c, s: 0.4, why: `“${c.header}” in ${expected.label} is named as whose each item is` };
  }
  if (best === undefined) return { evidence: [] };
  return { party: best.c.key, ...(best.rc !== undefined ? { receivedParty: best.rc.key } : {}), evidence: [best.why] };
}

/** Addresses for each party, from an address column beside the party in the owed items or in a table of the same parties. */
function contactsOf(expected: Dataset, party: string, others: readonly Dataset[]): LedgerPlan['contacts'] {
  const byParty = new Map<string, { party: string; addresses: Set<string>; from: string }>();
  const add = (p: string, a: string, from: string) => {
    if (p === '' || !EMAIL.test(a)) return;
    const k = keyOf(p);
    const e = byParty.get(k) ?? { party: p, addresses: new Set<string>(), from };
    e.addresses.add(a.toLowerCase());
    byParty.set(k, e);
  };
  const parties = distinctKeys(expected, party);
  const own = expected.profile.columns.find((c) => isEmail(expected, c));
  if (own !== undefined) {
    const ps = valuesOf(expected, party);
    valuesOf(expected, own.key).forEach((a, i) => add(ps[i] ?? '', a, `“${own.header}” in ${expected.label}`));
  }
  for (const o of others) {
    if (o.id === expected.id) continue;
    const mail = o.profile.columns.find((c) => isEmail(o, c));
    if (mail === undefined) continue;
    const name = o.profile.columns.find((c) => c.key !== mail.key && share(parties, distinctKeys(o, c.key)) >= 0.5);
    if (name === undefined) continue;
    const ns = valuesOf(o, name.key);
    // only parties the owed items name
    valuesOf(o, mail.key).forEach((a, i) => {
      if (parties.has(keyOf(ns[i] ?? ''))) {
        const p = valuesOf(expected, party).find((x) => keyOf(x) === keyOf(ns[i] ?? '')) ?? ns[i]!;
        add(p, a, `“${mail.header}” in ${o.label}`);
      }
    });
  }
  return [...byParty.values()].map((e) => ({ party: e.party, addresses: [...e.addresses].sort(), from: e.from }));
}

/**
 * Ledger plans for the workspace's documents, best first: which dataset is owed, which is received, the due date, the parties and
 * their addresses, each with its evidence, and what a person must check.
 */
export function constructLedger(
  docs: readonly ConstructionDoc[],
  hints: readonly ConstructionHint[] = [],
  terms?: PaymentTerms,
): LedgerOutcome {
  const c = constructComparison(docs, hints);
  if (c.outcome !== 'composed') return c;
  const plans: LedgerPlan[] = [];
  const skipped: string[] = [];
  for (const p of c.plans) {
    if (p.amount === undefined) continue;
    const expected = p.reference;
    const received = p.reported;
    const recDates = received.profile.columns.filter(isDate);
    if (recDates.length === 0) {
      skipped.push(`${received.label} has no date column, so its rows cannot be booked as receipts`);
      continue;
    }
    const receivedDate = recDates.find((x) => PAID_WORDS.test(x.header)) ?? recDates[0]!;
    const eo = dateOrderOf(expected.profile.columns.filter(isDate).flatMap((x) => valuesOf(expected, x.key)));
    const ro = dateOrderOf(valuesOf(received, receivedDate.key));
    const due = dueOf(expected, eo.order, terms);
    const others = c.datasets.filter((d) => d.id !== expected.id && d.id !== received.id);
    const party = partyOf(expected, received, p.key.reference, others);
    const contacts = party.party !== undefined ? contactsOf(expected, party.party, others) : [];
    const parties = party.party !== undefined ? [...new Set(valuesOf(expected, party.party).filter((v) => v !== ''))] : [];
    const header = (d: Dataset, k: string) => d.profile.columns.find((x) => x.key === k)?.header ?? k;
    const warnings: string[] = [];
    // the comparison's own points, in a ledger's words
    for (const w of p.warnings) {
      if (w.startsWith('the amount columns')) warnings.push(w);
      else if (w.startsWith('the data does not say which is the reference'))
        warnings.push(
          `the data does not say which side is owed and which is received: ${expected.label} and ${received.label} hold about the same share of each other's records; confirm that ${expected.label} lists what is owed`,
        );
    }
    warnings.push(...due.warnings);
    if (party.party === undefined)
      warnings.push(
        `no column in ${expected.label} says whose each item is, so every item is booked to one party, “${expected.label}”, and nothing can be chased by party`,
      );
    else if (due.due !== undefined) {
      const without = parties.filter((x) => !contacts.some((y) => keyOf(y.party) === keyOf(x)));
      if (without.length > 0)
        warnings.push(
          `${without.length} of ${parties.length} parties have no address in the documents (${without.slice(0, 3).join(', ')}${without.length > 3 ? ', …' : ''}): their overdue items open cases that ask a person to chase`,
        );
    }
    if (!eo.settled)
      warnings.push(`the dates in ${expected.label} could be read day-first or month-first; they are read day-first: check one`);
    if (!ro.settled && receivedDate !== undefined)
      warnings.push(`the dates in ${received.label} could be read day-first or month-first; they are read day-first: check one`);
    plans.push({
      expected,
      received,
      key: { expected: p.key.reference, received: p.key.reported },
      amount: { expected: p.amount.reference, received: p.amount.reported, verified: p.amount.verified },
      ...(party.party !== undefined ? { party: party.party } : {}),
      ...(party.receivedParty !== undefined ? { receivedParty: party.receivedParty } : {}),
      receivedDate: receivedDate.key,
      ...(due.due !== undefined ? { due: due.due } : {}),
      dateOrder: { expected: eo.order, received: ro.order },
      contacts,
      parties,
      counts: p.counts,
      score: p.score,
      origins: p.origins,
      evidence: [
        `${expected.label} lists what is owed: it holds ${p.counts.matched} of the ${p.counts.matched + p.counts.onlyInReported} identifiers ${received.label} refers to`,
        ...p.evidence,
        `“${header(received, receivedDate.key)}” in ${received.label} is the date each receipt came in`,
        ...due.evidence,
        ...party.evidence,
        ...contacts.slice(0, 1).map((x) => `addresses for ${contacts.length} of ${parties.length} parties come from ${x.from}`),
      ],
      overruled: p.overruled,
      warnings,
    });
  }
  if (plans.length === 0)
    return {
      outcome: 'gap',
      datasets: c.datasets,
      why: skipped[0] ?? 'no two of the datasets give both what is owed and what was received',
      next: 'Supply what is owed (one row per item, with an amount) and what was received (one row per receipt, with its date and the item it pays).',
    };
  return { outcome: 'composed', datasets: c.datasets, plans };
}

/** A stable id for a constructed ledger: the same datasets and reading give the same id. */
export function ledgerConstructionId(p: LedgerPlan): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'ledger',
        p.expected.fingerprint.id,
        p.received.fingerprint.id,
        p.key,
        p.amount,
        p.party ?? null,
        p.receivedParty ?? null,
        p.receivedDate,
        p.due ?? null,
      ]),
    )
    .digest('hex')
    .slice(0, 12);
}
