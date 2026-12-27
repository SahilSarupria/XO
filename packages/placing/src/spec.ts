/**
 * ADR 0149 — a plan as a person said it and may change it, and what is worked out from it: the places there are, who is to be put somewhere,
 * and the rules. Every part of it can be seen; what XO took for granted stands in it like everything else.
 */
import type { Cond } from '@xo/ways';
import { rowFree, type FreeColumn } from './free.js';
import {
  ALL,
  dayNo,
  isoOf,
  isPicked,
  PLACING_LIMITS,
  setsOf,
  weekday,
  weekOf,
  type Before,
  type Place,
  type Problem,
  type Rule,
  type Unit,
} from './model.js';
import { dayWords, daysWords, longDay, timeWords } from './when.js';

export type PlanKind = 'shifts' | 'groups' | 'slots' | 'turns' | 'share';
export const PLAN_KINDS: readonly PlanKind[] = ['shifts', 'groups', 'slots', 'turns', 'share'];

export interface Side {
  /** The list they are on. */
  readonly about?: string;
  readonly where: readonly Cond[];
  /** Only these of it. */
  readonly only?: readonly string[];
  /** These stay out, for this plan: "Asha is not coming". */
  readonly not?: readonly string[];
  /** Said by name, where no list has them. */
  readonly names?: readonly string[];
}
/** A part of a day, or the whole of it: how many are needed, and when it is. */
export interface Part {
  readonly name?: string;
  readonly from?: number;
  readonly to?: number;
  readonly need: number;
}
/** Another number on some days, or in one part of them. */
export interface Need {
  readonly days?: readonly number[];
  readonly dates?: readonly string[];
  readonly part?: string;
  readonly n: number;
}
export interface PlanSpec {
  readonly kind: PlanKind;
  readonly name: string;
  readonly who: Side;
  /** The days it is about. */
  readonly from?: string;
  readonly to?: string;
  /** Which days of the week. */
  readonly days?: readonly number[];
  /** Days on which there is nothing. */
  readonly closed?: readonly string[];
  readonly parts?: readonly Part[];
  readonly needs?: readonly Need[];
  /** Somebody may have two parts of one day. */
  readonly twice?: true;
  /** What a group is called, how many there are, and how many go into one. */
  readonly word?: string;
  readonly count?: number;
  readonly size?: number;
  /** The groups by name: rooms, stalls; or, where things are shared out, the people who get them. */
  readonly places?: Side & { readonly room?: string };
  /** Times for one after another, in minutes. */
  readonly start?: number;
  readonly end?: number;
  readonly minutes?: number;
  readonly gap?: number;
  readonly atOnce?: number;
  /** How often it is somebody else's turn. */
  readonly every?: 'day' | 'week' | 'month';
  readonly weekday?: number;
  readonly times?: number;
  /** What the list says about when they can. */
  readonly free: readonly (FreeColumn & { readonly off?: true })[];
  readonly rules: readonly Rule[];
}
export interface RowHere {
  readonly id: string;
  readonly label: string;
  readonly values: Readonly<Record<string, string>>;
  readonly mail?: string;
}
export interface Built {
  readonly problem: Problem;
  /** Who said nothing about when they can, and whose cell could not be read. */
  readonly unsaid: readonly string[];
  readonly odd: readonly string[];
  /** Rules that cannot hold as said, and are held as far as they can be: more of one kind than there are places. */
  readonly eased: readonly string[];
  /** Why there is nothing to work out. */
  readonly cannot?: string;
}
const id = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `n${h.toString(36)}`;
};
export const nameId = (name: string): string => id(name.trim().toLowerCase());
export const named = (names: readonly string[]): RowHere[] => [
  ...new Map(names.map((n) => [nameId(n), { id: nameId(n), label: n.trim(), values: {} }])).values(),
];

/** The days of a plan. */
export function daysOf(s: PlanSpec): string[] {
  if (s.from === undefined) return [];
  const out: string[] = [];
  const last = Math.min(dayNo(s.to ?? s.from), dayNo(s.from) + PLACING_LIMITS.weeks * 7 * 5);
  for (let n = dayNo(s.from); n <= last; n++) {
    const d = isoOf(n);
    if ((s.days === undefined || s.days.includes(weekday(d))) && s.closed?.includes(d) !== true) out.push(d);
  }
  return out;
}
export function needOn(s: PlanSpec, day: string, p: Part): number {
  let n = p.need;
  for (const x of s.needs ?? [])
    if (
      (x.days === undefined || x.days.includes(weekday(day))) &&
      (x.dates === undefined || x.dates.includes(day)) &&
      (x.part === undefined || x.part.toLowerCase() === (p.name ?? '').toLowerCase())
    )
      n = x.n;
  return n;
}
/** The places there are, for so many units; people who get things are places too. */
export function placesOf(s: PlanSpec, units: number, rows: readonly RowHere[] = []): Place[] {
  if (s.kind === 'shifts') {
    const parts = s.parts ?? [{ need: 1 }];
    return daysOf(s).flatMap((d) =>
      parts.flatMap((p, i): Place[] => {
        const n = needOn(s, d, p);
        return n <= 0
          ? []
          : [
              {
                id: `${d}.${i + 1}`,
                col: d,
                ...(p.name !== undefined ? { row: p.name } : {}),
                day: d,
                ...(p.from !== undefined ? { from: p.from } : {}),
                ...(p.to !== undefined ? { to: p.to } : {}),
                min: n,
                max: n,
              },
            ];
      }),
    );
  }
  if (s.kind === 'turns') {
    const ds: string[] = [];
    const cap = Math.min(s.times ?? 60, 120);
    if (s.every === 'month') {
      for (let k = 0, d = s.from!; d <= (s.to ?? '9999') && ds.length < cap; k++) {
        ds.push(d);
        const t = new Date(`${s.from!}T00:00:00Z`);
        const at = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + k + 1, 1));
        const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
        d = isoOf(dayNo(at.toISOString().slice(0, 10)) + Math.min(t.getUTCDate(), end) - 1);
      }
    } else if (s.every === 'week') {
      for (let n = dayNo(s.from!); isoOf(n) <= (s.to ?? '9999') && ds.length < cap; n += 7) ds.push(isoOf(n));
    } else ds.push(...daysOf(s).slice(0, cap));
    const need = s.parts?.[0]?.need ?? 1;
    return ds.map((d) => ({ id: d, col: d, day: d, min: need, max: need }));
  }
  if (s.kind === 'slots') {
    const out: Place[] = [];
    const step = (s.minutes ?? 30) + (s.gap ?? 0);
    for (const d of daysOf(s))
      for (let t = s.start ?? 540; t + (s.minutes ?? 30) <= (s.end ?? 1020); t += step)
        out.push({ id: `${d}.${t}`, col: d, row: timeWords(t), day: d, from: t, to: t + (s.minutes ?? 30), min: 0, max: s.atOnce ?? 1 });
    return out.slice(0, PLACING_LIMITS.places);
  }
  // groups, and things shared out between people
  const list = rows.length > 0 ? rows : [];
  const room = (r: RowHere) => {
    const v = s.places?.room === undefined ? undefined : Number((r.values[s.places.room] ?? '').replace(/[^\d]/g, ''));
    return v !== undefined && v > 0 ? v : undefined;
  };
  const k = list.length > 0 ? list.length : (s.count ?? Math.max(1, Math.ceil(units / Math.max(1, s.size ?? 4))));
  const fits = s.size ?? (s.kind === 'share' ? Math.max(1, units) : Math.max(1, Math.ceil(units / k)));
  const word = s.word ?? 'Group';
  return Array.from({ length: k }, (_x, i): Place => {
    const r = list[i];
    const max = r !== undefined ? (room(r) ?? fits) : fits;
    return { id: r?.id ?? `g${i + 1}`, col: r?.label ?? `${word} ${i + 1}`, min: 0, max };
  });
}
export const isOnce = (s: PlanSpec): boolean => s.kind === 'groups' || s.kind === 'slots' || s.kind === 'share';

export function build(
  s: PlanSpec,
  o: {
    readonly rows: readonly RowHere[];
    readonly places?: readonly RowHere[];
    readonly today: string;
    readonly before?: Readonly<Record<string, Before>>;
  },
): Built {
  const cols = s.free.filter((f) => f.off !== true);
  const parts = (s.parts ?? []).flatMap((p) => (p.name !== undefined ? [p.name] : []));
  const heavy = s.rules.find((r) => r.kind === 'weigh' && r.off !== true);
  const unsaid: string[] = [];
  const odd: string[] = [];
  const lone: Rule[] = [];
  const units = o.rows.map((r): Unit => {
    const f = rowFree(r.values, cols, parts, o.today);
    if (f.unsaid === true) unsaid.push(r.id);
    if (f.odd !== undefined) odd.push(r.id);
    if (f.least !== undefined) lone.push({ id: `least.${r.id}`, kind: 'least', n: f.least, per: 'week', who: { ids: [r.id] } });
    return {
      id: r.id,
      label: r.label,
      values: r.values,
      ...(f.free !== undefined ? { free: f.free } : {}),
      ...(f.most !== undefined ? { most: f.most * (s.kind === 'shifts' ? weeksOf(s) : 1) } : {}),
      ...(heavy?.kind === 'weigh' ? { weight: Math.max(0, Number((r.values[heavy.column] ?? '').replace(/[^\d.-]/g, '')) || 0) } : {}),
    };
  });
  const places = placesOf(s, units.length, o.places);
  const eased: string[] = [];
  const given = s.rules.flatMap((r): Rule[] => {
    if (r.kind === 'match') {
      const values = [
        ...new Map(
          units.flatMap((u) =>
            (u.values[r.column] ?? '').trim() === '' ? [] : [[u.values[r.column]!.trim().toLowerCase(), u.values[r.column]!] as const],
          ),
        ).values(),
      ];
      const says = (x: RowHere, v: string) =>
        (x.values[r.with] ?? '').split(/\s*[,;/&]\s*|\s+and\s+/i).some((y) => y.trim().toLowerCase() === v.trim().toLowerCase());
      return values.map((v) => ({
        id: r.id,
        kind: 'only',
        who: { column: r.column, values: [v] },
        where: { cols: (o.places ?? []).filter((x) => says(x, v)).map((x) => x.label) },
        ...(r.off === true ? { off: true as const } : {}),
      }));
    }
    return [eased1(r)];
  });
  function eased1(r: Rule): Rule {
    if (r.kind !== 'apart' || !('column' in r.by) || !isOnce(s) || setsOf(r.by, units).every((x) => x.length <= places.length)) return r;
    eased.push(r.id);
    return { id: r.id, kind: 'mix', column: r.by.column, ...(r.off === true ? { off: true as const } : {}) };
  }
  const problem: Problem = {
    units,
    places,
    each: isOnce(s) ? 'once' : 'often',
    oneADay: s.kind === 'shifts' && s.twice !== true,
    rules: [...given, ...lone],
    ...(o.before !== undefined ? { before: o.before } : {}),
  };
  const cannot =
    units.length === 0
      ? 'nobody is on it yet'
      : units.length > PLACING_LIMITS.units
        ? `that is ${units.length}; up to ${PLACING_LIMITS.units} can be planned at once`
        : places.length === 0
          ? s.kind === 'slots'
            ? 'there is no time in it: the end is before the first one is over'
            : 'there is no day in it'
          : places.length > PLACING_LIMITS.places
            ? `that is ${places.length} places; up to ${PLACING_LIMITS.places} can be planned at once`
            : undefined;
  return { problem, unsaid, odd, eased, ...(cannot !== undefined ? { cannot } : {}) };
}
const weeksOf = (s: PlanSpec): number => new Set(daysOf(s).map(weekOf)).size || 1;

// ---- said in words --------------------------------------------------------------------------------------------------------------------

const and = (w: readonly string[], or = 'and'): string =>
  w.length <= 1 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} ${or} ${w.at(-1)!}`;
export interface RuleWords {
  /** Short, for a tile. */
  readonly short: string;
  /** What it says of somebody who would break it: "would work 6 this week". */
  readonly stops: string;
}
const spotWords = (w: {
  readonly days?: readonly number[];
  readonly dates?: readonly string[];
  readonly rows?: readonly string[];
  readonly cols?: readonly string[];
}): string => {
  const parts: string[] = [];
  if (w.rows !== undefined)
    parts.push(
      and(
        w.rows.map((r) => r.toLowerCase()),
        'or',
      ),
    );
  if (w.days !== undefined) parts.push(daysWords(w.days));
  if (w.dates !== undefined)
    parts.push(w.dates.length > 3 ? `${dayWords(w.dates[0]!)} to ${dayWords(w.dates.at(-1)!)}` : and(w.dates.map(dayWords)));
  if (w.cols !== undefined) parts.push(and(w.cols, 'or'));
  return parts.join(', ');
};
export function ruleWords(r: Rule, units: readonly { readonly id: string; readonly label: string }[], s: PlanSpec): RuleWords {
  const names = (ids: readonly string[]) => and(ids.map((i) => units.find((u) => u.id === i)?.label ?? 'somebody').map(short));
  const who = (p: { readonly ids: readonly string[] } | { readonly column: string; readonly values: readonly string[] }) =>
    'ids' in p ? names(p.ids) : /^(?:yes|y|true|x|1)$/i.test(p.values[0] ?? '') ? p.column : and(p.values, 'or');
  const thing = s.kind === 'shifts' ? 'shift' : 'turn';
  const each = s.kind === 'groups' ? `each ${(s.word ?? 'group').toLowerCase()}` : s.kind === 'shifts' ? 'every shift' : 'each';
  switch (r.kind) {
    case 'most': {
      const what = r.where === undefined ? `${thing}${r.n === 1 ? '' : 's'}` : `on ${spotWords(r.where)}`;
      return {
        short: `${r.who === undefined ? 'At' : `${who(r.who)}: at`} most ${r.n} ${what}${r.per === 'week' ? ' a week' : ''}`,
        stops: `would have more than ${r.n}${r.per === 'week' ? ' that week' : ''}`,
      };
    }
    case 'least':
      return {
        short: `${r.who === undefined ? 'At' : `${who(r.who)}: at`} least ${r.n}${r.per === 'week' ? ' a week' : ' each'}`,
        stops: '',
      };
    case 'rest':
      return { short: `${r.hours} hours’ rest between`, stops: `would have less than ${r.hours} hours’ rest` };
    case 'next':
      return {
        short: `No ${r.then.toLowerCase()} after a ${r.first.toLowerCase()}`,
        stops: `would go from ${r.first.toLowerCase()} to ${r.then.toLowerCase()}`,
      };
    case 'row':
      if (r.of === 'week') {
        const what = s.days !== undefined && s.days.length > 0 && s.days.every((d) => d === 0 || d === 6) ? 'weekends' : 'weeks';
        return {
          short: r.n === 1 ? `Not two ${what} in a row` : `At most ${r.n} ${what} in a row`,
          stops: `would have more than ${r.n} ${r.n === 1 ? what.slice(0, -1) : what} in a row`,
        };
      }
      return {
        short: r.n === 1 ? 'Not two days in a row' : `At most ${r.n} days in a row`,
        stops: `would work more than ${r.n} day${r.n === 1 ? '' : 's'} in a row`,
      };
    case 'not':
      return { short: `${who(r.who)}: not ${spotWords(r.where)}`, stops: 'is off then' };
    case 'only':
      return { short: `${who(r.who)}: only ${spotWords(r.where)}`, stops: `is only on ${spotWords(r.where)}` };
    case 'at':
      return { short: `${who(r.who)}: ${spotWords(r.where)}`, stops: '' };
    case 'together':
      return { short: 'column' in r.by ? `Same ${r.by.column.toLowerCase()} together` : `${names(r.by.ids)} together`, stops: '' };
    case 'apart':
      return {
        short:
          'column' in r.by
            ? r.by.values !== undefined
              ? `No two of ${and(r.by.values, 'or')} together`
              : `Same ${r.by.column.toLowerCase()} apart`
            : `${names(r.by.ids)} apart`,
        stops: 'column' in r.by ? `is with somebody of the same ${r.by.column.toLowerCase()}` : 'is kept apart from somebody there',
      };
    case 'match':
      return { short: `${r.column} goes by ${r.with.toLowerCase()}`, stops: `${r.with.toLowerCase()} does not fit` };
    case 'has':
      if (r.n === ALL) return { short: `Only ${who(r.who)}${r.where !== undefined ? ` ${spotWords(r.where)}` : ''}`, stops: '' };
      return {
        short: `${r.n} ${who(r.who)} on ${each}${r.where !== undefined ? ` (${spotWords(r.where)})` : ''}`.replace(' on each', ' in each'),
        stops: '',
      };
    case 'mix':
      return { short: `Mixed by ${r.column.toLowerCase()}`, stops: '' };
    case 'same':
      return { short: `Same ${r.column.toLowerCase()} together`, stops: '' };
    case 'weigh':
      return { short: `Even by ${r.column.toLowerCase()}`, stops: '' };
    case 'even':
      return { short: 'Shared evenly', stops: '' };
    case 'spaced':
      return { short: 'Everybody in turn', stops: '' };
  }
}
/** The first name, where that is enough. */
export const short = (label: string): string => (/^\p{L}+\s+\p{L}/u.test(label) && label.length > 14 ? label.split(/\s+/)[0]! : label);

/** A place as it is said to somebody: "Mon 4 Jan, early (07:00–15:00)", "Table 3". */
export function placeWords(p: Place, s: PlanSpec): string {
  if (s.kind === 'slots') return `${longDay(p.day!)}, ${timeWords(p.from!)}–${timeWords(p.to!)}`;
  if (p.day === undefined) return p.col;
  const at = p.from !== undefined && p.to !== undefined ? `${timeWords(p.from)}–${timeWords(p.to)}` : '';
  const row = p.row === undefined ? at : `${p.row.toLowerCase()}${at !== '' ? ` (${at})` : ''}`;
  return `${(s.kind === 'turns' || s.kind === 'shifts') && s.every !== undefined && s.every !== 'day' && s.weekday === undefined ? `week of ${dayWords(p.day)}` : dayWords(p.day)}${row !== '' ? `, ${row}` : ''}`;
}
/** Which rules somebody is meant by, for their own panel. */
export const ruleOf = (r: Rule, u: Unit): boolean => {
  if ('who' in r && r.who !== undefined) return isPicked(r.who, u);
  return (r.kind === 'together' || r.kind === 'apart') && 'ids' in r.by && r.by.ids.includes(u.id);
};
