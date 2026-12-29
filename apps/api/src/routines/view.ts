/** ADR 0168, 0170, 0171 — a routine as it is seen: its steps with what each asks for, the days, how readings went, and what people raised. */
import {
  answerWords,
  asksWords,
  betterKey,
  betterOf,
  betterWords,
  clock,
  dayWords,
  ENOUGH,
  ideasFor,
  isOver,
  limitWords,
  nextDue,
  readings,
  readingsWords,
  seenOf,
  slotsBetween,
  standOf,
  STAND_WORDS,
  stepsOn,
  weekday,
  whenWords,
  dayNo,
  isoOf,
  type Answer,
  type Slot,
  type Stand,
  type Step,
} from '@xo/routines';
import { plural } from '@xo/roads';
import type { Done, KeptRoutine, KeptRun, Matter } from './store.js';

export interface Clock {
  readonly day: string;
  readonly time: string;
}
/** The day and the minute where the business is. */
export function clockAt(timezone: string, at: Date): Clock {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { day: `${p['year']}-${p['month']}-${p['day']}`, time: `${p['hour']}:${p['minute']}` };
}
export interface AnswerShown {
  readonly step: string;
  readonly text: string;
  readonly says: string;
  readonly odd?: true;
  readonly skipped?: string;
  readonly note?: string;
  readonly by?: string;
  readonly files?: readonly { readonly sourceId: string; readonly name: string }[];
}
export interface RunShown {
  readonly id: string;
  readonly day: string;
  readonly when: string;
  readonly slot?: number;
  readonly for?: string;
  readonly who: readonly string[];
  readonly stand: Stand;
  readonly done?: string;
  readonly count: { readonly done: number; readonly of: number; readonly odd: number; readonly skipped: number };
  readonly answers: readonly AnswerShown[];
}
export interface CellShown {
  readonly day: string;
  readonly slot?: number;
  readonly stand: Stand | 'before';
  readonly run?: string;
  readonly late?: true;
  /** For whoever hears it: "Monday 28 December: done, with something odd". */
  readonly says: string;
}
export interface StepShown extends Step {
  readonly asks: string;
  readonly count?: { readonly asked: number; readonly skipped: number; readonly odd: number; readonly why?: string };
  readonly reads?: readonly { readonly day: string; readonly value: number; readonly odd: boolean }[];
  readonly readsSays?: string;
}
export interface MatterShown {
  readonly id: string;
  readonly day: string;
  readonly when: string;
  readonly who?: string;
  readonly about?: string;
  readonly text: string;
  readonly shown?: string;
  readonly times?: number;
  readonly answer?: { readonly text: string; readonly by: string };
  readonly settled?: true;
}
export interface NowShown {
  /** due: to be done now; late: a day that was left, and can still be done; next: nothing until then; open: whenever; each: for each new one. */
  readonly state: 'due' | 'late' | 'next' | 'open' | 'each';
  readonly says: string;
  readonly day?: string;
  readonly run?: string;
  readonly done: number;
  readonly of: number;
  readonly who: readonly string[];
}
export interface RoutineShown {
  readonly routineId: string;
  readonly name: string;
  readonly unnamed?: true;
  readonly today: string;
  readonly when: KeptRoutine['when'];
  readonly whenSays: string;
  readonly often?: string;
  readonly whenever?: true;
  readonly who?: string;
  readonly needs?: string;
  readonly steps: readonly StepShown[];
  readonly asks: number;
  readonly left: readonly string[];
  readonly ideas: readonly Step[];
  readonly ideasByModel?: true;
  readonly handed?: string;
  readonly kept: boolean;
  readonly since?: string;
  readonly ended?: true;
  readonly now?: NowShown;
  readonly wall: { readonly how: 'weeks' | 'row' | 'times'; readonly cells: readonly CellShown[]; readonly times?: readonly string[] };
  readonly sum?: { readonly done: number; readonly of: number; readonly odd: number; readonly says: string };
  readonly runs: readonly RunShown[];
  /** For each new one: those that are not finished. */
  readonly open: readonly {
    readonly run: string;
    readonly for: string;
    readonly done: number;
    readonly of: number;
    readonly since: string;
  }[];
  readonly matters: readonly MatterShown[];
  readonly better: readonly {
    readonly key: string;
    readonly kind: string;
    readonly says: string;
    readonly does: string;
    readonly step?: string;
  }[];
  readonly back: boolean;
  readonly text: string;
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const handsOf = (x: Pick<KeptRun, 'hands' | 'answers'>): string[] => [
  ...new Set([...Object.values(x.answers).flatMap((a) => (a.by !== undefined ? [a.by] : [])), ...Object.values(x.hands ?? {})]),
];
export const askedOf = (x: Pick<KeptRun, 'day' | 'for'>, steps: readonly Step[]): readonly Step[] =>
  x.for !== undefined ? steps : stepsOn(steps, x.day);
export function answerShown(s: Step, a: Answer): AnswerShown {
  const l = a.odd === true && s.kind === 'number' ? limitWords(s) : '';
  return {
    step: s.id,
    text: s.text,
    says: `${answerWords(s, a)}${l !== '' ? `, should be ${l}` : ''}`,
    ...(a.odd === true ? { odd: true as const } : {}),
    ...(a.skipped !== undefined ? { skipped: a.skipped } : {}),
    ...(a.note !== undefined ? { note: a.note } : {}),
    ...(a.by !== undefined ? { by: a.by } : {}),
    ...(a.files !== undefined ? { files: a.files } : {}),
  };
}
const slotIs = (s: Slot, x: Pick<KeptRun, 'day' | 'slot' | 'for'>): boolean =>
  x.for === undefined && x.day === s.day && (x.slot ?? 0) === (s.slot ?? 0);
export const runOf = (s: Slot, runs: readonly KeptRun[]): KeptRun | undefined => runs.filter((x) => slotIs(s, x)).at(-1);
export function runShown(x: KeptRun, steps: readonly Step[], now: Clock): RunShown {
  const asked = askedOf(x, steps);
  const l = Object.values(x.answers);
  return {
    id: x.id,
    day: x.day,
    when: dayWords(x.day, now.day),
    ...(x.slot !== undefined ? { slot: x.slot } : {}),
    ...(x.for !== undefined ? { for: x.for } : {}),
    who: handsOf(x),
    stand: standOf(x, x.for === undefined && isOver({ day: x.day }, now)),
    ...(x.done !== undefined ? { done: x.done } : {}),
    count: {
      done: asked.filter((s) => x.answers[s.id] !== undefined).length,
      of: asked.length,
      odd: l.filter((a) => a.odd === true).length,
      skipped: l.filter((a) => a.skipped !== undefined).length,
    },
    answers: asked.flatMap((s) => (x.answers[s.id] !== undefined ? [answerShown(s, x.answers[s.id]!)] : [])),
  };
}

/** What is to be done now: today's, or the one that was left and nothing has come round since. */
export interface Turn {
  readonly state: NowShown['state'];
  readonly slot?: Slot;
  readonly run?: KeptRun;
  /** When it comes round next. */
  readonly next?: string;
}
const HOURS = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export function turnOf(r: KeptRoutine, runs: readonly KeptRun[], now: Clock): Turn {
  if (r.when.kind === 'each') return { state: 'each' };
  if (r.when.kind === 'any') {
    const open = runs.filter((x) => x.done === undefined && x.for === undefined && dayNo(now.day) - dayNo(x.day) <= 1).at(-1);
    return { state: 'open', ...(open !== undefined ? { run: open } : {}) };
  }
  const since = r.kept?.day ?? now.day;
  const from = [isoOf(dayNo(now.day) - 62), since].sort()[1]!;
  const slots = slotsBetween(r.when, from, now.day);
  const next = nextDue(r.when, now.day);
  const more = next !== undefined ? { next } : {};
  const open = (s: Slot): boolean => runOf(s, runs)?.done === undefined;
  const today = slots.filter((s) => s.day === now.day);
  const before = slots.filter((s) => s.day < now.day);
  const last = before.at(-1);
  const take = (state: Turn['state'], slot: Slot): Turn => {
    const run = runOf(slot, runs);
    return { state, slot, ...(run !== undefined ? { run } : {}), ...more };
  };
  // after midnight the evening before can still be finished
  if (last !== undefined && open(last) && !isOver(last, now)) return take('due', last);
  if (today.length > 0) {
    const left = today.filter(open);
    if (left.length === 0) return { state: 'next', ...more };
    // several times a day: the one whose time it is
    const near = left.find((s) => s.by === undefined || HOURS(s.by) >= HOURS(now.time) - 120) ?? left.at(-1)!;
    return take('due', near);
  }
  if (last !== undefined && open(last)) return take('late', last);
  return { state: 'next', ...more };
}
function nowShown(r: KeptRoutine, runs: readonly KeptRun[], now: Clock): NowShown {
  const t = turnOf(r, runs, now);
  const asked = t.slot === undefined ? r.steps : stepsOn(r.steps, t.slot.day);
  const done = t.run === undefined ? 0 : askedOf(t.run, r.steps).filter((s) => t.run!.answers[s.id] !== undefined).length;
  const by = t.slot?.by !== undefined ? ` by ${clock(t.slot.by)}` : '';
  const says =
    t.state === 'due'
      ? `${done > 0 ? `${done} of ${asked.length} done` : 'Not begun'} for ${dayWords(t.slot!.day, now.day)}${by}`
      : t.state === 'late'
        ? `Left on ${dayWords(t.slot!.day, now.day)}, and can still be done`
        : t.state === 'next'
          ? `Done${t.next !== undefined ? `. Next ${dayWords(t.next, now.day) === 'tomorrow' ? 'tomorrow' : `on ${dayWords(t.next, now.day)}`}` : ''}`
          : t.state === 'each'
            ? whenWords(r.when)
            : done > 0
              ? `Begun, ${done} of ${asked.length} done`
              : 'Whenever somebody opens it';
  return {
    state: t.state,
    says,
    ...(t.slot !== undefined ? { day: t.slot.day } : {}),
    ...(t.run !== undefined ? { run: t.run.id } : {}),
    done,
    of: asked.length,
    who: t.run === undefined ? [] : handsOf(t.run),
  };
}
function wallOf(r: KeptRoutine, runs: readonly KeptRun[], now: Clock): RoutineShown['wall'] {
  const w = r.when;
  if (w.kind === 'each' || w.kind === 'any') return { how: 'row', cells: [] };
  const since = r.kept?.day ?? now.day;
  const often = w.kind === 'days' && (w.every ?? 1) === 1 && w.days.length >= 4;
  const times = w.kind === 'days' ? w.times : undefined;
  const end = isoOf(dayNo(now.day) + (7 - weekday(now.day)));
  const from = isoOf(
    dayNo(now.day) -
      (often
        ? times !== undefined
          ? 13
          : 28 + weekday(now.day) - 1
        : w.kind === 'days'
          ? 7 * 12 * (w.every ?? 1)
          : 31 * 12 * (w.every ?? 1)),
  );
  const slots = slotsBetween(w, from, often && times === undefined ? end : now.day);
  const cells = (often ? slots : slots.slice(-12)).map((s): CellShown => {
    const x = runOf(s, runs);
    const stand: CellShown['stand'] = s.day > now.day ? 'ahead' : s.day < since && x === undefined ? 'before' : standOf(x, isOver(s, now));
    const end = x?.done === undefined ? undefined : clockAt(r.timezone, new Date(x.done));
    const late = end !== undefined && isOver(s, end);
    const at = `${cap(dayWords(s.day, now.day))}${s.by !== undefined && times !== undefined ? ` ${clock(s.by)}` : ''}`;
    return {
      day: s.day,
      ...(s.slot !== undefined ? { slot: s.slot } : {}),
      stand,
      ...(x !== undefined ? { run: x.id } : {}),
      ...(late ? { late: true as const } : {}),
      says:
        stand === 'before'
          ? `${at}: before it was in use`
          : `${at}: ${STAND_WORDS[stand]}${late ? `, on ${dayWords(end.day, now.day)}` : ''}`,
    };
  });
  return {
    how: times !== undefined ? 'times' : often ? 'weeks' : 'row',
    cells,
    ...(times !== undefined ? { times: times.map(clock) } : {}),
  };
}
export const matterShown = (m: Matter & { readonly times?: number }, today: string): MatterShown => ({
  id: m.id,
  day: m.day,
  when: dayWords(m.day, today),
  ...(m.who !== undefined ? { who: m.who } : {}),
  ...(m.about !== undefined ? { about: m.about } : {}),
  text: m.text,
  ...(m.shown !== undefined ? { shown: m.shown } : {}),
  ...((m.times ?? 1) > 1 ? { times: m.times! } : {}),
  ...(m.answer !== undefined ? { answer: { text: m.answer.text, by: m.answer.by } } : {}),
  ...(m.settled !== undefined ? { settled: true as const } : {}),
});
/** The routine in words, to be read out, printed or handed on. */
export function textOf(r: Pick<KeptRoutine, 'name' | 'steps' | 'when' | 'needs' | 'whenever'>): string {
  let part = '';
  const lines = r.steps.flatMap((s, i) => {
    const head = s.part !== undefined && s.part !== part ? ['', `${s.part}:`] : [];
    part = s.part ?? part;
    const asks = s.kind === 'tick' ? '' : ` (${asksWords(s)})`;
    return [
      ...head,
      `${i + 1}. ${s.text}${asks}${s.note !== undefined ? `. ${s.note}` : ''}${s.otherwise !== undefined ? `. ${cap(s.otherwise)}` : ''}`,
    ];
  });
  return [
    `${r.name}${r.whenever === true ? '' : `: ${whenWords(r.when).toLowerCase()}`}`,
    ...(r.needs !== undefined ? [`Have at hand: ${r.needs}`] : []),
    ...lines,
  ].join('\n');
}
export function shape(r: KeptRoutine, d: Done, now: Clock): RoutineShown {
  const runs = [...d.runs].sort((a, b) => a.day.localeCompare(b.day) || (a.slot ?? 0) - (b.slot ?? 0) || a.at.localeCompare(b.at));
  const wall = r.kept === undefined ? { how: 'row' as const, cells: [] } : wallOf(r, runs, now);
  const seen = wall.cells.filter((x) => x.stand !== 'before' && x.stand !== 'ahead' && x.stand !== 'now');
  const done = seen.filter((x) => x.stand === 'done' || x.stand === 'odd').length;
  const odd = seen.filter((x) => x.stand === 'odd').length;
  const shown = new Set(wall.cells.flatMap((x) => (x.run !== undefined ? [x.run] : [])));
  const list =
    r.when.kind === 'each' || r.when.kind === 'any' ? runs.slice(-20) : runs.filter((x) => shown.has(x.id) || x.for !== undefined);
  const asks = r.steps.filter((s) => s.ask !== undefined).length;
  return {
    routineId: r.routineId,
    name: r.name,
    ...(r.unnamed === true ? { unnamed: true as const } : {}),
    today: now.day,
    when: r.when,
    whenSays: whenWords(r.when),
    ...(r.often !== undefined ? { often: r.often } : {}),
    ...(r.whenever === true ? { whenever: true as const } : {}),
    ...(r.who !== undefined ? { who: r.who } : {}),
    ...(r.needs !== undefined ? { needs: r.needs } : {}),
    steps: r.steps.map((s): StepShown => {
      const x = seenOf(s, runs);
      const l = readings(s, runs).slice(-40);
      return {
        ...s,
        asks: asksWords(s),
        ...(x.asked > 0
          ? {
              count: {
                asked: x.asked,
                skipped: x.skipped,
                odd: x.odd,
                ...(x.why !== undefined && x.why.times > 1 ? { why: x.why.said } : {}),
              },
            }
          : {}),
        ...(l.length > 0 ? { reads: l.map((y) => ({ day: y.day, value: y.value, odd: y.odd })), readsSays: readingsWords(s, l) } : {}),
      };
    }),
    asks,
    left: r.left,
    ideas:
      r.kept === undefined && r.wanted === true
        ? (r.ideas ?? ideasFor(r.name, r.steps)).filter((s) => !r.steps.some((y) => y.text.toLowerCase() === s.text.toLowerCase()))
        : [],
    ...(r.ideasByModel === true ? { ideasByModel: true as const } : {}),
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    kept: r.kept !== undefined,
    ...(r.kept !== undefined ? { since: r.kept.day } : {}),
    ...(r.ended !== undefined ? { ended: true as const } : {}),
    ...(r.kept !== undefined && r.ended === undefined ? { now: nowShown(r, runs, now) } : {}),
    wall,
    ...(seen.length > 0
      ? {
          sum: {
            done,
            of: seen.length,
            odd,
            says: `${done === seen.length ? (seen.length === 1 ? 'Done' : `Done all ${seen.length} times`) : `Done ${done} of ${plural(seen.length, 'time')}`}${odd > 0 ? `, something odd ${odd === 1 ? 'once' : odd === 2 ? 'twice' : `${odd} times`}` : ''}`,
          },
        }
      : {}),
    runs: list.reverse().map((x) => runShown(x, d.stepsOf(x), now)),
    open: runs
      .filter((x) => x.for !== undefined && x.done === undefined)
      .reverse()
      .slice(0, 40)
      .map((x) => {
        const s = d.stepsOf(x);
        return {
          run: x.id,
          for: x.for!,
          done: s.filter((y) => x.answers[y.id] !== undefined).length,
          of: s.length,
          since: dayWords(x.day, now.day),
        };
      }),
    matters: [...r.matters]
      .reverse()
      .filter((m) => m.settled === undefined || dayNo(now.day) - dayNo(m.day) <= 30)
      .slice(0, 30)
      .map((m) => matterShown(m, now.day)),
    better:
      r.kept === undefined && r.steps.length <= ENOUGH.long
        ? []
        : betterOf(r.steps, runs, r.no).map((b) => ({
            key: betterKey(b),
            kind: b.kind,
            ...betterWords(b, r.steps),
            ...('step' in b ? { step: b.step } : {}),
          })),
    back: r.past.length > 0,
    text: textOf(r),
  };
}
export interface RoutineLine {
  readonly routineId: string;
  readonly name: string;
  readonly whenSays: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly says: string;
  readonly state?: NowShown['state'];
  readonly done: number;
  readonly of: number;
  /** What was raised and nobody answered. */
  readonly raised: number;
  /** For each new one: how many are not finished. */
  readonly under: number;
  readonly cells: readonly CellShown['stand'][];
}
export function lineOf(r: KeptRoutine, d: Done, now: Clock): RoutineLine {
  const s = shape(r, d, now);
  const raised = r.matters.filter((m) => m.answer === undefined && m.settled === undefined).length;
  return {
    routineId: r.routineId,
    name: r.name,
    whenSays: s.whenever === true ? '' : s.whenSays,
    kept: s.kept,
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    says:
      s.now === undefined
        ? `${plural(r.steps.length, 'step')}, not in use yet`
        : s.now.state === 'each' && s.open.length > 0
          ? `${s.open.length} under way`
          : s.now.says,
    ...(s.now !== undefined ? { state: s.now.state } : {}),
    done: s.now?.state === 'next' ? s.now.of : (s.now?.done ?? 0),
    of: s.now?.of ?? r.steps.length,
    raised,
    under: s.open.length,
    cells: s.wall.cells
      .filter((x) => x.stand !== 'ahead')
      .slice(-14)
      .map((x) => x.stand),
  };
}
