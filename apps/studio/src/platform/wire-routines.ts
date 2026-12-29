/** ADR 0168 to 0171 — the way something is done here, as Studio reads it: when it is due, what each day came to and what the readings say was worked out by XO. */
import { arr, num, obj, optStr, str, strArr } from './wire';

export type StepKindWire = 'tick' | 'number' | 'photo' | 'choice' | 'yes_no' | 'words';
export type StandWire = 'done' | 'odd' | 'part' | 'missed' | 'now' | 'ahead' | 'before';
export type RoutineShowWire = 'steps' | 'days' | 'link' | 'raised' | 'reads' | 'better';
export interface StepWire {
  readonly id: string;
  readonly text: string;
  readonly kind: StepKindWire;
  readonly asks: string;
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly choices?: readonly string[];
  readonly note?: string;
  readonly otherwise?: string;
  readonly part?: string;
  readonly only?: readonly number[];
  readonly line?: string;
  readonly ask?: string;
  readonly count?: { readonly asked: number; readonly skipped: number; readonly odd: number; readonly why?: string };
  readonly reads: readonly { readonly day: string; readonly value: number; readonly odd: boolean }[];
  readonly readsSays?: string;
}
export interface WhenWire {
  readonly kind: 'days' | 'month' | 'each' | 'any';
  readonly days: readonly number[];
  readonly by?: string;
  readonly times: readonly string[];
  readonly of?: string;
  /** As it came, to be sent back with one thing changed. */
  readonly raw: Readonly<Record<string, unknown>>;
}
export interface RunAnswerWire {
  readonly step: string;
  readonly text: string;
  readonly says: string;
  readonly odd: boolean;
  readonly skipped?: string;
  readonly note?: string;
  readonly by?: string;
  readonly files: readonly { readonly sourceId: string; readonly name: string }[];
}
export interface RunWire {
  readonly id: string;
  readonly day: string;
  readonly when: string;
  readonly for?: string;
  readonly who: readonly string[];
  readonly stand: StandWire;
  readonly done?: string;
  readonly count: { readonly done: number; readonly of: number; readonly odd: number; readonly skipped: number };
  readonly answers: readonly RunAnswerWire[];
}
export interface CellWire {
  readonly day: string;
  readonly slot?: number;
  readonly stand: StandWire;
  readonly run?: string;
  readonly late: boolean;
  readonly says: string;
}
export interface RaisedWire {
  readonly id: string;
  readonly when: string;
  readonly who?: string;
  readonly about?: string;
  readonly text: string;
  readonly shown?: string;
  readonly times: number;
  readonly answer?: { readonly text: string; readonly by: string };
  readonly settled: boolean;
}
export type NowStateWire = 'due' | 'late' | 'next' | 'open' | 'each';
export interface RoutineWire {
  readonly routineId: string;
  readonly name: string;
  readonly unnamed: boolean;
  readonly today: string;
  readonly when: WhenWire;
  readonly whenSays: string;
  readonly often?: string;
  readonly whenever: boolean;
  readonly who?: string;
  readonly needs?: string;
  readonly steps: readonly StepWire[];
  readonly left: readonly string[];
  readonly ideas: readonly StepWire[];
  readonly ideasByModel: boolean;
  readonly handed?: string;
  readonly kept: boolean;
  readonly ended: boolean;
  readonly now?: {
    readonly state: NowStateWire;
    readonly says: string;
    readonly run?: string;
    readonly done: number;
    readonly of: number;
    readonly who: readonly string[];
  };
  readonly wall: { readonly how: 'weeks' | 'row' | 'times'; readonly cells: readonly CellWire[]; readonly times: readonly string[] };
  readonly sum?: { readonly done: number; readonly of: number; readonly odd: number; readonly says: string };
  readonly runs: readonly RunWire[];
  readonly open: readonly {
    readonly run: string;
    readonly for: string;
    readonly done: number;
    readonly of: number;
    readonly since: string;
  }[];
  readonly matters: readonly RaisedWire[];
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
export interface RoutineChangedWire {
  readonly routine: RoutineWire;
  readonly said: string;
  readonly quiet: boolean;
  readonly step?: string;
  readonly run?: string;
  readonly show?: RoutineShowWire;
  readonly lit?: readonly string[];
}
export interface RoutineLineWire {
  readonly routineId: string;
  readonly name: string;
  readonly whenSays: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly says: string;
  readonly state?: NowStateWire;
  readonly done: number;
  readonly of: number;
  readonly raised: number;
  readonly under: number;
  readonly cells: readonly StandWire[];
}
export interface RoutineLinkWire {
  readonly open: boolean;
  readonly url?: string;
  readonly runs: readonly { readonly for: string; readonly run: string; readonly url: string }[];
  readonly pages: readonly string[];
}
type O = Record<string, unknown>;
const text = <K extends string>(o: O, k: K): { readonly [P in K]?: string } => {
  const v = optStr(o[k], k);
  return (v === undefined ? {} : { [k]: v }) as { readonly [P in K]?: string };
};
const figure = <K extends string>(o: O, k: K): { readonly [P in K]?: number } =>
  (o[k] === undefined ? {} : { [k]: num(o[k], k) }) as { readonly [P in K]?: number };
const one = <T extends string>(v: unknown, all: readonly T[], or: T): T => all.find((x) => x === v) ?? or;
const KINDS: readonly StepKindWire[] = ['tick', 'number', 'photo', 'choice', 'yes_no', 'words'];
const STANDS: readonly StandWire[] = ['done', 'odd', 'part', 'missed', 'now', 'ahead', 'before'];
const STATES: readonly NowStateWire[] = ['due', 'late', 'next', 'open', 'each'];
const SHOWS: readonly RoutineShowWire[] = ['steps', 'days', 'link', 'raised', 'reads', 'better'];
export const routineShowOf = (v: unknown): RoutineShowWire | undefined => SHOWS.find((x) => x === v);
const nums = (v: unknown, w: string): number[] => (v === undefined ? [] : arr(v, w).map((x) => num(x, w)));
const step = (v: unknown): StepWire => {
  const o = obj(v, 'step');
  const c = o['count'] === undefined ? undefined : obj(o['count'], 'count');
  return {
    id: str(o['id'], 'step.id'),
    text: str(o['text'], 'step.text'),
    kind: one(o['kind'], KINDS, 'tick'),
    asks: optStr(o['asks'], 'step.asks') ?? '',
    ...text(o, 'unit'),
    ...figure(o, 'min'),
    ...figure(o, 'max'),
    ...(o['choices'] !== undefined ? { choices: strArr(o['choices'], 'step.choices') } : {}),
    ...text(o, 'note'),
    ...text(o, 'otherwise'),
    ...text(o, 'part'),
    ...(o['only'] !== undefined ? { only: nums(o['only'], 'step.only') } : {}),
    ...text(o, 'line'),
    ...text(o, 'ask'),
    ...(c !== undefined
      ? {
          count: {
            asked: num(c['asked'], 'count.asked'),
            skipped: num(c['skipped'], 'count.skipped'),
            odd: num(c['odd'], 'count.odd'),
            ...text(c, 'why'),
          },
        }
      : {}),
    reads: (o['reads'] === undefined ? [] : arr(o['reads'], 'reads')).map((x) => {
      const r = obj(x, 'read');
      return { day: str(r['day'], 'read.day'), value: num(r['value'], 'read.value'), odd: r['odd'] === true };
    }),
    ...text(o, 'readsSays'),
  };
};
export function parseRoutine(v: unknown): RoutineWire {
  const o = obj(v, 'routine');
  const w = obj(o['when'], 'when');
  const now = o['now'] === undefined ? undefined : obj(o['now'], 'now');
  const wall = obj(o['wall'], 'wall');
  const sum = o['sum'] === undefined ? undefined : obj(o['sum'], 'sum');
  return {
    routineId: str(o['routineId'], 'routineId'),
    name: str(o['name'], 'name'),
    unnamed: o['unnamed'] === true,
    today: str(o['today'], 'today'),
    when: {
      kind: one(w['kind'], ['days', 'month', 'each', 'any'] as const, 'any'),
      days: nums(w['days'], 'when.days'),
      ...text(w, 'by'),
      times: w['times'] === undefined ? [] : strArr(w['times'], 'when.times'),
      ...text(w, 'of'),
      raw: w,
    },
    whenSays: str(o['whenSays'], 'whenSays'),
    ...text(o, 'often'),
    whenever: o['whenever'] === true,
    ...text(o, 'who'),
    ...text(o, 'needs'),
    steps: arr(o['steps'], 'steps').map(step),
    left: strArr(o['left'], 'left'),
    ideas: arr(o['ideas'], 'ideas').map(step),
    ideasByModel: o['ideasByModel'] === true,
    ...text(o, 'handed'),
    kept: o['kept'] === true,
    ended: o['ended'] === true,
    ...(now !== undefined
      ? {
          now: {
            state: one(now['state'], STATES, 'open'),
            says: str(now['says'], 'now.says'),
            ...text(now, 'run'),
            done: num(now['done'], 'now.done'),
            of: num(now['of'], 'now.of'),
            who: strArr(now['who'], 'now.who'),
          },
        }
      : {}),
    wall: {
      how: one(wall['how'], ['weeks', 'row', 'times'] as const, 'row'),
      times: wall['times'] === undefined ? [] : strArr(wall['times'], 'wall.times'),
      cells: arr(wall['cells'], 'cells').map((x) => {
        const c = obj(x, 'cell');
        return {
          day: str(c['day'], 'cell.day'),
          ...figure(c, 'slot'),
          stand: one(c['stand'], STANDS, 'before'),
          ...text(c, 'run'),
          late: c['late'] === true,
          says: str(c['says'], 'cell.says'),
        };
      }),
    },
    ...(sum !== undefined
      ? {
          sum: {
            done: num(sum['done'], 'sum.done'),
            of: num(sum['of'], 'sum.of'),
            odd: num(sum['odd'], 'sum.odd'),
            says: str(sum['says'], 'sum.says'),
          },
        }
      : {}),
    runs: arr(o['runs'], 'runs').map((x) => {
      const r = obj(x, 'run');
      const c = obj(r['count'], 'run.count');
      return {
        id: str(r['id'], 'run.id'),
        day: str(r['day'], 'run.day'),
        when: str(r['when'], 'run.when'),
        ...text(r, 'for'),
        who: strArr(r['who'], 'run.who'),
        stand: one(r['stand'], STANDS, 'now'),
        ...text(r, 'done'),
        count: { done: num(c['done'], 'done'), of: num(c['of'], 'of'), odd: num(c['odd'], 'odd'), skipped: num(c['skipped'], 'skipped') },
        answers: arr(r['answers'], 'answers').map((y) => {
          const a = obj(y, 'answer');
          return {
            step: str(a['step'], 'answer.step'),
            text: str(a['text'], 'answer.text'),
            says: str(a['says'], 'answer.says'),
            odd: a['odd'] === true,
            ...text(a, 'skipped'),
            ...text(a, 'note'),
            ...text(a, 'by'),
            files: (a['files'] === undefined ? [] : arr(a['files'], 'files')).map((f) => {
              const g = obj(f, 'file');
              return { sourceId: str(g['sourceId'], 'sourceId'), name: str(g['name'], 'name') };
            }),
          };
        }),
      };
    }),
    open: arr(o['open'], 'open').map((x) => {
      const r = obj(x, 'open');
      return {
        run: str(r['run'], 'open.run'),
        for: str(r['for'], 'open.for'),
        done: num(r['done'], 'open.done'),
        of: num(r['of'], 'open.of'),
        since: str(r['since'], 'open.since'),
      };
    }),
    matters: arr(o['matters'], 'matters').map((x) => {
      const m = obj(x, 'matter');
      const a = m['answer'] === undefined ? undefined : obj(m['answer'], 'answer');
      return {
        id: str(m['id'], 'matter.id'),
        when: str(m['when'], 'matter.when'),
        ...text(m, 'who'),
        ...text(m, 'about'),
        text: str(m['text'], 'matter.text'),
        ...text(m, 'shown'),
        times: m['times'] === undefined ? 1 : num(m['times'], 'matter.times'),
        ...(a !== undefined ? { answer: { text: str(a['text'], 'answer.text'), by: str(a['by'], 'answer.by') } } : {}),
        settled: m['settled'] === true,
      };
    }),
    better: arr(o['better'], 'better').map((x) => {
      const b = obj(x, 'better');
      return {
        key: str(b['key'], 'better.key'),
        kind: str(b['kind'], 'better.kind'),
        says: str(b['says'], 'better.says'),
        does: str(b['does'], 'better.does'),
        ...text(b, 'step'),
      };
    }),
    back: o['back'] === true,
    text: str(o['text'], 'text'),
  };
}
export function parseRoutineChanged(v: unknown): RoutineChangedWire {
  const o = obj(v, 'body');
  const show = routineShowOf(o['show']);
  return {
    routine: parseRoutine(o['routine']),
    said: optStr(o['said'], 'said') ?? '',
    quiet: o['quiet'] === true,
    ...text(o, 'step'),
    ...text(o, 'run'),
    ...(show !== undefined ? { show } : {}),
    ...(o['lit'] !== undefined ? { lit: strArr(o['lit'], 'lit') } : {}),
  };
}
export function parseRoutines(v: unknown): readonly RoutineLineWire[] {
  return arr(obj(v, 'body')['routines'], 'routines').map((x) => {
    const o = obj(x, 'line');
    return {
      routineId: str(o['routineId'], 'routineId'),
      name: str(o['name'], 'name'),
      whenSays: str(o['whenSays'], 'whenSays'),
      kept: o['kept'] === true,
      ...text(o, 'handed'),
      says: str(o['says'], 'says'),
      ...(o['state'] !== undefined ? { state: one(o['state'], STATES, 'open') } : {}),
      done: num(o['done'], 'done'),
      of: num(o['of'], 'of'),
      raised: num(o['raised'], 'raised'),
      under: o['under'] === undefined ? 0 : num(o['under'], 'under'),
      cells: arr(o['cells'], 'cells').map((c) => one(c, STANDS, 'before')),
    };
  });
}
export function parseRoutineLink(v: unknown): RoutineLinkWire {
  const o = obj(obj(v, 'body')['link'], 'link');
  return {
    open: o['open'] === true,
    ...text(o, 'url'),
    runs: arr(o['runs'], 'runs').map((x) => {
      const r = obj(x, 'run');
      return { for: str(r['for'], 'run.for'), run: str(r['run'], 'run.run'), url: str(r['url'], 'run.url') };
    }),
    pages: strArr(o['pages'], 'pages'),
  };
}
