/**
 * ADR 0148 — who goes where. Whatever is put somewhere is a unit: a person, a guest, a job. Whatever takes them is a place: the late shift on
 * Friday, a table, a group, twenty minutes on Thursday. What may be and what is wanted are rules. A rule that must hold is never broken to fill
 * a place: the place stays empty instead, and says why.
 */
/** When somebody can: on these days of the week, or on these dates; never on those they are away. */
export interface Free {
  /** 0 is Sunday. */
  readonly days?: readonly number[];
  readonly dates?: readonly string[];
  readonly off?: readonly { readonly from: string; readonly to: string }[];
  /** Only these parts of a day, by the name the plan gives them. */
  readonly rows?: readonly string[];
}
export interface Unit {
  readonly id: string;
  readonly label: string;
  /** What the rules look at: the values of its row. */
  readonly values: Readonly<Record<string, string>>;
  readonly free?: Free;
  /** At most so many places, whatever the plan's own number is. */
  readonly most?: number;
  /** How big it is, where what is shared out is an amount: hours, money, kilometres. */
  readonly weight?: number;
}
export interface Place {
  readonly id: string;
  /** Across: the day, the group. */
  readonly col: string;
  /** Down: the part of the day; nothing where there is only one. */
  readonly row?: string;
  readonly day?: string;
  /** Minutes since midnight. */
  readonly from?: number;
  readonly to?: number;
  readonly min: number;
  readonly max: number;
}
/** Some of the units: these ones, or all with one of these values. */
export type Pick = { readonly ids: readonly string[] } | { readonly column: string; readonly values: readonly string[] };
/** Some of the places. */
export interface Spot {
  readonly days?: readonly number[];
  readonly dates?: readonly string[];
  readonly rows?: readonly string[];
  readonly cols?: readonly string[];
}
export type Rule = { readonly id: string; readonly off?: true } &
  /** Of these places only, where some are said: at most two nights. */
  (
    | { readonly kind: 'most'; readonly n: number; readonly per: 'all' | 'week'; readonly who?: Pick; readonly where?: Spot }
    | { readonly kind: 'least'; readonly n: number; readonly per: 'all' | 'week'; readonly who?: Pick }
    /** Hours between the end of one and the beginning of the next. */
    | { readonly kind: 'rest'; readonly hours: number }
    /** Nobody on the one, and on the other the day after: not a late one and then an early one. */
    | { readonly kind: 'next'; readonly first: string; readonly then: string }
    /** Days in a row, or weeks: not two weekends running. */
    | { readonly kind: 'row'; readonly n: number; readonly of?: 'week' }
    | { readonly kind: 'not'; readonly who: Pick; readonly where: Spot }
    | { readonly kind: 'only'; readonly who: Pick; readonly where: Spot }
    | { readonly kind: 'at'; readonly who: Pick; readonly where: Spot }
    /** In the same place: all with the same value, or these ones. */
    | { readonly kind: 'together'; readonly by: { readonly column: string } | { readonly ids: readonly string[] } }
    /** Never in the same place; of a column, all with the same value, or only those with one of these. */
    | {
        readonly kind: 'apart';
        readonly by: { readonly column: string; readonly values?: readonly string[] } | { readonly ids: readonly string[] };
      }
    /** Only to a place whose own row says the same: a tax case to somebody whose skill is tax. The plan turns it into one "only" for each value. */
    | { readonly kind: 'match'; readonly column: string; readonly with: string }
    /** At least so many of these in every place. */
    | { readonly kind: 'has'; readonly n: number; readonly who: Pick; readonly where?: Spot }
    /** Every place gets its share of each value. */
    | { readonly kind: 'mix'; readonly column: string }
    /** As few different values as can be in one place. */
    | { readonly kind: 'same'; readonly column: string }
    /** Every place about the same amount of a number. */
    | { readonly kind: 'weigh'; readonly column: string }
    /** Everybody the same number, and the same share of what is late or at the weekend. */
    | { readonly kind: 'even' }
    /** The same one not again too soon. */
    | { readonly kind: 'spaced' }
  );
export type RuleKind = Rule['kind'];
/** Rules that are never broken; the others are held as far as can be. */
export const MUST: ReadonlySet<RuleKind> = new Set(['most', 'rest', 'next', 'row', 'not', 'only', 'apart']);

/** What somebody had before: how often in all, and how often of each sort that is shared out. */
export interface Before {
  readonly n: number;
  readonly sorts: Readonly<Record<string, number>>;
  /** The last day they had one. */
  readonly last?: string;
}
export interface Problem {
  readonly units: readonly Unit[];
  readonly places: readonly Place[];
  /** Each unit is put somewhere exactly once (guests, jobs), or as often as is needed (people on shifts). */
  readonly each: 'once' | 'often';
  /** Not more than one place on a day; without days, or for turns, it does not apply. */
  readonly oneADay: boolean;
  readonly rules: readonly Rule[];
  readonly before?: Readonly<Record<string, Before>>;
  /** Pairs who were in one place the last time: others are put together now, as far as can be. */
  readonly met?: readonly (readonly [string, string])[];
}
/** The units in each place, by the place's id. */
export type Placed = Readonly<Record<string, readonly string[]>>;

/** How many pairs of the last time are in one place again. */
export function metAgain(p: Problem, placed: Placed): number {
  const met = new Set((p.met ?? []).map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));
  return Object.values(placed).reduce(
    (n, h) => n + h.reduce((k, a, i) => k + h.slice(i + 1).filter((b) => met.has(a < b ? `${a}|${b}` : `${b}|${a}`)).length, 0),
    0,
  );
}
/** "Only drivers on Friday": as many of them as there are places. */
export const ALL = 99;
export const PLACING_LIMITS = { units: 300, places: 400, inOne: 60, rules: 24, weeks: 12 } as const;

const DAY = 86_400_000;
export const dayNo = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const isoOf = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);
export const weekday = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();
/** The Monday of its week, so that "a week" is one from Monday to Sunday. */
export const weekOf = (iso: string): number => Math.floor((dayNo(iso) + 3) / 7);

export const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
export const isPicked = (p: Pick, u: Unit): boolean =>
  'ids' in p ? p.ids.includes(u.id) : p.values.some((v) => same(v, u.values[p.column] ?? ''));
export const isSpot = (s: Spot, p: Place): boolean =>
  (s.days === undefined || (p.day !== undefined && s.days.includes(weekday(p.day)))) &&
  (s.dates === undefined || (p.day !== undefined && s.dates.includes(p.day))) &&
  (s.rows === undefined || (p.row !== undefined && s.rows.some((r) => same(r, p.row!)))) &&
  (s.cols === undefined || s.cols.some((c) => same(c, p.col)));
export function isFree(f: Free | undefined, p: Place): boolean {
  if (f === undefined) return true;
  if (p.day !== undefined) {
    if (f.days !== undefined && !f.days.includes(weekday(p.day))) return false;
    if (f.dates !== undefined && !f.dates.includes(p.day)) return false;
    if (f.off?.some((x) => p.day! >= x.from && p.day! <= x.to) === true) return false;
  }
  return f.rows === undefined || p.row === undefined || f.rows.some((r) => same(r, p.row!));
}
/** The sorts of a place that are shared out fairly beside the number: its part of the day, and the weekend. */
export function sortsOf(p: Place, all: readonly Place[]): readonly string[] {
  const out: string[] = [];
  if (p.row !== undefined && all.some((x) => x.row !== undefined && x.row !== p.row)) out.push(p.row);
  if (p.day !== undefined && [0, 6].includes(weekday(p.day)) && all.some((x) => x.day !== undefined && ![0, 6].includes(weekday(x.day))))
    out.push('weekend');
  return out;
}
/** Groups of units that belong together, or are kept apart, by a rule: only those of two or more. */
export function setsOf(
  by: { readonly column: string; readonly values?: readonly string[] } | { readonly ids: readonly string[] },
  units: readonly Unit[],
): readonly (readonly number[])[] {
  if ('ids' in by) return [units.flatMap((u, i) => (by.ids.includes(u.id) ? [i] : []))].filter((s) => s.length > 1);
  const m = new Map<string, number[]>();
  units.forEach((u, i) => {
    const v = (u.values[by.column] ?? '').trim().toLowerCase();
    if (v !== '' && !/^(?:-|—|none|no|n\/a)$/.test(v) && (by.values === undefined || by.values.some((x) => same(x, v))))
      m.set(v, [...(m.get(v) ?? []), i]);
  });
  return [...m.values()].filter((s) => s.length > 1);
}
/** The end of the first and the beginning of the second, in minutes apart; days without times are a day apart. */
export function minutesBetween(a: Place, b: Place): number | undefined {
  if (a.day === undefined || b.day === undefined || a.from === undefined || b.from === undefined) return undefined;
  const at = (p: Place) => dayNo(p.day!) * 1440;
  const end = (p: Place) => at(p) + (p.to === undefined ? p.from! : p.to <= p.from! ? p.to + 1440 : p.to);
  const [x, y] = at(a) + a.from <= at(b) + b.from ? [a, b] : [b, a];
  return at(y) + y.from! - end(x);
}
/** One is the day after the other, and they are of these two sorts. */
export function follows(a: Place, b: Place, first: string, then: string): boolean {
  if (a.day === undefined || b.day === undefined || a.row === undefined || b.row === undefined) return false;
  const [x, y] = a.day <= b.day ? [a, b] : [b, a];
  return dayNo(y.day!) - dayNo(x.day!) === 1 && same(x.row!, first) && same(y.row!, then);
}
export const overlaps = (a: Place, b: Place): boolean => {
  const m = minutesBetween(a, b);
  return m !== undefined && m < 0;
};
