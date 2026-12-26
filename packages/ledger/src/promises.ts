/**
 * ADR 0103 — the promise book. Every time somebody who owes money said they would pay by a day, and what then happened: paid in
 * time, paid late, moved to another day, or not paid. What a company's word has been worth is worked out from that record and
 * nothing else, and it is not said before there are three finished promises to go by.
 *
 * Promises come from three places: a reply to a chaser, a line the other company confirmed (ADR 0101), and what a person here was
 * told. A payment counts from the day the money came, not the day it was matched.
 */
import type { CaseEvent } from './cases.js';
import { addDays, keyOf, PROMISE_GRACE_DAYS, type ExpectedView, type LedgerState } from './ledger.js';
import type { LedgerEvent } from './model.js';

export interface PromiseMade {
  readonly party: string;
  /** YYYY-MM-DD, both. */
  readonly saidAt: string;
  readonly payBy: string;
  readonly expectedIds: readonly string[];
  readonly via: 'reply' | 'both_sides' | 'person';
  /** Their words, when they wrote them. */
  readonly quote?: string;
}

export type PromiseState =
  | 'waiting' // the day has not passed
  | 'kept'
  | 'late' // paid in full, after the day
  | 'moved' // another day was given before this one was out
  | 'broken'; // the day passed and it is still owed

export interface PromiseView extends PromiseMade {
  /** What was owed on these items when it was said. */
  readonly promised: number;
  /** How much of it has come since. */
  readonly paid: number;
  readonly state: PromiseState;
  readonly paidOn?: string;
  readonly daysLate?: number;
}

export interface CompanyWord {
  readonly party: string;
  readonly kept: number;
  readonly late: number;
  readonly moved: number;
  readonly broken: number;
  readonly waiting: number;
  /** Kept, late, moved and broken together. */
  readonly finished: number;
  /** The middle of how late the late ones came. */
  readonly usualDaysLate?: number;
  /** Money promised for a day still to come. */
  readonly ahead: number;
  readonly standing: 'keeps' | 'often_late' | 'too_new';
  readonly inWords: string;
}

export interface PromiseBook {
  readonly promises: readonly PromiseView[];
  readonly companies: readonly CompanyWord[];
  /** What is promised for the days ahead, split by what the word of whoever promised it has been worth. */
  readonly ahead: { readonly total: number; readonly keeps: number; readonly oftenLate: number; readonly tooNew: number };
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const between = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Money that came against one item, by the day it came. What a payer was entitled to take off counts with the payment it came off. */
export function paymentsOn(x: ExpectedView, state: LedgerState): { readonly day: string; readonly amount: number }[] {
  const day = new Map(state.received.map((r) => [r.id, r.date]));
  const got = x.matches.flatMap((m) => (day.has(m.receivedId) ? [{ day: day.get(m.receivedId)!, amount: m.amount }] : []));
  const last = got.sort((a, b) => a.day.localeCompare(b.day)).at(-1);
  return last !== undefined && x.deducted !== undefined ? [...got, { day: last.day, amount: x.deducted }] : got;
}

/** Every promise in the ledger's own log and in its cases' replies, one per company, day said and day promised. */
export function promisesIn(events: readonly LedgerEvent[], cases: readonly CaseEvent[], state: LedgerState): PromiseMade[] {
  const by = new Map<string, { -readonly [K in keyof PromiseMade]: PromiseMade[K] } & { expectedIds: string[] }>();
  const add = (p: Omit<PromiseMade, 'expectedIds'>, ids: readonly string[]) => {
    if (ids.length === 0) return;
    const k = `${keyOf(p.party)}|${p.saidAt}|${p.payBy}|${p.via}`;
    const had = by.get(k);
    if (had !== undefined) had.expectedIds = [...new Set([...had.expectedIds, ...ids])];
    else by.set(k, { ...p, expectedIds: [...ids] });
  };
  const party = new Map(state.expected.map((x) => [x.id, x.party]));
  for (const e of events)
    if (e.type === 'expected.promised' && party.has(e.expectedId))
      add(
        {
          party: party.get(e.expectedId)!,
          saidAt: e.at.slice(0, 10),
          payBy: e.payBy,
          via: e.via,
          ...(e.note !== undefined ? { quote: e.note } : {}),
        },
        [e.expectedId],
      );
  const opened = new Map<string, { party: string; ids: string[] }>();
  for (const e of cases) {
    if (e.type === 'case.opened') opened.set(e.caseId, { party: e.party, ids: [...e.expectedIds] });
    else if (e.type === 'case.items_added') opened.get(e.caseId)?.ids.push(...e.expectedIds);
    else if (e.type === 'reply.linked' && e.intent === 'will_pay' && e.promisedDate !== undefined) {
      const c = opened.get(e.caseId);
      if (c !== undefined)
        add(
          {
            party: c.party,
            saidAt: e.receivedAt.slice(0, 10),
            payBy: e.promisedDate,
            via: 'reply',
            ...(e.quote !== undefined ? { quote: e.quote } : {}),
          },
          c.ids,
        );
    }
  }
  return [...by.values()].filter((p) => p.payBy >= p.saidAt).sort((a, b) => a.saidAt.localeCompare(b.saidAt));
}

const SETTLED = 0.99;
const ENOUGH = 3;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function promiseBook(made: readonly PromiseMade[], state: LedgerState): PromiseBook {
  const asOf = state.asOf;
  const items = new Map(state.expected.map((x) => [x.id, x]));
  const views: PromiseView[] = [];
  for (const p of made) {
    if (p.saidAt > asOf) continue;
    // an item written off, reversed or in dispute since is no longer something they owe under this promise
    const mine = p.expectedIds.map((id) => items.get(id)).filter((x): x is ExpectedView => x !== undefined && x.mark === undefined);
    let promised = 0;
    const came: { day: string; amount: number }[] = [];
    for (const x of mine) {
      const all = paymentsOn(x, state);
      const before = all.filter((y) => y.day < p.saidAt).reduce((n, y) => n + y.amount, 0);
      const owed = Math.max(0, x.amount - before);
      promised += owed;
      let left = owed;
      for (const y of all.filter((z) => z.day >= p.saidAt)) {
        const take = Math.min(left, y.amount);
        if (take > 0) came.push({ day: y.day, amount: take });
        left -= take;
      }
    }
    promised = r2(promised);
    if (promised <= 0) continue;
    came.sort((a, b) => a.day.localeCompare(b.day));
    let run = 0;
    let paidOn: string | undefined;
    for (const y of came) {
      run += y.amount;
      if (paidOn === undefined && run >= promised * SETTLED) paidOn = y.day;
    }
    const until = addDays(p.payBy, PROMISE_GRACE_DAYS);
    const movedLater = made.some(
      (o) =>
        o !== p &&
        o.saidAt <= asOf &&
        (o.saidAt > p.saidAt || (o.saidAt === p.saidAt && o.payBy > p.payBy && o.via !== p.via)) &&
        o.saidAt <= until &&
        o.payBy > p.payBy &&
        (paidOn === undefined || paidOn > until) &&
        o.expectedIds.some((id) => p.expectedIds.includes(id)),
    );
    const state_: PromiseState =
      paidOn !== undefined && paidOn <= until
        ? 'kept'
        : movedLater
          ? 'moved'
          : paidOn !== undefined
            ? 'late'
            : asOf <= until
              ? 'waiting'
              : 'broken';
    views.push({
      ...p,
      promised,
      paid: r2(run),
      state: state_,
      ...(paidOn !== undefined ? { paidOn } : {}),
      ...(state_ === 'late' ? { daysLate: between(p.payBy, paidOn!) } : {}),
    });
  }
  const by = new Map<string, PromiseView[]>();
  for (const v of views) by.set(keyOf(v.party), [...(by.get(keyOf(v.party)) ?? []), v]);
  const companies = [...by.values()].map(wordOf).sort((a, b) => b.ahead - a.ahead || a.party.localeCompare(b.party));
  const sum = (s: CompanyWord['standing']) => r2(companies.filter((c) => c.standing === s).reduce((n, c) => n + c.ahead, 0));
  return {
    promises: views.sort((a, b) => a.payBy.localeCompare(b.payBy)),
    companies,
    ahead: {
      total: r2(companies.reduce((n, c) => n + c.ahead, 0)),
      keeps: sum('keeps'),
      oftenLate: sum('often_late'),
      tooNew: sum('too_new'),
    },
  };
}

function wordOf(mine: readonly PromiseView[]): CompanyWord {
  const n = (s: PromiseState) => mine.filter((x) => x.state === s).length;
  const [kept, late, moved, broken, waiting] = [n('kept'), n('late'), n('moved'), n('broken'), n('waiting')];
  const finished = kept + late + moved + broken;
  const lates = mine.flatMap((x) => (x.daysLate !== undefined ? [x.daysLate] : [])).sort((a, b) => a - b);
  const usual = lates.length > 0 ? lates[Math.floor((lates.length - 1) / 2)]! : undefined;
  // two in three kept is a word to plan on; below that it is not
  const standing = finished < ENOUGH ? 'too_new' : kept / finished >= 2 / 3 ? 'keeps' : 'often_late';
  // the same money promised twice is ahead once: each item under its latest promise
  const ahead = r2(mine.filter((x) => x.state === 'waiting').reduce((s, x) => s + Math.max(0, x.promised - x.paid), 0));
  return {
    party: mine[0]!.party,
    kept,
    late,
    moved,
    broken,
    waiting,
    finished,
    ...(usual !== undefined ? { usualDaysLate: usual } : {}),
    ahead,
    standing,
    inWords:
      finished === 0
        ? 'no promise of theirs has come due yet'
        : finished < ENOUGH
          ? `${plural(finished, 'promise')} so far, ${kept} kept: too few to go by`
          : `kept ${kept} of ${plural(finished, 'promise')}${usual !== undefined ? `, and when late, usually by ${plural(usual, 'day')}` : ''}`,
  };
}
