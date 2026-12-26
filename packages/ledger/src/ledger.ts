/**
 * Phase 1.3 (ADR 0070) — the ledger's state, derived from its events, and the matcher.
 *
 * The matcher never guesses. It applies a match by itself only when a reference the receipt quotes names exactly one open item
 * (per line, or for the whole receipt), and the amounts agree within the tolerance, or differ by a deduction the policy names, or the
 * receipt pays part of one item. Everything else is an exception for a person, with the candidates it found and why each is or is not
 * one. A receipt that quotes no reference is never matched by amount alone: at most, one exact combination is suggested.
 */
import type {
  Allocation,
  Deduction,
  Evidence,
  ExpectedItem,
  ExpectedStatus,
  LedgerEvent,
  LedgerPolicy,
  Mark,
  MatchRule,
  ReceivedItem,
  ReceivedMark,
  ReceivedStatus,
} from './model.js';

export const keyOf = (reference: string): string => reference.toUpperCase().replace(/[^A-Z0-9]/g, '');
const r2 = (n: number): number => Math.round(n * 100) / 100;
const days = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export interface ExpectedView extends ExpectedItem {
  readonly status: ExpectedStatus;
  readonly received: number;
  readonly outstanding: number;
  readonly matches: readonly { readonly matchId: string; readonly receivedId: string; readonly amount: number }[];
  readonly mark?: Mark;
  /** ADR 0103: the latest promise to pay it. `live` until its day has passed, with two days for the money to show. */
  readonly promise?: { readonly payBy: string; readonly saidAt: string; readonly live: boolean };
  /** Days past due (overdue items), or until due (unpaid, not due). */
  readonly daysOverdue?: number;
  readonly daysToDue?: number;
  readonly dueSoon?: boolean;
  readonly ageingBucket?: string;
  /** Why the status is what it is, in words. */
  readonly because: string;
  /** The deduction that explains a short payment, and how much it took off (not outstanding: it is not chased). */
  readonly deduction?: string;
  readonly deducted?: number;
  /** The evidence changed after it was matched: a person should look again. */
  readonly changedAfterMatch?: boolean;
}

export interface ReceivedView extends ReceivedItem {
  readonly status: ReceivedStatus;
  readonly allocated: number;
  readonly unallocated: number;
  readonly duplicateOf?: string;
  readonly mark?: ReceivedMark;
}

export type ExceptionKind =
  | 'unknown_reference' // a reference quoted that no open item has
  | 'ambiguous_reference' // a reference that more than one open item has
  | 'lines_do_not_add_up' // a receipt's lines do not add up to it
  | 'cannot_allocate' // several items quoted, and the amounts do not settle how to split the receipt
  | 'no_reference' // nothing quoted: a person decides (a suggestion may be offered)
  | 'over_allocation' // a match would pay more than is outstanding
  | 'evidence_changed'; // an item's document changed after it was matched

export interface LedgerException {
  readonly id: string;
  readonly kind: ExceptionKind;
  readonly receivedId?: string;
  readonly expectedId?: string;
  readonly detail: string;
  /** Candidate matches a person can accept with one decision, each with why. */
  readonly suggestions?: readonly { readonly allocations: readonly Allocation[]; readonly why: string }[];
}

export interface LedgerState {
  readonly asOf: string;
  readonly expected: readonly ExpectedView[];
  readonly received: readonly ReceivedView[];
  readonly matches: ReadonlyMap<string, Extract<LedgerEvent, { type: 'match.made' }>>;
  readonly summary: LedgerSummary;
}

export interface LedgerSummary {
  readonly expectedTotal: number;
  readonly receivedTotal: number;
  readonly outstanding: number;
  readonly overdue: number;
  readonly unmatchedReceived: number;
  readonly byStatus: Readonly<Partial<Record<ExpectedStatus, { readonly count: number; readonly amount: number }>>>;
  readonly ageing: readonly { readonly bucket: string; readonly amount: number; readonly count: number }[];
}

/** Ageing buckets as labels: `1-30`, `31-60`, `61-90`, `90+`. */
export function bucketsOf(policy: LedgerPolicy): string[] {
  const b = policy.ageing ?? [30, 60, 90];
  return [...b.map((x, i) => `${(i === 0 ? 0 : b[i - 1]!) + 1}-${x}`), `${b.at(-1)}+`];
}
function bucketOf(daysOverdue: number, policy: LedgerPolicy): string {
  const b = policy.ageing ?? [30, 60, 90];
  const labels = bucketsOf(policy);
  const i = b.findIndex((x) => daysOverdue <= x);
  return labels[i === -1 ? labels.length - 1 : i]!;
}

type MatchMade = Extract<LedgerEvent, { type: 'match.made' }>;
interface PromisedFor {
  readonly payBy: string;
  readonly saidAt: string;
}
/** Days after a promised day before it counts as broken: a transfer made that day can take two to show. */
export const PROMISE_GRACE_DAYS = 2;
export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * RT14 — what the events of a ledger add up to before any day's view is drawn: every item as last recorded, the marks, the
 * matches, and which items changed after they were matched. Folding is the one pass over the log; `ledgerState` draws the view.
 * A fold can be kept (a snapshot) and carried on with the events after it, which gives the same state as folding them all.
 */
export interface LedgerFold {
  readonly expected: Map<string, ExpectedItem>;
  readonly received: Map<string, ReceivedItem>;
  readonly expectedMark: Map<string, Mark>;
  readonly receivedMark: Map<string, ReceivedMark>;
  readonly promised: Map<string, PromisedFor>;
  readonly matches: Map<string, MatchMade>;
  readonly changedAfterMatch: Set<string>;
  /** How many live matches name each item (received or expected): an item is matched while this is above zero. */
  readonly matchedCount: Map<string, number>;
}

export function emptyFold(): LedgerFold {
  return {
    expected: new Map(),
    received: new Map(),
    expectedMark: new Map(),
    receivedMark: new Map(),
    promised: new Map(),
    matches: new Map(),
    changedAfterMatch: new Set(),
    matchedCount: new Map(),
  };
}

const idsOf = (m: MatchMade) => [m.receivedId, ...m.allocations.map((a) => a.expectedId)];
function count(f: LedgerFold, m: MatchMade, by: 1 | -1) {
  for (const id of idsOf(m)) {
    const n = (f.matchedCount.get(id) ?? 0) + by;
    if (n <= 0) f.matchedCount.delete(id);
    else f.matchedCount.set(id, n);
  }
}

/** Applies events, in log order, to a fold (changed in place, and returned). */
export function foldEvents(events: Iterable<LedgerEvent>, f: LedgerFold = emptyFold()): LedgerFold {
  for (const e of events) {
    switch (e.type) {
      case 'expected.recorded': {
        const prev = f.expected.get(e.item.id);
        if (prev !== undefined && (prev.amount !== e.item.amount || prev.reference !== e.item.reference) && f.matchedCount.has(e.item.id))
          f.changedAfterMatch.add(e.item.id);
        f.expected.set(e.item.id, prev === undefined ? e.item : { ...e.item, evidence: mergeEvidence(prev.evidence, e.item.evidence) });
        break;
      }
      case 'received.recorded': {
        const prev = f.received.get(e.item.id);
        if (prev !== undefined && prev.amount !== e.item.amount && f.matchedCount.has(e.item.id)) f.changedAfterMatch.add(e.item.id);
        f.received.set(e.item.id, prev === undefined ? e.item : mergeReceived(prev, e.item));
        break;
      }
      case 'match.made': {
        const was = f.matches.get(e.matchId);
        if (was !== undefined) count(f, was, -1);
        f.matches.set(e.matchId, e);
        count(f, e, 1);
        break;
      }
      case 'match.undone': {
        const was = f.matches.get(e.matchId);
        if (was !== undefined) count(f, was, -1);
        f.matches.delete(e.matchId);
        break;
      }
      case 'expected.marked':
        if (e.mark === 'open') f.expectedMark.delete(e.expectedId);
        else f.expectedMark.set(e.expectedId, e.mark);
        break;
      case 'expected.promised':
        f.promised.set(e.expectedId, { payBy: e.payBy, saidAt: e.at.slice(0, 10) });
        break;
      case 'received.marked':
        if (e.mark === 'open') f.receivedMark.delete(e.receivedId);
        else f.receivedMark.set(e.receivedId, e.mark);
        break;
    }
  }
  return f;
}

/**
 * RT14 — a fold kept to be carried on: the first `count` events of the log, all on or before `through` (YYYY-MM-DD). It gives the
 * state of any day on or after `through`; an earlier day is drawn from the log itself.
 */
export interface LedgerSnapshot {
  readonly schema: 'xo.ledger-snapshot.v1';
  readonly count: number;
  readonly through: string;
  readonly expected: readonly ExpectedItem[];
  readonly received: readonly ReceivedItem[];
  readonly expectedMark: readonly (readonly [string, Mark])[];
  readonly receivedMark: readonly (readonly [string, ReceivedMark])[];
  /** Absent in snapshots kept before promises were recorded: there were none. */
  readonly promised?: readonly (readonly [string, PromisedFor])[];
  readonly matches: readonly MatchMade[];
  readonly changedAfterMatch: readonly string[];
}

/**
 * A snapshot of the log as it is: the longest prefix whose events are all on or before `through`, which is the day before the
 * latest event's day (so events still coming in today are never in it). Undefined when there is nothing to keep.
 */
export function snapshotOf(events: readonly LedgerEvent[], through: string): LedgerSnapshot | undefined {
  let n = 0;
  while (n < events.length && events[n]!.at.slice(0, 10) <= through) n++;
  if (n === 0) return undefined;
  const f = foldEvents(events.slice(0, n));
  return {
    schema: 'xo.ledger-snapshot.v1',
    count: n,
    through,
    expected: [...f.expected.values()],
    received: [...f.received.values()],
    expectedMark: [...f.expectedMark.entries()],
    receivedMark: [...f.receivedMark.entries()],
    ...(f.promised.size > 0 ? { promised: [...f.promised.entries()] } : {}),
    matches: [...f.matches.values()],
    changedAfterMatch: [...f.changedAfterMatch],
  };
}

export function foldOf(s: LedgerSnapshot): LedgerFold {
  const f = emptyFold();
  for (const x of s.expected) f.expected.set(x.id, x);
  for (const x of s.received) f.received.set(x.id, x);
  for (const [k, v] of s.expectedMark) f.expectedMark.set(k, v);
  for (const [k, v] of s.receivedMark) f.receivedMark.set(k, v);
  for (const [k, v] of s.promised ?? []) f.promised.set(k, v);
  for (const m of s.matches) {
    f.matches.set(m.matchId, m);
    count(f, m, 1);
  }
  for (const id of s.changedAfterMatch) f.changedAfterMatch.add(id);
  return f;
}

/**
 * The state of the ledger on `asOf` (YYYY-MM-DD). Events after `asOf` are ignored, so any past day can be shown again. With a
 * snapshot of the log's first events (RT14), a day on or after the snapshot's starts from it and reads only the events after it:
 * the same state, without reading years of the log again.
 */
export function ledgerState(events: readonly LedgerEvent[], policy: LedgerPolicy, asOf: string, from?: LedgerSnapshot): LedgerState {
  const tol = policy.tolerance ?? 1;
  const usable = from !== undefined && from.count <= events.length && asOf >= from.through;
  const f = usable ? foldOf(from) : emptyFold();
  const rest = usable ? events.slice(from.count) : events;
  foldEvents(
    rest.filter((e) => e.at.slice(0, 10) <= asOf),
    f,
  );
  const { expected, received, expectedMark, receivedMark, promised, matches, changedAfterMatch } = f;
  // each item's allocations, and each receipt's total allocated, once (not once per item)
  const allocationsOf = new Map<string, { matchId: string; receivedId: string; amount: number }[]>();
  const allocatedOf = new Map<string, number>();
  for (const m of matches.values()) {
    for (const a of m.allocations) {
      const list = allocationsOf.get(a.expectedId) ?? [];
      list.push({ matchId: m.matchId, receivedId: m.receivedId, amount: a.amount });
      allocationsOf.set(a.expectedId, list);
    }
    allocatedOf.set(m.receivedId, (allocatedOf.get(m.receivedId) ?? 0) + m.allocations.reduce((t, a) => t + a.amount, 0));
  }

  const deductions = policy.deductions ?? [];
  const expectedViews: ExpectedView[] = [...expected.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((x) => {
      const ms = allocationsOf.get(x.id) ?? [];
      const got = r2(ms.reduce((s, m) => s + m.amount, 0));
      const mark = expectedMark.get(x.id);
      const said = promised.get(x.id);
      const base = {
        ...x,
        received: got,
        outstanding: r2(Math.max(0, x.amount - got)),
        matches: ms,
        ...(mark !== undefined ? { mark } : {}),
        ...(said !== undefined ? { promise: { ...said, live: asOf <= addDays(said.payBy, PROMISE_GRACE_DAYS) } } : {}),
      };
      const changed = changedAfterMatch.has(x.id) ? { changedAfterMatch: true } : {};
      if (mark !== undefined)
        return {
          ...base,
          ...changed,
          status: mark as ExpectedStatus,
          outstanding: mark === 'disputed' ? base.outstanding : 0,
          because: `marked ${mark.replace('_', ' ')} by a person`,
        };
      const diff = r2(x.amount - got);
      if (Math.abs(diff) <= tol) return { ...base, ...changed, status: 'paid' as const, outstanding: 0, because: 'received in full' };
      if (got > x.amount + tol)
        return {
          ...base,
          ...changed,
          status: 'overpaid' as const,
          outstanding: 0,
          because: `received ${r2(got - x.amount)} more than expected`,
        };
      if (got > 0) {
        const d = deductions.find((dd) => Math.abs(got - x.amount * (1 - dd.rate)) <= tol);
        // Settled: what is missing is the deduction the payer was entitled to take (credited as tax, never chased).
        if (d !== undefined)
          return {
            ...base,
            ...changed,
            status: 'short_by_deduction' as const,
            outstanding: 0,
            deducted: r2(x.amount - got),
            deduction: d.id,
            because: `received ${got}: the expected ${x.amount} less ${d.label} at ${r2(d.rate * 100)}%`,
          };
        const rateLine = rateDifference(x, ms, received, tol);
        if (rateLine !== undefined) return { ...base, ...changed, status: 'rate_difference' as const, because: rateLine };
        return {
          ...base,
          ...changed,
          ...dueness(x, asOf, policy),
          status: 'part_paid' as const,
          because: `received ${got} of ${x.amount}`,
        };
      }
      const due = dueness(x, asOf, policy);
      if (due.daysOverdue !== undefined && due.daysOverdue > 0)
        return {
          ...base,
          ...changed,
          ...due,
          status: 'overdue' as const,
          because: `nothing received; due ${x.dueDate}, ${due.daysOverdue} days ago`,
        };
      return {
        ...base,
        ...changed,
        ...due,
        status: 'unpaid_not_due' as const,
        because: x.dueDate === undefined ? 'nothing received yet; no due date' : `nothing received yet; due ${x.dueDate}`,
      };
    });

  // two copies of one payment (the same payment reference and amount) count once
  const firstByPayment = new Map<string, string>();
  const receivedViews: ReceivedView[] = [...received.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((x) => {
      const allocated = r2(allocatedOf.get(x.id) ?? 0);
      const mark = receivedMark.get(x.id);
      const base = { ...x, allocated, unallocated: r2(Math.max(0, x.amount - allocated)), ...(mark !== undefined ? { mark } : {}) };
      if (mark !== undefined) return { ...base, status: mark as ReceivedStatus };
      if (x.paymentReference !== undefined) {
        const k = `${keyOf(x.paymentReference)}:${x.amount}`;
        const first = firstByPayment.get(k);
        if (first !== undefined && first !== x.id) return { ...base, status: 'duplicate' as const, duplicateOf: first };
        firstByPayment.set(k, x.id);
      }
      if (allocated === 0) return { ...base, status: 'unmatched' as const };
      return { ...base, status: Math.abs(x.amount - allocated) <= tol ? ('matched' as const) : ('part_allocated' as const) };
    });

  const byStatus: Partial<Record<ExpectedStatus, { count: number; amount: number }>> = {};
  for (const x of expectedViews) {
    const s = (byStatus[x.status] ??= { count: 0, amount: 0 });
    s.count++;
    s.amount = r2(s.amount + x.amount);
  }
  const ageing = bucketsOf(policy).map((bucket) => {
    const inBucket = expectedViews.filter((x) => x.ageingBucket === bucket && x.outstanding > 0 && x.mark === undefined);
    return { bucket, count: inBucket.length, amount: r2(inBucket.reduce((s, x) => s + x.outstanding, 0)) };
  });
  const live = receivedViews.filter((r) => r.status !== 'duplicate' && r.status !== 'reversed' && r.status !== 'not_ours');
  return {
    asOf,
    expected: expectedViews,
    received: receivedViews,
    matches,
    summary: {
      expectedTotal: r2(expectedViews.filter((x) => x.mark !== 'reversed').reduce((s, x) => s + x.amount, 0)),
      receivedTotal: r2(live.reduce((s, x) => s + x.amount, 0)),
      outstanding: r2(expectedViews.reduce((s, x) => s + x.outstanding, 0)),
      overdue: r2(expectedViews.filter((x) => (x.daysOverdue ?? 0) > 0 && x.outstanding > 0).reduce((s, x) => s + x.outstanding, 0)),
      unmatchedReceived: r2(live.reduce((s, x) => s + x.unallocated, 0)),
      byStatus,
      ageing,
    },
  };
}

/**
 * One payment read from two documents (an advice by mail, then the statement; or the other way round): the later reading leads, but
 * what only the other one says is kept, so the order the documents arrive in never loses a breakdown or a reference.
 */
function mergeReceived(prev: ReceivedItem, next: ReceivedItem): ReceivedItem {
  const lines = next.lines !== undefined && next.lines.length > 0 ? next.lines : prev.lines;
  const party = next.party ?? prev.party;
  const text = [prev.text, next.text].filter((t): t is string => t !== undefined && t !== '').join('\n');
  return {
    ...next,
    ...(lines !== undefined ? { lines } : {}),
    ...(party !== undefined ? { party } : {}),
    ...(text !== '' ? { text } : {}),
    references: [...new Set([...prev.references, ...next.references])],
    evidence: mergeEvidence(prev.evidence, next.evidence),
  };
}

function mergeEvidence(a: readonly Evidence[], b: readonly Evidence[]): Evidence[] {
  const seen = new Set(a.map((e) => `${e.sourceId}|${e.locator ?? ''}`));
  return [...a, ...b.filter((e) => !seen.has(`${e.sourceId}|${e.locator ?? ''}`))];
}

function dueness(x: ExpectedItem, asOf: string, policy: LedgerPolicy): Partial<ExpectedView> {
  if (x.dueDate === undefined) return {};
  const d = days(x.dueDate, asOf);
  if (d > 0) return { daysOverdue: d, ageingBucket: bucketOf(d, policy) };
  return { daysToDue: -d, dueSoon: -d <= (policy.dueSoonDays ?? 3) };
}

/** A short payment explained by the receipt's own line stating a different rate on the same base. */
function rateDifference(
  x: ExpectedItem,
  ms: readonly { receivedId: string; amount: number }[],
  received: ReadonlyMap<string, ReceivedItem>,
  tol: number,
): string | undefined {
  if (x.base === undefined || x.rate === undefined) return undefined;
  for (const m of ms) {
    const line = received.get(m.receivedId)?.lines?.find((l) => keyOf(l.reference) === keyOf(x.reference));
    if (line?.rate === undefined || line.rate === x.rate) continue;
    if (Math.abs(line.amount - (x.base * line.rate) / 100) <= tol)
      return `paid at ${line.rate}% of ${x.base} (${line.amount}); expected ${x.rate}% (${x.amount})`;
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------------------------- matching

export interface MatchProposal {
  readonly receivedId: string;
  readonly allocations: readonly Allocation[];
  readonly rule: MatchRule;
  readonly explanation: string;
}

/**
 * What the matcher would do now: the matches it applies by itself, and the exceptions for a person. Pure: the caller records the
 * matches as `match.made` events (by rule).
 */
export function proposeMatches(
  events: readonly LedgerEvent[],
  policy: LedgerPolicy,
  asOf: string,
  /** RT14: a kept snapshot of the log's first events, to start from (the same proposals either way). */
  from?: LedgerSnapshot,
): { readonly matches: readonly MatchProposal[]; readonly exceptions: readonly LedgerException[] } {
  const tol = policy.tolerance ?? 1;
  const state = ledgerState(events, policy, asOf, from);
  const open = new Map<string, { item: ExpectedView; left: number }>(
    state.expected.filter((x) => x.mark === undefined && x.outstanding > tol).map((x) => [x.id, { item: x, left: x.outstanding }]),
  );
  const byKey = new Map<string, string[]>();
  for (const x of open.values()) {
    const k = keyOf(x.item.reference);
    if (k.length === 0) continue;
    byKey.set(k, [...(byKey.get(k) ?? []), x.item.id]);
  }
  const matches: MatchProposal[] = [];
  const exceptions: LedgerException[] = [];
  const deductions = policy.deductions ?? [];

  for (const r of state.received.filter((x) => x.status === 'unmatched' || x.status === 'part_allocated')) {
    const remaining = r.unallocated;
    if (remaining <= tol) continue;
    const exception = (kind: ExceptionKind, detail: string, extra: Partial<LedgerException> = {}) =>
      exceptions.push({ id: `${kind}:${r.id}`, kind, receivedId: r.id, detail, ...extra });
    const pick = (reference: string): { id?: string; problem?: 'unknown_reference' | 'ambiguous_reference' } => {
      const ids = byKey.get(keyOf(reference)) ?? [];
      if (ids.length === 1) return { id: ids[0]! };
      if (ids.length === 0) return { problem: 'unknown_reference' };
      // several open items share the reference: the receipt's party may tell them apart; otherwise a person does
      const sameParty = r.party === undefined ? [] : ids.filter((id) => sameName(open.get(id)!.item.party, r.party!));
      return sameParty.length === 1 ? { id: sameParty[0]! } : { problem: 'ambiguous_reference' };
    };

    // 1. a receipt broken into lines: each line to the one open item its reference names
    if (r.lines !== undefined && r.lines.length > 0) {
      if (r.allocated > 0) continue; // lines are matched once, all together
      const sum = r2(r.lines.reduce((s, l) => s + l.amount, 0));
      if (Math.abs(sum - r.amount) > tol && !deductions.some((d) => Math.abs(r.amount - sum * (1 - d.rate)) <= tol)) {
        exception('lines_do_not_add_up', `the lines add up to ${sum}, but the receipt is ${r.amount}`);
        continue;
      }
      const picked = r.lines.map((l) => ({ l, ...pick(l.reference) }));
      const bad = picked.filter((p) => p.id === undefined);
      if (bad.length > 0) {
        for (const b of bad)
          exception(
            b.problem!,
            `line ${b.l.reference} (${b.l.amount}): ${b.problem === 'unknown_reference' ? 'no open item has this reference' : 'more than one open item has this reference'}`,
            {
              id: `${b.problem}:${r.id}:${keyOf(b.l.reference)}`,
              ...(b.problem === 'ambiguous_reference'
                ? {
                    suggestions: (byKey.get(keyOf(b.l.reference)) ?? []).map((id) => ({
                      allocations: [{ expectedId: id, amount: b.l.amount }],
                      why: `${open.get(id)!.item.party}, ${open.get(id)!.item.amount}`,
                    })),
                  }
                : {}),
            },
          );
        continue;
      }
      // when the receipt is net of a deduction, each line is too
      const net = Math.abs(sum - r.amount) > tol ? deductions.find((d) => Math.abs(r.amount - sum * (1 - d.rate)) <= tol) : undefined;
      const allocations = mergeAllocations(
        picked.map((p) => ({ expectedId: p.id!, amount: r2(net === undefined ? p.l.amount : p.l.amount * (1 - net.rate)) })),
      );
      const over = allocations.find((a) => a.amount > open.get(a.expectedId)!.left + tol);
      if (over !== undefined) {
        exception(
          'over_allocation',
          `a line would pay ${over.amount} to ${open.get(over.expectedId)!.item.reference}, which has ${open.get(over.expectedId)!.left} outstanding`,
        );
        continue;
      }
      matches.push({
        receivedId: r.id,
        allocations,
        rule: 'line_reference',
        explanation: `each of the ${r.lines.length} lines names one open item${net !== undefined ? `; the receipt is net of ${net.label}` : ''}`,
      });
      for (const a of allocations) open.get(a.expectedId)!.left = r2(open.get(a.expectedId)!.left - a.amount);
      continue;
    }

    // 2. references quoted (listed, or found in its words)
    const quoted = new Set<string>([...r.references.map(keyOf), ...referencesIn(r.text ?? '', byKey)]);
    const picked = [...quoted].filter((k) => k.length > 0).map((k) => ({ k, ...pick(k) }));
    const known = picked.filter((p) => p.id !== undefined);
    if (picked.some((p) => p.problem === 'ambiguous_reference')) {
      exception('ambiguous_reference', 'a reference the receipt quotes belongs to more than one open item');
      continue;
    }
    if (known.length === 0) {
      if (picked.length > 0) {
        exception('unknown_reference', `the receipt quotes ${picked.map((p) => p.k).join(', ')}, which no open item has`);
        continue;
      }
      const suggestion = combinationFor(r, [...open.values()], tol, deductions);
      exception(
        'no_reference',
        'the receipt quotes no reference; a person decides what it pays',
        suggestion !== undefined ? { suggestions: [suggestion] } : {},
      );
      continue;
    }
    const items = known.map((p) => open.get(p.id!)!);
    const total = r2(items.reduce((s, x) => s + x.left, 0));
    if (items.length === 1) {
      const it = items[0]!;
      if (remaining > it.left + tol) {
        exception('over_allocation', `the receipt (${remaining}) is more than ${it.item.reference} has outstanding (${it.left})`, {
          suggestions: [
            { allocations: [{ expectedId: it.item.id, amount: it.left }], why: 'pay the item in full and leave the rest unallocated' },
          ],
        });
        continue;
      }
      const amount = r2(Math.min(remaining, it.left));
      matches.push({
        receivedId: r.id,
        allocations: [{ expectedId: it.item.id, amount }],
        rule: 'single_reference',
        explanation: `the receipt quotes ${it.item.reference}`,
      });
      it.left = r2(it.left - amount);
      continue;
    }
    if (Math.abs(total - remaining) <= tol) {
      const allocations = items.map((x) => ({ expectedId: x.item.id, amount: x.left }));
      matches.push({
        receivedId: r.id,
        allocations,
        rule: 'references_sum',
        explanation: `the receipt quotes ${items.length} items whose amounts add up to it`,
      });
      for (const x of items) x.left = 0;
      continue;
    }
    const d = deductions.find((dd) => Math.abs(remaining - total * (1 - dd.rate)) <= tol);
    if (d !== undefined) {
      const allocations = items.map((x) => ({ expectedId: x.item.id, amount: r2(x.left * (1 - d.rate)) }));
      matches.push({
        receivedId: r.id,
        allocations,
        rule: 'references_sum_net',
        explanation: `the receipt quotes ${items.length} items whose amounts, less ${d.label} at ${r2(d.rate * 100)}%, add up to it`,
      });
      for (const [i, x] of items.entries()) x.left = r2(x.left - allocations[i]!.amount);
      continue;
    }
    exception('cannot_allocate', `the receipt (${remaining}) quotes ${items.length} items totalling ${total}; a person decides the split`);
  }

  for (const x of state.expected.filter((e) => e.changedAfterMatch === true))
    exceptions.push({
      id: `evidence_changed:${x.id}`,
      kind: 'evidence_changed',
      expectedId: x.id,
      detail: `the document behind ${x.reference} changed after it was matched`,
    });
  return { matches, exceptions };
}

function mergeAllocations(a: readonly Allocation[]): Allocation[] {
  const m = new Map<string, number>();
  for (const x of a) m.set(x.expectedId, r2((m.get(x.expectedId) ?? 0) + x.amount));
  return [...m].map(([expectedId, amount]) => ({ expectedId, amount }));
}

const sameName = (a: string, b: string): boolean => {
  const n = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return n(a) === n(b) || n(a).startsWith(n(b)) || n(b).startsWith(n(a));
};

/** Open items' references found in free words, as whole tokens (so `P-1001` is not found in `P-10011`). */
function referencesIn(text: string, byKey: ReadonlyMap<string, readonly string[]>): string[] {
  if (text === '') return [];
  const tokens = new Set(
    text
      .toUpperCase()
      .split(/[^A-Z0-9/\-_.]+/)
      .map(keyOf)
      .filter((t) => t.length >= 4),
  );
  return [...byKey.keys()].filter((k) => k.length >= 4 && tokens.has(k));
}

/**
 * For a receipt that quotes nothing: the one combination (up to three of the payer's open items) whose amounts, or amounts net of a
 * deduction, add up to it. Offered to a person, never applied. None when there is no such combination, or more than one.
 */
function combinationFor(
  r: ReceivedView,
  open: readonly { readonly item: ExpectedView; readonly left: number }[],
  tol: number,
  deductions: readonly Deduction[],
): { allocations: Allocation[]; why: string } | undefined {
  const candidates = open.filter((x) => r.party === undefined || sameName(x.item.party, r.party));
  // Too many to try every combination: "the only one" could not be claimed honestly, so nothing is suggested.
  if (candidates.length > 30) return undefined;
  const pool = candidates;
  const found: { set: typeof pool; net?: Deduction }[] = [];
  const consider = (set: typeof pool) => {
    const sum = set.reduce((s, x) => s + x.left, 0);
    if (Math.abs(sum - r.unallocated) <= tol) found.push({ set });
    for (const d of deductions) if (Math.abs(sum * (1 - d.rate) - r.unallocated) <= tol) found.push({ set, net: d });
  };
  for (let i = 0; i < pool.length; i++) {
    consider([pool[i]!]);
    for (let j = i + 1; j < pool.length; j++) {
      consider([pool[i]!, pool[j]!]);
      for (let k = j + 1; k < pool.length; k++) consider([pool[i]!, pool[j]!, pool[k]!]);
    }
  }
  if (found.length !== 1) return undefined;
  const f = found[0]!;
  return {
    allocations: f.set.map((x) => ({ expectedId: x.item.id, amount: r2(x.left * (1 - (f.net?.rate ?? 0))) })),
    why: `the only combination of ${r.party ?? 'open'} items that adds up to ${r.unallocated}${f.net !== undefined ? ` less ${f.net.label}` : ''}: ${f.set.map((x) => x.item.reference).join(', ')}`,
  };
}

/**
 * Whether an item is one a chaser may ask for: owed, overdue, and not explained by a deduction or a rate. A rate difference is a
 * query for a person, never a payment demand; a disputed or marked item is never chased.
 */
export function chaseable(x: ExpectedView): boolean {
  if (x.promise?.live === true) return false;
  return x.mark === undefined && x.outstanding > 0 && (x.daysOverdue ?? 0) > 0 && (x.status === 'overdue' || x.status === 'part_paid');
}

/**
 * Money from this party that is not explained yet: a payment received and not (fully) matched, such as an advice that came before
 * its breakdown. While there is some, a chaser to the party could ask for what it has just paid, so none is drafted or sent.
 */
export function unexplainedFrom(ledger: LedgerState, party: string): readonly ReceivedView[] {
  return ledger.received.filter(
    (r) =>
      r.mark === undefined &&
      r.unallocated > 0.005 &&
      (r.status === 'unmatched' || r.status === 'part_allocated') &&
      r.party !== undefined &&
      sameName(r.party, party),
  );
}
