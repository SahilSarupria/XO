/**
 * ADR 0156 — what an option really costs for the numbers at hand. Sums are done here and nowhere else. What is not known (whether tax is in it, for how
 * many people) makes it a stretch from the least to the most it can be, and is named.
 */
import type { Choice, Need, NeedKey, Option, Part, Per } from './model.js';

/** Weeks and years are turned into months, the measure contracts run in. */
const TIMES: Readonly<Record<Exclude<Per, 'once'>, readonly [NeedKey, number]>> = {
  head: ['head', 1],
  hour: ['hour', 1],
  day: ['day', 1],
  week: ['month', 52 / 12],
  month: ['month', 1],
  year: ['month', 1 / 12],
  unit: ['unit', 1],
  share: ['sum', 1 / 100],
};
export const needOf = (per: Per): NeedKey | undefined => (per === 'once' ? undefined : TIMES[per][0]);
/** The numbers a part is paid by. */
export const needsOf = (p: Part): readonly NeedKey[] => [p.per, ...(p.also !== undefined ? [p.also] : [])].flatMap((x) => needOf(x) ?? []);
export interface CostLine {
  readonly part: string;
  readonly times: number;
  readonly low: number;
  readonly high: number;
}
export type Lack =
  | { readonly kind: 'need'; readonly need: NeedKey }
  /** Not said whether tax is in it. */
  | { readonly kind: 'tax'; readonly part: string }
  /** Tax comes on top, and nobody says how much. */
  | { readonly kind: 'rate' }
  /** Another currency, and nobody says what it is worth. */
  | { readonly kind: 'fx'; readonly currency: string };
export interface Cost {
  readonly low: number;
  readonly high: number;
  readonly lines: readonly CostLine[];
  readonly lacks: readonly Lack[];
}
export const counted = (o: Option): readonly Part[] => (o.parts ?? []).filter((p) => p.off !== true);
/** The number a part is paid by: of what costs so much each there is one for everybody, unless somebody says how many. */
/** "200 parcels a month", over the months it is worked out for. */
const span = (key: NeedKey, need: Need): number =>
  (key !== 'unit' && key !== 'sum') || need.each === undefined
    ? 1
    : need.month === undefined
      ? 1
      : need.month / (need.each === 'year' ? 12 : 1);
const countFor = (p: Part, key: NeedKey, need: Need): number | undefined =>
  (need[key] === undefined ? undefined : need[key] * span(key, need)) ??
  (key === 'unit' && /\b(?:each|apiece)\b/i.test(p.said ?? '') ? need.head : undefined);
/** How often a part is paid, or nothing where that number is not known. */
export function timesOf(p: Part, need: Need): number | undefined {
  const one = (per: Per): number | undefined => {
    if (per === 'once') return 1;
    const [key, k] = TIMES[per];
    const n = countFor(p, key, need);
    return n === undefined ? undefined : n * k;
  };
  const [a, b] = [one(p.per), p.also === undefined ? 1 : one(p.also)];
  return a === undefined || b === undefined ? undefined : a * b;
}
/** The tax that is usual among these options: one that a part names, where all that name one name the same. */
export function usualRate(c: Pick<Choice, 'options'>): number | undefined {
  const all = new Set(c.options.flatMap((o) => (o.parts ?? []).flatMap((p) => (p.rate !== undefined ? [p.rate] : []))));
  return all.size === 1 ? [...all][0] : undefined;
}
const cents = (n: number): number => Math.round(n * 100) / 100;
/** Does anybody say a word about tax here? Where nobody does, there is nothing to ask. */
export const taxed = (c: Pick<Choice, 'options'>): boolean => c.options.some((o) => (o.parts ?? []).some((p) => p.tax !== 'open'));
/** Nothing where it says no price at all. */
export function costOf(c: Choice, o: Option): Cost | undefined {
  const parts = counted(o);
  if (parts.length === 0) return undefined;
  const lacks: Lack[] = [];
  const lines: CostLine[] = [];
  const usual = c.need.rate ?? usualRate(c);
  const asks = taxed(c);
  let known = true;
  const lack = (l: Lack) => {
    if (!lacks.some((x) => JSON.stringify(x) === JSON.stringify(l))) lacks.push(l);
  };
  for (const p of parts) {
    const times = timesOf(p, c.need);
    if (times === undefined) {
      for (const need of needsOf(p)) if (countFor(p, need, c.need) === undefined) lack({ kind: 'need', need });
      known = false;
      continue;
    }
    const rate = p.rate ?? usual;
    const fx = p.currency === undefined || p.currency === c.currency ? 1 : c.need.fx?.[p.currency];
    if (fx === undefined) {
      lack({ kind: 'fx', currency: p.currency! });
      known = false;
      continue;
    }
    const plain = p.amount * times * fx;
    const [on, off] = rate === undefined ? [plain, plain] : [plain * (1 + rate / 100), plain / (1 + rate / 100)];
    let [low, high] = [plain, plain];
    if (c.need.tax === 'with') {
      if (p.tax === 'out') [low, high] = [on, on];
      else if (p.tax === 'open' && asks) high = on;
    } else if (p.tax === 'in') [low, high] = [off, off];
    else if (p.tax === 'open' && asks) low = off;
    if (p.tax === 'open' && asks) lack({ kind: 'tax', part: p.id });
    else if (rate === undefined && (c.need.tax === 'with' ? p.tax === 'out' : p.tax === 'in')) lack({ kind: 'rate' });
    lines.push({ part: p.id, times, low: cents(low), high: cents(high) });
  }
  const sum = (k: 'low' | 'high') => (known ? cents(lines.reduce((a, l) => a + l[k], 0)) : Number.NaN);
  return { low: sum('low'), high: sum('high'), lines, lacks };
}
/** Something is paid every month beside what is paid by the piece or as a share: how much of those is best said by the month too. */
export const byMonth = (c: Pick<Choice, 'options'>): boolean => {
  const all = c.options.filter((o) => o.aside !== true).flatMap(counted);
  const piece = (p: Part) => [p.per, p.also].some((k) => k === 'unit' || k === 'share');
  const long = (p: Part) => [p.per, p.also].some((k) => k === 'month' || k === 'week' || k === 'year');
  return all.some(piece) && all.some((p) => long(p) && !piece(p)) && !all.some((p) => long(p) && piece(p));
};
/** What has to be known to work the money out: how many people, for how long. */
export const needsAsked = (c: Choice): readonly NeedKey[] => [
  ...new Set(
    c.options
      .filter((o) => o.aside !== true)
      .flatMap((o) => counted(o).flatMap((p) => needsOf(p).filter((k) => countFor(p, k, c.need) === undefined))),
  ),
];
