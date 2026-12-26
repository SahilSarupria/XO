/**
 * ADR 0131 — a picture is a view of a table: what is added up, by what, for which rows. The view is kept, never the numbers, so it is
 * worked out afresh each time and a question asked twice gives the same number twice. What had to be left out is always said.
 */
import { adds, iso, type Column, type Table } from './table.js';
import { monthName } from './words.js';

export type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year';
/** By weekday: all the Mondays together. */
export type Step = Unit | 'weekday';
export type Period =
  /** Days that stay the same: November 2026. Either end may be open. */
  | { readonly kind: 'span'; readonly from?: string; readonly to?: string }
  /** A whole day, week, month, quarter or year, `back` before the one today is in. */
  | { readonly kind: 'whole'; readonly unit: Unit; readonly back: number }
  /** The past `n` of them, up to today. */
  | { readonly kind: 'past'; readonly unit: Unit; readonly n: number }
  /** A month by its name, where the table says no year. */
  | { readonly kind: 'named'; readonly month: number };
export type Op = 'sum' | 'average' | 'highest' | 'lowest' | 'count' | 'kinds';
export type Test =
  | { readonly column: string; readonly is: readonly string[]; readonly not?: true }
  | { readonly column: string; readonly than: 'over' | 'under' | 'least' | 'most' | 'exactly'; readonly n: number }
  | { readonly column: string; readonly empty: boolean };
export type As = 'number' | 'bars' | 'line' | 'table';
export interface View {
  readonly table: string;
  readonly as: As;
  readonly of: Op;
  /** What is added up; none for a count of rows. */
  readonly column?: string;
  readonly by?: { readonly column: string; readonly step?: Step };
  readonly where: readonly Test[];
  readonly days?: { readonly column: string; readonly period: Period };
  /** The same for another time, next to it. */
  readonly against?: 'before' | 'year_before' | Period;
  /** Only the first so many, counted from the largest or the smallest. */
  readonly top?: number;
  /** By `change`: what moved the most against the other time comes first. */
  readonly order?: 'most' | 'least' | 'change';
  /** What a usual day, week or month is, over those that have rows. */
  readonly mean?: true;
  /** The things that were asked about, among all that are shown. */
  readonly mark?: readonly string[];
  /** Of the groups, those whose figure is over or under this. */
  readonly having?: { readonly than: 'over' | 'under'; readonly n: number };
  readonly share?: true;
  readonly columns?: readonly string[];
}

const DAY = 86_400_000;
const utc = (y: number, m: number, d: number) => Date.UTC(y, m, d) / DAY;
const dateOf = (n: number) => new Date(n * DAY);
export const dayNumber = (s: string): number => Date.parse(`${s}T00:00:00Z`) / DAY;
/** The first day of the day, week (from Monday), month, quarter or year that `n` is in, `move` of them later. */
export function startOf(unit: Unit, n: number, move = 0): number {
  const d = dateOf(n);
  const [y, m] = [d.getUTCFullYear(), d.getUTCMonth()];
  switch (unit) {
    case 'day':
      return n + move;
    case 'week':
      return n - ((d.getUTCDay() + 6) % 7) + 7 * move;
    case 'month':
      return utc(y, m + move, 1);
    case 'quarter':
      return utc(y, Math.floor(m / 3) * 3 + 3 * move, 1);
    case 'year':
      return utc(y + move, 0, 1);
  }
}
export interface Span {
  readonly from: number;
  readonly to: number;
}
export function spanOf(p: Period, today: number): Span {
  switch (p.kind) {
    case 'span':
      return { from: p.from !== undefined ? dayNumber(p.from) : -Infinity, to: p.to !== undefined ? dayNumber(p.to) : Infinity };
    case 'whole':
      return { from: startOf(p.unit, today, -p.back), to: startOf(p.unit, today, 1 - p.back) - 1 };
    case 'past':
      return {
        from: p.unit === 'day' ? today - p.n + 1 : p.unit === 'week' ? today - 7 * p.n + 1 : backBy(p.unit, today, p.n) + 1,
        to: today,
      };
    case 'named':
      return { from: -Infinity, to: Infinity };
  }
}
/** The same day some months, quarters or years earlier, or the last day that month has. */
function backBy(unit: Unit, n: number, count: number): number {
  const d = dateOf(n);
  const months = unit === 'year' ? 12 * count : unit === 'quarter' ? 3 * count : count;
  const first = utc(d.getUTCFullYear(), d.getUTCMonth() - months, 1);
  const last = startOf('month', first, 1) - 1;
  return Math.min(first + d.getUTCDate() - 1, last);
}
const wholeUnit = (s: Span): Unit | undefined =>
  Number.isFinite(s.from) && Number.isFinite(s.to)
    ? (['day', 'week', 'month', 'quarter', 'year'] as const).find(
        (u) => startOf(u, s.from) === s.from && startOf(u, s.from, 1) - 1 === s.to,
      )
    : undefined;
/** What to hold it against: the month before for a month, the same days a year earlier, or as many days before. */
export function otherSpan(v: View, today: number): Span | undefined {
  if (v.against === undefined) return undefined;
  if (typeof v.against === 'object') return spanOf(v.against, today);
  if (v.days === undefined) return undefined;
  const s = spanOf(v.days.period, today);
  if (!Number.isFinite(s.from) || !Number.isFinite(s.to)) return undefined;
  if (v.against === 'year_before')
    return {
      from: backBy('year', s.from, 1),
      to:
        s.to === startOf('month', s.to, 1) - 1
          ? startOf('month', backBy('year', startOf('month', s.to), 1), 1) - 1
          : backBy('year', s.to, 1),
    };
  const u = wholeUnit(s);
  if (u === undefined) return { from: s.from - (s.to - s.from + 1), to: s.from - 1 };
  // a month that is still going on is held against as many days of the one before
  const from = startOf(u, s.from, -1);
  return { from, to: today >= s.from && today < s.to ? Math.min(from + (today - s.from), s.from - 1) : s.from - 1 };
}
const short = (n: number, year: boolean) => {
  const d = dateOf(n);
  return `${d.getUTCDate()} ${monthName(d.getUTCMonth()).slice(0, 3)}${year ? ` ${d.getUTCFullYear()}` : ''}`;
};
export function spanWords(s: Span): string {
  const u = wholeUnit(s);
  const d = dateOf(s.from);
  if (u === 'day') return short(s.from, true);
  if (u === 'month') return `${monthName(d.getUTCMonth())} ${d.getUTCFullYear()}`;
  if (u === 'quarter')
    return `${monthName(d.getUTCMonth()).slice(0, 3)} to ${monthName(dateOf(s.to).getUTCMonth()).slice(0, 3)} ${d.getUTCFullYear()}`;
  if (u === 'year') return String(d.getUTCFullYear());
  if (!Number.isFinite(s.from)) return Number.isFinite(s.to) ? `up to ${short(s.to, true)}` : 'all days';
  if (!Number.isFinite(s.to)) return `since ${short(s.from, true)}`;
  return `${short(s.from, dateOf(s.from).getUTCFullYear() !== dateOf(s.to).getUTCFullYear())} to ${short(s.to, true)}`;
}
export function periodWords(p: Period, today: number): string {
  if (p.kind === 'named') return monthName(p.month);
  const span = spanWords(spanOf(p, today));
  if (p.kind === 'whole') {
    const w = p.unit === 'day' ? ['today', 'yesterday'][p.back] : [`this ${p.unit}`, `last ${p.unit}`][p.back];
    return w === undefined ? span : `${w} (${span})`;
  }
  return p.kind === 'past' ? `the past ${p.n === 1 ? p.unit : `${p.n} ${p.unit}s`} (${span})` : span;
}

// ---- working it out ------------------------------------------------------------------------------------------------------------------

export interface Shown {
  readonly kind: 'number' | 'money' | 'percent';
  readonly sign?: string;
  readonly grouping: 'indian' | 'western';
  readonly places: 0 | 1 | 2;
}
export interface Point {
  /** What to ask for to see the rows behind it. */
  readonly key: string;
  readonly label: string;
  /** Nothing where no row says anything: not a zero. */
  readonly value: number | null;
  readonly rows: number;
  readonly was?: number | null;
  readonly share?: number;
  /** The one that was asked about. */
  readonly mark?: true;
  /** Still going on: this month so far, not a month that was bad. */
  readonly open?: true;
}
export interface Picture {
  readonly as: As;
  readonly title: string;
  /** One line a person can stop reading after. */
  readonly says?: string;
  readonly unit: Shown;
  /** All of it together, where that means something. */
  readonly value?: number | null;
  /** `value` is what a usual one of these is. */
  readonly each?: Unit;
  readonly was?: number | null;
  readonly now?: string;
  readonly then?: string;
  readonly points?: readonly Point[];
  /** What is not drawn one by one. */
  readonly others?: { readonly count: number; readonly value: number | null; readonly rows: number };
  readonly columns?: readonly string[];
  readonly rows?: readonly (readonly string[])[];
  readonly from: {
    readonly table: string;
    readonly name: string;
    readonly source: string;
    readonly rows: number;
    readonly of: number;
    readonly asOf?: string;
  };
  /** Exactly what was added up, in words. */
  readonly read: string;
  /** What could not be counted in, and why. */
  readonly leftOut: readonly { readonly why: 'no_number' | 'no_day'; readonly rows: number }[];
}
export const DRAWN = { bars: 12, points: 400, rows: 50, behind: 200 } as const;
const col = (t: Table, name: string | undefined): Column | undefined =>
  name === undefined ? undefined : t.columns.find((c) => c.name === name);
const round = (n: number) => Math.round(n * 1e6) / 1e6;

export function checkView(v: View, t: Table | undefined): string[] {
  if (t === undefined) return ['the rows it was drawn from are not here any more'];
  const out: string[] = [];
  const need = (name: string | undefined) => {
    if (name !== undefined && col(t, name) === undefined && !out.some((o) => o.includes(`“${name}”`)))
      out.push(`${t.source} has no column “${name}” any more`);
  };
  need(v.column);
  need(v.by?.column);
  need(v.days?.column);
  v.where.forEach((w) => need(w.column));
  v.columns?.forEach(need);
  if (out.length > 0) return out;
  const c = col(t, v.column);
  if (['sum', 'average', 'highest', 'lowest'].includes(v.of) && (c === undefined || !adds(c)))
    out.push(c === undefined ? 'nothing to add up is named' : `“${c.name}” holds no numbers`);
  if (v.of === 'kinds' && (c === undefined || c.says.size === 0)) out.push('nothing to count is named');
  const b = col(t, v.by?.column);
  if (b !== undefined && adds(b)) out.push(`“${b.name}” is a number, not a kind of thing`);
  if (b?.kind === 'day' && v.by?.step === undefined) out.push('days are shown by day, weekday, week, month, quarter or year');
  const d = col(t, v.days?.column);
  if (d !== undefined && d.kind !== 'day' && d.kind !== 'month') out.push(`“${d.name}” holds no days`);
  return out;
}
const passes = (t: Table, tests: readonly Test[]): ((i: number) => boolean) => {
  const each = tests.map((w) => {
    const c = col(t, w.column)!;
    const at = t.columns.indexOf(c);
    if ('is' in w) {
      const rows = new Set(w.is.flatMap((x) => c.says.get(x.toLowerCase())?.rows ?? []));
      return (i: number) => rows.has(i) !== (w.not === true);
    }
    if ('empty' in w) return (i: number) => /^\s*-?\s*$/.test(t.cells[i]![at]!) === w.empty;
    return (i: number) => {
      const n = c.values[i];
      return (
        n !== undefined &&
        (w.than === 'over'
          ? n > w.n
          : w.than === 'under'
            ? n < w.n
            : w.than === 'least'
              ? n >= w.n
              : w.than === 'most'
                ? n <= w.n
                : n === w.n)
      );
    };
  });
  return (i) => each.every((f) => f(i));
};
function rowsOf(v: View, t: Table, span: Span | undefined): { rows: number[]; noDay: number } {
  const ok = passes(t, v.where);
  const d = col(t, v.days?.column);
  const month = v.days?.period.kind === 'named' ? v.days.period.month : undefined;
  let noDay = 0;
  const rows: number[] = [];
  for (let i = 0; i < t.rows; i++) {
    if (!ok(i)) continue;
    if (d !== undefined) {
      const n = d.values[i];
      if (n === undefined) {
        noDay++;
        continue;
      }
      if (
        month !== undefined
          ? (d.kind === 'month' ? n : dateOf(n).getUTCMonth()) !== month
          : d.kind === 'day' && span !== undefined && (n < span.from || n > span.to)
      )
        continue;
    }
    rows.push(i);
  }
  return { rows, noDay };
}
function work(v: View, t: Table, rows: readonly number[]): number | null {
  if (v.of === 'count') return rows.length;
  const c = col(t, v.column)!;
  if (v.of === 'kinds') {
    const here = new Set(rows);
    return [...c.says.values()].filter((x) => x.rows.some((r) => here.has(r))).length;
  }
  const ns = rows.flatMap((i) => (c.values[i] !== undefined ? [c.values[i]!] : []));
  if (ns.length === 0) return null;
  switch (v.of) {
    case 'sum':
      return round(ns.reduce((a, b) => a + b, 0));
    case 'average':
      return round(ns.reduce((a, b) => a + b, 0) / ns.length);
    case 'highest':
      return ns.reduce((a, b) => Math.max(a, b), -Infinity);
    case 'lowest':
      return ns.reduce((a, b) => Math.min(a, b), Infinity);
  }
}
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
interface Group {
  readonly key: string;
  readonly label: string;
  readonly rows: number[];
  readonly at: number;
}
const stepLabel = (step: Unit, n: number, years: boolean): string => {
  const d = dateOf(n);
  switch (step) {
    case 'day':
    case 'week':
      return short(n, false);
    case 'month':
      return `${monthName(d.getUTCMonth()).slice(0, 3)}${years ? ` ${d.getUTCFullYear()}` : ''}`;
    case 'quarter':
      return `Q${Math.floor(d.getUTCMonth() / 3) + 1}${years ? ` ${d.getUTCFullYear()}` : ''}`;
    case 'year':
      return String(d.getUTCFullYear());
  }
};
function groupsOf(v: View, t: Table, rows: readonly number[], span: Span | undefined): Group[] {
  const c = col(t, v.by!.column)!;
  const out = new Map<string, Group>();
  const put = (key: string, label: string, at: number, i?: number) => {
    const g = out.get(key) ?? { key, label, at, rows: [] };
    if (i !== undefined) g.rows.push(i);
    out.set(key, g);
  };
  if (c.kind === 'day' && v.by!.step === 'weekday') {
    // from Monday, each there even where no row falls on it
    for (let k = 0; k < 7; k++) put(`w${k}`, WEEK[k]!, k);
    for (const i of rows) if (c.values[i] !== undefined) put(`w${(dateOf(c.values[i]!).getUTCDay() + 6) % 7}`, '', 0, i);
    return [...out.values()].sort((a, b) => a.at - b.at);
  }
  if (c.kind === 'day') {
    const step = v.by!.step as Unit;
    const days = rows.flatMap((i) => (c.values[i] !== undefined ? [c.values[i]!] : []));
    if (days.length === 0) return [];
    const [first, last] = [
      startOf(step, span !== undefined && Number.isFinite(span.from) ? span.from : days.reduce((a, b) => Math.min(a, b))),
      span !== undefined && Number.isFinite(span.to)
        ? Math.min(
            span.to,
            Math.max(
              days.reduce((a, b) => Math.max(a, b)),
              startOf(step, span.from),
            ),
          )
        : days.reduce((a, b) => Math.max(a, b)),
    ];
    const years = dateOf(first).getUTCFullYear() !== dateOf(last).getUTCFullYear() || step === 'month' || step === 'quarter';
    // a day nothing happened on is there, and empty
    for (let n = first, k = 0; n <= last && k < DRAWN.points; n = startOf(step, n, 1), k++) put(iso(n), stepLabel(step, n, years), n);
    for (const i of rows)
      if (c.values[i] !== undefined) {
        const n = startOf(step, c.values[i]!);
        put(iso(n), stepLabel(step, n, years), n, i);
      }
    return [...out.values()].sort((a, b) => a.at - b.at).slice(-DRAWN.points);
  }
  if (c.kind === 'month') {
    for (const i of rows) if (c.values[i] !== undefined) put(`m${c.values[i]!}`, monthName(c.values[i]!).slice(0, 3), c.values[i]!, i);
    return [...out.values()].sort((a, b) => a.at - b.at);
  }
  const of = new Map<number, string>();
  for (const [k, x] of c.says) for (const r of x.rows) of.set(r, k);
  for (const i of rows) {
    const k = of.get(i);
    put(k ?? '', k === undefined ? 'Not said' : c.says.get(k)!.as, 0, i);
  }
  return [...out.values()];
}

export function unitOf(v: View, t: Table): Shown {
  const c = col(t, v.column);
  const whole = v.of === 'count' || v.of === 'kinds' || c === undefined;
  const fine = !whole && c.values.some((n) => n !== undefined && !Number.isInteger(n));
  return {
    kind: whole ? 'number' : c.kind === 'money' ? 'money' : c.kind === 'percent' ? 'percent' : 'number',
    ...(!whole && c.sign !== undefined ? { sign: c.sign } : {}),
    grouping: t.grouping,
    places: whole ? 0 : fine || v.of === 'average' ? (c.kind === 'percent' ? 1 : 2) : 0,
  };
}
export function written(n: number | null, u: Shown): string {
  if (n === null) return 'nothing';
  const large = Math.abs(n) >= 1000 && u.kind === 'money';
  const s = Math.abs(n).toLocaleString(u.grouping === 'indian' ? 'en-IN' : 'en-GB', {
    minimumFractionDigits: large || Number.isInteger(n) ? 0 : Math.min(u.places, u.kind === 'money' ? 2 : 0),
    maximumFractionDigits: large ? 0 : u.places,
  });
  return `${n < 0 ? '−' : ''}${u.kind === 'money' ? (u.sign ?? '') : ''}${s}${u.kind === 'percent' ? '%' : ''}`;
}
const lower = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) && !/\s\p{Lu}/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`;
const THAN = { over: 'over', under: 'under', least: 'at least', most: 'at most', exactly: 'exactly' } as const;

export function measureWords(v: View, t: Table): string {
  const c = v.column ?? '';
  switch (v.of) {
    case 'sum':
      return c;
    case 'average':
      return `Average ${lower(c)}`;
    case 'highest':
      return `Highest ${lower(c)}`;
    case 'lowest':
      return `Lowest ${lower(c)}`;
    case 'kinds':
      return `How many: ${lower(c)}`;
    case 'count':
      return t.name;
  }
}
const testWords = (w: Test, t: Table): string =>
  'is' in w
    ? `${w.not === true ? 'not ' : ''}${w.is.map((x) => col(t, w.column)?.says.get(x.toLowerCase())?.as ?? x).join(' or ')}`
    : 'empty' in w
      ? `${w.empty ? 'no' : 'with'} ${lower(w.column)}`
      : `${lower(w.column)} ${THAN[w.than]} ${w.n.toLocaleString(t.grouping === 'indian' ? 'en-IN' : 'en-GB')}`;
export function titleOf(v: View, t: Table, today: number): string {
  const by = v.by === undefined ? '' : ` by ${v.by.step ?? lower(v.by.column)}`;
  const parts = [...v.where.map((w) => testWords(w, t)), ...(v.days !== undefined ? [periodWords(v.days.period, today)] : [])];
  const what =
    v.as === 'table' && v.by === undefined
      ? v.order !== undefined && v.column !== undefined
        ? `${t.name}, ${v.order === 'least' ? 'lowest' : 'highest'} ${lower(v.column)} first`
        : t.name
      : v.mean === true
        ? `Usual ${lower(measureWords(v, t))} in a ${v.by?.step}`
        : `${measureWords(v, t)}${by}`;
  return parts.length === 0 ? what : `${what}: ${parts.join(', ')}`;
}
/** What was added up, for a person to check: nothing here is a guess about what they meant that they cannot see. */
export function readWords(v: View, t: Table, today: number): string {
  const what =
    v.as === 'table' && v.by === undefined
      ? 'The rows'
      : v.of === 'count'
        ? 'The rows, counted'
        : v.of === 'kinds'
          ? `The different things “${v.column}” says, counted`
          : `“${v.column}”, ${{ sum: 'added up', average: 'as an average', highest: 'the highest', lowest: 'the lowest' }[v.of]}`;
  const parts = [
    ...(v.by !== undefined ? [`for each ${v.by.step !== undefined ? `${v.by.step} of “${v.by.column}”` : `“${v.by.column}”`}`] : []),
    ...v.where.map((w) => ('is' in w ? `where “${w.column}” is ${testWords(w, t)}` : `where ${testWords(w, t)}`)),
    ...(v.days !== undefined ? [`for ${periodWords(v.days.period, today)} (“${v.days.column}”)`] : []),
    ...(v.having !== undefined
      ? [`only those ${v.having.than} ${v.having.n.toLocaleString(t.grouping === 'indian' ? 'en-IN' : 'en-GB')}`]
      : []),
  ];
  return `${[what, ...parts].join(', ')}.`;
}

export function draw(v: View, t: Table, today: number): Picture {
  const span = v.days !== undefined ? spanOf(v.days.period, today) : undefined;
  const { rows, noDay } = rowsOf(v, t, span);
  const unit = unitOf(v, t);
  const c = col(t, v.column);
  const noNumber = c !== undefined && adds(c) ? rows.filter((i) => c.values[i] === undefined).length : 0;
  const other = otherSpan(v, today);
  const before =
    other === undefined
      ? undefined
      : rowsOf(
          { ...v, days: { column: v.days!.column, period: v.days!.period.kind === 'named' ? { kind: 'span' } : v.days!.period } },
          t,
          other,
        ).rows;
  const base = {
    title: titleOf(v, t, today),
    unit,
    from: { table: t.id, name: t.name, source: t.source, rows: rows.length, of: t.rows, ...(t.asOf !== undefined ? { asOf: t.asOf } : {}) },
    read: readWords(v, t, today),
    leftOut: [
      ...(noNumber > 0 ? [{ why: 'no_number' as const, rows: noNumber }] : []),
      ...(noDay > 0 ? [{ why: 'no_day' as const, rows: noDay }] : []),
    ],
    ...(before !== undefined ? { now: spanWords(span!), then: spanWords(other!) } : {}),
  };
  if (v.as === 'table' && v.by === undefined) {
    const names = v.columns ?? t.columns.slice(0, 8).map((x) => x.name);
    const at = names.map((n) => t.columns.findIndex((x) => x.name === n));
    const sorted =
      v.order !== undefined && c !== undefined
        ? [...rows].sort((a, b) => ((c.values[b] ?? -Infinity) - (c.values[a] ?? -Infinity)) * (v.order === 'least' ? -1 : 1))
        : rows;
    const cut = Math.min(v.top ?? DRAWN.rows, DRAWN.rows);
    return {
      ...base,
      as: 'table',
      says:
        rows.length === 0
          ? `No row of ${t.name} is like that.`
          : `${many(rows.length, 'row')}${rows.length > cut ? `, the first ${cut} shown` : ''}.`,
      columns: names,
      rows: sorted.slice(0, cut).map((i) => at.map((k) => t.cells[i]![k]!)),
    };
  }
  const value = work(v, t, rows);
  const was = before === undefined ? undefined : work(v, t, before);
  if (v.by === undefined) {
    return {
      ...base,
      as: 'number',
      value,
      ...(was !== undefined ? { was } : {}),
      says: numberSays(v, t, value, was, unit, rows.length, base.then),
    };
  }
  const time = col(t, v.by.column)!.kind === 'day' || col(t, v.by.column)!.kind === 'month';
  const earlier = before === undefined || time ? undefined : new Map(groupsOf(v, t, before, other).map((g) => [g.key, work(v, t, g.rows)]));
  const marked = new Set(v.mark ?? []);
  const step = v.by.step !== undefined && v.by.step !== 'weekday' ? v.by.step : undefined;
  const going = step !== undefined && step !== 'day' ? iso(startOf(step, today)) : undefined;
  let points: Point[] = groupsOf(v, t, rows, span).map((g) => ({
    key: g.key,
    label: g.label,
    ...(marked.has(g.key) ? { mark: true as const } : {}),
    ...(g.key === going ? { open: true as const } : {}),
    value: g.rows.length === 0 ? null : work(v, t, g.rows),
    rows: g.rows.length,
    ...(earlier !== undefined ? { was: earlier.get(g.key) ?? null } : {}),
  }));
  // held against another time, step by step: the first day against the first day
  if (before !== undefined && time) {
    const then = groupsOf(v, t, before, other);
    points = points.map((p, i) => ({ ...p, was: then[i] === undefined || then[i]!.rows.length === 0 ? null : work(v, t, then[i]!.rows) }));
  }
  if (!time) {
    if (v.order === 'change') {
      // what was there before and is not now has moved too
      if (before !== undefined)
        for (const g of groupsOf(v, t, before, other))
          if (!points.some((p) => p.key === g.key))
            points.push({ key: g.key, label: g.label, value: null, rows: 0, was: work(v, t, g.rows) });
      const moved = (p: Point) => Math.abs((p.value ?? 0) - (p.was ?? 0));
      points.sort((a, b) => moved(b) - moved(a) || a.label.localeCompare(b.label));
    } else {
      const way = v.order === 'least' ? 1 : -1;
      points.sort((a, b) => way * ((a.value ?? -Infinity) - (b.value ?? -Infinity)) || a.label.localeCompare(b.label));
    }
  }
  if (v.having !== undefined)
    points = points.filter((p) => p.value !== null && (v.having!.than === 'over' ? p.value > v.having!.n : p.value < v.having!.n));
  const whole = v.of === 'sum' || v.of === 'count';
  const all = points.reduce((a, p) => a + (p.value ?? 0), 0);
  const cut = time ? points.length : Math.min(v.top ?? DRAWN.bars, 50);
  const rest = points.slice(cut);
  const counted = v.of === 'count' ? points.reduce((a, p) => a + p.rows, 0) : undefined;
  if (time && (v.order === 'most' || v.order === 'least')) {
    const has = points.flatMap((p) => (p.value !== null && p.open !== true ? [p.value] : []));
    const best = has.reduce((a, b) => (v.order === 'most' ? Math.max(a, b) : Math.min(a, b)), v.order === 'most' ? -Infinity : Infinity);
    points = points.map((p) => (p.value === best && p.open !== true ? { ...p, mark: true as const } : p));
  }
  const shown = points.slice(0, cut).map((p) => ({
    ...p,
    ...(whole && !time && all > 0 && p.value !== null && points.every((x) => (x.value ?? 0) >= 0)
      ? { share: Math.round((p.value / all) * 1000) / 10 }
      : {}),
  }));
  return {
    ...base,
    // more bars than an eye can follow are a line
    as: v.as === 'number' || (v.as === 'line' && !time) ? 'bars' : v.as === 'bars' && time && points.length > 31 ? 'line' : v.as,
    ...(v.mean === true ? usual(points, v) : whole && v.having === undefined ? { value: counted ?? value } : {}),
    ...(was !== undefined && whole && v.having === undefined && v.mean === undefined ? { was } : {}),
    points: shown,
    ...(rest.length > 0
      ? {
          others: {
            count: rest.length,
            value: whole ? round(rest.reduce((a, p) => a + (p.value ?? 0), 0)) : null,
            rows: rest.reduce((a, p) => a + p.rows, 0),
          },
        }
      : {}),
    says: groupSays(v, shown, points.length, unit, time, t, value, was),
  };
}
/** A usual day is the average of the days that have rows: a day with none is said, not counted as nothing. */
const usual = (points: readonly Point[], v: View): { value?: number; each?: Unit } => {
  const has = points.flatMap((p) => (p.value !== null && p.open !== true ? [p.value] : []));
  return has.length === 0 || v.by?.step === undefined || v.by.step === 'weekday'
    ? {}
    : { value: round(has.reduce((a, b) => a + b, 0) / has.length), each: v.by.step };
};
const change = (now: number, was: number): string => {
  if (was === 0) return '';
  const p = ((now - was) / Math.abs(was)) * 100;
  const s = Math.abs(p) >= 10 ? Math.round(Math.abs(p)) : Math.round(Math.abs(p) * 10) / 10;
  return s === 0 ? 'about the same' : `${p > 0 ? 'up' : 'down'} ${s.toLocaleString('en-GB')}%`;
};
function numberSays(
  v: View,
  t: Table,
  value: number | null,
  was: number | null | undefined,
  u: Shown,
  rows: number,
  then?: string,
): string {
  if (rows === 0) return `No row of ${t.name} is like that.`;
  if (value === null) return `No row says a number in “${v.column}”.`;
  if (was === undefined) return `From ${many(rows, 'row')}.`;
  if (was === null) return `There is nothing to hold it against in ${then}.`;
  const c = change(value, was);
  return `${c === '' ? 'It was' : `${c.charAt(0).toUpperCase()}${c.slice(1)} from`} ${written(was, u)} in ${then}.`;
}
function groupSays(
  v: View,
  ps: readonly Point[],
  of: number,
  u: Shown,
  time: boolean,
  t: Table,
  value: number | null,
  was: number | null | undefined,
): string {
  const has = ps.filter((p) => p.value !== null);
  if (has.length === 0) return v.having !== undefined ? 'None of them is.' : `No row of ${t.name} is like that.`;
  if (time) {
    // what is still going on is no low point
    const over = has.filter((p) => p.open !== true);
    const of = over.length > 0 ? over : has;
    const top = of.reduce((a, b) => (b.value! > a.value! ? b : a));
    const low = of.reduce((a, b) => (b.value! < a.value! ? b : a));
    const going = over.length > 0 ? has.find((p) => p.open === true) : undefined;
    const gaps = ps.length - has.length;
    const none = `${gaps > 0 ? ` Nothing to show for ${gaps} of the ${ps.length}.` : ''}${going !== undefined ? ` ${going.label} so far: ${written(going.value, u)}.` : ''}`;
    if (v.order === 'most' || v.order === 'least')
      return `${v.order === 'most' ? `${top.label} has the most: ${written(top.value, u)}` : `${low.label} has the least: ${written(low.value, u)}`}.${none}`;
    return `${of.length === 1 ? `${top.label}: ${written(top.value, u)}.` : `Highest in ${top.label} (${written(top.value, u)}), lowest in ${low.label} (${written(low.value, u)}).`}${none}`;
  }
  const marked = ps.filter((p) => p.mark === true && p.share !== undefined);
  if (marked.length > 0)
    return `${marked.map((p) => `${p.label}: ${p.share!.toLocaleString('en-GB')}% of all, ${written(p.value, u)}`).join('. ')}.`;
  if (v.order === 'change' && value !== null && was !== undefined && was !== null) {
    const all = round(value - was);
    const top = ps[0]!;
    const by = round((top.value ?? 0) - (top.was ?? 0));
    const way = (n: number) => `${n < 0 ? 'down' : 'up'} ${written(Math.abs(n), u)}`;
    if (all === 0 && by === 0) return 'Nothing moved.';
    const s = way(all);
    return `${s.charAt(0).toUpperCase()}${s.slice(1)} in all. ${top.label} moved the most: ${way(by)}.`;
  }
  const first = ps[0]!;
  const same = ps.filter((p) => p.value === first.value);
  if (same.length === ps.length && ps.length > 1) return `All the same: ${written(first.value, u)}.`;
  const share = first.share !== undefined && of > 1 ? `, ${Math.round(first.share)}% of all` : '';
  return `${
    same.length > 1
      ? `${same
          .slice(0, 2)
          .map((p) => p.label)
          .join(' and ')} have`
      : `${first.label} has`
  } the ${v.order === 'least' ? 'least' : 'most'}: ${written(first.value, u)}${share}.`;
}

/** The rows behind a picture, or behind one bar or point of it. */
export function behind(v: View, t: Table, today: number, key?: string): { columns: string[]; rows: string[][]; count: number } {
  const span = v.days !== undefined ? spanOf(v.days.period, today) : undefined;
  let rows: readonly number[] = rowsOf(v, t, span).rows;
  if (key !== undefined && v.by !== undefined) rows = groupsOf(v, t, rows, span).find((g) => g.key === key)?.rows ?? [];
  return { columns: t.columns.map((c) => c.name), rows: rows.slice(0, DRAWN.behind).map((i) => [...t.cells[i]!]), count: rows.length };
}
