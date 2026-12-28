/**
 * ADR 0156 — which option comes first by what counts for the person who chooses, and what would change that. Nothing here depends on the order in which
 * the options were named. What nobody said is never filled in: it is a stretch from the worst to the best that is known here, and is named where it could
 * change the answer.
 */
import { COST, WEIGHT, type Aspect, type Choice, type Level, type Must, type NeedKey, type Option } from './model.js';
import { costOf, needsAsked, type Cost } from './cost.js';

/** What is known of an option in one respect, as numbers: more is not always better. */
export interface Span {
  readonly low: number;
  readonly high: number;
}
export interface Held {
  /** How good it is in this respect among the options here, from 0 to 1; a stretch where something is not known. */
  readonly low: number;
  readonly high: number;
  readonly open: boolean;
}
export interface OptionNow {
  readonly id: string;
  /** How much of what counts it has, from 0 to 1, half way where something is open. */
  readonly has: number;
  readonly low: number;
  readonly high: number;
  /** What each respect adds to that. */
  readonly blocks: readonly { readonly aspect: string; readonly has: number; readonly most: number; readonly open: boolean }[];
  readonly cost?: Cost;
  /** Not in the running: it misses something that has to be, or was left aside. */
  readonly out?: { readonly why: 'must'; readonly aspect: string } | { readonly why: 'aside' };
  /** Something that has to be is not said of it. */
  readonly unsure?: readonly string[];
  /** Another one is at least as good in all that counts, and better in something. */
  readonly beaten?: string;
}
export type Turn =
  /** Counted so much, another would be first. */
  | { readonly kind: 'counts'; readonly aspect: string; readonly level: Level; readonly first: string }
  /** At this price that one would be first. */
  | { readonly kind: 'price'; readonly option: string; readonly to: number; readonly by: number }
  /** For so many people, or so many months, another would be first. */
  | { readonly kind: 'need'; readonly need: NeedKey; readonly at: number; readonly first: string }
  /** Were this no must, that one would be first. */
  | { readonly kind: 'must'; readonly aspect: string; readonly first: string };
export interface Gap {
  readonly option: string;
  readonly aspect: string;
  /** Knowing it could put another one first. */
  readonly matters: boolean;
  /** What is not known of the price. */
  readonly tax?: true;
}
export interface ChoiceNow {
  /** Those in the running, the one with most of what counts first; then those that are out. */
  readonly order: readonly OptionNow[];
  readonly first?: string;
  /** So close to the first that nothing tells them apart. */
  readonly level: readonly string[];
  /** The first stays first with a price this much higher. */
  readonly room?: number;
  readonly turns: readonly Turn[];
  readonly gaps: readonly Gap[];
  /** Numbers without which no price can be worked out. */
  readonly asks: readonly NeedKey[];
  /** Nothing that counts tells the options apart yet. */
  readonly blank?: true;
}
/** Closer than this is as good as the same. */
export const LEVEL = 0.02;
/** A difference is held against the whole range, and against part of the thing itself: 20 grams of a laptop are not what 20 grams of a letter are. */
const SHARE = 0.3;
const DAY = 86_400_000;
export const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);

export function spanOf(c: Choice, o: Option, a: Aspect, costs: ReadonlyMap<string, Cost | undefined>): Span | undefined {
  if (a.id === COST) {
    const x = costs.get(o.id);
    return x === undefined || Number.isNaN(x.low) ? undefined : { low: x.low, high: x.high };
  }
  const v = o.values[a.id];
  if (v === undefined) return undefined;
  const n =
    v.like !== undefined
      ? v.like
      : typeof v.v === 'number'
        ? v.v
        : typeof v.v === 'boolean'
          ? Number(v.v)
          : typeof v.v === 'string' && a.kind === 'date'
            ? dayNumber(v.v)
            : undefined;
  return n === undefined ? undefined : { low: n, high: n };
}
const costsOf = (c: Choice): ReadonlyMap<string, Cost | undefined> => new Map(c.options.map((o) => [o.id, costOf(c, o)]));

/** Whether an option has what has to be: yes, no, or not said. */
export function meets(c: Choice, o: Option, a: Aspect, costs: ReadonlyMap<string, Cost | undefined> = costsOf(c)): boolean | undefined {
  const m = a.must as Must;
  const s = spanOf(c, o, a, costs);
  if (s === undefined) return undefined;
  const want = typeof m.value === 'boolean' ? Number(m.value) : typeof m.value === 'string' ? dayNumber(m.value) : m.value;
  const holds = (x: number) => (m.op === 'least' ? x >= want - 1e-9 : m.op === 'most' ? x <= want + 1e-9 : x === want);
  const [a1, b1] = [holds(s.low), holds(s.high)];
  return a1 === b1 ? a1 : undefined;
}
/** The respects that can be counted at all: it is known which way is better. */
export const weighed = (c: Choice): readonly Aspect[] =>
  c.aspects.filter((a) => a.counts > 0 && (a.better !== 'open' || a.kind === 'words'));

interface Table {
  readonly held: ReadonlyMap<string, ReadonlyMap<string, Held>>;
  readonly live: readonly Option[];
  readonly costs: ReadonlyMap<string, Cost | undefined>;
  readonly out: ReadonlyMap<string, NonNullable<OptionNow['out']>>;
  readonly unsure: ReadonlyMap<string, readonly string[]>;
}
/** Every option in every respect, from 0 (the worst here) to 1 (the best here). */
export function tableOf(c: Choice, of: readonly Aspect[] = weighed(c)): Table {
  const costs = costsOf(c);
  const out = new Map<string, NonNullable<OptionNow['out']>>();
  const unsure = new Map<string, readonly string[]>();
  for (const o of c.options) {
    if (o.aside === true) {
      out.set(o.id, { why: 'aside' });
      continue;
    }
    const musts = c.aspects.filter((a) => a.must !== undefined).map((a) => ({ a, ok: meets(c, o, a, costs) }));
    const no = musts.find((m) => m.ok === false);
    if (no !== undefined) out.set(o.id, { why: 'must', aspect: no.a.id });
    const open = musts.filter((m) => m.ok === undefined).map((m) => m.a.id);
    if (open.length > 0) unsure.set(o.id, open);
  }
  const live = c.options.filter((o) => !out.has(o.id));
  const held = new Map<string, Map<string, Held>>(c.options.map((o) => [o.id, new Map()]));
  for (const a of of) {
    const spans = new Map(live.map((o) => [o.id, spanOf(c, o, a, costs)]));
    const seen = [...spans.values()].flatMap((s) => (s === undefined ? [] : [s.low, s.high]));
    if (seen.length === 0) continue;
    const [least, most] = [Math.min(...seen), Math.max(...seen)];
    const yes = a.kind === 'yes';
    const size = a.kind === 'date' ? 14 : a.kind === 'words' ? 2 : yes ? 1 : (SHARE * (Math.abs(least) + Math.abs(most))) / 2;
    const range = Math.max(most - least, size) || 1;
    const more = a.kind === 'words' || a.better === 'more';
    // yes and no are measured on their own, so that a yes that all have is no merit of one
    const good = (x: number) => (more ? 1 - (most - x) / range : 1 - (x - least) / range);
    for (const o of live) {
      const s = spans.get(o.id);
      const [p, q] = s === undefined ? (yes ? [good(0), good(1)] : [good(least), good(most)]) : [good(s.low), good(s.high)];
      held.get(o.id)!.set(a.id, { low: Math.min(p, q), high: Math.max(p, q), open: s === undefined || s.low !== s.high });
    }
  }
  return { held, live, costs, out, unsure };
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
/** The names decide where nothing else does, so that the order in which they were given never does. */
const byName = (c: Choice) => (a: string, b: string) => {
  const [x, y] = [c.options.find((o) => o.id === a)!.name, c.options.find((o) => o.id === b)!.name];
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : 1;
};
type Pick1 = (h: Held, option: string, aspect: string) => number;
const middle: Pick1 = (h) => (h.low + h.high) / 2;

/** How much of what counts an option has, with every open place read as `pick` says. */
function totals(t: Table, of: readonly Aspect[], weight: (a: Aspect) => number, pick: Pick1): Map<string, number> {
  const all = of.reduce((n, a) => n + ([...t.held.values()].some((h) => h.has(a.id)) ? weight(a) : 0), 0);
  return new Map(
    t.live.map((o) => {
      const h = t.held.get(o.id)!;
      const n = of.reduce((x, a) => x + (h.has(a.id) ? weight(a) * pick(h.get(a.id)!, o.id, a.id) : 0), 0);
      return [o.id, all === 0 ? 0 : n / all];
    }),
  );
}
const best = (c: Choice, sums: ReadonlyMap<string, number>): string | undefined =>
  [...sums].sort(([a, x], [b, y]) => (near(x, y) ? byName(c)(a, b) : y - x))[0]?.[0];
const own = (a: Aspect): number => WEIGHT[a.counts];

/** Only which one is first: for trying what would change it. */
export function firstOf(c: Choice): string | undefined {
  const of = weighed(c);
  const t = tableOf(c, of);
  const sums = totals(t, of, own, middle);
  return [...sums.values()].every((x) => near(x, [...sums.values()][0] ?? 0)) && sums.size > 1 ? undefined : best(c, sums);
}
/** First, and plainly so. */
const leads = (c: Choice, id: string): boolean => {
  const of = weighed(c);
  const sums = totals(tableOf(c, of), of, own, middle);
  const mine = sums.get(id);
  return mine !== undefined && [...sums].every(([o, x]) => o === id || mine - x > LEVEL / 2);
};
export const withLevel = (c: Choice, id: string, level: Level): Choice => ({
  ...c,
  aspects: c.aspects.map((a) => (a.id === id ? { ...a, counts: level } : a)),
});
const withPrice = (c: Choice, id: string, factor: number): Choice => ({
  ...c,
  options: c.options.map((o) => (o.id === id ? { ...o, parts: (o.parts ?? []).map((p) => ({ ...p, amount: p.amount * factor })) } : o)),
});
/** A round number near this one: 130, not 127.41. */
export function round(n: number, up: boolean): number {
  if (n <= 0) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1) * (n < 10 ? 0.1 : 1);
  const x = (up ? Math.ceil(n / step - 1e-9) : Math.floor(n / step + 1e-9)) * step;
  return Math.round(x * 100) / 100;
}
const priced = (o: Option): boolean => (o.parts ?? []).some((p) => p.off !== true && p.amount > 0);

function turnsOf(c: Choice, first: string, order: readonly string[], costs: ReadonlyMap<string, Cost | undefined>): Turn[] {
  const out: Turn[] = [];
  // what counts more, or less: the smallest step that changes the answer
  const steps = c.aspects
    .filter((a) => a.better !== 'open' || a.kind === 'words')
    .flatMap((a) => {
      const found = ([0, 1, 2, 3] as const)
        .filter((l) => l !== a.counts)
        .sort((x, y) => Math.abs(x - a.counts) - Math.abs(y - a.counts) || y - x)
        .flatMap((level): (Turn & { kind: 'counts'; far: number })[] => {
          const next = withLevel(c, a.id, level);
          const f = weighed(next).length === 0 ? undefined : firstOf(next);
          return f !== undefined && f !== first && leads(next, f)
            ? [{ kind: 'counts', aspect: a.id, level, first: f, far: Math.abs(level - a.counts) }]
            : [];
        });
      return found.slice(0, 1).map((t) => ({ t, name: a.name }));
    })
    .sort((a, b) => a.t.far - b.t.far || (a.name < b.name ? -1 : 1));
  out.push(...steps.slice(0, 4).map(({ t: { far: _far, ...t } }): Turn => t));
  // a price at which another would be first
  if ((c.aspects.find((a) => a.id === COST)?.counts ?? 0) > 0)
    for (const id of order.slice(0, 4)) {
      if (id === first) continue;
      const cost = costs.get(id);
      if (cost === undefined || !(cost.high > 0) || !priced(c.options.find((o) => o.id === id)!)) continue;
      let [bad, ok] = [1, 0.5];
      if (!leads(withPrice(c, id, ok), id)) continue;
      for (let i = 0; i < 24; i++) {
        const m = (bad + ok) / 2;
        if (leads(withPrice(c, id, m), id)) ok = m;
        else bad = m;
      }
      const by = round(cost.high * (1 - ok), true);
      const to = Math.round((cost.high - by) * 100) / 100;
      if (to > 0 && leads(withPrice(c, id, to / cost.high), id)) out.push({ kind: 'price', option: id, to, by });
    }
  // how many, or how long, until another one is better
  for (const need of ['head', 'month', 'hour', 'day', 'unit', 'sum'] as const) {
    const n = c.need[need];
    if (n === undefined || !c.options.some((o) => (o.parts ?? []).some((p) => p.off !== true && p.per !== 'once'))) continue;
    const at = (k: number) => firstOf({ ...c, need: { ...c.need, [need]: k } });
    const most = need === 'month' ? 120 : Math.max(10, n * 4);
    const look = (dir: 1 | -1): Turn | undefined => {
      const last = dir === 1 ? most : 1;
      // the nearest number at which it turns; the steps grow, and the last one is gone through one by one
      let [a, step] = [n, 1];
      while (a !== last) {
        const b = dir === 1 ? Math.min(last, a + step) : Math.max(last, a - step);
        if (at(b) !== first) {
          let [lo, hi] = [a, b];
          while (Math.abs(hi - lo) > 1) {
            const m = Math.round((lo + hi) / 2);
            if (at(m) !== first) hi = m;
            else lo = m;
          }
          const f = at(hi);
          return f === undefined ? undefined : { kind: 'need', need, at: hi, first: f };
        }
        a = b;
        step = Math.max(1, Math.floor(step * 1.5));
      }
      return undefined;
    };
    if (Number.isInteger(n)) out.push(...[look(1), look(-1)].flatMap((t) => t ?? []));
  }
  for (const a of c.aspects.filter((x) => x.must !== undefined)) {
    const next: Choice = { ...c, aspects: c.aspects.map(({ must, ...x }) => (x.id === a.id || must === undefined ? x : { ...x, must })) };
    const f = firstOf(next);
    if (f !== undefined && f !== first && leads(next, f)) out.push({ kind: 'must', aspect: a.id, first: f });
  }
  return out;
}

/** How much dearer the first could be and still be first. */
function roomOf(c: Choice, first: string, cost: Cost | undefined): number | undefined {
  if (cost === undefined || !(cost.high > 0) || (c.aspects.find((a) => a.id === COST)?.counts ?? 0) === 0) return undefined;
  const holds = (k: number) => firstOf(withPrice(c, first, k)) === first;
  if (holds(3)) return undefined;
  let [ok, bad] = [1, 3];
  for (let i = 0; i < 24; i++) {
    const m = (ok + bad) / 2;
    if (holds(m)) ok = m;
    else bad = m;
  }
  const by = round(cost.high * (ok - 1), false);
  return by > 0 && holds(1 + by / cost.high) ? by : undefined;
}

export function lookAt(c: Choice): ChoiceNow {
  const of = weighed(c);
  const t = tableOf(c, of);
  const asks = needsAsked(c);
  const [mid, lows, highs] = [totals(t, of, own, middle), totals(t, of, own, (h) => h.low), totals(t, of, own, (h) => h.high)];
  const all = of.reduce((n, a) => n + ([...t.held.values()].some((h) => h.has(a.id)) ? own(a) : 0), 0);
  const names = byName(c);
  const live = [...mid].sort(([a, x], [b, y]) => (near(x, y) ? names(a, b) : y - x)).map(([id]) => id);
  const values = [...mid.values()];
  const blank = c.people === true || all === 0 || (live.length > 1 && values.every((x) => near(x, values[0]!)));
  const beatenBy = (id: string): string | undefined =>
    live.find((other) => {
      if (other === id) return false;
      const [mine, its] = [t.held.get(id)!, t.held.get(other)!];
      const both = of.filter((a) => mine.has(a.id));
      return (
        both.length > 0 &&
        both.every((a) => mine.get(a.id)!.high <= its.get(a.id)!.low + 1e-9) &&
        both.some((a) => mine.get(a.id)!.high < its.get(a.id)!.low - 1e-9)
      );
    });
  const now = (id: string): OptionNow => {
    const h = t.held.get(id)!;
    const cost = t.costs.get(id);
    const beaten = t.out.has(id) || blank ? undefined : beatenBy(id);
    return {
      id,
      has: mid.get(id) ?? 0,
      low: lows.get(id) ?? 0,
      high: highs.get(id) ?? 0,
      blocks: t.out.has(id)
        ? []
        : of
            .filter((a) => h.has(a.id))
            .map((a) => ({
              aspect: a.id,
              has: all === 0 ? 0 : (own(a) * middle(h.get(a.id)!, id, a.id)) / all,
              most: all === 0 ? 0 : own(a) / all,
              open: h.get(a.id)!.open,
            })),
      ...(cost !== undefined ? { cost } : {}),
      ...(t.out.has(id) ? { out: t.out.get(id)! } : {}),
      ...(t.unsure.has(id) ? { unsure: t.unsure.get(id)! } : {}),
      ...(beaten !== undefined ? { beaten } : {}),
    };
  };
  const order = [
    ...(c.people === true ? c.options.filter((o) => !t.out.has(o.id)).map((o) => o.id) : live),
    ...c.options
      .filter((o) => t.out.has(o.id))
      .map((o) => o.id)
      .sort(names),
  ].map(now);
  if (blank) return { order, level: [], turns: [], gaps: gapsOf(c, t, undefined), asks, blank: true };
  const first = live[0];
  if (first === undefined) return { order, level: [], turns: turnsOfNone(c), gaps: [], asks };
  const level = live.slice(1).filter((id) => mid.get(first)! - mid.get(id)! <= LEVEL);
  const room = live.length > 1 && level.length === 0 ? roomOf(c, first, t.costs.get(first)) : undefined;
  return {
    order,
    first,
    level,
    ...(room !== undefined ? { room } : {}),
    turns: live.length > 1 || c.aspects.some((a) => a.must !== undefined) ? turnsOf(c, first, live, t.costs) : [],
    gaps: gapsOf(c, t, first),
    asks,
  };
}
/** Nothing is left in the running: which one thing that has to be keeps them out. */
function turnsOfNone(c: Choice): Turn[] {
  return c.aspects
    .filter((a) => a.must !== undefined)
    .flatMap((a): Turn[] => {
      const next: Choice = { ...c, aspects: c.aspects.map(({ must, ...x }) => (x.id === a.id || must === undefined ? x : { ...x, must })) };
      const f = firstOf(next) ?? (tableOf(next).live.length === 1 ? tableOf(next).live[0]!.id : undefined);
      return f === undefined ? [] : [{ kind: 'must', aspect: a.id, first: f }];
    });
}
/** What was not said, and whether saying it could put another one first. */
function gapsOf(c: Choice, t: Table, first: string | undefined): Gap[] {
  const out: Gap[] = [];
  const of = weighed(c);
  for (const o of t.live)
    for (const a of c.aspects) {
      const counts = of.includes(a);
      if (!counts && a.must === undefined) continue;
      const h = t.held.get(o.id)!.get(a.id);
      const must = t.unsure.get(o.id)?.includes(a.id) === true;
      if (h?.open !== true && !must) continue;
      // nobody said it of any of them: then it tells them apart in nothing that is known
      if (h === undefined && !must) continue;
      const tax = a.id === COST && (t.costs.get(o.id)?.lacks.some((l) => l.kind === 'tax') ?? false);
      let matters = must;
      if (!matters && first !== undefined && h !== undefined)
        matters = [h.low, h.high].some((x) => {
          const sums = totals(t, of, own, (y, option, aspect) => (option === o.id && aspect === a.id ? x : middle(y, option, aspect)));
          const f = best(c, sums);
          return f !== first && sums.get(f!)! - sums.get(first)! > LEVEL / 2;
        });
      out.push({ option: o.id, aspect: a.id, matters, ...(tax ? { tax: true as const } : {}) });
    }
  return out.sort((a, b) => Number(b.matters) - Number(a.matters));
}
