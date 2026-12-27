/** ADR 0148 to 0151 — a plan as it is shown: the board, everybody on it, the rules as tiles, what stays empty and why, and how evenly it is shared. */
import {
  changesOf,
  checkPlan,
  couldTake,
  daysWords,
  dayWords,
  isFree,
  isOnce,
  isPicked,
  metAgain,
  MUST,
  offersFor,
  placeWords,
  rowFree,
  ruleWords,
  setsOf,
  short,
  sortsOf,
  timeWords,
  type Checked,
  type Could,
  type Fault,
  type Place,
  type Placed,
  type PlanSpec,
  type Rule,
  type RowHere,
} from '@xo/placing';
import type { PlanWorkspace } from '@xo/understanding';
import type { Placing } from './store.js';
import type { Worked } from './work.js';

export interface PersonShown {
  readonly id: string;
  readonly label: string;
  readonly short: string;
  readonly mail: boolean;
  readonly n: number;
  /** How often late, at the weekend. */
  readonly sorts: Readonly<Record<string, number>>;
  /** The same of the plans before this one. */
  readonly before?: number;
  readonly most?: number;
  /** When they can, in words. */
  readonly can?: string;
  readonly unsaid?: true;
  readonly odd?: true;
  /** Not on the list any more. */
  readonly gone?: true;
  /** What they are by the columns the rules look at. */
  readonly tags: readonly string[];
  /** Which of the few kinds the board is painted by. */
  readonly paint?: number;
  /** Those they belong to: the family, the company, where a rule goes by it. */
  readonly set?: string;
}
export interface PlaceShown {
  readonly id: string;
  readonly col: string;
  readonly row?: string;
  readonly day?: string;
  readonly words: string;
  readonly min: number;
  readonly max: number;
  readonly here: readonly string[];
  /** Of these, the ones a person here put there. */
  readonly pinned: readonly string[];
  readonly missing: number;
  /** Something is not as it must be here. */
  readonly wrong?: readonly string[];
  /** What is shared out by a number: how much of it is here. */
  readonly sum?: number;
}
export interface TileShown {
  readonly id: string;
  readonly kind: string;
  readonly short: string;
  readonly off: boolean;
  /** It must hold, or it is wished for. */
  readonly must: boolean;
  /** How often it does not hold in the plan as it stands. */
  readonly faults: number;
  /** How it stands where that is a matter of more or less: "3 to 4 each", "2 are split". */
  readonly now?: string;
  /** Where it does not hold: the places. */
  readonly at: readonly string[];
  /** Nobody said it: it was taken from the list, or for granted. */
  readonly from?: 'list' | 'xo';
  /** It cannot hold as said, and is held as far as it can be. */
  readonly eased?: true;
}
export interface GapShown {
  readonly place: string;
  readonly words: string;
  readonly missing: number;
  /** "3 cannot on Thursdays", "2 are on already": why nobody else is there. */
  readonly why: readonly string[];
  /** One change that would fill it, each by itself. */
  readonly ways: readonly { readonly unit: string; readonly words: string }[];
}
export interface Hint {
  readonly words: string;
  /** What the tap says, and the fields it sets or the tile it turns. */
  readonly tap?: string;
  readonly set?: Partial<PlanSpec>;
  readonly turn?: { readonly id: string; readonly on: boolean };
}
export interface PlacingLine {
  readonly placingId: string;
  readonly name: string;
  readonly kind: PlanSpec['kind'];
  readonly at: string;
  readonly by: string;
  readonly from?: string;
  readonly to?: string;
  readonly people: number;
  readonly missing: number;
  readonly used: boolean;
  readonly over: boolean;
}
export interface PlacingNow extends PlacingLine {
  readonly asked: string;
  readonly spec: PlanSpec;
  readonly cols: readonly { readonly id: string; readonly label: string; readonly sub?: string; readonly sum?: string }[];
  readonly rows: readonly { readonly name: string; readonly sub?: string }[];
  readonly folk: readonly PersonShown[];
  readonly places: readonly PlaceShown[];
  readonly tiles: readonly TileShown[];
  readonly offers: readonly { readonly id: string; readonly short: string; readonly rule: Rule }[];
  readonly gaps: readonly GapShown[];
  /** Nowhere, where everybody should be somewhere. */
  readonly left: readonly string[];
  readonly best: boolean;
  /** Fewest and most places anybody has. */
  readonly even?: { readonly least: number; readonly most: number; readonly of: string };
  /** Pairs that were together the last time as well. */
  readonly met?: number;
  /** How many plans before this one were counted, so that it goes round. */
  readonly history?: number;
  /** The column with two or three kinds that a rule looks at, and what they are called. */
  readonly paint?: { readonly column: string; readonly kinds: readonly string[] };
  readonly guessed: readonly string[];
  readonly unknown: readonly string[];
  readonly twice: readonly string[];
  /** A model said the request again in words XO reads: worth a look at the rules. */
  readonly byModel?: true;
  readonly doubts: readonly string[];
  /** What a person should know before they use it, each with the one tap that changes it, where there is one. */
  readonly hints: readonly Hint[];
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly unsure?: true;
  readonly list?: string;
  readonly undo: boolean;
  readonly cannot?: string;
  /** Who gets a letter, and how many of these have an address. */
  readonly letters: { readonly people: number; readonly mail: number; readonly thing: string };
  readonly sent?: {
    readonly at: string;
    readonly no: number;
    readonly jobId?: string;
    /** For how many something is new since. */
    readonly changed: number;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
    readonly over: boolean;
  };
  readonly asking?: { readonly gatherId: string; readonly done: number; readonly of: number; readonly fresh: number };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The colour-free words for one reason somebody cannot take a place. */
export function stopWords(
  stop: string,
  c: Could,
  s: PlanSpec,
  place: Place,
  folk: readonly { readonly id: string; readonly label: string }[],
  places: readonly Place[],
): string {
  if (stop === 'free') return place.day !== undefined ? `cannot on ${dayWords(place.day)}` : 'cannot';
  if (stop === 'twice') {
    const at = places.find((x) => c.other.includes(x.id));
    return at === undefined
      ? 'is somewhere else'
      : s.kind === 'shifts' && at.day === place.day
        ? `is on already that day${at.row !== undefined ? ` (${at.row.toLowerCase()})` : ''}`
        : `is at ${placeWords(at, s)}`;
  }
  if (stop === 'own') return 'has as many as they can';
  if (stop === 'full') return 'there is no room';
  const r = s.rules.find((x) => x.id === stop);
  return r === undefined ? 'a rule is against it' : ruleWords(r, folk, s).stops || `breaks “${ruleWords(r, folk, s).short}”`;
}
/** The same for many of them at once. */
function whyWords(
  all: readonly Could[],
  s: PlanSpec,
  place: Place,
  folk: readonly { readonly id: string; readonly label: string }[],
): string[] {
  const by = new Map<string, number>();
  for (const c of all) {
    const k = c.stops.includes('free') ? 'free' : c.stops.includes('twice') ? 'twice' : (c.stops[0] ?? '');
    if (k !== '') by.set(k, (by.get(k) ?? 0) + 1);
  }
  return [...by]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => {
      if (k === 'free')
        return `${n} cannot${place.day !== undefined ? ` on ${daysWords([new Date(`${place.day}T00:00:00Z`).getUTCDay()])}` : ''}`;
      if (k === 'twice') return `${plural(n, 'is', 'are').replace(/^(\d+) (is|are)$/, '$1 $2')} on already`;
      if (k === 'own') return `${n} ${n === 1 ? 'has' : 'have'} as many as they can`;
      const r = s.rules.find((x) => x.id === k);
      const w = r === undefined ? 'a rule is against it' : ruleWords(r, folk, s).stops;
      return `${n} ${w.replace(/^is /, n === 1 ? 'is ' : 'are ')}`;
    });
}

/** Rules that hold more or less are measured, and not said to hold. */
function standOf(r: Rule, s: PlanSpec, w: Worked, placed: Placed): { readonly now?: string; readonly faults?: number } {
  const { places, units } = w.built.problem;
  const of = new Map(units.map((u) => [u.id, u]));
  const span = (all: readonly number[], unit = '') =>
    all.length === 0
      ? {}
      : {
          now:
            Math.min(...all) === Math.max(...all)
              ? `${Math.max(...all).toLocaleString('en-GB')} each`
              : `${Math.min(...all).toLocaleString('en-GB')} to ${Math.max(...all).toLocaleString('en-GB')}${unit}`,
        };
  if (r.kind === 'even')
    return span(
      isOnce(s)
        ? places.map((x) => (placed[x.id] ?? []).length)
        : units.map((u) => places.filter((x) => (placed[x.id] ?? []).includes(u.id)).length),
    );
  if (r.kind === 'weigh')
    return span(places.map((x) => Math.round((placed[x.id] ?? []).reduce((n, u) => n + (of.get(u)?.weight ?? 0), 0) * 100) / 100));
  if (r.kind !== 'same' && r.kind !== 'mix') return {};
  const value = (u: string) => (of.get(u)?.values[r.column] ?? '').trim().toLowerCase();
  const all = [...new Set(units.map((u) => value(u.id)))].filter((v) => v !== '');
  if (r.kind === 'same') {
    const split = all.filter((v) => places.filter((x) => (placed[x.id] ?? []).some((u) => value(u) === v)).length > 1).length;
    return split === 0 ? {} : { now: `${split} of ${all.length} split`, faults: split };
  }
  // a place has its share of a kind when it is within one of it
  const off = places.filter((x) => {
    const here = placed[x.id] ?? [];
    return (
      here.length > 0 &&
      all.some(
        (v) =>
          Math.abs(
            here.filter((u) => value(u) === v).length - (here.length * units.filter((u) => value(u.id) === v).length) / units.length,
          ) > 1,
      )
    );
  }).length;
  return off === 0 ? {} : { now: `Not quite in ${off} of ${places.length}`, faults: off };
}
export function tilesOf(
  s: PlanSpec,
  w: Worked,
  c: Checked,
  placed: Placed,
  folk: readonly { readonly id: string; readonly label: string }[],
): TileShown[] {
  const count = (id: string) => c.faults.filter((f: Fault) => f.rule === id).length;
  const at = (id: string) => [...new Set(c.faults.filter((f: Fault) => f.rule === id).flatMap((f) => f.places))].slice(0, 60);
  const from: TileShown[] = s.free.map((f) => ({
    id: `free:${f.column}`,
    kind: 'free',
    short:
      f.how === 'most'
        ? `At most, from “${f.column}”`
        : f.how === 'least'
          ? `At least, from “${f.column}”`
          : f.how === 'until'
            ? `Until “${f.column}”`
            : f.how === 'from'
              ? `Away from “${f.column}”`
              : f.else !== undefined
                ? 'The days they say'
                : `Days from “${f.column}”`,
    off: f.off === true,
    must: true,
    faults: f.off === true || f.how === 'until' || f.how === 'from' ? 0 : count(f.how === 'most' ? 'own' : 'free'),
    at: f.off === true ? [] : at(f.how === 'most' ? 'own' : 'free'),
    from: 'list',
  }));
  return [
    ...s.rules
      // that somebody else has a turn each time is what turns are
      .filter((r) => r.kind !== 'spaced')
      .map((r): TileShown => ({
        id: r.id,
        kind: r.kind,
        short: ruleWords(r, folk, s).short,
        off: r.off === true,
        must: MUST.has(r.kind) && !w.built.eased.includes(r.id),
        faults: count(r.id),
        at: at(r.id),
        ...(r.off === true ? {} : standOf(r, s, w, placed)),
        ...(r.kind === 'even' ? { from: 'xo' as const } : {}),
        ...(w.built.eased.includes(r.id) ? { eased: true as const } : {}),
      })),
    ...from,
  ];
}

const YES = /^(?:yes|y|true|x|✓|✔)$/i;
/** What the discs are painted by: two or three kinds a rule looks at. More than three could not be told apart by colour, and are not tried. */
function paintOf(
  s: PlanSpec,
  w: Worked,
): { readonly column: string; readonly kinds: readonly string[]; readonly of: (r: RowHere) => number } | undefined {
  const cols = s.rules
    .filter((r) => r.off !== true)
    .flatMap((r) =>
      r.kind === 'has' && 'column' in r.who
        ? [r.who.column]
        : r.kind === 'mix' || r.kind === 'same'
          ? [r.column]
          : (r.kind === 'apart' || r.kind === 'together') && 'column' in r.by
            ? [r.by.column]
            : [],
    );
  for (const column of cols) {
    const all = w.rows.map((r) => (r.values[column] ?? '').trim());
    const kinds = [...new Set(all.filter((v) => v !== ''))].sort();
    if (kinds.some((k) => YES.test(k))) return { column, kinds: [column], of: (r) => (YES.test((r.values[column] ?? '').trim()) ? 0 : -1) };
    if (kinds.length >= 2 && kinds.length <= 3) return { column, kinds, of: (r) => kinds.indexOf((r.values[column] ?? '').trim()) };
  }
  return undefined;
}
export function lineOf(p: Placing, today: string): PlacingLine {
  const people = new Set(Object.values(p.placed).flat());
  const last = p.spec.to ?? p.spec.from;
  const end = p.spec.kind === 'turns' ? Object.keys(p.placed).sort().at(-1) : last;
  return {
    placingId: p.placingId,
    name: p.spec.name,
    kind: p.spec.kind,
    at: p.at,
    by: p.by,
    ...(p.spec.from !== undefined ? { from: p.spec.from } : {}),
    ...(end !== undefined && p.spec.from !== undefined ? { to: end } : {}),
    people: people.size,
    missing: 0,
    used: p.used !== undefined,
    over: end !== undefined && p.spec.from !== undefined && end < today,
  };
}

export function board(p: Placing, w: Worked, ws: PlanWorkspace, today: string): Omit<PlacingNow, 'letters' | 'sent' | 'asking'> {
  const s = p.spec;
  const { problem } = w.built;
  const c = checkPlan(problem, p.placed);
  const known = new Map<string, RowHere>(w.rows.map((r) => [r.id, r]));
  const folk0 = [...new Set([...problem.units.map((u) => u.id), ...Object.values(p.placed).flat()])];
  const labels = folk0.map((id) => ({ id, label: known.get(id)?.label ?? p.names[id] ?? 'Somebody' }));
  const placeOf = new Map(problem.places.map((x) => [x.id, x]));
  const used = s.rules.flatMap((r) =>
    'column' in r
      ? [r.column]
      : 'by' in r && 'column' in r.by
        ? [r.by.column]
        : 'who' in r && r.who !== undefined && 'column' in r.who
          ? [r.who.column]
          : [],
  );
  const free = s.free.filter((f) => f.off !== true);
  const parts = (s.parts ?? []).flatMap((x) => (x.name !== undefined ? [x.name] : []));
  const at = new Map<string, Place[]>();
  for (const [x, us] of Object.entries(p.placed))
    for (const u of us) if (placeOf.has(x)) at.set(u, [...(at.get(u) ?? []), placeOf.get(x)!]);
  const paint = paintOf(s, w);
  const bySet = s.rules.find(
    (r) =>
      (r.kind === 'together' || r.kind === 'apart' || r.kind === 'same') &&
      r.off !== true &&
      ('column' in r || ('by' in r && 'column' in r.by)),
  );
  const setColumn =
    bySet === undefined
      ? undefined
      : 'column' in bySet
        ? bySet.column
        : 'by' in bySet && 'column' in bySet.by
          ? bySet.by.column
          : undefined;
  const folk: PersonShown[] = labels.map(({ id, label }) => {
    const mine = at.get(id) ?? [];
    const sorts: Record<string, number> = {};
    for (const x of mine) for (const k of sortsOf(x, problem.places)) sorts[k] = (sorts[k] ?? 0) + 1;
    const r = known.get(id);
    const f = r === undefined ? undefined : rowFree(r.values, free, parts, today);
    const can =
      f?.free === undefined
        ? undefined
        : [
            ...(f.free.days !== undefined ? [f.free.days.length === 0 ? 'no day' : daysWords(f.free.days)] : []),
            ...(f.free.rows !== undefined ? [f.free.rows.join(', ').toLowerCase()] : []),
            ...(f.free.off !== undefined
              ? [
                  `away ${f.free.off.map((o) => (o.from === o.to ? dayWords(o.from) : `${dayWords(o.from)} to ${dayWords(o.to)}`)).join(', ')}`,
                ]
              : []),
          ].join(', ');
    const b = w.history.before?.[id];
    const u = problem.units.find((y) => y.id === id);
    return {
      id,
      label,
      short: short(label),
      mail: r?.mail !== undefined,
      n: mine.length,
      sorts,
      ...(b !== undefined && Number.isInteger(b.n) ? { before: b.n } : {}),
      ...(u?.most !== undefined ? { most: u.most } : {}),
      ...(can !== undefined && can !== '' ? { can } : {}),
      ...(w.built.unsaid.includes(id) ? { unsaid: true as const } : {}),
      ...(w.built.odd.includes(id) ? { odd: true as const } : {}),
      ...(r === undefined ? { gone: true as const } : {}),
      ...(paint !== undefined && r !== undefined && paint.of(r) >= 0 ? { paint: paint.of(r) } : {}),
      ...(setColumn !== undefined && (r?.values[setColumn] ?? '').trim() !== '' ? { set: r!.values[setColumn]!.trim().toLowerCase() } : {}),
      tags:
        r === undefined
          ? []
          : [...new Set(used)]
              .flatMap((h) =>
                (r.values[h] ?? '').trim() !== ''
                  ? [
                      /^(?:yes|y|x|true)$/i.test(r.values[h]!.trim())
                        ? h
                        : s.rules.some((x) => x.kind === 'weigh' && x.column === h)
                          ? `${r.values[h]!.trim()} ${h.toLowerCase()}`
                          : r.values[h]!.trim(),
                    ]
                  : [],
              )
              .slice(0, 4),
    };
  });
  const heavy = s.rules.find((r) => r.kind === 'weigh' && r.off !== true);
  const weight = new Map(problem.units.map((u) => [u.id, u.weight ?? 0]));
  // in the order of the list, with those who belong together beside each other: whoever has not moved is seen where they were
  const first = new Map<string, number>();
  folk.forEach((f, i) => first.set(f.set ?? f.id, Math.min(first.get(f.set ?? f.id) ?? i, i)));
  const order = new Map(folk.map((f, i) => [f.id, [first.get(f.set ?? f.id)!, i] as const]));
  const places: PlaceShown[] = problem.places.map((x) => {
    const here = [...(p.placed[x.id] ?? [])].sort((a, b) => {
      const [m, n] = [order.get(a)!, order.get(b)!];
      return m[0] - n[0] || m[1] - n[1];
    });
    const wrong = [
      ...new Set(c.faults.filter((f) => f.must && f.rule !== 'full' && f.places.includes(x.id)).flatMap((f) => f.units)),
    ].filter((u) => here.includes(u));
    return {
      id: x.id,
      col: s.kind === 'slots' ? x.day! : x.col,
      ...(x.row !== undefined ? { row: x.row } : {}),
      ...(x.day !== undefined ? { day: x.day } : {}),
      words: placeWords(x, s),
      min: x.min,
      max: x.max,
      here,
      pinned: (p.pins[x.id] ?? []).filter((u) => here.includes(u)),
      missing: Math.max(0, x.min - here.length),
      ...(wrong.length > 0 ? { wrong } : {}),
      ...(heavy !== undefined ? { sum: Math.round(here.reduce((n, u) => n + (weight.get(u) ?? 0), 0) * 100) / 100 } : {}),
    };
  });
  const colIds = [...new Set(places.map((x) => x.col))];
  const cols = colIds.map((id) => {
    const x = problem.places.find((y) => (s.kind === 'slots' ? y.day : y.col) === id)!;
    if (x.day !== undefined) return { id, label: dayWords(x.day).split(' ')[0]!, sub: dayWords(x.day).split(' ').slice(1).join(' ') };
    return { id, label: x.col };
  });
  const rows =
    s.kind === 'shifts'
      ? (s.parts ?? []).map((x) => ({
          name: x.name ?? '',
          ...(x.from !== undefined && x.to !== undefined ? { sub: `${timeWords(x.from)}–${timeWords(x.to)}` } : {}),
        }))
      : [];
  const gaps: GapShown[] = c.gaps.slice(0, 40).map((g, i) => {
    const x = placeOf.get(g.place)!;
    // the reasons are worked out for the first few; for the others when somebody asks
    if (i >= 4) return { place: g.place, words: placeWords(x, s), missing: g.missing, why: [], ways: [] };
    const all = couldTake(problem, p.placed, g.place);
    return {
      place: g.place,
      words: placeWords(x, s),
      missing: g.missing,
      why: whyWords(
        all.filter((y) => y.stops.length > 0),
        s,
        x,
        labels,
      ),
      ways: waysOf(all, s, x, labels, problem.places),
    };
  });
  const list = ws.datasets.find((d) => d.id === s.who.about);
  const counts = folk.filter((f) => f.gone !== true && (f.most ?? 1) > 0).map((f) => f.n);
  const sizes = places.map((x) => x.here.length);
  const sums = places.flatMap((x) => (x.sum !== undefined ? [x.sum] : []));
  const even =
    sums.length > 0 && heavy?.kind === 'weigh'
      ? { least: Math.min(...sums), most: Math.max(...sums), of: heavy.column }
      : isOnce(s)
        ? s.kind === 'slots' || sizes.length === 0
          ? undefined
          : { least: Math.min(...sizes), most: Math.max(...sizes), of: 'size' }
        : counts.length === 0
          ? undefined
          : { least: Math.min(...counts), most: Math.max(...counts), of: 'each' };
  const met = problem.met === undefined ? undefined : metAgain(problem, p.placed);
  const near = (p.lists ?? []).flatMap((id) => ws.datasets.filter((d) => d.id === id).map((d) => ({ id: d.id, name: d.label })));
  return {
    ...lineOf(p, today),
    missing: c.gaps.reduce((n, g) => n + g.missing, 0) + c.left.length,
    people: folk.length,
    asked: p.asked,
    spec: s,
    cols,
    rows,
    folk,
    places,
    tiles: tilesOf(s, w, c, p.placed, labels),
    offers: offersFor(s, problem.units, problem.places, list).map((o) => ({ id: o.rule.id, short: o.short, rule: o.rule })),
    gaps,
    left: c.left,
    best: p.best,
    ...(even !== undefined ? { even } : {}),
    ...(met !== undefined ? { met } : {}),
    ...(paint !== undefined ? { paint: { column: paint.column, kinds: paint.kinds } } : {}),
    ...(w.history.from !== undefined && w.history.before !== undefined ? { history: w.history.from } : {}),
    guessed: p.guessed,
    unknown: p.unknown,
    twice: p.twice,
    doubts: p.doubts,
    ...(p.byModel === true ? { byModel: true as const } : {}),
    hints: hintsOf(s, w, c, labels, problem.places),
    lists: near.length > 0 ? near : ws.datasets.slice(0, 20).map((d) => ({ id: d.id, name: d.label })),
    ...(near.length > 1 ? { unsure: true as const } : {}),
    ...(list !== undefined ? { list: list.label } : {}),
    undo: p.past.length > 0,
    ...(w.built.cannot !== undefined ? { cannot: w.built.cannot } : {}),
  };
}
const many = (header: string, n: number): string => {
  const w = header.toLowerCase();
  if (n === 1) return `1 ${w}`;
  return `${n} ${/[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /(?:s|x|ch|sh)$/.test(w) ? `${w}es` : `${w}s`}`;
};
const said = (names: readonly string[]): string =>
  names.length <= 3
    ? names.length <= 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
    : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
/** As many places as it takes for every bunch to stay whole: the largest first, each where it fits. */
function placesWhole(sizes: readonly number[], room: number): number {
  const left: number[] = [];
  for (const n of [...sizes].sort((a, b) => b - a)) {
    const at = left.findIndex((r) => r >= n);
    if (at >= 0) left[at]! -= n;
    else left.push(room - n);
  }
  return left.length;
}
export function hintsOf(
  s: PlanSpec,
  w: Worked,
  c: Checked,
  folk: readonly { readonly id: string; readonly label: string }[],
  places: readonly Place[],
): Hint[] {
  const out: Hint[] = [];
  const { problem } = w.built;
  const label = (id: string) => short(folk.find((f) => f.id === id)?.label ?? 'Somebody');
  const word = (s.word ?? 'group').toLowerCase();
  const own = s.places === undefined;
  // nobody can be on a day the list says they cannot: it is said before they wonder why somebody has none
  const lone = problem.units.filter((u) => u.free !== undefined && places.length > 0 && places.every((x) => !isFree(u.free, x)));
  const can = s.free.find((f) => f.off !== true && (f.how === 'can' || f.how === 'off'));
  if (lone.length > 0)
    out.push({
      words: `${said(lone.map((u) => label(u.id)))} ${lone.length === 1 ? 'has' : 'have'} none: ${can === undefined ? 'they are away' : can.else !== undefined ? 'none of the days suits them' : `“${can.column}” on the list says they cannot on ${places.length === 1 ? 'this day' : 'these days'}`}.`,
      ...(can !== undefined && can.else === undefined ? { tap: 'Leave that out', turn: { id: `free:${can.column}`, on: false } } : {}),
    });
  for (const r of s.rules) {
    if (r.off === true) continue;
    if (w.built.eased.includes(r.id) && r.kind === 'apart' && 'column' in r.by)
      out.push({
        words: `Some of the same ${r.by.column.toLowerCase()} have to be together: there are more of them than ${word}s. They are spread as evenly as can be.`,
      });
    if (r.kind !== 'together' || !('column' in r.by)) continue;
    const parted = c.faults.filter((f) => f.rule === r.id).length;
    if (parted === 0 || s.kind !== 'groups') continue;
    const room = Math.max(...places.map((x) => x.max));
    const sets = setsOf(r.by, problem.units).map((x) => x.length);
    const alone = problem.units.length - sets.reduce((a, b) => a + b, 0);
    const need = own && sets.every((n) => n <= room) ? placesWhole([...sets, ...Array.from({ length: alone }, () => 1)], room) : 0;
    out.push({
      words: `${many(r.by.column, parted)} ${parted === 1 ? 'is' : 'are'} parted: not all of them fit whole.`,
      ...(need > places.length ? { tap: `${need} ${word}s keep them whole`, set: { count: need, size: room } } : {}),
    });
  }
  const left = c.left.filter((id) => !lone.some((u) => u.id === id));
  if (left.length > 0) {
    const n = left.length;
    const slot = (s.minutes ?? 30) + (s.gap ?? 0);
    const end = (s.end ?? 1020) + Math.ceil(n / Math.max(1, s.atOnce ?? 1) / Math.max(1, new Set(places.map((x) => x.day)).size)) * slot;
    if (s.kind === 'slots')
      out.push({
        words: `${said(left.map(label))} ${n === 1 ? 'has' : 'have'} no time yet.`,
        ...(end <= 1440 ? { tap: `Go on until ${timeWords(end)}`, set: { end } } : {}),
      });
    else if (s.kind === 'groups')
      out.push({
        words: `${said(left.map(label))} ${n === 1 ? 'has' : 'have'} no place.`,
        ...(own ? { tap: `One more ${word}`, set: { count: places.length + 1 } } : {}),
      });
    else out.push({ words: `${plural(n, 'of them is', 'of them are')} with nobody yet.` });
  }
  if (w.built.odd.length > 0)
    out.push({
      words: `XO cannot read when ${said(w.built.odd.map(label))} can. Look at ${w.built.odd.length === 1 ? 'that cell' : 'those cells'} of the list: any day was taken.`,
    });
  if (w.built.unsaid.length > 0 && w.built.unsaid.length < problem.units.length)
    out.push({ words: `Nobody said when ${said(w.built.unsaid.map(label))} can: any day was taken.` });
  return out.slice(0, 4);
}
/** Everybody who is one thing away from taking a place: what that thing is. */
export function waysOf(
  all: readonly Could[],
  s: PlanSpec,
  place: Place,
  folk: readonly { readonly id: string; readonly label: string }[],
  places: readonly Place[],
): GapShown['ways'] {
  // somebody who cannot come on that very day was just said to be out: they are no way out
  const said = new Set(s.rules.flatMap((r) => (r.kind === 'not' && r.where.dates !== undefined ? [r.id] : [])));
  const one = all.filter((c) => c.stops.length === 1 && c.stops[0] !== 'twice' && c.stops[0] !== 'full' && !said.has(c.stops[0]!));
  // a rule of the plan is easier to bend than a day somebody cannot
  return [...one.filter((c) => c.stops[0] !== 'free'), ...one.filter((c) => c.stops[0] === 'free')]
    .slice(0, 3)
    .map((c) => ({ unit: c.unit, words: stopWords(c.stops[0]!, c, s, place, folk, places) }));
}

/** What a change did, in one or two sentences: who is where now, and that nobody else moves. */
export function whatChanged(s: PlanSpec, places: readonly Place[], before: Placed, after: Placed, names: (id: string) => string): string {
  const all = changesOf(before, after);
  if (all.length === 0) return 'Nothing had to move.';
  const at = (id: string) => {
    const x = places.find((y) => y.id === id);
    return x === undefined ? 'a place that is gone' : placeWords(x, s);
  };
  if (all.length > 3) {
    const moved = new Set(all.flatMap((x) => [...x.in, ...x.out]));
    return `${plural(all.length, 'place')} changed, for ${plural(moved.size, s.kind === 'share' ? 'one of them' : 'person', s.kind === 'share' ? 'of them' : 'people')}.`;
  }
  const words = all.map((x) => {
    const [a, b] = [x.in.map(names), x.out.map(names)];
    if (a.length === 0) return `${b.join(' and ')} ${b.length === 1 ? 'is' : 'are'} off ${at(x.place)}`;
    return `${a.join(' and ')} ${a.length === 1 ? 'is' : 'are'} on ${at(x.place)}${b.length > 0 ? ` instead of ${b.join(' and ')}` : ''}`;
  });
  return `${cap(words.join('. '))}. Nobody else moves.`.replace(/\bon (Table|Group|Team|Room|Pair)/g, 'at $1');
}
export { isPicked, setsOf };
