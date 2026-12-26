/**
 * What XO can show it brought in, month by month (ADR 0111). Two kinds of money count, and nothing else does:
 *
 *   found    money nobody was asking for, or paid below the rate agreed, that came in after XO found it and it was asked for
 *   caused   what the better way of a finished fair test brought in beyond the other, at the low end of its range
 *
 * What came in while XO worked, and might have come anyway, is shown beside them with the reason it does not count. The customer
 * accepts or strikes out every line; only accepted ones are results. Money that goes back later is taken off again.
 */
export interface ResultLine {
  /** Stable: the same money is the same line. */
  readonly id: string;
  readonly kind: 'found' | 'caused' | 'given_back';
  readonly label: string;
  readonly amount: number;
  readonly currency: string;
  /** What shows it, in words. */
  readonly how: string;
  /** Where to look: `ledger:<id>`, `test:<id>`. */
  readonly ref: string;
  /** For what a later month adds to or takes off a closed one: `<month>|<the line's id>`. */
  readonly origin?: string;
}
export interface NotCounted {
  readonly label: string;
  readonly amount: number;
  readonly currency: string;
  readonly why: string;
}
export type Say = { readonly say: 'accepted' } | { readonly say: 'struck_out'; readonly why: string };
export type Said = Say & { readonly by: string; readonly at: string };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Something found short, as it stood on the day it was asked for. */
export interface AskedFor {
  readonly id: string;
  readonly reference: string;
  readonly party: string;
  readonly askedOn: string;
  /** What the agreement makes of the line. */
  readonly agreed: number;
  readonly missing: number;
  readonly why: string;
}
export interface Payment {
  readonly day: string;
  readonly amount: number;
}

/**
 * The part of what came in on a line that is there because its shortfall was found: beyond what would have been paid without it, and
 * after it was asked for. By the day it came, never more than was missing.
 */
export function recovered(a: AskedFor, payments: readonly Payment[]): Payment[] {
  const without = Math.max(0, a.agreed - a.missing);
  const sorted = [...payments].sort((x, y) => x.day.localeCompare(y.day));
  const before = sorted.filter((p) => p.day < a.askedOn).reduce((n, p) => n + p.amount, 0);
  let run = before;
  const floor = Math.max(without, before);
  let left = r2(a.missing - Math.max(0, before - without));
  const out: Payment[] = [];
  for (const p of sorted) {
    if (p.day < a.askedOn) continue;
    const next = run + p.amount;
    const take = r2(Math.min(left, Math.max(0, next - Math.max(run, floor))));
    if (take > 0) out.push({ day: p.day, amount: take });
    left = r2(left - Math.max(0, take));
    run = next;
  }
  return out;
}

export interface FeeTerms {
  /** Of what is accepted. */
  readonly sharePercent: number;
  /** Never more than this in a month, whatever came in. */
  readonly capAMonth: number;
  readonly currency: string;
}
export interface Totals {
  readonly shown: number;
  readonly accepted: number;
  readonly struckOut: number;
  readonly undecided: number;
}
export const totals = (lines: readonly ResultLine[], said: Readonly<Record<string, Say>>): Totals => {
  const sum = (f: (s: Say | undefined) => boolean) => r2(lines.filter((l) => f(said[l.id])).reduce((n, l) => n + l.amount, 0));
  return {
    shown: sum(() => true),
    accepted: sum((s) => s?.say === 'accepted'),
    struckOut: sum((s) => s?.say === 'struck_out'),
    undecided: sum((s) => s === undefined),
  };
};

/** What a month's accepted results come to under the terms. A month that gives back more than it brings costs nothing; the rest is carried. */
export function fee(
  terms: FeeTerms,
  accepted: number,
  carried = 0,
): { readonly amount: number; readonly capped: boolean; readonly carry: number } {
  const basis = r2(accepted + Math.min(0, carried));
  if (basis <= 0) return { amount: 0, capped: false, carry: basis };
  const whole = r2((basis * terms.sharePercent) / 100);
  return { amount: Math.min(whole, terms.capAMonth), capped: whole > terms.capAMonth, carry: 0 };
}

/** A month's lines are final once it is over. */
export const monthIsOver = (month: string, today: string): boolean => today.slice(0, 7) > month;

/** A line in a closed month, or what a later month added to it or took off. */
export interface Booked {
  readonly month: string;
  readonly line: ResultLine;
  readonly accepted: boolean;
}

/**
 * What changed about closed months since: money of an accepted line that went back, and money that is on record only now though it
 * came then. Closed months stay as they are; the next one carries the difference, once.
 */
export function sinceClosed(
  booked: readonly Booked[],
  now: readonly { readonly month: string; readonly line: ResultLine }[],
): ResultLine[] {
  const key = (month: string, l: ResultLine) => l.origin ?? `${month}|${l.id}`;
  const closed = new Set(booked.filter((b) => b.line.origin === undefined).map((b) => b.month));
  const had = new Map<string, { amount: number; accepted: boolean; line: ResultLine; month: string }>();
  for (const b of booked) {
    if (b.line.kind === 'caused') continue;
    const k = key(b.month, b.line);
    const h = had.get(k);
    if (h === undefined) had.set(k, { amount: b.line.amount, accepted: b.accepted, line: b.line, month: k.slice(0, 7) });
    else had.set(k, { ...h, amount: r2(h.amount + b.line.amount), accepted: h.accepted || b.accepted });
  }
  const worth = new Map(now.map((x) => [`${x.month}|${x.line.id}`, x.line]));
  const out: ResultLine[] = [];
  for (const [k, h] of had) {
    const change = r2((worth.get(k)?.amount ?? 0) - h.amount);
    if (change < -0.005 && h.accepted)
      out.push({
        ...h.line,
        id: `back:${k}`,
        kind: 'given_back',
        amount: change,
        how: `accepted for ${h.month}; the money went back since`,
        origin: k,
      });
    else if (change > 0.005)
      out.push({
        ...h.line,
        id: `late:${k}`,
        kind: 'found',
        amount: change,
        how: `paid in ${h.month}, on record since that month was closed`,
        origin: k,
      });
  }
  for (const [k, line] of worth)
    if (!had.has(k) && closed.has(k.slice(0, 7)))
      out.push({
        ...line,
        id: `late:${k}`,
        how: `${line.how} (paid in ${k.slice(0, 7)}, on record since that month was closed)`,
        origin: k,
      });
  return out;
}
