/**
 * ADR 0152 to 0155 — a plan to a day, kept and changed. A person says or taps what changed; what follows from it is worked out, said in a
 * sentence, and can be taken back. No date moves by itself, and nobody is written to without a yes.
 */
import { ErrorCode, XoError } from '@xo/errors';
import {
  before,
  Calendar,
  dayNo,
  dayWords,
  inOrder,
  isoOf,
  lookAt,
  movedWords,
  plural,
  ROAD_LIMITS,
  spareWords,
  standsWords,
  stepsOf,
  tookIn,
  turned,
  waysTo,
  wayWords,
  type Link,
  type Road,
  type RoadChange,
  type RoadRead,
  type Step,
  type Turn,
} from '@xo/roads';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import type { Where } from '../ways/service.js';
import { listedFor } from './people.js';
import { sentOf } from './letters.js';
import {
  allRoads,
  changeRoad,
  getRoad,
  keepRoad,
  newRoadId,
  newSecret,
  pathFor,
  roadOf,
  ROADS,
  type KeptRoad,
  type News,
} from './store.js';
import { lineOf, shape, type RoadLine, type RoadShown } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
export const dayOf = (r: Pick<KeptRoad, 'timezone'>, now = new Date()): string => nowIn(r.timezone, now).day;

export async function startRoad(
  c: Where,
  by: string,
  read: RoadRead,
  o: {
    readonly asked: string;
    readonly timezone: string;
    readonly how: KeptRoad['how'];
    readonly now?: Date;
    readonly byModel?: boolean;
    readonly handed?: string;
    readonly from?: string;
    readonly work?: readonly number[];
    readonly closed?: readonly string[];
  },
): Promise<KeptRoad> {
  const now = o.now ?? new Date();
  const today = nowIn(o.timezone, now).day;
  // one that is under way began when it says; one that is made now begins today
  const start = read.start ?? today;
  return keepRoad(c, {
    schema: 'xo.road.v1',
    roadId: newRoadId(),
    at: now.toISOString(),
    by,
    changed: now.toISOString(),
    timezone: o.timezone,
    asked: o.asked.slice(0, 8_000),
    how: o.how,
    name: read.name.slice(0, 80),
    ...(read.day !== undefined ? { day: read.day } : {}),
    ...(read.before === true ? { before: true as const } : {}),
    start,
    work: o.work ?? [1, 2, 3, 4, 5],
    closed: o.closed ?? [],
    steps: read.steps.slice(0, ROAD_LIMITS.steps),
    guessed: read.guessed,
    skipped: read.skipped,
    unknown: read.unknown,
    unused: read.unused,
    ...(o.byModel === true ? { byModel: true as const } : {}),
    ...(o.handed !== undefined ? { handed: o.handed.slice(0, 60) } : {}),
    past: [],
    secret: newSecret(),
    rounds: [],
    news: [],
    ...(o.from !== undefined ? { from: o.from } : {}),
  });
}
export async function showRoad(
  c: Where,
  r: KeptRoad,
  me: string,
  o: { readonly now?: Date; readonly pages?: boolean } = {},
): Promise<RoadShown> {
  const today = dayOf(r, o.now);
  const names = [...new Set(r.steps.flatMap((s) => s.who))];
  const listed = names.length === 0 ? undefined : await listedFor(names, await worldWith(c, me), today);
  const sent = await sentOf(c, r, me);
  return shape(r, today, {
    others: await allRoads(c),
    mail: new Set([...(listed?.rows ?? [])].filter(([, x]) => x.mail !== undefined).map(([n]) => n)),
    ...(o.pages === true ? { page: (n: string) => pathFor(c, r, n) } : {}),
    ...(sent !== undefined ? { sent } : {}),
  });
}
export async function listRoads(c: Where, now = new Date()): Promise<readonly RoadLine[]> {
  return (await allRoads(c))
    .filter((r) => (r.used !== undefined || r.handed !== undefined) && r.ended === undefined)
    .map((r) => lineOf(r, dayOf(r, now)));
}

export interface Changed {
  readonly road: KeptRoad;
  readonly said: string;
  /** What it is about: opened on the card. */
  readonly step?: string;
  /** Whose steps are lit. */
  readonly who?: string;
  /** What was done, without what came of it. */
  readonly head?: string;
  /** Nothing was changed. */
  readonly quiet?: true;
  readonly show?: 'ways' | 'next' | 'letters' | 'tight' | 'people';
  /** Only these are to be written to. */
  readonly ask?: readonly string[];
}
/** The plan is another one now; the one before is kept, to go back to. */
const store = (
  c: Where,
  id: string,
  f: (r: Road, kept: KeptRoad) => Road,
  now = new Date(),
  told: Partial<KeptRoad> = {},
): Promise<KeptRoad> =>
  changeRoad(c, id, (x) => {
    if (x.ended !== undefined) return refuse('This plan is closed. Make a new one from it.', 'ended');
    const next = f(roadOf(x), x);
    if (next.steps.length > ROAD_LIMITS.steps) return refuse(`A plan has up to ${ROAD_LIMITS.steps} steps.`, 'too_many');
    return {
      ...x,
      ...next,
      day: next.day,
      before: next.before,
      ...told,
      changed: now.toISOString(),
      past: [...x.past, { at: now.toISOString(), road: roadOf(x) }].slice(-ROADS.past),
    } as KeptRoad;
  });
const step = (r: Road, id: string): Step => r.steps.find((s) => s.id === id) ?? refuse('That step is not in the plan any more.', 'no_step');
const on = (r: Road, ids: readonly string[], f: (s: Step) => Step): Road => ({
  ...r,
  steps: r.steps.map((s) => (ids.includes(s.id) ? f(s) : s)),
});
const without = <K extends keyof Step>(s: Step, ...keys: K[]): Step => {
  const x = { ...s } as Record<string, unknown>;
  for (const k of keys) delete x[k];
  return x as unknown as Step;
};
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const listOf = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
const called = (r: Road, ids: readonly string[]): string => {
  const t = ids.map((id) => `“${step(r, id).title}”`);
  return t.length > 3 ? plural(t.length, 'step') : listOf(t);
};

/** Changes a plan and says what came of it. */
async function become(
  c: Where,
  id: string,
  f: (r: Road, today: string) => Road,
  head: (r: Road, today: string) => string,
  o: { readonly now?: Date; readonly about?: string; readonly moved?: readonly string[]; readonly told?: Partial<KeptRoad> } = {},
): Promise<Changed> {
  const now = o.now ?? new Date();
  let was: ReturnType<typeof lookAt> | undefined;
  let today = '';
  const road = await store(
    c,
    id,
    (r, kept) => {
      today = dayOf(kept, now);
      was = lookAt(r, today);
      return f(r, today);
    },
    now,
    o.told,
  );
  const next = lookAt(road, today);
  const words = head(road, today);
  return {
    road,
    said: `${words}${words === '' ? '' : ' '}${movedWords(road, was!, next, o.moved ?? o.about)}`,
    head: words,
    ...(o.about !== undefined ? { step: o.about } : {}),
  };
}

/** Several things said in one message: each is done, what came of all of it is said once, and one step back takes all of it back. */
export async function doAll(
  c: Where,
  me: string,
  id: string,
  all: readonly RoadChange[],
  missed: readonly string[] = [],
  now = new Date(),
): Promise<Changed> {
  const left = missed.length === 0 ? '' : ` Not clear: ${listOf(missed.map((x) => `“${x}”`))}.`;
  if (all.length === 1) {
    const did = await doTo(c, me, id, all[0]!, now);
    return { ...did, said: `${did.said}${left}` };
  }
  const r = await getRoad(c, id);
  const heads: string[] = [];
  const not: string[] = [];
  for (const x of all)
    try {
      const did = await doTo(c, me, id, x, now);
      heads.push(did.head ?? did.said);
    } catch (e) {
      // one that cannot be done keeps none of the others back
      if (!(e instanceof XoError)) throw e;
      not.push(e.message);
    }
  if (heads.length === 0) return refuse(not.join(' '), 'none');
  const road = await changeRoad(c, id, (y) => ({ ...y, past: [...r.past, { at: now.toISOString(), road: roadOf(r) }].slice(-ROADS.past) }));
  const today = dayOf(road, now);
  const ids = [...new Set(all.flatMap(stepsOf))];
  return {
    road,
    said: `${[...heads, ...not].join(' ')} ${movedWords(road, lookAt(r, today), lookAt(road, today), ids)}${left}`,
  };
}

/** What a person said or tapped, done. */
export async function doTo(c: Where, me: string, id: string, x: RoadChange, now = new Date()): Promise<Changed> {
  const r = await getRoad(c, id);
  const today = dayOf(r, now);
  const cal = new Calendar(r);
  const look = lookAt(r, today);
  const at = (s: string) => look.steps.get(s);
  const heard = { at: now.toISOString(), by: me };
  switch (x.kind) {
    case 'undo': {
      const last = r.past.at(-1);
      if (last === undefined) return refuse('There is nothing to take back.', 'nothing');
      const road = await changeRoad(c, id, (y) => {
        const p = y.past.at(-1);
        return p === undefined
          ? y
          : ({
              ...y,
              ...p.road,
              day: p.road.day,
              before: p.road.before,
              past: y.past.slice(0, -1),
              changed: now.toISOString(),
            } as KeptRoad);
      });
      return { road, said: 'As it was before.' };
    }
    case 'ask':
      return { road: r, quiet: true, said: '', show: 'letters', ...(x.who !== undefined ? { ask: inPlan(r, x.who) } : {}) };
    case 'tell':
      return { road: r, quiet: true, said: '', show: 'letters' };
    case 'if':
      return supposed(r, today, x.step, x.by);
    case 'how':
    case 'late':
    case 'next':
    case 'ways':
    case 'has':
    case 'tight':
    case 'about':
      return answer(r, today, x);
    case 'done':
      return become(
        c,
        id,
        (y) => on(y, x.steps, (s) => ({ ...without(s, 'until', 'stuck'), done: x.on ?? today, heard })),
        (y) => `${upper(called(y, x.steps))} ${x.steps.length === 1 ? 'is' : 'are'} done.`,
        { now, ...(x.steps.length === 1 ? { about: x.steps[0]! } : {}), moved: x.steps },
      );
    case 'undone':
      return become(
        c,
        id,
        (y) => on(y, x.steps, (s) => ({ ...without(s, 'done'), heard })),
        (y) => `${upper(called(y, x.steps))} ${x.steps.length === 1 ? 'is' : 'are'} not done yet.`,
        { now, about: x.steps[0]! },
      );
    case 'begun':
      return become(
        c,
        id,
        (y) => on(y, x.steps, (s) => ({ ...without(s, 'stuck'), begun: s.begun ?? today, heard })),
        (y) => `${upper(called(y, x.steps))} ${x.steps.length === 1 ? 'is' : 'are'} under way.`,
        { now, about: x.steps[0]! },
      );
    case 'later': {
      const a = at(x.step) ?? refuse('That step is not in the plan any more.', 'no_step');
      if (step(r, x.step).done !== undefined) return refuse(`“${step(r, x.step).title}” is done already.`, 'done');
      let until = x.until;
      if (until === undefined) {
        until = a.to;
        for (let i = 0; i < Math.abs(x.by ?? 1) && i < 250; i++) until = (x.by ?? 1) > 0 ? cal.after(until) : cal.before(until);
      }
      const first = a.from > today ? a.from : today;
      if (until < first) until = first;
      if (dayNo(until) - dayNo(today) > ROAD_LIMITS.span) return refuse('That is more than three years away.', 'far');
      return become(
        c,
        id,
        (y) => on(y, [x.step], (s) => ({ ...without(s, 'stuck'), until: until!, heard })),
        (y) => `“${step(y, x.step).title}” will be done on ${dayWords(until!)} instead of ${dayWords(a.to)}.`,
        { now, about: x.step },
      );
    }
    case 'stuck':
      return become(
        c,
        id,
        (y) => on(y, [x.step], (s) => ({ ...s, stuck: x.why.slice(0, 200), heard })),
        (y) => `“${step(y, x.step).title}” is stuck. Say when it goes on, or what it waits for.`,
        { now, about: x.step },
      );
    case 'who':
      return become(
        c,
        id,
        (y) => on(y, x.steps, (s) => ({ ...s, who: x.who.slice(0, 6) })),
        (y) =>
          x.who.length === 0
            ? `Nobody has ${called(y, x.steps)} now.`
            : `${listOf(x.who)} ${x.who.length === 1 ? 'has' : 'have'} ${called(y, x.steps)} now.`,
        { now, about: x.steps[0]! },
      );
    case 'long':
      if (x.days < 1 || x.days > ROAD_LIMITS.days) return refuse(`A step takes 1 to ${ROAD_LIMITS.days} working days.`, 'days');
      return become(
        c,
        id,
        (y) =>
          on(y, [x.step], (s) => ({ ...without(s, 'until', 'loose', ...(s.from !== undefined ? (['to'] as const) : [])), days: x.days })),
        (y) => `“${step(y, x.step).title}” takes ${plural(x.days, 'working day')}.`,
        { now, about: x.step },
      );
    case 'when':
      return become(
        c,
        id,
        (y) =>
          on(y, [x.step], (s) => {
            const z = { ...without(s, 'until', 'from', 'to', 'loose', 'hard') };
            return {
              ...z,
              ...(x.from !== undefined ? { from: x.from } : {}),
              ...(x.to !== undefined ? { to: x.to } : {}),
              ...(x.hard === true ? { hard: true as const } : {}),
            };
          }),
        (y) =>
          `“${step(y, x.step).title}” ${x.hard === true ? `is on ${dayWords(x.from ?? x.to!)}` : x.from !== undefined ? `begins on ${dayWords(x.from)}` : `is done by ${dayWords(x.to!)}`}.`,
        { now, about: x.step },
      );
    case 'after': {
      const links: Link[] = x.on.map((o) => ({ on: o }));
      const next = on(roadOf(r), [x.step], (s) => ({
        ...s,
        after: [...s.after.filter((l) => !x.on.includes(l.on)), ...links].slice(0, ROAD_LIMITS.links),
      }));
      if (inOrder(next.steps).ring.length > 0)
        return refuse(
          `${called(r, x.on)} already ${x.on.length === 1 ? 'waits' : 'wait'} for “${step(r, x.step).title}”: both cannot be first.`,
          'ring',
        );
      return become(
        c,
        id,
        () => next,
        (y) => `“${step(y, x.step).title}” waits for ${called(y, x.on)}.`,
        { now, about: x.step },
      );
    }
    case 'free':
      return become(
        c,
        id,
        (y) => on(y, [x.step], (s) => ({ ...s, after: s.after.filter((l) => !x.on.includes(l.on)) })),
        (y) => `“${step(y, x.step).title}” does not wait for ${called(y, x.on)}.`,
        { now, about: x.step },
      );
    case 'drop':
      return become(
        c,
        id,
        (y) => on(y, x.steps, (s) => ({ ...s, off: true as const })),
        (y) => `${upper(called(y, x.steps))} ${x.steps.length === 1 ? 'is' : 'are'} left out.`,
        { now },
      );
    case 'back':
      return become(
        c,
        id,
        (y) => on(y, x.steps, (s) => without(s, 'off')),
        (y) => `${upper(called(y, x.steps))} ${x.steps.length === 1 ? 'is' : 'are'} in it again.`,
        { now, about: x.steps[0]! },
      );
    case 'add': {
      const no = Math.max(0, ...r.steps.map((s) => Number(s.id.slice(1)) || 0)) + 1;
      const sid = `s${no}`;
      const s: Step = {
        id: sid,
        title: x.title.slice(0, 120),
        who: x.who,
        ...(x.days !== undefined ? { days: x.days } : {}),
        ...(x.from !== undefined ? { from: x.from } : {}),
        ...(x.to !== undefined ? { to: x.to } : {}),
        after: x.after !== undefined ? [{ on: x.after }] : [],
        ...(x.after !== undefined && step(r, x.after).part !== undefined ? { part: step(r, x.after).part! } : {}),
      };
      return become(
        c,
        id,
        (y) => {
          const i = y.steps.findIndex((z) => z.id === (x.after ?? x.before));
          const steps =
            i < 0
              ? [...y.steps, s]
              : [...y.steps.slice(0, x.after !== undefined ? i + 1 : i), s, ...y.steps.slice(x.after !== undefined ? i + 1 : i)];
          return {
            ...y,
            steps: x.before === undefined ? steps : steps.map((z) => (z.id === x.before ? { ...z, after: [...z.after, { on: sid }] } : z)),
          };
        },
        () => `“${s.title}” is in the plan.`,
        { now, about: sid },
      );
    }
    case 'day':
      if (x.day < today) return refuse('That day has passed.', 'passed');
      return become(
        c,
        id,
        (y) => ({
          ...y,
          day: x.day,
          ...(x.before === true ? { before: true as const } : {}),
          // what was meant for the old day itself is meant for the new one
          steps: y.steps.map((s) =>
            s.hard === true && y.day !== undefined && s.from === y.day && s.done === undefined ? { ...s, from: x.day, to: x.day } : s,
          ),
        }),
        (y) => `The day is ${dayWords(y.day!)}.`,
        { now, told: { guessed: r.guessed.filter((g) => g !== 'day') } },
      );
    case 'start': {
      if (x.day < today) return refuse('That day has passed.', 'passed');
      // by whole weeks where it was counted in weeks, so that a Monday stays one
      const by = dayNo(x.day) - dayNo(r.start);
      const move = by % 7 === 0 || !r.guessed.includes('start') ? by : Math.round(by / 7) * 7;
      return become(
        c,
        id,
        (y) => ({
          ...y,
          start: x.day,
          steps: y.steps.map((s) =>
            s.done !== undefined || s.hard === true
              ? s
              : {
                  ...s,
                  ...(s.from !== undefined ? { from: isoOf(dayNo(s.from) + move) } : {}),
                  ...(s.to !== undefined ? { to: isoOf(dayNo(s.to) + move) } : {}),
                },
          ),
        }),
        () => `It begins on ${dayWords(x.day)}.`,
        { now, told: { guessed: r.guessed.filter((g) => g !== 'start') } },
      );
    }
    case 'closed': {
      const days: string[] = [];
      for (let n = dayNo(x.from); n <= dayNo(x.to) && days.length < 60; n++) days.push(isoOf(n));
      return become(
        c,
        id,
        (y) => ({ ...y, closed: [...new Set([...y.closed, ...days])].sort().slice(0, 200) }),
        () => `Nobody works ${x.from === x.to ? `on ${dayWords(x.from)}` : `from ${dayWords(x.from)} to ${dayWords(x.to)}`}.`,
        { now },
      );
    }
    case 'work':
      return become(
        c,
        id,
        (y) => turned(y, { kind: 'days', work: x.days }, today),
        () =>
          x.days.length === 2
            ? 'Weekends count as working days.'
            : x.days[0] === 6
              ? 'Saturdays count as working days.'
              : 'Sundays count as working days.',
        { now },
      );
    case 'rename': {
      const road = await store(c, id, (y) => ({ ...y, name: x.name.trim().slice(0, 80) || y.name }), now);
      return { road, said: `It is called “${road.name}” now.` };
    }
    case 'again': {
      const road = await againFrom(c, me, id, { ...(x.day !== undefined ? { day: x.day } : {}), now });
      return { road, said: `The same steps again${road.day !== undefined ? `, for ${dayWords(road.day)}` : ''}.` };
    }
  }
}
/** The people of the plan somebody speaks of: "Asha" there is "Asha Ward" on a list. */
export const inPlan = (r: Road, said: readonly string[]): string[] => {
  const all = [...new Set(r.steps.flatMap((s) => s.who))];
  const first = (n: string) => n.trim().toLowerCase().split(/\s+/)[0]!;
  return all.filter((n) =>
    said.some((x) => x.toLowerCase() === n.toLowerCase() || (first(x) === first(n) && (!/\s/.test(n.trim()) || !/\s/.test(x.trim())))),
  );
};
/** What would come of a step that is done so much later or sooner: said, and nothing is changed. */
function supposed(r: KeptRoad, today: string, id: string, by: number): Changed {
  const s = step(r, id);
  const was = lookAt(r, today);
  if (s.done !== undefined) return { road: r, quiet: true, said: `“${s.title}” is done already.`, step: id };
  const c = new Calendar(r);
  let until = was.steps.get(id)!.to;
  for (let i = 0; i < Math.min(250, Math.abs(by)); i++) until = by > 0 ? c.after(until) : c.before(until);
  const next: Road = on(r, [id], (x) => ({ ...without(x, 'stuck'), until: until < today ? today : until }));
  const now = lookAt(next, today);
  return {
    road: r,
    quiet: true,
    step: id,
    said: `If “${s.title}” is done ${plural(Math.abs(by), 'working day')} ${by > 0 ? 'later' : 'sooner'}, on ${dayWords(until)}: ${movedWords(next, was, now, id)}`,
    ...(now.spare < 0 && was.spare >= 0 ? { show: 'ways' as const } : {}),
  };
}
/** Asked, and nothing changes. */
function answer(r: KeptRoad, today: string, x: RoadChange): Changed {
  const now = lookAt(r, today);
  const open = r.steps.filter((s) => s.off !== true && s.done === undefined);
  const line = (s: Step) => `“${s.title}”${s.who.length > 0 ? ` (${listOf(s.who)})` : ''}`;
  const by = (a: Step, b: Step) => now.steps.get(a.id)!.to.localeCompare(now.steps.get(b.id)!.to);
  const quiet = { road: r, quiet: true as const };
  if (x.kind === 'how') {
    const done = r.steps.filter((s) => s.done !== undefined).length;
    return {
      ...quiet,
      said: `${done} of ${r.steps.filter((s) => s.off !== true).length} steps are done. ${r.day === undefined ? `All done on ${dayWords(now.finish)}` : upper(standsWords(now))}.`,
      ...(now.spare < 0 ? { show: 'ways' as const } : {}),
    };
  }
  if (x.kind === 'late') {
    const late = open.filter((s) => now.steps.get(s.id)!.spare < 0 || now.steps.get(s.id)!.due || s.stuck !== undefined).sort(by);
    return {
      ...quiet,
      said:
        late.length === 0
          ? `Nothing is late. ${r.day !== undefined ? upper(standsWords(now)) + '.' : ''}`.trim()
          : `${upper(listOf(late.slice(0, 4).map(line)))}${late.length > 4 ? ` and ${late.length - 4} more` : ''}.`,
      ...(late[0] !== undefined ? { step: late[0].id } : {}),
    };
  }
  if (x.kind === 'next') {
    const soon = isoOf(dayNo(today) + 7);
    const next = open
      .filter(
        (s) =>
          now.steps.get(s.id)!.from <= soon &&
          s.after.every(
            (l) =>
              r.steps.find((y) => y.id === l.on)?.done !== undefined ||
              r.steps.find((y) => y.id === l.on)?.off === true ||
              !r.steps.some((y) => y.id === l.on),
          ),
      )
      .sort(by);
    const first = [...open].sort((a, b) => now.steps.get(a.id)!.from.localeCompare(now.steps.get(b.id)!.from))[0];
    return {
      ...quiet,
      said:
        next.length === 0
          ? `Nothing has to be done this week.${first === undefined ? '' : ` ${upper(line(first))} comes next, from ${dayWords(now.steps.get(first.id)!.from)}.`}`
          : `This week: ${listOf(next.slice(0, 5).map(line))}${next.length > 5 ? ` and ${next.length - 5} more` : ''}.`,
      show: 'next',
    };
  }
  if (x.kind === 'ways') {
    const ways = waysTo(r, today, now);
    return ways.length === 0
      ? {
          ...quiet,
          said:
            r.day === undefined
              ? 'Say by when it has to be done, and XO says whether it can be.'
              : `Yes, as it stands: ${standsWords(now)}.`,
        }
      : {
          ...quiet,
          said: `As it stands it is ${spareWords(now.spare)}. ${wayWords(ways[0]!, r, now)}, and the day is made.`,
          show: 'ways',
        };
  }
  if (x.kind === 'tight') {
    const no = now.string.map((id) => step(r, id)).filter((s) => s.done === undefined);
    return {
      ...quiet,
      said:
        r.day === undefined
          ? 'Say by when it has to be done, and XO says which steps have no time to spare.'
          : `The day hangs on ${listOf(no.slice(0, 6).map(line))}${no.length > 6 ? ` and ${no.length - 6} more` : ''}: ${now.spare > 0 ? `they can slip by ${plural(now.spare, 'working day')} together` : 'when one of them slips, the day slips'}.`,
      show: 'tight',
    };
  }
  if (x.kind === 'has' && x.who === undefined) {
    const each = [...new Set(open.flatMap((s) => s.who))].map((n) => ({ n, of: open.filter((s) => s.who.includes(n)).length }));
    const none = open.filter((s) => s.who.length === 0).length;
    return {
      ...quiet,
      said: `${
        listOf(
          each
            .sort((a, b) => b.of - a.of)
            .slice(0, 8)
            .map((e) => `${e.n} ${e.of}`),
        ) || 'Nobody has anything'
      }${none > 0 ? `, and ${plural(none, 'open step')} ${none === 1 ? 'has' : 'have'} nobody` : ''}.`,
      show: 'people',
    };
  }
  if (x.kind === 'has') {
    const who = inPlan(r, [x.who!])[0] ?? x.who!;
    const mine = open.filter((s) => s.who.includes(who)).sort(by);
    return {
      ...quiet,
      said:
        mine.length === 0
          ? `${who} has nothing open.`
          : `${who} has ${plural(mine.length, 'open step')}: ${listOf(mine.slice(0, 5).map((s) => `“${s.title}” by ${dayWords(now.steps.get(s.id)!.to)}`))}${mine.length > 5 ? ` and ${mine.length - 5} more` : ''}.`,
      ...(mine.length > 0 ? { who } : {}),
    };
  }
  const s = step(r, (x as { steps: readonly string[] }).steps[0]!);
  const a = now.steps.get(s.id)!;
  return {
    ...quiet,
    said:
      s.done !== undefined
        ? `${line(s)} was done on ${dayWords(s.done)}.`
        : `${line(s)}: ${a.from === a.to ? dayWords(a.to) : `${dayWords(a.from)} to ${dayWords(a.to)}`}. ${a.spare > 0 ? `It can slip by ${plural(a.spare, 'working day')} before the day does.` : a.spare === 0 ? 'If it slips, the day slips.' : `It is ${plural(-a.spare, 'working day')} too late for the day.`}`,
    step: s.id,
  };
}

/** One of the ways that was shown is taken. */
export async function takeWay(c: Where, id: string, turns: readonly Turn[], now = new Date()): Promise<Changed> {
  return become(
    c,
    id,
    (y, today) => turns.reduce((a, t) => turned(a, t, today), y),
    () => 'Done.',
    { now, ...(turns.length === 1 && 'step' in turns[0]! ? { about: turns[0].step } : {}) },
  );
}
/** A person says that this is the plan: from now on what moves is held against it. */
export async function useRoad(c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptRoad> {
  return changeRoad(c, id, (r) => {
    if (r.ended !== undefined) return refuse('This plan is closed. Make a new one from it.', 'ended');
    if (!yes) {
      const { used: _u, ...rest } = r;
      return { ...rest, steps: r.steps.map((s) => without(s, 'was')), changed: now.toISOString() };
    }
    if (r.steps.length === 0) return refuse('There are no steps in it yet.', 'nothing');
    const look = lookAt(r, dayOf(r, now));
    return {
      ...r,
      used: r.used ?? { at: now.toISOString(), by },
      changed: now.toISOString(),
      steps: r.steps.map((s) => {
        const x = look.steps.get(s.id);
        return x === undefined || s.was !== undefined ? s : { ...s, was: { from: x.from, to: x.to } };
      }),
    };
  });
}
export const endRoad = (c: Where, id: string, by: string, now = new Date()): Promise<KeptRoad> =>
  changeRoad(c, id, (r) => (r.ended !== undefined ? r : { ...r, ended: { at: now.toISOString(), by }, changed: now.toISOString() }));
export const seenRoad = (c: Where, id: string, now = new Date()): Promise<KeptRoad> =>
  changeRoad(c, id, (r) => ({ ...r, seen: now.toISOString() }));

/** The steps as they were, moved by whole weeks, with nothing done; what was meant for the day itself goes with the day. */
export function freshSteps(r: Road, by7: number, day: string | undefined): Step[] {
  const move = (d: string | undefined, hard: boolean): string | undefined =>
    d === undefined ? undefined : isoOf(dayNo(d) + (hard && r.day !== undefined && day !== undefined ? dayNo(day) - dayNo(r.day) : by7));
  return r.steps
    .filter((s) => s.off !== true)
    .map((s): Step => {
      const x = without(s, 'begun', 'done', 'until', 'stuck', 'heard', 'was', 'from', 'to');
      const [from, to] = [move(s.from, s.hard === true), move(s.to, s.hard === true)];
      return { ...x, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
    });
}
/** The same steps for another day, with nothing done yet. */
export async function againFrom(
  c: Where,
  by: string,
  id: string,
  o: { readonly day?: string; readonly now?: Date } = {},
): Promise<KeptRoad> {
  const now = o.now ?? new Date();
  const r = await getRoad(c, id);
  const today = dayOf(r, now);
  // the same weekday a year on, where nobody said which day
  const next =
    o.day ?? (r.day === undefined ? undefined : isoOf(dayNo(r.day) + 364 > dayNo(today) ? dayNo(r.day) + 364 : dayNo(today) + 84));
  if (next !== undefined && next <= today) return refuse('That day has passed.', 'passed');
  const by7 = r.day === undefined || next === undefined ? dayNo(today) - dayNo(r.start) : Math.round((dayNo(next) - dayNo(r.day)) / 7) * 7;
  const steps = freshSteps(r, by7, next);
  return startRoad(
    c,
    by,
    {
      name: r.name,
      ...(next !== undefined ? { day: next } : {}),
      ...(r.before === true ? { before: true as const } : {}),
      start: next === undefined ? today : later(today, isoOf(dayNo(r.start) + by7)),
      steps,
      guessed: [],
      skipped: [],
      unknown: [],
      unused: [],
    },
    { asked: r.asked, timezone: r.timezone, how: 'again', now, from: r.roadId, work: r.work },
  );
}
const later = (a: string, b: string): string => (a > b ? a : b);
/** Each step takes as long as it really took here before. */
export async function realTimes(c: Where, id: string, now = new Date()): Promise<Changed> {
  const past = (await allRoads(c)).filter((x) => x.roadId !== id && x.used !== undefined).flatMap((x) => tookIn(x));
  let n = 0;
  return become(
    c,
    id,
    (y) => ({
      ...y,
      steps: y.steps.map((s) => {
        const t = s.done !== undefined || s.event === true || s.hard === true ? undefined : before(s, past);
        if (t === undefined || t.days === s.days) return s;
        n++;
        return { ...without(s, 'loose', ...(s.from !== undefined ? (['to'] as const) : [])), days: t.days };
      }),
    }),
    () =>
      n === 0 ? 'Nothing here was done before under these names.' : `${plural(n, 'step')} ${n === 1 ? 'takes' : 'take'} as long as before.`,
    { now },
  );
}
/** The steps of an earlier plan, or some that were typed in, put into one that has none. */
export async function putSteps(
  c: Where,
  id: string,
  steps: readonly Step[],
  o: { readonly byModel?: boolean; readonly now?: Date } = {},
): Promise<Changed> {
  const road = await store(c, id, (y) => ({ ...y, steps: steps.slice(0, ROAD_LIMITS.steps) }), o.now, {
    ...(o.byModel === true ? { byModel: true as const } : {}),
  });
  return { road, said: o.byModel === true ? '' : `${plural(road.steps.length, 'step')}.` };
}

/** What somebody says on their own page. */
export async function hear(c: Where, id: string, who: string, n: Omit<News, 'at' | 'who'>, now = new Date()): Promise<KeptRoad> {
  return changeRoad(c, id, (r) => {
    const s = r.steps.find((x) => x.id === n.step && x.off !== true);
    if (r.ended !== undefined || s === undefined || !s.who.includes(who)) return refuse('That step is not yours any more.', 'not_yours');
    const today = dayOf(r, now);
    const heard = { at: now.toISOString(), by: who };
    const next: Step =
      n.did === 'done'
        ? { ...without(s, 'until', 'stuck'), done: today, heard }
        : n.did === 'undone'
          ? { ...without(s, 'done'), heard }
          : n.did === 'until'
            ? { ...without(s, 'stuck', 'done'), until: n.until!, heard }
            : n.did === 'stuck'
              ? { ...without(s, 'done'), stuck: (n.why ?? '').slice(0, 200) || 'No reason given', heard }
              : { ...without(s, 'stuck'), heard };
    return {
      ...r,
      changed: now.toISOString(),
      steps: r.steps.map((x) => (x.id === s.id ? next : x)),
      past: n.did === 'ok' ? r.past : [...r.past, { at: now.toISOString(), road: roadOf(r) }].slice(-ROADS.past),
      news: [...r.news, { at: now.toISOString(), who, ...n }].slice(-ROADS.news),
    };
  });
}
/** Plans a person took up, each once: a finished piece of work. */
export const roadsIn = async (c: Where): Promise<readonly { readonly at: string }[]> =>
  (await allRoads(c)).flatMap((r) => (r.used !== undefined ? [{ at: r.used.at }] : []));
