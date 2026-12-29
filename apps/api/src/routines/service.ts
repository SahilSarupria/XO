/**
 * ADR 0168 to 0171 — a routine is kept, gone through, asked about and made better. A person says what is on it; whoever goes through it needs nothing but the
 * link. What the days show is said of the steps and of the days, and never as a figure of a person. Nothing about a routine changes without a yes.
 */
import {
  answerWords,
  betterKey,
  betterOf,
  changed,
  dayNo,
  dayWords,
  isoOf,
  LIMITS,
  limitWords,
  readings,
  readingsWords,
  seenOf,
  slotsBetween,
  standOf,
  isOver,
  stepOf,
  stepsOn,
  take,
  whenWords,
  withUnit,
  type Answer,
  type Found,
  type RoutineAsk,
  type RoutineChange,
  type Span,
  type Step,
  type StepKind,
  type When,
} from '@xo/routines';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { plural } from '@xo/roads';
import { randomBytes } from 'node:crypto';
import { planMembers } from '../goals/members.js';
import type { Where } from '../ways/service.js';
import { recordRoutine } from './audit.js';
import { TELLS } from './tells.js';
import {
  allRoutines,
  changeMonth,
  changeRoutine,
  changeRun,
  getRoutine,
  getRun,
  keepRoutine,
  newRoutineId,
  newRunId,
  newSecret,
  ROUTINES,
  runsBetween,
  type Done,
  type KeptRoutine,
  type KeptRun,
  type Matter,
} from './store.js';
import {
  answerShown,
  clockAt,
  askedOf,
  handsOf,
  lineOf,
  runOf,
  shape,
  turnOf,
  type Clock,
  type RoutineLine,
  type RoutineShown,
} from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
export const clockOf = (r: Pick<KeptRoutine, 'timezone'>, now = new Date()): Clock => clockAt(r.timezone, now);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export type Act =
  | Exclude<RoutineChange, { kind: 'ask' | 'did' | 'begin' | 'link' | 'stop' | 'go' | 'better' }>
  /** What a step is answered with, where the words left it open; or that it is no step. */
  | { readonly kind: 'settle'; readonly step: string; readonly as: StepKind | 'off' }
  | { readonly kind: 'settle_all' }
  /** A line nothing was made of is a step after all. */
  | { readonly kind: 'take'; readonly line: string }
  /** Ideas that were tapped. */
  | { readonly kind: 'ideas'; readonly ids: readonly string[] }
  | { readonly kind: 'improve'; readonly key: string; readonly yes: boolean };
export interface Changed {
  readonly routine: KeptRoutine;
  readonly said: string;
  /** Nothing was changed. */
  readonly quiet?: true;
  readonly show?: 'steps' | 'days' | 'link' | 'raised' | 'reads' | 'better';
  readonly step?: string;
  readonly run?: string;
  readonly lit?: readonly string[];
}

// ---- it comes in -----------------------------------------------------------------------------------------------------------------------------

export async function startRoutine(
  c: Where,
  by: string,
  found: Found,
  o: {
    readonly timezone: string;
    readonly handed?: string;
    readonly ideas?: readonly Step[];
    readonly wanted?: boolean;
    readonly now?: Date;
  },
): Promise<KeptRoutine> {
  const now = o.now ?? new Date();
  return keepRoutine(c, {
    schema: 'xo.routine.v1',
    routineId: newRoutineId(),
    at: now.toISOString(),
    by,
    changed: now.toISOString(),
    timezone: o.timezone,
    name: (found.name ?? 'Checklist').slice(0, 80),
    ...(found.name === undefined ? { unnamed: true as const } : {}),
    steps: found.steps.slice(0, LIMITS.steps),
    version: 1,
    when: found.when ?? { kind: 'any' },
    ...(found.when === undefined ? { whenever: true as const } : {}),
    ...(found.often !== undefined ? { often: found.often.slice(0, 60) } : {}),
    ...(found.who !== undefined ? { who: found.who } : {}),
    ...(found.needs !== undefined ? { needs: found.needs } : {}),
    left: found.left.slice(0, 60).map((l) => l.slice(0, LIMITS.note)),
    ...(o.wanted === true ? { wanted: true as const } : {}),
    ...(o.ideas !== undefined && o.ideas.length > 0 ? { ideas: o.ideas, ideasByModel: true as const } : {}),
    ...(o.handed !== undefined ? { handed: o.handed.slice(0, 60) } : {}),
    secret: newSecret(),
    matters: [],
    no: [],
    past: [],
  });
}
const LOOK = 120;
export const doneOf = (c: Where, r: KeptRoutine, now: Clock, back: number = LOOK): Promise<Done> =>
  r.kept === undefined
    ? Promise.resolve({ runs: [], stepsOf: () => r.steps })
    : runsBetween(
        c,
        r,
        isoOf(dayNo(now.day) - (r.when.kind === 'month' || (r.when.kind === 'days' && (r.when.every ?? 1) > 1) ? 420 : back)),
        now.day,
      );
export async function showRoutine(c: Where, r: KeptRoutine, now = new Date()): Promise<RoutineShown> {
  const at = clockOf(r, now);
  return shape(r, await doneOf(c, r, at), at);
}
export async function listRoutines(c: Where, now = new Date()): Promise<readonly RoutineLine[]> {
  const out: RoutineLine[] = [];
  for (const r of (await allRoutines(c))
    .filter((x) => x.ended === undefined && (x.kept !== undefined || x.handed !== undefined))
    .slice(0, 40)) {
    const at = clockOf(r, now);
    out.push(lineOf(r, await doneOf(c, r, at, 40), at));
  }
  const rank = (x: RoutineLine): number => (x.raised > 0 ? 0 : x.state === 'late' ? 1 : x.state === 'due' ? 2 : !x.kept ? 3 : 4);
  return out.sort((a, b) => rank(a) - rank(b));
}
/** What whoever is signed in here is called by the others. */
export async function nameHere(c: Where, me: string): Promise<string> {
  const m = (await planMembers(c.workspace, me)).find((x) => x.id === me);
  const n =
    m?.name ?? c.workspace.members?.find((x) => x.identityId === me)?.displayName ?? m?.email.split('@')[0]?.replace(/[._-]+/g, ' ');
  return n !== undefined && n.trim() !== '' ? cap(n.trim()).slice(0, 60) : 'Somebody in the office';
}

// ---- it changes ------------------------------------------------------------------------------------------------------------------------------

const was = (r: KeptRoutine) => ({
  steps: r.steps,
  when: r.when,
  name: r.name,
  ...(r.unnamed === true ? { unnamed: true as const } : {}),
  ...(r.often !== undefined ? { often: r.often } : {}),
  ...(r.whenever === true ? { whenever: true as const } : {}),
  ...(r.who !== undefined ? { who: r.who } : {}),
});
const stepIn = (r: KeptRoutine, id: string): Step => {
  const s = r.steps.find((x) => x.id === id);
  if (s === undefined) throw new NotFoundError('there is no such step');
  return s;
};
const asSettled = (s: Step, as: StepKind): Step => {
  const { ask: _a, ...rest } = s;
  if (as === s.kind) return rest;
  const { unit: _u, min: _1, max: _2, over: _3, under: _4, choices: _c, odd: _o, ...plain } = rest;
  return as === 'number' ? { ...rest, kind: as } : { ...plain, kind: as };
};
const whenOf = (r: KeptRoutine, when: When): KeptRoutine => {
  const { often: _o, whenever: _w, ...rest } = r;
  return { ...rest, when };
};
/** One change after another; each can be taken back. */
export async function doAll(
  c: Where,
  me: string,
  id: string,
  l: readonly (Act | RoutineChange)[],
  missed: readonly string[] = [],
  now = new Date(),
): Promise<Changed> {
  let out: Changed | undefined;
  const said: string[] = [];
  for (const x of l) {
    out = await doTo(c, me, id, x, now);
    if (out.said !== '') said.push(out.said);
  }
  if (out === undefined) return refuse('XO did not see what to change.', 'not_read');
  const left = missed.length > 0 ? ` XO did not see what “${missed[0]!.slice(0, 80)}” changes.` : '';
  return { ...out, said: `${[...new Set(said)].join(' ')}${left}`.trim() };
}
export async function doTo(c: Where, me: string, id: string, x: Act | RoutineChange, now = new Date()): Promise<Changed> {
  const r0 = await getRoutine(c, id);
  if (r0.ended !== undefined && x.kind !== 'go') return refuse(`“${r0.name}” is over. Start it again to change it.`, 'over');
  switch (x.kind) {
    case 'ask':
      return answerTo(c, r0, x.ask, now);
    case 'did':
      return didHere(c, me, r0, x, now);
    case 'link':
      return { routine: r0, said: r0.kept === undefined ? 'Use it first, and the link is there.' : '', quiet: true, show: 'link' };
    case 'better': {
      const s = await showRoutine(c, r0, now);
      return {
        routine: r0,
        quiet: true,
        show: 'better',
        said:
          s.better.length > 0
            ? s.better[0]!.says
            : r0.kept === undefined
              ? 'After a few weeks its days show what could be better.'
              : 'Its days show nothing yet that could be better.',
      };
    }
    case 'stop':
      return { routine: await endRoutine(c, id, me, now), said: 'It is over: the link opens nothing any more. Its days stay.' };
    case 'go': {
      const routine = await changeRoutine(c, id, (r) => {
        const { ended: _e, ...rest } = r;
        return { ...rest, changed: now.toISOString() };
      });
      return { routine, said: `“${routine.name}” goes on.` };
    }
    case 'begin': {
      if (r0.kept === undefined) return refuse('Use it first, then it can be begun for somebody.', 'not_kept');
      const run = await beginRun(c, r0, { for: x.for }, now);
      return { routine: await getRoutine(c, id), said: `Begun for ${run.for!}. Their link is here.`, show: 'days', run: run.id };
    }
    default:
      break;
  }
  let said = '';
  let step: string | undefined;
  const routine = await changeRoutine(c, id, (r) => {
    if (x.kind === 'undo') {
      const last = r.past.at(-1);
      if (last === undefined) return refuse('There is nothing to take back.', 'nothing');
      const { unnamed: _u, often: _o, whenever: _w, who: _h, ...rest } = r;
      said = 'Taken back.';
      return { ...rest, ...last.was, version: r.version + 1, past: r.past.slice(0, -1), changed: now.toISOString() };
    }
    const next = ((): KeptRoutine => {
      const steps = (l: readonly Step[]): KeptRoutine => ({ ...r, steps: l });
      switch (x.kind) {
        case 'add': {
          const l = changed(r.steps, x);
          if (l.length === r.steps.length) return refuse(`A list has at most ${LIMITS.steps} steps.`, 'full');
          said = x.steps.length === 1 ? `Added: ${x.steps[0]!.text}.` : `Added: ${plural(x.steps.length, 'step')}.`;
          step = l.find((s) => !r.steps.some((y) => y.id === s.id))?.id;
          return steps(l);
        }
        case 'drop': {
          for (const i of x.steps) stepIn(r, i);
          said = `Taken out: ${x.steps.map((i) => `“${stepIn(r, i).text}”`).join(', ')}.`;
          return steps(changed(r.steps, x));
        }
        case 'step': {
          stepIn(r, x.step);
          const l = changed(r.steps, x);
          const s = l.find((y) => y.id === x.step)!;
          if (s.kind === 'number' && s.min !== undefined && s.max !== undefined && s.min > s.max)
            return refuse('The least is more than the most.', 'limits');
          const { ask: _a, ...fine } = s;
          step = x.step;
          said =
            x.set.min !== undefined || x.set.max !== undefined
              ? `“${s.text}”: ${limitWords(s)}. Anything else is asked about on the spot.`
              : x.set.kind !== undefined
                ? `“${s.text}” is answered with ${{ tick: 'a tick', number: 'a number', photo: 'a photo', choice: 'a choice', yes_no: 'yes or no', words: 'a few words' }[s.kind]}.`
                : `Changed: “${s.text}”.`;
          return steps(l.map((y) => (y.id === x.step ? fine : y)));
        }
        case 'only': {
          const s = stepIn(r, x.step);
          said = x.days.length === 7 ? `“${s.text}” is on every day.` : `“${s.text}”: ${whenWords({ kind: 'days', days: x.days })} only.`;
          step = x.step;
          return steps(changed(r.steps, x));
        }
        case 'move': {
          said = `“${stepIn(r, x.step).text}” is moved.`;
          step = x.step;
          return steps(changed(r.steps, x));
        }
        case 'when':
          said = `${whenWords(x.when)}.`;
          return whenOf(r, x.when);
        case 'name': {
          const { unnamed: _u, ...rest } = r;
          said = `It is called “${x.name}”.`;
          return { ...rest, name: x.name.slice(0, 80) };
        }
        case 'who':
          said = `${x.who} goes through it.`;
          return { ...r, who: x.who.slice(0, 120) };
        case 'settle': {
          const s = stepIn(r, x.step);
          if (x.as === 'off') {
            said = `Taken out: “${s.text}”.`;
            return steps(r.steps.filter((y) => y.id !== x.step));
          }
          const as = x.as;
          return steps(r.steps.map((y) => (y.id === x.step ? asSettled(y, as) : y)));
        }
        case 'settle_all':
          return steps(r.steps.map((s) => asSettled(s, s.kind)));
        case 'take': {
          if (!r.left.includes(x.line)) return refuse('That line is not there any more.', 'gone');
          const s = stepOf(x.line) ?? { text: x.line.slice(0, LIMITS.text), kind: 'tick' as const };
          said = `Added: ${s.text}.`;
          return { ...steps(changed(r.steps, { kind: 'add', steps: [s] })), left: r.left.filter((l) => l !== x.line) };
        }
        case 'ideas': {
          const all = shape(r, { runs: [], stepsOf: () => r.steps }, clockOf(r, now)).ideas;
          const l = x.ids.flatMap((i) => all.find((s) => s.id === i) ?? []);
          if (l.length === 0) return refuse('Those ideas are not there any more.', 'gone');
          said = `Added: ${plural(l.length, 'step')}.`;
          // the ideas that were not tapped stay on offer
          return {
            ...steps(changed(r.steps, { kind: 'add', steps: l.map(({ id: _i, ...s }) => s) })),
            ideas: all.filter((s) => !x.ids.includes(s.id)),
          };
        }
        default:
          return refuse('XO did not see what to change.', 'not_read');
      }
    })();
    const version = next.steps === r.steps ? r.version : r.version + 1;
    return {
      ...next,
      version,
      past: [...r.past, { at: now.toISOString(), was: was(r) }].slice(-ROUTINES.past),
      changed: now.toISOString(),
    };
  });
  return { routine, said, ...(step !== undefined ? { step } : {}) };
}
/** A suggestion from its own days: taken, or not brought up again. */
export async function improve(c: Where, me: string, id: string, key: string, yes: boolean, now = new Date()): Promise<Changed> {
  const r = await getRoutine(c, id);
  const at = clockOf(r, now);
  const b = betterOf(r.steps, (await doneOf(c, r, at)).runs, r.no).find((x) => betterKey(x) === key);
  if (b === undefined) return refuse('That is not suggested any more.', 'gone');
  if (!yes) {
    const routine = await changeRoutine(c, id, (x) => ({ ...x, no: [...new Set([...x.no, key])].slice(-60), changed: now.toISOString() }));
    return { routine, said: 'It stays as it is.' };
  }
  switch (b.kind) {
    case 'drop':
      return doTo(c, me, id, { kind: 'drop', steps: [b.step] }, now);
    case 'not_on':
      return doTo(
        c,
        me,
        id,
        {
          kind: 'only',
          step: b.step,
          days: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== b.day && (stepIn(r, b.step).only ?? [d]).includes(d)),
        },
        now,
      );
    case 'ask_more':
      return doTo(c, me, id, { kind: 'step', step: b.step, set: { kind: b.as } }, now);
    default:
      return { routine: r, said: '', quiet: true, show: 'steps', ...('step' in b ? { step: b.step } : {}) };
  }
}
export async function useRoutine(c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptRoutine> {
  const names = new Set(
    (await allRoutines(c))
      .filter((x) => x.routineId !== id && x.kept !== undefined && x.ended === undefined)
      .map((x) => x.name.toLowerCase()),
  );
  return changeRoutine(c, id, (r) => {
    if (!yes) {
      const { kept: _k, ...rest } = r;
      return { ...rest, changed: now.toISOString() };
    }
    if (r.steps.length === 0) return refuse('There is no step on it yet.', 'empty');
    const { ideas: _i, ...rest } = r;
    // what it was read as is taken as it stands: whoever uses it has seen it
    let name = r.name;
    // two of one name could not be told apart when they are asked about
    if (r.kept === undefined) for (let k = 2; names.has(name.toLowerCase()); k += 1) name = `${r.name} ${k}`;
    return {
      ...rest,
      name,
      steps: r.steps.map((s) => asSettled(s, s.kind)),
      kept: r.kept ?? { at: now.toISOString(), by, day: clockOf(r, now).day },
      changed: now.toISOString(),
    };
  });
}
export const endRoutine = (c: Where, id: string, by: string, now = new Date()): Promise<KeptRoutine> =>
  changeRoutine(c, id, (r) => ({ ...r, ended: { at: now.toISOString(), by }, changed: now.toISOString() }));
/** A new link; the old one opens nothing any more. */
export const newLink = (c: Where, id: string, now = new Date()): Promise<KeptRoutine> =>
  changeRoutine(c, id, (r) => ({ ...r, secret: newSecret(), changed: now.toISOString() }));

// ---- it is gone through -----------------------------------------------------------------------------------------------------------------------

export const newHand = (): string => `h${randomBytes(6).toString('hex')}`;
const plainName = (s: string): string => s.normalize('NFC').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); // prettier-ignore
export async function beginRun(
  c: Where,
  r: KeptRoutine,
  o: { readonly for?: string; readonly hand?: { readonly id: string; readonly name: string }; readonly run?: string },
  now = new Date(),
): Promise<KeptRun> {
  const at = clockOf(r, now);
  const hands = (x?: KeptRun['hands']): Pick<KeptRun, 'hands'> =>
    o.hand === undefined
      ? x !== undefined
        ? { hands: x }
        : {}
      : {
          hands: Object.fromEntries(
            [...Object.entries(x ?? {}).filter(([, n]) => n !== o.hand!.name), [o.hand.id, plainName(o.hand.name)]].slice(-ROUTINES.hands),
          ),
        };
  const lend = (id: string): Promise<KeptRun> => changeRun(c, r, id, (x) => ({ ...x, ...hands(x.hands) }));
  if (o.run !== undefined) return lend(o.run);
  const runs = (await doneOf(c, r, at, ROUTINES.back)).runs;
  const what = o.for === undefined ? undefined : plainName(o.for);
  const turn = what === undefined ? turnOf(r, runs, at) : undefined;
  if (what !== undefined) {
    // the same name twice is the same one, as long as it is not finished
    const same = runs.find((x) => x.for?.toLowerCase() === what.toLowerCase() && x.done === undefined);
    if (same !== undefined) return lend(same.id);
  } else if (turn!.run !== undefined && turn!.run.done === undefined) return lend(turn!.run.id);
  const day = turn?.slot?.day ?? at.day;
  const run: KeptRun = {
    id: newRunId(day),
    day,
    ...(turn?.slot?.slot !== undefined ? { slot: turn.slot.slot } : {}),
    ...(what !== undefined ? { for: what } : {}),
    at: now.toISOString(),
    version: r.version,
    answers: {},
    ...hands(),
  };
  let got = run;
  await changeMonth(c, r, day.slice(0, 7), (l) => {
    // two who open it in the same second go through one list
    const there =
      what === undefined && r.when.kind !== 'any' && turn?.slot !== undefined
        ? runOf(turn.slot, l)
        : what !== undefined
          ? l.find((x) => x.for?.toLowerCase() === what.toLowerCase() && x.done === undefined)
          : undefined;
    if (there !== undefined && there.done === undefined) {
      got = { ...there, ...hands(there.hands) };
      return l.map((x) => (x.id === there.id ? got : x));
    }
    return [...l, run];
  });
  if (got === run)
    await recordRoutine(c, undefined, 'routine.begun', r.routineId, {
      how: what !== undefined ? 'each' : (turn?.state ?? 'due'),
      steps: askedOf(run, r.steps).length,
    });
  return got;
}
const NOTHING =
  /^\W*(?:no|none|nothing|nope|nein|n\/?a|all (?:good|fine|ok(?:ay)?|clear)|everything(?:'s| is) (?:fine|ok(?:ay)?|good)|-+)\W*$/i;
export async function answer(
  c: Where,
  r: KeptRoutine,
  runId: string,
  stepId: string,
  a: Omit<Answer, 'at'>,
  now = new Date(),
): Promise<{ readonly run: KeptRun; readonly steps: readonly Step[]; readonly finished: boolean }> {
  const had = await getRun(c, r, runId);
  if (had === undefined) throw new NotFoundError('there is no such run');
  const s = had.steps.find((x) => x.id === stepId);
  if (s === undefined) throw new NotFoundError('there is no such step');
  const asked = askedOf(had.run, had.steps);
  let finished = false;
  const run = await changeRun(c, r, runId, (x) => {
    const answers = { ...x.answers, [stepId]: { at: now.toISOString(), ...a } };
    const whole = asked.every((y) => answers[y.id] !== undefined);
    finished = whole && x.done === undefined;
    return { ...x, answers, ...(whole ? { done: x.done ?? now.toISOString() } : {}) };
  });
  const words = s.kind === 'words' && TELLS.test(s.text) && a.value !== undefined && !NOTHING.test(a.value) ? a.value : undefined;
  if (a.odd === true || words !== undefined)
    await raise(
      c,
      r,
      {
        day: had.run.day,
        runId,
        step: stepId,
        about: s.text,
        text: words ?? a.note ?? '',
        ...(a.by !== undefined ? { who: a.by } : {}),
        ...(a.odd === true ? { shown: answerShown(s, { at: '', ...a }).says } : {}),
      },
      now,
    );
  if (finished) {
    const l = Object.values(run.answers);
    await recordRoutine(c, undefined, 'routine.finished', r.routineId, {
      steps: asked.length,
      odd: l.filter((x) => x.odd === true).length,
      skipped: l.filter((x) => x.skipped !== undefined).length,
    });
  }
  return { run, steps: had.steps, finished };
}
/** Said for others to know. The same step again, while nobody has answered, is the same thing seen once more. */
export async function raise(c: Where, r: KeptRoutine, m: Omit<Matter, 'id' | 'at'>, now = new Date()): Promise<void> {
  await changeRoutine(c, r.routineId, (x) => {
    const open =
      m.step === undefined ? undefined : x.matters.find((y) => y.step === m.step && y.answer === undefined && y.settled === undefined);
    if (open !== undefined) {
      const more: Matter & { times: number } = {
        ...open,
        times: ((open as { times?: number }).times ?? 1) + (open.runId === m.runId ? 0 : 1),
        text: m.text !== '' ? m.text : open.text,
        // it is told of the last time it was seen
        day: m.day,
        ...(m.who !== undefined ? { who: m.who } : {}),
        ...(m.shown !== undefined ? { shown: m.shown } : {}),
      };
      return { ...x, matters: x.matters.map((y) => (y.id === open.id ? more : y)), changed: now.toISOString() };
    }
    return {
      ...x,
      matters: [...x.matters, { ...m, id: `m${randomBytes(5).toString('hex')}`, at: now.toISOString() }].slice(-ROUTINES.matters),
      changed: now.toISOString(),
    };
  });
  await recordRoutine(c, undefined, 'routine.raised', r.routineId, {
    how: m.step === undefined ? 'said' : m.shown !== undefined ? 'odd' : 'words',
  });
}
/** What came of it: whoever goes through the list next sees it. Without words, nothing has to come of it. */
export async function answerMatter(
  c: Where,
  by: string,
  id: string,
  matter: string,
  text: string | undefined,
  now = new Date(),
): Promise<Changed> {
  const name = await nameHere(c, by);
  const routine = await changeRoutine(c, id, (r) => {
    if (!r.matters.some((m) => m.id === matter)) throw new NotFoundError('there is no such thing');
    return {
      ...r,
      matters: r.matters.map((m) =>
        m.id !== matter
          ? m
          : text !== undefined
            ? { ...m, answer: { at: now.toISOString(), by: name, text } }
            : { ...m, settled: { at: now.toISOString(), by: name } },
      ),
      changed: now.toISOString(),
    };
  });
  return { routine, said: text !== undefined ? 'Whoever opens the list next sees it.' : 'Put aside.' };
}
/** Done here, by whoever is signed in: in a sentence, or tapped in the card. */
export async function didHere(
  c: Where,
  me: string,
  r: KeptRoutine,
  x: { readonly answers: readonly { readonly step: string; readonly value?: string; readonly skipped?: string }[]; readonly all?: true },
  now = new Date(),
): Promise<Changed> {
  if (r.kept === undefined) return refuse(`“${r.name}” is not in use yet. Use it first.`, 'not_kept');
  if (r.when.kind === 'each') return refuse('Say for whom: “start one for Mia”.', 'for_whom');
  const by = await nameHere(c, me);
  const at = clockOf(r, now);
  const t = turnOf(r, (await doneOf(c, r, at, ROUTINES.back)).runs, at);
  if (t.state === 'next')
    return {
      routine: r,
      said: `It is done already${t.next !== undefined ? `, and comes round again ${dayWords(t.next, at.day) === 'tomorrow' ? 'tomorrow' : `on ${dayWords(t.next, at.day)}`}` : ''}.`,
      quiet: true,
      show: 'days',
    };
  const run = await beginRun(c, r, {}, now);
  const g = (await getRun(c, r, run.id))!;
  const asked = askedOf(run, g.steps);
  const put: { step: Step; a: Omit<Answer, 'at'> }[] = [];
  const need: Step[] = [];
  const list =
    x.all === true
      ? asked.filter((s) => run.answers[s.id] === undefined).map((s) => ({ step: s.id }) as (typeof x.answers)[number])
      : x.answers;
  for (const y of list) {
    const s = asked.find((z) => z.id === y.step);
    if (s === undefined) return refuse('That step is not asked on this day.', 'not_today');
    if (y.skipped !== undefined) put.push({ step: s, a: { by, skipped: y.skipped.slice(0, LIMITS.note) } });
    else {
      const v = take(s, y.value ?? '');
      if (v.ok)
        put.push({
          step: s,
          a: { by, ...(v.value !== undefined ? { value: v.value } : {}), ...(v.odd === true ? { odd: true as const } : {}) },
        });
      else need.push(s);
    }
  }
  let last = { run, finished: false };
  for (const p of put) last = await answer(c, r, run.id, p.step.id, p.a, now);
  const left = asked.filter((s) => last.run.answers[s.id] === undefined);
  const odd = put.filter((p) => p.a.odd === true);
  const said = [
    put.length === 0
      ? ''
      : put.length <= 3
        ? `Noted: ${put.map((p) => `${p.step.text}${p.step.kind === 'tick' && p.a.skipped === undefined ? '' : `, ${answerShown(p.step, { at: '', ...p.a }).says}`}`).join('; ')}.`
        : `${plural(put.length, 'step')} noted.`,
    ...odd.map((p) => (p.step.otherwise !== undefined ? `${cap(p.step.otherwise)}.` : '')),
    left.length === 0
      ? `That was all of ${dayWords(run.day, at.day)}.`
      : need.length > 0
        ? `${plural(need.length, 'step')} still ${need.length === 1 ? 'needs' : 'need'} more than a tick: ${need
            .map((s) => s.text)
            .slice(0, 4)
            .join('; ')}.`
        : `${left.length} of ${asked.length} left.`,
  ];
  return { routine: await getRoutine(c, r.routineId), said: said.filter((s) => s !== '').join(' '), show: 'days', run: run.id };
}

// ---- it is asked about -----------------------------------------------------------------------------------------------------------------------

const timeOf = (iso: string, tz: string): string => clockAt(tz, new Date(iso)).time.replace(/^0/, '');
const names = (l: readonly string[]): string =>
  l.length === 0 ? 'Somebody' : l.length === 1 ? l[0]! : `${l.slice(0, -1).join(', ')} and ${l.at(-1)!}`;
export async function answerTo(c: Where, r: KeptRoutine, q: RoutineAsk, now = new Date()): Promise<Changed> {
  const out = (said: string, more: Partial<Changed> = {}): Changed => ({ routine: r, said, quiet: true, ...more });
  const at = clockOf(r, now);
  if (q.kind === 'how') {
    if (q.step !== undefined) {
      const s = stepIn(r, q.step);
      return out(
        [
          `${r.steps.findIndex((x) => x.id === s.id) + 1}. ${s.text}`,
          s.note,
          s.otherwise !== undefined ? cap(s.otherwise) : undefined,
          limitWords(s) !== '' ? `It should be ${limitWords(s)}` : undefined,
        ]
          .filter((x) => x !== undefined)
          .join('. ') + '.',
        { show: 'steps', step: s.id },
      );
    }
    return out(
      `“${r.name}”: ${plural(r.steps.length, 'step')}${r.whenever === true || r.when.kind === 'any' ? '' : `, ${whenWords(r.when).charAt(0).toLowerCase()}${whenWords(r.when).slice(1)}`}.`,
      { show: 'steps' },
    );
  }
  if (r.kept === undefined) return out(`“${r.name}” is not in use yet, so there is nothing to see of it.`, { show: 'steps' });
  if (q.kind === 'left') {
    const t = turnOf(r, (await doneOf(c, r, at, ROUTINES.back)).runs, at);
    if (t.state === 'next')
      return out(`Nothing. “${r.name}” is done${t.next !== undefined ? ` and comes round again ${dayWords(t.next, at.day)}` : ''}.`, {
        show: 'days',
      });
    const s = t.slot === undefined ? r.steps : stepsOn(r.steps, t.slot.day);
    const left = s.filter((y) => t.run?.answers[y.id] === undefined);
    return out(
      `${left.length} of ${s.length} for ${t.slot === undefined ? 'now' : dayWords(t.slot.day, at.day)}: ${left
        .map((y) => y.text)
        .slice(0, 5)
        .join('; ')}${left.length > 5 ? ' and more' : ''}.`,
      { show: 'steps', lit: left.map((y) => y.id) },
    );
  }
  const { from, to, said: when } = q.span;
  const d = await runsBetween(c, r, from, to);
  const runs = [...d.runs].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at));
  const span = (s: Span['said']): string => (/^\d{4}/.test(s) ? dayWords(from, at.day) : s);
  const label = span(when);
  const before = r.kept.day > to;
  if (before) return out(`“${r.name}” is in use since ${dayWords(r.kept.day, at.day)}, so XO knows nothing of ${label}.`, { show: 'days' });
  const slots = slotsBetween(r.when, from < r.kept.day ? r.kept.day : from, to > at.day ? at.day : to);
  const one = from === to;
  if (q.kind === 'read') {
    const s = stepIn(r, q.step);
    const l = readings(s, runs);
    if (l.length === 0) return out(`Nobody read “${s.text}” ${label}.`, { show: 'days' });
    const by = runs.find((x) => x.answers[s.id]?.value !== undefined)?.answers[s.id];
    return out(
      l.length === 1
        ? `${withUnit(l[0]!.value, s.unit)} ${label}${by !== undefined ? `, read by ${by.by ?? 'somebody'} at ${timeOf(by.at, r.timezone)}` : ''}.${l[0]!.odd ? ` It should be ${limitWords(s)}.` : ''}`
        : `${readingsWords(s, l)} ${label === 'the last two weeks' ? 'in the last two weeks' : label}.`,
      { show: 'reads', step: s.id },
    );
  }
  if (q.kind === 'skipped') {
    const l = r.steps
      .map((s) => ({ s, x: seenOf(s, runs) }))
      .filter((y) => y.x.skipped > 0)
      .sort((a, b) => b.x.skipped - a.x.skipped);
    const missed = slots.filter((s) => standOf(runOf(s, runs), isOver(s, at)) === 'missed');
    const words = [
      l.length > 0
        ? l
            .slice(0, 4)
            .map(
              (y) =>
                `“${y.s.text}” ${y.x.skipped === 1 ? 'once' : y.x.skipped === 2 ? 'twice' : `${y.x.skipped} times`}${y.x.why !== undefined ? ` (${y.x.why.said})` : ''}`,
            )
            .join(', ')
        : '',
      missed.length > 0
        ? `not gone through at all on ${missed
            .slice(0, 4)
            .map((s) => dayWords(s.day, at.day))
            .join(', ')}${missed.length > 4 ? ' and more' : ''}`
        : '',
    ].filter((x) => x !== '');
    return out(
      words.length === 0
        ? runs.length === 0
          ? `Nobody went through it ${label}.`
          : `Nothing was left out ${label === 'the last two weeks' ? 'in the last two weeks' : label}.`
        : `Left out ${label === 'the last two weeks' ? 'in the last two weeks' : label}: ${words.join('; ')}.`,
      {
        show: 'days',
        lit: l.map((y) => y.s.id),
      },
    );
  }
  if (q.kind === 'odd') {
    const l = runs.flatMap((x) => {
      const s = d.stepsOf(x);
      return Object.entries(x.answers).flatMap(([i, a]) =>
        a.odd === true && (q.step === undefined || q.step === i) ? [{ x, a, s: s.find((y) => y.id === i) }] : [],
      );
    });
    const told = r.matters.filter((m) => m.day >= from && m.day <= to && m.shown === undefined && m.text !== '');
    if (l.length + told.length === 0)
      return out(
        runs.length === 0
          ? `Nobody went through it ${label}.`
          : `Nothing odd ${label === 'the last two weeks' ? 'in the last two weeks' : label}.`,
        { show: 'days' },
      );
    return out(
      `${[
        ...l
          .slice(-3)
          .map(
            (y) =>
              `${cap(dayWords(y.x.day, at.day))}, “${y.s?.text ?? 'a step'}”: ${y.s === undefined ? '' : answerShown(y.s, y.a).says}${y.a.note !== undefined ? `. ${cap(y.a.note)}` : ''}`,
          ),
        ...told.slice(-2).map((m) => `${cap(dayWords(m.day, at.day))}: ${m.text}`),
      ].join('. ')}.`,
      { show: 'raised' },
    );
  }
  // was it done, and by whom
  if (q.step !== undefined) {
    const s = stepIn(r, q.step);
    const hits = runs.flatMap((x) => (x.answers[s.id] !== undefined ? [{ x, a: x.answers[s.id]! }] : []));
    const did = hits.filter((y) => y.a.skipped === undefined);
    if (one) {
      const y = did.at(-1);
      if (y !== undefined)
        return out(
          `Yes. ${y.a.by ?? 'Somebody'} did “${s.text}” ${label} at ${timeOf(y.a.at, r.timezone)}${s.kind === 'tick' ? '' : `: ${answerShown(s, y.a).says}`}.${y.a.note !== undefined ? ` ${cap(y.a.note)}.` : ''}`,
          { show: s.kind === 'number' ? 'reads' : 'days', step: s.id, run: y.x.id },
        );
      const n = hits.at(-1);
      if (n !== undefined)
        return out(`No. ${n.a.by ?? 'Somebody'} left “${s.text}” out ${label}${n.a.skipped !== '' ? `: ${n.a.skipped!}` : ''}.`, {
          show: 'days',
          step: s.id,
          run: n.x.id,
        });
      const x = runs.at(-1);
      if (x === undefined && slots.length === 0) return out(`“${r.name}” was not due ${label}.`, { show: 'days' });
      return out(
        x === undefined
          ? `No. Nobody went through “${r.name}” ${label}.`
          : `No. ${names(handsOf(x))} began ${label}, and did not come to “${s.text}”.`,
        { show: 'days', step: s.id, ...(x !== undefined ? { run: x.id } : {}) },
      );
    }
    return out(
      `“${s.text}” was done ${did.length} of ${plural(Math.max(slots.length, did.length), 'time')} ${label === 'the last two weeks' ? 'in the last two weeks' : label}.`,
      { show: s.kind === 'number' ? 'reads' : 'days', step: s.id },
    );
  }
  if (one) {
    const x = runs.filter((y) => y.done !== undefined).at(-1) ?? runs.at(-1);
    if (x === undefined)
      return out(
        slots.length === 0 && r.when.kind !== 'any' && r.when.kind !== 'each'
          ? `“${r.name}” was not due ${label}.`
          : label === 'today'
            ? `Not yet: nobody has begun today.`
            : `No. Nobody went through it ${label}.`,
        { show: 'days' },
      );
    const s = askedOf(x, d.stepsOf(x));
    const n = s.filter((y) => x.answers[y.id] !== undefined).length;
    if (x.done === undefined)
      return out(
        `${label === 'today' ? 'Not yet' : 'Not to the end'}: ${names(handsOf(x))} did ${n} of ${s.length}. Left: ${s
          .filter((y) => x.answers[y.id] === undefined)
          .map((y) => y.text)
          .slice(0, 4)
          .join('; ')}.`,
        { show: 'days', run: x.id },
      );
    const odd = s.filter((y) => x.answers[y.id]?.odd === true);
    const gone = s.filter((y) => x.answers[y.id]?.skipped !== undefined);
    const lead =
      q.kind === 'by'
        ? `${names(handsOf(x))}, ${dayWords(clockAt(r.timezone, new Date(x.done)).day, at.day)} at ${timeOf(x.done, r.timezone)}.`
        : `Yes. ${names(handsOf(x))} finished it ${x.day === clockAt(r.timezone, new Date(x.done)).day ? label : dayWords(clockAt(r.timezone, new Date(x.done)).day, at.day)} at ${timeOf(x.done, r.timezone)}.`;
    return out(
      [
        lead,
        odd.length > 0 ? `Odd: ${odd.map((y) => `${y.text}, ${answerWords(y, x.answers[y.id]!)}`).join('; ')}.` : '',
        gone.length > 0
          ? `Left out: ${gone.map((y) => `${y.text}${x.answers[y.id]!.skipped !== '' ? ` (${x.answers[y.id]!.skipped!})` : ''}`).join('; ')}.`
          : '',
      ]
        .filter((y) => y !== '')
        .join(' '),
      { show: 'days', run: x.id },
    );
  }
  if (q.kind === 'by') {
    const by = new Map<string, string[]>();
    for (const x of runs.filter((y) => y.done !== undefined))
      for (const n of handsOf(x)) by.set(n, [...(by.get(n) ?? []), dayWords(x.day, at.day)]);
    return out(
      by.size === 0 ? `Nobody finished it ${label}.` : `${[...by].map(([n, l]) => `${n}: ${l.slice(-7).join(', ')}`).join('. ')}.`,
      { show: 'days' },
    );
  }
  if (slots.length === 0)
    return out(
      `${plural(runs.filter((x) => x.done !== undefined).length, 'time')} ${label === 'the last two weeks' ? 'in the last two weeks' : label}.`,
      { show: 'days' },
    );
  const l = slots.map((s) => ({ s, stand: standOf(runOf(s, runs), isOver(s, at)) })).filter((y) => y.stand !== 'now' || y.s.day < at.day);
  const done = l.filter((y) => y.stand === 'done' || y.stand === 'odd');
  const not = l.filter((y) => y.stand !== 'done' && y.stand !== 'odd');
  return out(
    `${l.length === 0 ? `Nothing was due ${label} so far` : `Done ${done.length} of ${plural(l.length, 'time')} ${label === 'the last two weeks' ? 'in the last two weeks' : label}`}${
      not.length > 0
        ? `. Not on ${not
            .slice(0, 5)
            .map((y) => dayWords(y.s.day, at.day))
            .join(', ')}${not.length > 5 ? ' and more' : ''}`
        : ''
    }.`,
    { show: 'days' },
  );
}
