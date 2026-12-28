/** ADR 0156 — amounts, values and what would change the answer, in as few words as they need. */
import { dayWords } from '@xo/roads';
import { costOf, needsAsked, needsOf, timesOf } from './cost.js';
import type { Side } from './duel.js';
import { COST, type Aspect, type Choice, type Level, type Must, type Need, type NeedKey, type Part, type Value } from './model.js';
import { spanOf, type ChoiceNow, type Turn } from './look.js';

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
export function money(n: number, currency = ''): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005 && (Math.abs(n) >= 1 || n === 0);
  // a tenth of a penny counts where one pays for thousands of them
  const fine = Math.abs(n) < 1 && Math.abs(n * 100 - Math.round(n * 100)) > 1e-6;
  const s = Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : fine ? 4 : 2 });
  return `${n < 0 ? '−' : ''}${/^\p{L}/u.test(currency) ? `${currency} ` : currency}${s}`;
}
const PER: Readonly<Record<Part['per'], string>> = {
  once: 'once',
  head: 'a person',
  hour: 'an hour',
  day: 'a day',
  week: 'a week',
  month: 'a month',
  year: 'a year',
  unit: 'each',
  share: 'percent of it',
};
export const perWords = (p: Pick<Part, 'per' | 'also' | 'thing'>): string =>
  `${p.per === 'unit' && p.thing !== undefined ? `a ${p.thing}`.replace(/^a (?=[aeiou])/, 'an ') : PER[p.per]}${p.also !== undefined ? ` ${PER[p.also].replace(/^an? /, 'and ')}` : ''}`;
const NEED: Readonly<Record<NeedKey, readonly [string, string]>> = {
  head: ['person', 'people'],
  hour: ['hour', 'hours'],
  day: ['day', 'days'],
  month: ['month', 'months'],
  unit: ['piece', 'pieces'],
  sum: ['', ''],
};
/** What is paid for one by one, where all of them speak of the same: a parcel. */
export const thingOf = (c: Choice): string | undefined => {
  const all = new Set(
    c.options.flatMap((o) => (o.parts ?? []).filter((p) => p.off !== true && (p.per === 'unit' || p.also === 'unit')).map((p) => p.thing)),
  );
  return all.size === 1 ? [...all][0] : undefined;
};
export const needWords = (k: NeedKey, n: number, thing?: string, currency?: string): string =>
  k === 'sum'
    ? money(n, currency)
    : k === 'unit' && thing !== undefined
      ? plural(n, thing, /[²2hz]$|kWh/i.test(thing) ? thing : `${thing}s`)
      : plural(n, ...NEED[k]);
/** "for 80 people and 12 months, tax included": what the money is worked out for. */
export function forWords(c: Choice): string {
  const used = new Set(c.options.flatMap((o) => (o.parts ?? []).filter((p) => p.off !== true).flatMap(needsOf)));
  const says = (keys: readonly NeedKey[]): string => {
    const all = keys
      .filter((k) => used.has(k) && c.need[k] !== undefined)
      .map((k) =>
        k === 'month' && c.need.month === 1 && every !== undefined ? 'one month' : needWords(k, c.need[k]!, thingOf(c), c.currency),
      );
    return all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`;
  };
  // "250 payments and £5,000 a month, over 12 months"
  const every = c.need.each;
  if (every !== undefined && (used.has('unit') || used.has('sum'))) {
    const [often, long] = [says(['unit', 'sum']), says(['head', 'hour', 'day', 'month'])];
    if (often !== '') return `for ${often} a ${every}${long === '' ? '' : `, over ${long}`}`;
  }
  const all = says(['head', 'unit', 'sum', 'hour', 'day', 'month']);
  return all === '' ? '' : `for ${all}`;
}
/** "£640 × 12, and 20% tax": how a piece of the price came about. */
export function partWords(p: Part, c: Choice): string {
  const n = timesOf(p, c.need);
  const cur = p.currency ?? c.currency;
  if (p.per === 'share') return `${num(p.amount)}%${n === undefined ? '' : ` of ${money(Math.round(n * 100), cur)}`}`;
  const times = n === undefined || p.per === 'once' ? '' : ` × ${Math.round(n * 100) / 100}`;
  return `${money(p.amount, cur)}${times}`;
}
export const costWords = (c: Choice, id: string): string | undefined => {
  const x = costOf(
    c,
    c.options.find((o) => o.id === id)!,
  );
  return x === undefined || Number.isNaN(x.low)
    ? undefined
    : x.low === x.high
      ? money(x.low, c.currency)
      : `${money(x.low, c.currency)} to ${money(x.high, c.currency)}`;
};
const num = (n: number): string => (Math.round(n * 100) / 100).toLocaleString('en-GB');
const unitOf = (a: Pick<Aspect, 'unit'>, n: number): string => {
  if (a.unit === undefined) return '';
  if (a.unit === '%') return '%';
  const one = n === 1 && /^(?:hours|days|weeks|months|years|nights|users|stars)$/.test(a.unit) ? a.unit.slice(0, -1) : a.unit;
  return ` ${one === 'people' && n === 1 ? 'person' : one}`;
};
export function valueWords(a: Pick<Aspect, 'kind' | 'unit' | 'id'>, v: Pick<Value, 'v' | 'said' | 'like'>, currency?: string): string {
  if (typeof v.v === 'boolean') return v.v ? 'yes' : 'no';
  if (typeof v.v === 'number') {
    if (a.kind === 'money') return money(v.v, currency);
    // "low", "very good": the word says more than its number
    if (
      a.unit === undefined &&
      /^\p{L}/u.test(v.said) &&
      v.said.length < 24 &&
      !/\d|^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.test(v.said) &&
      v.v !== 0
    )
      return v.said.toLowerCase();
    if (v.v === 0 && a.unit !== undefined && !/\d/.test(v.said)) return 'none';
    // "3 months" where the others count in weeks: as it was said
    if (a.unit !== undefined && !Number.isInteger(v.v) && /^\d[\d.,]*\s\p{L}+$/u.test(v.said.trim()) && !v.said.includes(a.unit))
      return v.said.trim();
    return `${num(v.v)}${unitOf(a, v.v)}`;
  }
  if (typeof v.v === 'string' && a.kind === 'date') return dayWords(v.v);
  return v.said;
}
export function mustWords(a: Aspect, m: Must, currency?: string): string {
  if (typeof m.value === 'boolean') return m.value ? 'a must' : 'must not be';
  if (m.as !== undefined) return `${m.as} or better`;
  const v =
    typeof m.value === 'string'
      ? dayWords(m.value)
      : a.kind === 'money'
        ? money(m.value, currency)
        : `${num(m.value)}${unitOf(a, m.value)}`;
  return a.kind === 'date'
    ? m.op === 'least'
      ? `from ${v}`
      : `by ${v}`
    : m.op === 'least'
      ? `at least ${v}`
      : m.op === 'most'
        ? `at most ${v}`
        : v;
}
export const LEVELS: Readonly<Record<Level, string>> = { 0: 'does not count', 1: 'counts a little', 2: 'counts', 3: 'counts a lot' };
const nameOf = (c: Choice, id: string): string => c.options.find((o) => o.id === id)?.name ?? '';
const aspectName = (c: Choice, id: string): string => (id === COST ? 'the price' : `“${c.aspects.find((a) => a.id === id)?.name ?? ''}”`);

/** What one has over the other in a respect: "£240 less", "5 min instead of 18 min", "parking". */
export function sideWords(c: Choice, s: Side, better: string, other: string): string {
  const a = c.aspects.find((x) => x.id === s.aspect)!;
  if (a.id === COST && s.by !== undefined) return `${money(s.by, c.currency)} less`;
  const [x, y] = [c.options.find((o) => o.id === better)!.values[a.id], c.options.find((o) => o.id === other)!.values[a.id]];
  if (x === undefined || y === undefined) return a.name;
  if (a.kind === 'yes') return x.v === true ? a.name : `no ${a.name.charAt(0).toLowerCase()}${a.name.slice(1)}`;
  return `${a.name}: ${valueWords(a, x, c.currency)}, not ${valueWords(a, y, c.currency)}`;
}
export function turnWords(t: Turn, c: Choice): string {
  if (t.kind === 'price') return `${nameOf(c, t.option)}, at ${money(t.to, c.currency)} instead of ${costWords(c, t.option) ?? ''}`;
  if (t.kind === 'counts')
    return `${nameOf(c, t.first)}, if ${aspectName(c, t.aspect)} ${t.level === 0 ? 'did not count' : t.level === 1 ? 'counted little' : t.level === 2 ? 'counted' : 'counted a lot'}`;
  if (t.kind === 'must') return `${nameOf(c, t.first)}, if ${aspectName(c, t.aspect)} were no must`;
  const more = t.at > (c.need[t.need] ?? 0);
  return `${nameOf(c, t.first)}, ${more ? 'from' : 'up to'} ${needWords(t.need, t.at, thingOf(c), c.currency)}${more ? ' on' : ''}`;
}
/** "Which one has the longest guarantee?", from the most of it to the least; of people it says what each has, in the order they were named in. */
export function bestWords(
  c: Choice,
  aspect: string,
  way: 'more' | 'less',
): { readonly said: string; readonly option?: string } | undefined {
  const a = c.aspects.find((x) => x.id === aspect);
  if (a === undefined) return undefined;
  const live = c.options.filter((o) => o.aside !== true);
  const costs = new Map(live.map((o) => [o.id, a.id === COST ? costOf(c, o) : undefined]));
  const has = live.flatMap((o) => {
    const s = spanOf(c, o, a, costs);
    if (s === undefined || Number.isNaN(s.low)) return [];
    const words = a.id === COST ? costWords(c, o.id) : valueWords(a, o.values[a.id]!, c.currency);
    return words === undefined ? [] : [{ o, n: (s.low + s.high) / 2, words }];
  });
  if (has.length === 0) return undefined;
  const none = live.filter((o) => !has.some((x) => x.o === o)).map((o) => o.name);
  const open = none.length === 0 ? '' : ` Not said for ${none.length > 3 ? `${none.length} of them` : none.join(' and ')}.`;
  if (c.people === true) return { said: `${has.map((x) => `${x.o.name}: ${x.words}`).join('; ')}.${open}` };
  const list = [...has].sort((x, y) => (way === 'more' ? y.n - x.n : x.n - y.n));
  const top = list.filter((x) => Math.abs(x.n - list[0]!.n) < 1e-9);
  const rest = list.slice(top.length, top.length + 3);
  const head =
    top.length === list.length && top.length > 1
      ? `They are the same there: ${top[0]!.words}.`
      : `${top.map((x) => x.o.name).join(' and ')}: ${top[0]!.words}.`;
  return {
    said: `${head}${rest.length === 0 ? '' : ` Then ${rest.map((x) => `${x.o.name}, ${x.words}`).join('; ')}.`}${open}`,
    ...(top.length === 1 ? { option: top[0]!.o.id } : {}),
  };
}
/** Which one comes first, in one sentence. */
export function firstWords(c: Choice, now: ChoiceNow): string {
  if (c.people === true) return 'XO lays people side by side and puts them in no order.';
  if (now.first === undefined) {
    if (now.order.length > 0 && now.order.every((o) => o.out !== undefined)) return 'None of them has everything it has to have.';
    return 'Nothing that is known tells them apart yet.';
  }
  const level = now.level.map((id) => nameOf(c, id));
  // for how many or how long is still open
  if (needsAsked(c).length > 0) return `So far ${nameOf(c, now.first)} is ahead.`;
  return level.length > 0
    ? `${nameOf(c, now.first)} and ${level.length > 1 ? plural(level.length, 'other') : level[0]!} are as good as level.`
    : `${nameOf(c, now.first)} comes first.`;
}
/** What came of a change: another one is first, or the first stays first. */
export function movedWords(c: Choice, was: ChoiceNow, now: ChoiceNow): string {
  if (now.first === undefined) return firstWords(c, now);
  if (was.first === now.first && was.level.length === 0 && now.level.length === 0) return `${nameOf(c, now.first)} stays first.`;
  if (now.level.length > 0) return firstWords(c, now);
  return was.first === undefined || was.first === now.first ? firstWords(c, now) : `Now ${nameOf(c, now.first)} comes first.`;
}
export const needOnly = ({ tax: _t, rate: _r, fx: _f, guess: _g, each: _e, ...n }: Need): Partial<Record<NeedKey, number>> => n;
