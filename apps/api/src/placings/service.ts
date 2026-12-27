/**
 * ADR 0148 to 0151 — plans of who goes where and when. What a person says becomes a plan they can see; every change is worked out again and
 * can be taken back; a plan that is used is only ever mended, with as few changes as can be. Nobody is told anything before a person's yes.
 */
import { ErrorCode, XoError } from '@xo/errors';
import {
  checkPlan,
  couldTake,
  dayNo,
  dayWords,
  isoOf,
  isOnce,
  isSpot,
  nameId,
  nextSpan,
  placeWords,
  short,
  weekday,
  type Need,
  type PlanChange,
  type Placed,
  type PlanSpec,
  type ReadPlan,
  type Rule,
  type Spot,
} from '@xo/placing';
import type { PlanWorkspace } from '@xo/understanding';
import { lookedAt } from '../gather/service.js';
import { getGathering } from '../gather/store.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import type { Where } from '../ways/service.js';
import { allPlacings, changePlacing, getPlacing, keepPlacing, newPlacingId, PLANS, type Kept, type Placing } from './store.js';
import { board, lineOf, stopWords, waysOf, whatChanged, type PlacingLine, type PlacingNow } from './view.js';
import { askedOf, lettersOf, sentOf } from './letters.js';
import { byRows, gapsOf, isBlind, lay, rowsFor, search, type Worked } from './work.js';

export const refuse = (m: string, reason: string, context: Readonly<Record<string, unknown>> = {}): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason, ...context } });
};
const laid = async (
  c: Where,
  p: Pick<Placing, 'spec' | 'placingId' | 'timezone' | 'heard'>,
  ws: PlanWorkspace,
  now: Date,
): Promise<Worked> => {
  const w = await lay(
    p.spec,
    ws,
    nowIn(p.timezone, now).day,
    (await allPlacings(c)).filter((x) => x.placingId !== p.placingId),
    p.heard,
  );
  return 'blind' in w ? refuse(`XO cannot work this out: ${w.blind}.`, 'not_here') : w;
};
const namesOf = (w: Worked, had: Readonly<Record<string, string>> = {}): Record<string, string> => ({
  ...had,
  ...Object.fromEntries([...w.rows, ...w.placeRows].map((r) => [r.id, r.label])),
});

/** A plan as it was read from somebody's words, worked out and kept as a proposal. */
export async function startPlacing(
  c: Where,
  by: string,
  r: ReadPlan,
  o: {
    readonly asked: string;
    readonly timezone: string;
    readonly after?: string;
    readonly now?: Date;
    readonly ws?: PlanWorkspace;
    readonly byModel?: boolean;
  },
): Promise<Placing> {
  const now = o.now ?? new Date();
  const ws = o.ws ?? (await worldWith(c, by));
  const { day } = nowIn(o.timezone, now);
  const [who, places] = await Promise.all([rowsFor(r.spec.who, ws, day), rowsFor(r.spec.places, ws, day)]);
  const spec = byRows(r.spec, isBlind(who) ? [] : who, isBlind(places) ? [] : places);
  const placingId = newPlacingId();
  const w = await laid(c, { spec, placingId, timezone: o.timezone }, ws, now);
  const { placed, best } = await search(w, {});
  return keepPlacing(c, {
    schema: 'xo.placing.v1',
    placingId,
    asked: o.asked.slice(0, 1200),
    by,
    at: now.toISOString(),
    changed: now.toISOString(),
    timezone: o.timezone,
    spec,
    placed,
    pins: {},
    barred: {},
    names: namesOf(w),
    guessed: r.guessed,
    unknown: r.unknown,
    twice: r.twice,
    doubts: r.doubts,
    ...(r.lists !== undefined ? { lists: r.lists } : {}),
    ...(o.byModel === true ? { byModel: true as const } : {}),
    best,
    past: [],
    sends: [],
    ...(o.after !== undefined ? { after: o.after } : {}),
  });
}

export async function showPlacing(
  c: Where,
  p: Placing,
  me: string,
  o: { readonly now?: Date; readonly ws?: PlanWorkspace } = {},
): Promise<PlacingNow> {
  const now = o.now ?? new Date();
  const ws = o.ws ?? (await worldWith(c, me));
  const { day } = nowIn(p.timezone, now);
  const w0 = await lay(
    p.spec,
    ws,
    day,
    (await allPlacings(c)).filter((x) => x.placingId !== p.placingId),
    p.heard,
  );
  // the list is gone: the plan is shown as it was, with the names it knew
  const w: Worked =
    'blind' in w0
      ? await (async () => {
          const ids = Object.keys(p.names);
          const x = await lay(
            {
              ...p.spec,
              who: { where: [], names: ids.map((i) => p.names[i]!) },
              free: [],
              ...(p.spec.places?.about !== undefined
                ? { places: { where: [], names: [...new Set(Object.keys(p.placed).map((i) => p.names[i] ?? i))] } }
                : {}),
            },
            ws,
            day,
            [],
          );
          return { ...(x as Worked), built: { ...(x as Worked).built, cannot: w0.blind } };
        })()
      : w0;
  const asking = await askedOf(c, p);
  const sent = await sentOf(c, p, me, w);
  return {
    ...board(p, w, ws, day),
    letters: lettersOf(p.spec, w, p.placed),
    ...(sent !== undefined ? { sent } : {}),
    ...(asking !== undefined ? { asking } : {}),
  };
}
export async function listPlacings(c: Where, now = new Date()): Promise<PlacingLine[]> {
  const today = now.toISOString().slice(0, 10);
  return (await allPlacings(c)).filter((p) => p.used !== undefined || p.sends.length > 0).map((p) => lineOf(p, today));
}

// ---- changes --------------------------------------------------------------------------------------------------------------------------

const without = (p: Placed, unit: string, place?: string): Placed =>
  Object.fromEntries(Object.entries(p).map(([x, us]) => [x, place === undefined || x === place ? us.filter((u) => u !== unit) : us]));
const withOne = (p: Placed, unit: string, place: string): Placed => ({
  ...p,
  [place]: [...(p[place] ?? []).filter((u) => u !== unit), unit],
});
const back = (p: Placing): Kept & { at: string } => ({
  spec: p.spec,
  placed: p.placed,
  pins: p.pins,
  barred: p.barred,
  ...(p.heard !== undefined ? { heard: p.heard } : {}),
  at: p.changed,
});

export interface Changed {
  readonly placing: Placing;
  /** What it did, in words. */
  readonly said: string;
  /** The place it was about, to be opened. */
  readonly place?: string;
  /** Whom it was about: their places are lit. */
  readonly who?: string;
}
/** The plan is another one now; the one before is kept, to go back to. */
async function store(
  c: Where,
  p: Placing,
  next: Kept & Partial<Pick<Placing, 'best' | 'names' | 'guessed' | 'unknown' | 'doubts' | 'twice'>>,
  now: Date,
): Promise<Placing> {
  return changePlacing(c, p.placingId, (x) => ({
    ...x,
    ...next,
    changed: now.toISOString(),
    past: [...x.past, back(p)].slice(-PLANS.past),
  }));
}
/** Places that are no longer there take their people with them. */
const fitting = (p: Placed, w: Worked): Placed => {
  const ids = new Set(w.built.problem.places.map((x) => x.id));
  return Object.fromEntries(Object.entries(p).filter(([x]) => ids.has(x)));
};

/** Another version of what was said: worked out again. A plan that is used, or somebody who cannot for once, is mended with the fewest changes. */
export async function respec(
  c: Where,
  me: string,
  id: string,
  f: (s: PlanSpec, p: Placing) => PlanSpec,
  o: {
    readonly mend?: boolean;
    readonly now?: Date;
    readonly heard?: Placing['heard'];
    readonly told?: Partial<Pick<Placing, 'guessed' | 'unknown' | 'doubts' | 'twice'>>;
    readonly seed?: number;
    readonly free?: true;
    /** Who cannot, for once. */ readonly away?: readonly string[];
  } = {},
): Promise<Changed> {
  const now = o.now ?? new Date();
  const p = await getPlacing(c, id);
  const ws = await worldWith(c, me);
  const { day } = nowIn(p.timezone, now);
  let spec = f(p.spec, p);
  if (spec.who !== p.spec.who || spec.places !== p.spec.places) {
    const [who, places] = await Promise.all([rowsFor(spec.who, ws, day), rowsFor(spec.places, ws, day)]);
    spec = byRows(spec, isBlind(who) ? [] : who, isBlind(places) ? [] : places);
  }
  const heard = o.heard ?? p.heard;
  const w = await laid(c, { ...p, spec, ...(heard !== undefined ? { heard } : {}) }, ws, now);
  if (w.built.cannot !== undefined && w.built.problem.units.length > 0)
    return refuse(`That leaves nothing to plan: ${w.built.cannot}.`, 'nothing');
  const mend = o.free !== true && (o.mend === true || p.used !== undefined);
  // whoever was put there by hand stays, as long as the place is there
  const [pins, barred] = [fitting(p.pins, w), fitting(p.barred, w)];
  const { placed, best } = await search(w, {
    pins,
    barred,
    ...(mend ? { was: p.placed } : {}),
    ...(o.seed !== undefined ? { seed: o.seed } : {}),
  });
  const names = namesOf(w, p.names);
  const placing = await store(c, p, { spec, placed, pins, barred, best, names, ...(heard !== undefined ? { heard } : {}), ...o.told }, now);
  const same = (a: Placed, b: Placed) =>
    Object.keys({ ...a, ...b }).every((k) => [...(a[k] ?? [])].sort().join() === [...(b[k] ?? [])].sort().join());
  const off = (o.away ?? []).map((u) => short(names[u] ?? 'They'));
  const said =
    off.length > 0 && same(fitting(p.placed, w), placed)
      ? `${off.join(' and ')} ${off.length === 1 ? 'was' : 'were'} not on then: nobody has to move.`
      : mend
        ? whatChanged(spec, w.built.problem.places, fitting(p.placed, w), placed, (x) => short(names[x] ?? 'somebody'))
        : 'Worked out again.';
  const gaps = checkPlan(w.built.problem, placed);
  const empty = gapsOf(gaps) + gaps.left.length;
  return {
    placing,
    said: empty > 0 && mend ? `${said} ${empty === 1 ? 'One place stays' : `${empty} places stay`} empty.` : said,
    ...(mend && gaps.gaps[0] !== undefined ? { place: gaps.gaps[0].place } : {}),
  };
}

export interface HandMove {
  readonly unit: string;
  /** Where they go; nowhere takes them off. */
  readonly to?: string;
  readonly from?: string;
  /** Somebody who goes for them. */
  readonly instead?: string;
}
/** Somebody is moved by a person here. Nothing else moves, and what it breaks is shown, not forbidden: they may know better. */
export async function moveBy(c: Where, me: string, id: string, m: HandMove, now = new Date()): Promise<Changed> {
  const p = await getPlacing(c, id);
  const w = await laid(c, p, await worldWith(c, me), now);
  const { problem } = w.built;
  const place = (x: string | undefined) =>
    x === undefined ? undefined : (problem.places.find((y) => y.id === x) ?? refuse('That place is not in the plan any more.', 'no_place'));
  const [to, from] = [place(m.to), place(m.from)];
  if (!problem.units.some((u) => u.id === m.unit) && to !== undefined) return refuse('They are not on the list of this plan.', 'nobody');
  let { placed, pins, barred } = p;
  const goes = (unit: string, x: string) => {
    placed = without(placed, unit, x);
    pins = without(pins, unit, x);
  };
  if (m.instead !== undefined && to !== undefined) {
    goes(m.instead, to.id);
    barred = withOne(barred, m.instead, to.id);
  }
  // whoever is put somewhere once is not in two places
  if (from !== undefined) goes(m.unit, from.id);
  else if (isOnce(p.spec) && to !== undefined) {
    placed = without(placed, m.unit);
    pins = without(pins, m.unit);
  }
  if (to === undefined) {
    if (from === undefined) return refuse('Say where they are taken off.', 'no_place');
    barred = withOne(barred, m.unit, from.id);
  } else {
    // two at a table that is full, or a slot of one: they change places
    const here = placed[to.id] ?? [];
    if (isOnce(p.spec) && m.instead === undefined && here.length >= to.max && from !== undefined && here.length > 0 && to.max === 1) {
      const other = here[0]!;
      placed = withOne(without(placed, other), other, from.id);
      pins = without(pins, other);
    }
    barred = without(barred, m.unit, to.id);
    placed = withOne(placed, m.unit, to.id);
    pins = withOne(pins, m.unit, to.id);
  }
  const names = namesOf(w, p.names);
  const best = gapsOf(checkPlan(problem, placed)) === 0 || p.best;
  const placing = await store(c, p, { spec: p.spec, placed, pins, barred, best, names }, now);
  return {
    placing,
    said: whatChanged(p.spec, problem.places, p.placed, placed, (x) => short(names[x] ?? 'somebody')),
    ...((to ?? from) !== undefined ? { place: (to ?? from)!.id } : {}),
  };
}
/** Empty places are filled, and whatever breaks a rule is put right, with everybody else staying where they are as far as can be. */
export async function mend(c: Where, me: string, id: string, now = new Date()): Promise<Changed> {
  return respec(c, me, id, (s) => s, { mend: true, now });
}
/** The same people another way: another plan that is as good. */
export const another = (c: Where, me: string, id: string, now = new Date()): Promise<Changed> =>
  respec(c, me, id, (s) => s, { free: true, seed: Math.floor(now.getTime() / 1000) % 100_000, now }).then((x) => ({
    ...x,
    said: 'Another way to do it.',
  }));

/** What they said on their own pages is taken into the plan: by a person here, and only for this plan. */
export async function hear(c: Where, me: string, id: string, now = new Date()): Promise<Changed> {
  const p = await getPlacing(c, id);
  const g = p.gatherId === undefined ? undefined : await getGathering(c, p.gatherId);
  const ask = g?.asks[0];
  if (g === undefined || ask === undefined) return refuse('Nobody was asked for this plan.', 'nothing');
  const values = Object.fromEntries(
    g.people.flatMap((x) =>
      x.rows.flatMap((r) => (x.answers[ask.id]?.value !== undefined ? [[r, x.answers[ask.id]!.value!] as const] : [])),
    ),
  );
  await lookedAt(c, g.gatherId, now);
  return respec(c, me, id, (s) => s, {
    ...(p.used === undefined ? { free: true as const } : { mend: true }),
    heard: { column: ask.title, at: now.toISOString(), values },
    now,
  });
}

export async function undo(c: Where, id: string, now = new Date()): Promise<Changed> {
  const p = await getPlacing(c, id);
  if (p.past.length === 0) return refuse('There is nothing to take back.', 'nothing');
  const placing = await changePlacing(c, id, (x) => {
    const last = x.past.at(-1);
    if (last === undefined) return x;
    const { at: _at, ...kept } = last;
    const { heard: _heard, ...rest } = x;
    return { ...rest, ...kept, changed: now.toISOString(), past: x.past.slice(0, -1) };
  });
  return { placing, said: 'As it was before.' };
}

/** Who could take a place, and what stands in the way of the others. */
export async function whoCould(
  c: Where,
  me: string,
  id: string,
  place: string,
  leaving: readonly string[] = [],
  now = new Date(),
): Promise<{
  readonly place: string;
  readonly can: readonly { readonly unit: string; readonly has: number; readonly less: number }[];
  readonly cannot: readonly { readonly unit: string; readonly why: string }[];
  readonly ways: readonly { readonly unit: string; readonly words: string }[];
}> {
  const p = await getPlacing(c, id);
  const w = await laid(c, p, await worldWith(c, me), now);
  const { problem } = w.built;
  const x = problem.places.find((y) => y.id === place) ?? refuse('That place is not in the plan any more.', 'no_place');
  const all = couldTake(problem, p.placed, x.id, leaving);
  const folk = problem.units;
  return {
    place: x.id,
    can: all.filter((y) => y.stops.length === 0).map(({ unit, has, less }) => ({ unit, has, less })),
    cannot: all
      .filter((y) => y.stops.length > 0)
      .slice(0, 100)
      .map((y) => ({ unit: y.unit, why: stopWords(y.stops[0]!, y, p.spec, x, folk, problem.places) })),
    ways: waysOf(all, p.spec, x, folk, problem.places),
  };
}

// ---- what is said about it ---------------------------------------------------------------------------------------------------------------

const newId = (s: PlanSpec, k = 0): string => {
  const taken = new Set(s.rules.map((r) => r.id));
  let n = s.rules.length + 1 + k;
  while (taken.has(`r${n}`)) n++;
  return `r${n}`;
};
/** One rule more: it takes the place of one that says another thing about the same. */
/** What was said last holds: the rule that says the opposite falls, or is put out where it speaks of a whole column. */
function against(x: Rule, r: Rule): Rule[] {
  const pair = (y: Rule) => ((y.kind === 'together' || y.kind === 'apart') && 'ids' in y.by ? [...y.by.ids].sort().join() : undefined);
  const column = (y: Rule) =>
    y.kind === 'mix' ? y.column : (y.kind === 'together' || y.kind === 'apart') && 'column' in y.by ? y.by.column : undefined;
  if (x.kind !== r.kind && pair(x) !== undefined && pair(x) === pair(r)) return [];
  if (x.kind !== r.kind && column(x) !== undefined && column(x) === column(r) && (x.kind === 'together' || r.kind === 'together'))
    return [{ ...x, off: true }];
  // "Asha on Friday", and later "Asha not on Friday"
  if (
    ((x.kind === 'at' && r.kind === 'not') || (x.kind === 'not' && r.kind === 'at')) &&
    JSON.stringify([x.who, x.where]) === JSON.stringify([r.who, r.where])
  )
    return [];
  return [x];
}
export function withRules(s: PlanSpec, more: readonly Rule[]): PlanSpec {
  let out = s;
  for (const r of more) {
    const like = (x: Rule) =>
      x.kind === r.kind &&
      (['most', 'least', 'rest', 'row', 'next', 'even', 'weigh'].includes(r.kind)
        ? JSON.stringify([(x as { who?: unknown }).who, (x as { where?: unknown }).where]) ===
          JSON.stringify([(r as { who?: unknown }).who, (r as { where?: unknown }).where])
        : JSON.stringify({ ...x, id: '', off: undefined }) === JSON.stringify({ ...r, id: '', off: undefined }));
    out = { ...out, rules: [...out.rules.filter((x) => !like(x)).flatMap((x) => against(x, r)), { ...r, id: newId(out) }] };
  }
  return out;
}
const withNeeds = (s: PlanSpec, x: Extract<PlanChange, { kind: 'rules' }>): PlanSpec => {
  const parts = x.need === undefined ? s.parts : (s.parts ?? [{ need: 1 }]).map((p) => ({ ...p, need: x.need! }));
  const same = (a: Need, b: Need) =>
    JSON.stringify([a.days, a.dates, a.part?.toLowerCase()]) === JSON.stringify([b.days, b.dates, b.part?.toLowerCase()]);
  // a number for one part of every day belongs to that part
  const whole = x.needs.filter((n) => n.part !== undefined && n.days === undefined && n.dates === undefined);
  const some = x.needs.filter((n) => !whole.includes(n));
  const needs = [...(x.need !== undefined ? [] : (s.needs ?? [])).filter((n) => !some.some((y) => same(y, n))), ...some];
  return {
    ...s,
    ...(parts !== undefined
      ? {
          parts: parts.map((p) => ({ ...p, need: whole.find((n) => n.part!.toLowerCase() === (p.name ?? '').toLowerCase())?.n ?? p.need })),
        }
      : {}),
    ...(needs.length > 0 ? { needs } : {}),
    ...(x.size !== undefined ? { size: x.size, count: undefined } : {}),
    ...(x.closed.length > 0 ? { closed: [...new Set([...(s.closed ?? []), ...x.closed])] } : {}),
    ...(x.shut.length > 0 ? { days: (s.days ?? [0, 1, 2, 3, 4, 5, 6]).filter((d) => !x.shut.includes(d)) } : {}),
  } as PlanSpec;
};
const clean = (s: PlanSpec): PlanSpec => JSON.parse(JSON.stringify(s)) as PlanSpec;

/** What somebody said of a plan that stands. */
export async function sayTo(c: Where, me: string, id: string, x: PlanChange, now = new Date()): Promise<Changed> {
  const p = await getPlacing(c, id);
  if (x.kind === 'undo') return undo(c, id, now);
  const w = await laid(c, p, await worldWith(c, me), now);
  const { places } = w.built.problem;
  const day = nowIn(p.timezone, now).day;
  const coming = (all: typeof places) => all.filter((y) => y.day === undefined || y.day >= day);
  const at = (s: Spot | undefined) => (s === undefined ? places : places.filter((y) => isSpot(s, y)));
  const of = (u: string, all = places) => all.filter((y) => (p.placed[y.id] ?? []).includes(u));
  const label = (u: string) => short(p.names[u] ?? 'They');
  if (x.kind === 'another') return another(c, me, id, now);
  if (x.kind === 'mend') return mend(c, me, id, now);
  if (x.kind === 'fair' && x.none === true) {
    const none = w.built.problem.units.filter((u) => of(u.id).length === 0 && (u.most ?? 1) > 0).map((u) => label(u.id));
    return {
      placing: p,
      said:
        none.length === 0
          ? 'Everybody has something.'
          : `${none.length > 12 ? `${none.slice(0, 12).join(', ')} and ${none.length - 12} more` : none.length > 1 ? `${none.slice(0, -1).join(', ')} and ${none.at(-1)!}` : none[0]!} ${none.length === 1 ? 'has' : 'have'} none.`,
    };
  }
  if (x.kind === 'fair') {
    const { even } = board(p, w, await worldWith(c, me), day);
    return {
      placing: p,
      said:
        even === undefined
          ? 'Nothing is counted in this plan.'
          : even.least === even.most
            ? `Yes: everybody has ${even.least}.`
            : `Everybody has ${even.least} to ${even.most}.`,
    };
  }
  if (x.kind === 'about') {
    const mine = of(x.unit);
    const by = p.spec.kind === 'groups' && mine.length === 1 ? (p.placed[mine[0]!.id] ?? []).filter((u) => u !== x.unit).map(label) : [];
    const said =
      by.length > 0
        ? `${label(x.unit)} is at ${mine[0]!.col} with ${by.slice(0, 12).join(', ')}${by.length > 12 ? ` and ${by.length - 12} more` : ''}.`
        : mine.length === 0
          ? `${label(x.unit)} has none.`
          : `${label(x.unit)} has ${mine.length}: ${mine
              .slice(0, 12)
              .map((y) => placeWords(y, p.spec).replace(/ \([^)]*\)$/, ''))
              .join('; ')}${mine.length > 12 ? ` and ${mine.length - 12} more` : ''}.`;
    return { placing: p, said, ...(mine.length > 0 ? { who: x.unit } : {}) };
  }
  if (x.kind === 'on') {
    const there = at(x.where);
    if (there.length === 0) return { placing: p, said: 'There is nothing then in this plan.' };
    return {
      placing: p,
      said: `${there
        .slice(0, 6)
        .map((y) => `${placeWords(y, p.spec).replace(/ \([^)]*\)$/, '')}: ${(p.placed[y.id] ?? []).map(label).join(', ') || 'nobody yet'}`)
        .join('. ')}.`,
      place: there[0]!.id,
    };
  }
  if (x.kind === 'people') {
    const side = p.spec.kind === 'share' ? 'places' : 'who';
    const old = p.spec[side] ?? { where: [] };
    const not = [...new Set([...(old.not ?? []), ...x.out])].filter((u) => !x.back.includes(u));
    if (x.back.some((u) => old.not?.includes(u) !== true) && x.out.length === 0) {
      // back before it was thought: what kept them away falls, from that day on
      const from = x.from ?? day;
      const rules = p.spec.rules.flatMap((r): Rule[] => {
        if (r.kind !== 'not' || !('ids' in r.who) || !r.who.ids.some((u) => x.back.includes(u)) || r.where.dates === undefined) return [r];
        const others = r.who.ids.filter((u) => !x.back.includes(u));
        const still = r.where.dates.filter((d) => d < from);
        return [
          ...(others.length > 0 ? [{ ...r, who: { ids: others } }] : []),
          ...(still.length > 0 ? [{ ...r, id: `${r.id}.b`, who: { ids: x.back }, where: { ...r.where, dates: still } }] : []),
        ];
      });
      if (JSON.stringify(rules) === JSON.stringify(p.spec.rules))
        return refuse(
          `${x.back.map(label).join(' and ')} ${x.back.length === 1 ? 'is' : 'are'} in it already, or on no list this plan is made from.`,
          'nothing',
        );
      const done = await respec(c, me, id, (s) => ({ ...s, rules }), { mend: true, now });
      return {
        ...done,
        said: `${x.back.map(label).join(' and ')} can be there again${x.from !== undefined ? ` from ${dayWords(x.from)}` : ''}. ${done.said}`,
      };
    }
    const next = { ...old, ...(not.length > 0 ? { not } : {}) };
    if (not.length === 0) delete (next as { not?: unknown }).not;
    const done = await respec(c, me, id, (s) => ({ ...s, [side]: next }), { mend: true, now });
    const who = [...x.out, ...x.back].map(label).join(' and ');
    return {
      ...done,
      said: `${who} ${x.out.length + x.back.length === 1 ? 'is' : 'are'} ${x.out.length > 0 ? 'out of it' : 'in it again'}. ${done.said}`.replace(
        / Nothing had to move\.$/,
        '',
      ),
    };
  }
  if (x.kind === 'more') {
    const there = coming(at(x.where));
    if (there.length === 0) return refuse('There is no such time in this plan.', 'no_place');
    const some = x.where === undefined ? places : there;
    const needs: Need[] = some.map((y) => ({
      n: Math.max(0, Math.min(60, y.min + x.n)),
      dates: [y.day!],
      ...(y.row !== undefined ? { part: y.row } : {}),
    }));
    const same = (a: Need, b: Need) =>
      a.dates?.length === 1 && a.dates[0] === b.dates![0] && (a.part ?? '').toLowerCase() === (b.part ?? '').toLowerCase();
    return respec(c, me, id, (s) => ({ ...s, needs: [...(s.needs ?? []).filter((n) => !needs.some((y) => same(n, y))), ...needs] }), {
      mend: true,
      now,
    });
  }
  if (x.kind === 'keep') {
    const there = at(x.where).filter((y) => (p.placed[y.id] ?? []).length > 0);
    if (there.length === 0) return refuse('Nobody is there yet in this plan.', 'no_place');
    let { pins } = p;
    for (const y of there) for (const u of p.placed[y.id] ?? []) pins = withOne(pins, u, y.id);
    const placing = await store(c, p, { spec: p.spec, placed: p.placed, pins, barred: p.barred, best: p.best, names: p.names }, now);
    return {
      placing,
      said: `Whoever is there ${there.length === 1 ? `on ${placeWords(there[0]!, p.spec)}` : `in these ${there.length} places`} stays, whatever else changes.`,
    };
  }
  if (x.kind === 'share') {
    const some = x.rows === undefined ? undefined : { rows: x.rows };
    const has = of(x.unit, some === undefined ? places : at(some)).length;
    const n = Math.max(0, has + x.by);
    if (some !== undefined && x.by > 0) return refuse('Say on which day, like “Asha on Friday”: XO moves them there.', 'nothing');
    return respec(
      c,
      me,
      id,
      (s) =>
        withRules(s, [
          x.by < 0
            ? { id: 'new', kind: 'most', n, per: 'all', who: { ids: [x.unit] }, ...(some !== undefined ? { where: some } : {}) }
            : { id: 'new', kind: 'least', n, per: 'all', who: { ids: [x.unit] } },
        ]),
      { mend: true, now },
    );
  }
  if (x.kind === 'hours')
    return respec(
      c,
      me,
      id,
      (s) => ({
        ...s,
        parts: (s.parts ?? []).map((y) =>
          y.name === x.part ? { ...y, ...(x.from !== undefined ? { from: x.from } : {}), ...(x.to !== undefined ? { to: x.to } : {}) } : y,
        ),
      }),
      { mend: true, now },
    );
  if (x.kind === 'span' && x.open !== undefined) {
    const had = p.spec.days ?? [0, 1, 2, 3, 4, 5, 6];
    const days = [...new Set([...had, ...x.open])].sort((a, b) => a - b);
    const closed = (p.spec.closed ?? []).filter((d) => !x.open!.includes(weekday(d)));
    if (days.length === had.length && closed.length === (p.spec.closed ?? []).length)
      return refuse('It is in the plan already.', 'nothing');
    return respec(c, me, id, (s) => clean({ ...s, days, closed: closed.length > 0 ? closed : undefined } as unknown as PlanSpec), {
      mend: true,
      now,
    });
  }
  if (x.kind === 'span') {
    const from = x.from ?? p.spec.from!;
    const to =
      x.weeks !== undefined
        ? isoOf(dayNo(from) + 7 * x.weeks - 1)
        : (x.to ?? (p.spec.to! >= from ? p.spec.to! : isoOf(dayNo(from) + dayNo(p.spec.to!) - dayNo(p.spec.from!))));
    if (to < from || dayNo(to) - dayNo(from) > 366) return refuse('The last day comes after the first one, within a year.', 'no_place');
    return respec(
      c,
      me,
      id,
      (s) => clean({ ...s, from, to, times: x.to !== undefined || x.weeks !== undefined ? undefined : s.times } as PlanSpec),
      { mend: true, now },
    );
  }
  if (x.kind === 'groups') {
    const count = Math.max(1, Math.min(200, x.count ?? places.length + (x.by ?? 0)));
    const units = w.built.problem.units.length;
    const room = Math.max(p.spec.size ?? 0, Math.ceil(units / count));
    if (p.spec.places !== undefined) return refuse('These have names of their own: change them where they are listed.', 'nothing');
    return respec(c, me, id, (s) => ({ ...s, count, ...(s.size !== undefined ? { size: room } : {}) }), {
      mend: x.by !== undefined && x.by < 0,
      now,
    });
  }
  if (x.kind === 'who') {
    const pool = coming(at(x.where));
    const gone = x.out === undefined ? pool : of(x.out, pool);
    const place = gone.find((y) => (p.placed[y.id]?.length ?? 0) < y.min) ?? gone[0];
    return { placing: p, said: '', ...(place !== undefined ? { place: place.id } : {}) };
  }
  if (x.kind === 'move') {
    const { move: m } = x;
    if (m.swap !== undefined) return swap(c, me, p, w, m.swap, at(m.where), now);
    if (m.in !== undefined && m.out !== undefined) {
      const from = of(m.out, coming(at(m.where)));
      if (from.length === 0) return refuse(`${label(m.out)} is not there in this plan.`, 'not_there');
      // one place where one was meant; all of theirs where nothing more was said
      let last: Changed | undefined;
      for (const y of m.where === undefined && m.all !== true ? from.slice(0, 1) : from)
        last = await moveBy(c, me, id, { unit: m.in, to: y.id, instead: m.out }, now);
      return { ...last!, said: `${label(m.in)} is on ${from.length > 1 ? `${from.length} places` : 'it'} instead of ${label(m.out)}.` };
    }
    if (m.out !== undefined) {
      const from = of(m.out, coming(at(m.where)));
      if (from.length === 0) return refuse(`${label(m.out)} is not there in this plan.`, 'not_there');
      let last: Changed | undefined;
      for (const y of from) last = await moveBy(c, me, id, { unit: m.out, from: y.id }, now);
      return last!;
    }
    if (m.from !== undefined) {
      const [from] = of(m.in!, coming(at(m.from)));
      if (from === undefined) return refuse(`${label(m.in!)} is not there in this plan.`, 'not_there');
      const there = coming(at(m.where));
      const on = there.find((y) => (p.placed[y.id] ?? []).includes(m.in!));
      if (on !== undefined) return refuse(`${label(m.in!)} is on ${placeWords(on, p.spec)} already.`, 'nothing');
      const next = there.find((y) => (p.placed[y.id]?.length ?? 0) < y.min) ?? there.find((y) => y.row === from.row) ?? there[0];
      if (next === undefined) return refuse('There is no such place in this plan.', 'no_place');
      // they are there whatever happens, not where they were, and the rest is mended around them
      const { names } = p;
      const pins = withOne(without(p.pins, m.in!, from.id), m.in!, next.id);
      let barred = without(p.barred, m.in!, next.id);
      // nor at another time of that day, unless they were there as well
      for (const y of at(m.from)) if (y.id === from.id || !(p.placed[y.id] ?? []).includes(m.in!)) barred = withOne(barred, m.in!, y.id);
      const { placed, best } = await search(w, { pins, barred, was: p.placed });
      const placing = await store(c, p, { spec: p.spec, placed, pins, barred, best, names }, now);
      return { placing, said: whatChanged(p.spec, places, p.placed, placed, (u) => short(names[u] ?? 'somebody')), place: next.id };
    }
    const to = coming(at(m.where));
    const one = to.find((y) => (p.placed[y.id]?.length ?? 0) < y.min) ?? to[0];
    if (one === undefined) return refuse('There is no such place in this plan.', 'no_place');
    if (isOnce(p.spec) || (p.placed[one.id]?.length ?? 0) < one.max) return moveBy(c, me, id, { unit: m.in!, to: one.id }, now);
    // it is full: they stay there whatever happens, and the rest is mended around them
    const names = p.names;
    const pins = withOne(p.pins, m.in!, one.id);
    const { placed, best } = await search(w, { pins, barred: without(p.barred, m.in!, one.id), was: p.placed });
    const placing = await store(c, p, { spec: p.spec, placed, pins, barred: without(p.barred, m.in!, one.id), best, names }, now);
    return { placing, said: whatChanged(p.spec, places, p.placed, placed, (u) => short(names[u] ?? 'somebody')), place: one.id };
  }
  if (x.kind === 'rules') {
    const ids = new Map([...w.rows, ...w.placeRows].map((r) => [r.label.trim().toLowerCase(), r.id]));
    const to = (u: string) => ids.get(u.trim().toLowerCase()) ?? (p.names[u] !== undefined ? u : nameId(u));
    const rules = x.rules.map((r): Rule =>
      'who' in r && r.who !== undefined && 'ids' in r.who
        ? ({ ...r, who: { ids: r.who.ids.map(to) } } as Rule)
        : 'by' in r && 'ids' in r.by
          ? ({ ...r, by: { ids: r.by.ids.map(to) } } as Rule)
          : r,
    );
    return respec(c, me, id, (s) => clean(withRules(withNeeds(s, x), rules)), {
      ...(x.away.length > 0 ? { mend: true, away: x.away.map(to) } : {}),
      // fewer or more on one day is no reason to move anybody on another
      ...(rules.length === 0 && x.need === undefined && x.size === undefined ? { mend: true } : {}),
      now,
    });
  }
  return { placing: p, said: '' };
}
/** Two change places: here, or everywhere where nothing was said. */
async function swap(
  c: Where,
  me: string,
  p: Placing,
  w: Worked,
  [a, b]: readonly [string, string],
  pool: Worked['built']['problem']['places'],
  now: Date,
): Promise<Changed> {
  void me;
  const at = (u: string) => pool.filter((y) => (p.placed[y.id] ?? []).includes(u)).map((y) => y.id);
  const [mine, theirs] = [at(a), at(b)];
  const only = (x: readonly string[], y: readonly string[]) => x.filter((z) => !y.includes(z));
  const label = (u: string) => short(p.names[u] ?? 'They');
  if (mine.length + theirs.length === 0) return refuse(`Neither ${label(a)} nor ${label(b)} is there in this plan.`, 'not_there');
  let { placed, pins } = p;
  for (const [u, v, xs] of [
    [a, b, only(mine, theirs)],
    [b, a, only(theirs, mine)],
  ] as const)
    for (const x of xs) {
      placed = withOne(without(placed, u, x), v, x);
      pins = withOne(without(pins, u, x), v, x);
    }
  const best = gapsOf(checkPlan(w.built.problem, placed)) === 0 || p.best;
  const placing = await store(c, p, { spec: p.spec, placed, pins, barred: p.barred, best, names: p.names }, now);
  return {
    placing,
    said: whatChanged(p.spec, w.built.problem.places, p.placed, placed, (u) => short(p.names[u] ?? 'somebody')),
    ...(mine[0] !== undefined || theirs[0] !== undefined ? { place: (mine[0] ?? theirs[0])! } : {}),
  };
}

/** The same again for the time after it, or for days that were said: rules for one day only stay behind. */
export async function againFrom(
  c: Where,
  me: string,
  id: string,
  span: { readonly from?: string; readonly to?: string },
  now = new Date(),
): Promise<Placing> {
  const p = await getPlacing(c, id);
  const s = p.spec;
  let next = nextSpan(s);
  if (s.kind === 'turns') {
    // the turns go on where they stopped
    const last = Object.keys(p.placed).sort().at(-1);
    const step = s.every === 'day' ? 1 : s.every === 'month' ? 0 : 7;
    const from =
      last === undefined
        ? s.from!
        : step > 0
          ? isoOf(dayNo(last) + step)
          : isoOf(dayNo(`${last.slice(0, 7)}-01`) + 31)
              .slice(0, 8)
              .concat(s.from!.slice(8));
    next = { from, to: s.times !== undefined ? isoOf(dayNo(from) + 400) : isoOf(dayNo(from) + dayNo(s.to!) - dayNo(s.from!)) };
  }
  const from = span.from ?? next?.from;
  const to = span.to ?? next?.to;
  const inIt = (d: string) => from !== undefined && to !== undefined && d >= from && d <= to;
  const rules = s.rules.flatMap((r): Rule[] => {
    if (!('where' in r) || r.where?.dates === undefined) return [r];
    const dates = r.where.dates.filter(inIt);
    return dates.length > 0 ? [{ ...r, where: { ...r.where, dates } } as Rule] : [];
  });
  const needs = (s.needs ?? []).filter((n) => n.dates === undefined || n.dates.some(inIt));
  const closed = (s.closed ?? []).filter(inIt);
  const { needs: _n, closed: _c, ...rest } = s;
  // what they said was for those days: after them the list is right again
  const free = s.free.flatMap((f) =>
    f.column !== p.heard?.column && f.else === undefined ? [f] : f.else !== undefined ? [{ column: f.else, how: f.how }] : [],
  );
  const spec: PlanSpec = {
    ...rest,
    free,
    ...(from !== undefined && s.from !== undefined ? { from, to: to! } : {}),
    rules,
    ...(needs.length > 0 ? { needs } : {}),
    ...(closed.length > 0 ? { closed } : {}),
  };
  return startPlacing(
    c,
    me,
    { spec, guessed: [], unknown: [], twice: [], doubts: [] },
    { asked: p.asked, timezone: p.timezone, after: p.placingId, now },
  );
}

/** A person says that this is the plan; or that it is not, after all. */
export const useIt = (c: Where, id: string, by: string, on: boolean, now = new Date()): Promise<Placing> =>
  changePlacing(c, id, (x) => {
    if (on) return { ...x, used: x.used ?? { at: now.toISOString(), by } };
    const { used: _u, ...rest } = x;
    return x.sends.length > 0 ? x : rest;
  });
/** Plans a person took up, each once: a finished piece of work. */
export const plannedIn = async (c: Where): Promise<readonly { readonly at: string }[]> =>
  (await allPlacings(c)).flatMap((p) => (p.used !== undefined ? [{ at: p.used.at }] : []));
