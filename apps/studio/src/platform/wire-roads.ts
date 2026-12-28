/** ADR 0152 to 0155 — a plan that leads to a day, as Studio reads it. */
import { arr, num, obj, optStr, str, strArr } from './wire';
import { parseMessage, type MessageWire } from './wire-gather';

export type StepState = 'done' | 'going' | 'next' | 'later' | 'due' | 'late' | 'stuck';
export type MeansWire = 'plan' | 'ask' | 'write' | 'page' | 'list';
export interface StepWire {
  readonly id: string;
  readonly title: string;
  readonly part?: string;
  readonly who: readonly string[];
  readonly from: string;
  readonly to: string;
  readonly latest: string;
  readonly days: number;
  /** Nobody said how long it takes. */
  readonly open: boolean;
  readonly spare: number;
  readonly tight: boolean;
  readonly state: StepState;
  readonly moved?: number;
  readonly after: readonly { readonly on: string; readonly guess: boolean }[];
  readonly event: boolean;
  readonly hard: boolean;
  readonly off: boolean;
  readonly until?: string;
  readonly stuck?: string;
  readonly heard?: { readonly at: string; readonly by: string };
  readonly notes: readonly string[];
  readonly took?: { readonly days: number; readonly times: number; readonly road: string };
  readonly means?: MeansWire;
}
export interface RoadCountWire {
  readonly of: number;
  readonly done: number;
  readonly due: number;
  readonly late: number;
  readonly stuck: number;
}
export interface RoadLineWire {
  readonly roadId: string;
  readonly name: string;
  readonly day?: string;
  readonly start: string;
  readonly today: string;
  readonly spare: number;
  readonly ready: boolean;
  readonly count: RoadCountWire;
  /** An assistant handed it over, and nobody has taken it up yet. */
  readonly handed?: string;
  readonly next?: { readonly title: string; readonly to: string; readonly who: readonly string[] };
}
/** One of the single changes that still make the day goes back as it came. */
export type TurnWire = Readonly<Record<string, unknown>>;
export interface RoadWire {
  readonly roadId: string;
  readonly name: string;
  readonly how: 'brought' | 'said' | 'again';
  readonly today: string;
  readonly start: string;
  readonly day?: string;
  readonly before: boolean;
  readonly used: boolean;
  readonly ended: boolean;
  readonly closed: readonly string[];
  readonly spare: number;
  /** Only what is for the day itself is still to do. */
  readonly ready: boolean;
  readonly finish: string;
  readonly limit: string;
  readonly count: RoadCountWire;
  readonly steps: readonly StepWire[];
  readonly parts: readonly string[];
  readonly people: readonly {
    readonly name: string;
    readonly open: number;
    readonly now: number;
    readonly heard?: string;
    readonly mail: boolean;
  }[];
  readonly string: readonly string[];
  readonly ways: readonly { readonly words: string; readonly turns: readonly TurnWire[]; readonly spare: number }[];
  readonly asks: readonly { readonly kind: 'day' | 'long' | 'start' | 'order'; readonly step?: string }[];
  readonly guessed: readonly string[];
  readonly skipped: readonly string[];
  readonly unknown: readonly string[];
  readonly byModel: boolean;
  readonly handed?: string;
  readonly undo: boolean;
  readonly factor?: { readonly times: number; readonly steps: number };
  readonly news: readonly {
    readonly at: string;
    readonly who: string;
    readonly step: string;
    readonly title: string;
    readonly did: 'done' | 'ok' | 'until' | 'stuck' | 'undone';
    readonly until?: string;
    readonly why?: string;
    readonly fresh: boolean;
  }[];
  readonly sent?: {
    readonly at: string;
    readonly no: number;
    readonly jobId?: string;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
    readonly over: boolean;
    readonly people: number;
  };
  readonly earlier: readonly { readonly roadId: string; readonly name: string; readonly steps: number }[];
}
export type RoadShowWire = 'letters' | 'ways' | 'next' | 'tight' | 'people';
export interface RoadChangedWire {
  readonly road: RoadWire;
  readonly said: string;
  readonly step?: string;
  readonly who?: string;
  readonly show?: RoadShowWire;
  readonly ask?: readonly string[];
  readonly quiet: boolean;
}
export interface RoadLetterWire {
  readonly message: MessageWire;
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly to: readonly { readonly id: string; readonly label: string; readonly name: string }[];
  readonly without: readonly string[];
  readonly noAddress: boolean;
  readonly links: readonly { readonly name: string; readonly url: string }[];
  readonly page?: { readonly who: string; readonly html: string };
}

type O = Readonly<Record<string, unknown>>;
const text = <K extends string>(o: O, k: K): { readonly [P in K]?: string } =>
  (optStr(o[k], k) !== undefined ? { [k]: str(o[k], k) } : {}) as { readonly [P in K]?: string };
const count = <K extends string>(o: O, k: K): { readonly [P in K]?: number } =>
  (typeof o[k] === 'number' ? { [k]: o[k] } : {}) as { readonly [P in K]?: number };
const one = <T extends string>(v: unknown, all: readonly T[], or: T): T => all.find((x) => x === v) ?? or;
const STATES: readonly StepState[] = ['done', 'going', 'next', 'later', 'due', 'late', 'stuck'];
const MEANS: readonly MeansWire[] = ['plan', 'ask', 'write', 'page', 'list'];
const SHOWS: readonly RoadShowWire[] = ['letters', 'ways', 'next', 'tight', 'people'];
export const showOf = (v: unknown): RoadShowWire | undefined => SHOWS.find((x) => x === v);

const counts = (v: unknown): RoadCountWire => {
  const o = obj(v, 'count');
  const c = (k: string) => num(o[k], `count.${k}`);
  return { of: c('of'), done: c('done'), due: c('due'), late: c('late'), stuck: c('stuck') };
};
const step = (v: unknown): StepWire => {
  const o = obj(v, 'step');
  const heard = o['heard'] === undefined ? undefined : obj(o['heard'], 'step.heard');
  const took = o['took'] === undefined ? undefined : obj(o['took'], 'step.took');
  const means = MEANS.find((m) => m === o['means']);
  return {
    id: str(o['id'], 'step.id'),
    title: str(o['title'], 'step.title'),
    ...text(o, 'part'),
    who: strArr(o['who'], 'step.who'),
    from: str(o['from'], 'step.from'),
    to: str(o['to'], 'step.to'),
    latest: str(o['latest'], 'step.latest'),
    days: num(o['days'], 'step.days'),
    open: o['open'] === true,
    spare: num(o['spare'], 'step.spare'),
    tight: o['tight'] === true,
    state: one(o['state'], STATES, 'later'),
    ...count(o, 'moved'),
    after: arr(o['after'], 'step.after').map((x) => {
      const l = obj(x, 'link');
      return { on: str(l['on'], 'link.on'), guess: l['guess'] === true };
    }),
    event: o['event'] === true,
    hard: o['hard'] === true,
    off: o['off'] === true,
    ...text(o, 'until'),
    ...text(o, 'stuck'),
    ...(heard !== undefined ? { heard: { at: str(heard['at'], 'heard.at'), by: str(heard['by'], 'heard.by') } } : {}),
    notes: o['notes'] === undefined ? [] : strArr(o['notes'], 'step.notes'),
    ...(took !== undefined
      ? { took: { days: num(took['days'], 'took.days'), times: num(took['times'], 'took.times'), road: str(took['road'], 'took.road') } }
      : {}),
    ...(means !== undefined ? { means } : {}),
  };
};
const lineOf = (v: unknown): RoadLineWire => {
  const o = obj(v, 'road');
  const next = o['next'] === undefined ? undefined : obj(o['next'], 'road.next');
  return {
    roadId: str(o['roadId'], 'road.roadId'),
    name: str(o['name'], 'road.name'),
    ...text(o, 'day'),
    start: str(o['start'], 'road.start'),
    today: str(o['today'], 'road.today'),
    spare: num(o['spare'], 'road.spare'),
    ready: o['ready'] === true,
    count: counts(o['count']),
    ...text(o, 'handed'),
    ...(next !== undefined
      ? { next: { title: str(next['title'], 'next.title'), to: str(next['to'], 'next.to'), who: strArr(next['who'], 'next.who') } }
      : {}),
  };
};
export const parseRoads = (v: unknown): readonly RoadLineWire[] => arr(obj(v, 'body')['roads'], 'roads').map(lineOf);
export function parseRoad(v: unknown): RoadWire {
  const o = obj(v, 'road');
  const factor = o['factor'] === undefined ? undefined : obj(o['factor'], 'road.factor');
  const sent = o['sent'] === undefined ? undefined : obj(o['sent'], 'road.sent');
  return {
    roadId: str(o['roadId'], 'road.roadId'),
    name: str(o['name'], 'road.name'),
    how: one(o['how'], ['brought', 'said', 'again'] as const, 'said'),
    today: str(o['today'], 'road.today'),
    start: str(o['start'], 'road.start'),
    ...text(o, 'day'),
    before: o['before'] === true,
    used: o['used'] === true,
    ended: o['ended'] === true,
    closed: strArr(o['closed'], 'road.closed'),
    spare: num(o['spare'], 'road.spare'),
    ready: o['ready'] === true,
    finish: str(o['finish'], 'road.finish'),
    limit: str(o['limit'], 'road.limit'),
    count: counts(o['count']),
    steps: arr(o['steps'], 'road.steps').map(step),
    parts: strArr(o['parts'], 'road.parts'),
    people: arr(o['people'], 'road.people').map((x) => {
      const p = obj(x, 'one');
      return {
        name: str(p['name'], 'one.name'),
        open: num(p['open'], 'one.open'),
        now: num(p['now'], 'one.now'),
        ...text(p, 'heard'),
        mail: p['mail'] === true,
      };
    }),
    string: strArr(o['string'], 'road.string'),
    ways: arr(o['ways'], 'road.ways').map((x) => {
      const w = obj(x, 'way');
      return {
        words: str(w['words'], 'way.words'),
        turns: arr(w['turns'], 'way.turns').map((t) => obj(t, 'turn') as TurnWire),
        spare: num(w['spare'], 'way.spare'),
      };
    }),
    asks: arr(o['asks'], 'road.asks').map((x) => {
      const a = obj(x, 'ask');
      return { kind: one(a['kind'], ['day', 'long', 'start', 'order'] as const, 'order'), ...text(a, 'step') };
    }),
    guessed: strArr(o['guessed'], 'road.guessed'),
    skipped: strArr(o['skipped'], 'road.skipped'),
    unknown: strArr(o['unknown'], 'road.unknown'),
    byModel: o['byModel'] === true,
    ...text(o, 'handed'),
    undo: o['undo'] === true,
    ...(factor !== undefined
      ? { factor: { times: num(factor['times'], 'factor.times'), steps: num(factor['steps'], 'factor.steps') } }
      : {}),
    news: arr(o['news'], 'road.news').map((x) => {
      const n = obj(x, 'news');
      return {
        at: str(n['at'], 'news.at'),
        who: str(n['who'], 'news.who'),
        step: str(n['step'], 'news.step'),
        title: str(n['title'], 'news.title'),
        did: one(n['did'], ['done', 'ok', 'until', 'stuck', 'undone'] as const, 'ok'),
        ...text(n, 'until'),
        ...text(n, 'why'),
        fresh: n['fresh'] === true,
      };
    }),
    ...(sent !== undefined
      ? {
          sent: {
            at: str(sent['at'], 'sent.at'),
            no: num(sent['no'], 'sent.no'),
            ...text(sent, 'jobId'),
            waits: arr(sent['waits'], 'sent.waits').map((x) => {
              const w = obj(x, 'wait');
              return {
                workflowId: str(w['workflowId'], 'wait.workflowId'),
                runId: str(w['runId'], 'wait.runId'),
                count: num(w['count'], 'wait.count'),
              };
            }),
            ...text(sent, 'held'),
            over: sent['over'] === true,
            people: num(sent['people'], 'sent.people'),
          },
        }
      : {}),
    earlier:
      o['earlier'] === undefined
        ? []
        : arr(o['earlier'], 'road.earlier').map((x) => {
            const e = obj(x, 'earlier');
            return {
              roadId: str(e['roadId'], 'earlier.roadId'),
              name: str(e['name'], 'earlier.name'),
              steps: num(e['steps'], 'earlier.steps'),
            };
          }),
  };
}
export function parseRoadChanged(v: unknown): RoadChangedWire {
  const o = obj(v, 'body');
  const show = showOf(o['show']);
  return {
    road: parseRoad(o['road']),
    said: str(o['said'], 'said'),
    ...text(o, 'step'),
    ...text(o, 'who'),
    ...(show !== undefined ? { show } : {}),
    ...(o['ask'] !== undefined ? { ask: strArr(o['ask'], 'ask') } : {}),
    quiet: o['quiet'] === true,
  };
}
export function parseRoadLetter(v: unknown): RoadLetterWire {
  const b = obj(v, 'body');
  const o = obj(b['letter'], 'letter');
  const like = o['like'] === undefined ? undefined : obj(o['like'], 'letter.like');
  const page = b['page'] === undefined ? undefined : obj(b['page'], 'page');
  return {
    message: parseMessage(o['message'], 'letter.message'),
    ...(like !== undefined
      ? {
          like: {
            name: str(like['name'], 'like.name'),
            headers: strArr(like['headers'], 'like.headers'),
            row: strArr(like['row'], 'like.row'),
          },
        }
      : {}),
    to: arr(o['to'], 'letter.to').map((x) => {
      const t = obj(x, 'to');
      return { id: str(t['id'], 'to.id'), label: str(t['label'], 'to.label'), name: str(t['name'], 'to.name') };
    }),
    without: strArr(o['without'], 'letter.without'),
    noAddress: o['noAddress'] === true,
    links: arr(b['links'], 'links').map((x) => {
      const l = obj(x, 'link');
      return { name: str(l['name'], 'link.name'), url: str(l['url'], 'link.url') };
    }),
    ...(page !== undefined ? { page: { who: str(page['who'], 'page.who'), html: str(page['html'], 'page.html') } } : {}),
  };
}
