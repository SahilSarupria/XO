/** ADR 0142, 0143 — a whole job as Studio reads it: the line before it starts, and who is where while it goes. */
import { arr, num, obj, optStr, str, strArr, WireParseError } from './wire';
import { parsePicture, type PictureWire } from './wire-pictures';
import { parseSchedule, type CondWire, type ScheduleWire } from './wire-ways';

export type StopWhenWire =
  | { readonly kind: 'then' }
  | { readonly kind: 'done' }
  | { readonly kind: 'after'; readonly days: number }
  | { readonly kind: 'on'; readonly weekday: number }
  | { readonly kind: 'of_month'; readonly day: number }
  | { readonly kind: 'date'; readonly day: string }
  | { readonly kind: 'asked'; readonly words: string }
  | { readonly kind: 'day'; readonly column: string; readonly days: number };
/** A step of the plan: sent back as it came, but for what a person changed on the card. */
export interface PlanStopWire {
  readonly id: string;
  readonly do: string;
  readonly who: string;
  readonly when: StopWhenWire;
  readonly message?: { readonly subject: string; readonly body: string };
  readonly again?: { readonly days: number; readonly most: number };
  readonly mail?: true;
  readonly [more: string]: unknown;
}
export interface PlanWire {
  readonly name: string;
  readonly about?: string;
  readonly where: readonly CondWire[];
  readonly start: { readonly kind: 'now' } | { readonly kind: 'each' } | { readonly kind: 'every'; readonly schedule: ScheduleWire };
  readonly stops: readonly PlanStopWire[];
  readonly [more: string]: unknown;
}
export interface StopWire {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly do: string;
  readonly who: string;
  readonly count: number;
  readonly only: readonly string[];
  readonly letter?: {
    readonly message: { readonly subject: string; readonly body: string };
    readonly reaches: number;
    readonly noAddress: number;
    readonly first?: { readonly headers: readonly string[]; readonly row: readonly string[] };
  };
  readonly again?: { readonly days: number; readonly most: number };
  readonly ask?: string;
  readonly picture?: PictureWire;
  readonly to: readonly string[];
  readonly note?: string;
  readonly doubts: readonly string[];
  readonly tidy?: { readonly jobId: string; readonly cells: number; readonly out: number; readonly asks: number };
}
export interface OfferWire {
  readonly id: string;
  readonly title: string;
  readonly why: string;
  readonly plan: PlanWire;
}
export interface WholeWire {
  readonly asked: string;
  readonly plan: PlanWire;
  readonly name: string;
  readonly list?: { readonly id: string; readonly name: string; readonly rows: number };
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly unsure: boolean;
  readonly columns: readonly {
    readonly header: string;
    readonly kind: 'words' | 'number' | 'day' | 'text' | 'address';
    readonly values: readonly string[];
  }[];
  readonly where: readonly string[];
  readonly for?: string;
  readonly start: string;
  readonly count: number;
  readonly names: readonly string[];
  readonly open?: string;
  readonly done?: string;
  readonly stops: readonly StopWire[];
  readonly offers: readonly OfferWire[];
  readonly unknown: readonly string[];
  readonly writes: boolean;
  readonly noMail: boolean;
  readonly cannot?: string;
  readonly byModel: boolean;
}
export interface PersonWire {
  readonly key: string;
  readonly label: string;
  readonly at?: string;
  readonly day?: string;
  readonly waits: boolean;
  readonly end?: string;
  readonly missed?: string;
  readonly phone?: string;
}
export interface StationWire {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly do: string;
  readonly who: string;
  readonly here: number;
  readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
  readonly ask?: string;
  readonly day?: string;
  readonly draftId?: string;
  readonly picture?: PictureWire;
}
export interface AccountWire {
  readonly all: number;
  readonly done: number;
  readonly left: number;
  readonly through: number;
  readonly gone: number;
  readonly at: Readonly<Record<string, number>>;
  readonly waiting: number;
  readonly missed: number;
}
export interface WholeNewsWire {
  readonly id: string;
  readonly at: string;
  readonly kind: string;
  readonly line: string;
  readonly count: number;
  readonly stop?: string;
  readonly draftId?: string;
  readonly seen: boolean;
}
export type WholeState = 'yes' | 'asked' | 'going' | 'between' | 'finished' | 'blind' | 'held';
/** As it stands in a list: without the people. */
export interface WholeLineWire {
  readonly jobId: string;
  /** The gathering its letters are about: shown there, not as a job of its own. */
  readonly gather?: string;
  /** The plan its letters tell each one's part of: shown there. */
  readonly board?: string;
  readonly name: string;
  readonly by: string;
  readonly byName: string;
  readonly at: string;
  readonly start: string;
  readonly state: WholeState;
  readonly rounds: number;
  readonly list?: string;
  readonly open?: string;
  readonly done?: string;
  readonly stops: readonly StationWire[];
  readonly account?: AccountWire;
  readonly next?: { readonly day: string; readonly stop: string; readonly count: number };
  readonly held?: string;
  readonly blind?: string;
  readonly news: readonly WholeNewsWire[];
}
export interface WholeNowWire extends WholeLineWire {
  readonly asked: string;
  readonly where: readonly string[];
  readonly people: readonly PersonWire[];
  readonly more: number;
  readonly old: readonly { readonly id: string; readonly started: string; readonly ended: string; readonly account: AccountWire }[];
}

const message = (v: unknown, p: string) => {
  const o = obj(v, p);
  return { subject: str(o['subject'], `${p}.subject`), body: str(o['body'], `${p}.body`) };
};
const again = (v: unknown, p: string) => {
  const o = obj(v, p);
  return { days: num(o['days'], `${p}.days`), most: num(o['most'], `${p}.most`) };
};
function parseStopWhen(v: unknown, p: string): StopWhenWire {
  const o = obj(v, p);
  const kind = str(o['kind'], `${p}.kind`);
  switch (kind) {
    case 'then':
    case 'done':
      return { kind };
    case 'after':
      return { kind, days: num(o['days'], `${p}.days`) };
    case 'on':
      return { kind, weekday: num(o['weekday'], `${p}.weekday`) };
    case 'of_month':
      return { kind, day: num(o['day'], `${p}.day`) };
    case 'date':
      return { kind, day: str(o['day'], `${p}.day`) };
    case 'asked':
      return { kind, words: str(o['words'], `${p}.words`) };
    case 'day':
      return { kind, column: str(o['column'], `${p}.column`), days: num(o['days'], `${p}.days`) };
    default:
      throw new WireParseError(`${p}.kind`, 'when a step is due');
  }
}
/** What a person can change is read; the rest goes back as it came, and the platform holds all of it against the list again. */
export function parsePlan(v: unknown, p = 'plan'): PlanWire {
  const o = obj(v, p);
  const s = obj(o['start'], `${p}.start`);
  const kind = str(s['kind'], `${p}.start.kind`);
  if (kind !== 'now' && kind !== 'each' && kind !== 'every') throw new WireParseError(`${p}.start.kind`, 'now, each or every');
  return {
    ...o,
    name: str(o['name'], `${p}.name`),
    ...(o['about'] !== undefined ? { about: str(o['about'], `${p}.about`) } : {}),
    where: arr(o['where'], `${p}.where`) as readonly CondWire[],
    start: kind === 'every' ? { kind, schedule: parseSchedule(s['schedule'], `${p}.start.schedule`) } : { kind },
    stops: arr(o['stops'], `${p}.stops`).map((x, i) => {
      const q = `${p}.stops[${i}]`;
      const y = obj(x, q);
      const { message: m, again: a, mail: _mail, ...rest } = y;
      return {
        ...rest,
        id: str(y['id'], `${q}.id`),
        do: str(y['do'], `${q}.do`),
        who: str(y['who'], `${q}.who`),
        when: parseStopWhen(y['when'], `${q}.when`),
        ...(m !== undefined ? { message: message(m, `${q}.message`) } : {}),
        ...(a !== undefined ? { again: again(a, `${q}.again`) } : {}),
        ...(y['mail'] === true ? { mail: true as const } : {}),
      };
    }),
  };
}
const KINDS = ['words', 'number', 'day', 'address'] as const;
export function parseWhole(v: unknown, p = 'job'): WholeWire {
  const o = obj(v, p);
  const list = o['list'] === undefined ? undefined : obj(o['list'], `${p}.list`);
  return {
    asked: str(o['asked'], `${p}.asked`),
    plan: parsePlan(o['plan'], `${p}.plan`),
    name: str(o['name'], `${p}.name`),
    ...(list !== undefined
      ? { list: { id: str(list['id'], 'list.id'), name: str(list['name'], 'list.name'), rows: num(list['rows'], 'list.rows') } }
      : {}),
    lists: arr(o['lists'], `${p}.lists`).map((x) => {
      const y = obj(x, `${p}.lists`);
      return { id: str(y['id'], 'lists.id'), name: str(y['name'], 'lists.name') };
    }),
    unsure: o['unsure'] === true,
    columns: arr(o['columns'], `${p}.columns`).map((c) => {
      const x = obj(c, `${p}.columns`);
      return {
        header: str(x['header'], 'header'),
        kind: KINDS.find((k) => k === x['kind']) ?? ('text' as const),
        values: x['values'] === undefined ? [] : strArr(x['values'], 'values'),
      };
    }),
    where: strArr(o['where'], `${p}.where`),
    ...(o['who'] !== undefined ? { for: str(o['who'], `${p}.who`) } : {}),
    start: str(o['start'], `${p}.start`),
    count: num(o['count'], `${p}.count`),
    names: strArr(o['names'], `${p}.names`),
    ...(o['open'] !== undefined ? { open: str(o['open'], `${p}.open`) } : {}),
    ...(o['done'] !== undefined ? { done: str(o['done'], `${p}.done`) } : {}),
    stops: arr(o['stops'], `${p}.stops`).map((x, i): StopWire => {
      const q = `${p}.stops[${i}]`;
      const y = obj(x, q);
      const l = y['letter'] === undefined ? undefined : obj(y['letter'], `${q}.letter`);
      const first = l?.['first'] === undefined ? undefined : obj(l['first'], `${q}.letter.first`);
      const t = y['tidy'] === undefined ? undefined : obj(y['tidy'], `${q}.tidy`);
      return {
        id: str(y['id'], `${q}.id`),
        title: str(y['title'], `${q}.title`),
        when: str(y['when'], `${q}.when`),
        do: str(y['do'], `${q}.do`),
        who: str(y['who'], `${q}.who`),
        count: num(y['count'], `${q}.count`),
        only: y['only'] === undefined ? [] : strArr(y['only'], `${q}.only`),
        ...(l !== undefined
          ? {
              letter: {
                message: message(l['message'], `${q}.letter.message`),
                reaches: num(l['reaches'], `${q}.letter.reaches`),
                noAddress: num(l['noAddress'], `${q}.letter.noAddress`),
                ...(first !== undefined
                  ? { first: { headers: strArr(first['headers'], 'headers'), row: strArr(first['row'], 'row') } }
                  : {}),
              },
            }
          : {}),
        ...(y['again'] !== undefined ? { again: again(y['again'], `${q}.again`) } : {}),
        ...(y['ask'] !== undefined ? { ask: str(y['ask'], `${q}.ask`) } : {}),
        ...(y['picture'] !== undefined ? { picture: parsePicture(y['picture'], `${q}.picture`) } : {}),
        to: y['to'] === undefined ? [] : strArr(y['to'], `${q}.to`),
        ...(y['note'] !== undefined ? { note: str(y['note'], `${q}.note`) } : {}),
        doubts: strArr(y['doubts'], `${q}.doubts`),
        ...(t !== undefined
          ? {
              tidy: {
                jobId: str(t['jobId'], 'jobId'),
                cells: num(t['cells'], 'cells'),
                out: num(t['out'], 'out'),
                asks: num(t['asks'], 'asks'),
              },
            }
          : {}),
      };
    }),
    offers: arr(o['offers'], `${p}.offers`).map((x) => {
      const y = obj(x, `${p}.offers`);
      return {
        id: str(y['id'], 'offer.id'),
        title: str(y['title'], 'offer.title'),
        why: str(y['why'], 'offer.why'),
        plan: parsePlan(y['plan'], 'offer.plan'),
      };
    }),
    unknown: strArr(o['unknown'], `${p}.unknown`),
    writes: o['writes'] === true,
    noMail: o['noMail'] === true,
    ...(o['cannot'] !== undefined ? { cannot: str(o['cannot'], `${p}.cannot`) } : {}),
    byModel: o['byModel'] === true,
  };
}
export const parseWholeReply = (b: unknown): WholeWire | null => {
  const j = obj(b, 'body')['job'];
  return j === null || j === undefined ? null : parseWhole(j);
};

function parseAccount(v: unknown, p: string): AccountWire {
  const o = obj(v, p);
  const at = obj(o['at'], `${p}.at`);
  const n = (k: string) => num(o[k], `${p}.${k}`);
  return {
    all: n('all'),
    done: n('done'),
    left: n('left'),
    through: n('through'),
    gone: n('gone'),
    at: Object.fromEntries(Object.entries(at).map(([k, x]) => [k, num(x, `${p}.at.${k}`)])),
    waiting: n('waiting'),
    missed: n('missed'),
  };
}
const STATES: readonly WholeState[] = ['yes', 'asked', 'going', 'between', 'finished', 'blind', 'held'];
export function parseWholeLine(v: unknown, p = 'job'): WholeLineWire {
  const o = obj(v, p);
  const next = o['next'] === undefined ? undefined : obj(o['next'], `${p}.next`);
  const state = STATES.find((x) => x === o['state']);
  if (state === undefined) throw new WireParseError(`${p}.state`, `one of ${STATES.join(', ')}`);
  const opt = (k: string) => (o[k] === undefined ? {} : { [k]: str(o[k], `${p}.${k}`) });
  return {
    jobId: str(o['jobId'], `${p}.jobId`),
    name: str(o['name'], `${p}.name`),
    by: str(o['by'], `${p}.by`),
    byName: str(o['byName'], `${p}.byName`),
    at: str(o['at'], `${p}.at`),
    start: str(o['start'], `${p}.start`),
    state,
    rounds: num(o['rounds'], `${p}.rounds`),
    ...opt('gather'),
    ...opt('board'),
    ...opt('list'),
    ...opt('open'),
    ...opt('done'),
    stops: arr(o['stops'], `${p}.stops`).map((x, i): StationWire => {
      const q = `${p}.stops[${i}]`;
      const y = obj(x, q);
      const ask = optStr(y['ask'], `${q}.ask`);
      const day = optStr(y['day'], `${q}.day`);
      const draftId = optStr(y['draftId'], `${q}.draftId`);
      return {
        id: str(y['id'], `${q}.id`),
        title: str(y['title'], `${q}.title`),
        when: str(y['when'], `${q}.when`),
        do: str(y['do'], `${q}.do`),
        who: str(y['who'], `${q}.who`),
        here: num(y['here'], `${q}.here`),
        waits: arr(y['waits'], `${q}.waits`).map((w) => {
          const z = obj(w, `${q}.waits`);
          return { workflowId: str(z['workflowId'], 'workflowId'), runId: str(z['runId'], 'runId'), count: num(z['count'], 'count') };
        }),
        ...(ask !== undefined ? { ask } : {}),
        ...(day !== undefined ? { day } : {}),
        ...(draftId !== undefined ? { draftId } : {}),
        ...(y['picture'] !== undefined ? { picture: parsePicture(y['picture'], `${q}.picture`) } : {}),
      };
    }),
    ...(o['account'] !== undefined ? { account: parseAccount(o['account'], `${p}.account`) } : {}),
    ...(next !== undefined
      ? { next: { day: str(next['day'], 'next.day'), stop: str(next['stop'], 'next.stop'), count: num(next['count'], 'next.count') } }
      : {}),
    ...opt('held'),
    ...opt('blind'),
    news: arr(o['news'], `${p}.news`).map((x) => {
      const y = obj(x, `${p}.news`);
      const stop = optStr(y['stop'], 'news.stop');
      const draftId = optStr(y['draftId'], 'news.draftId');
      return {
        id: str(y['id'], 'news.id'),
        at: str(y['at'], 'news.at'),
        kind: str(y['kind'], 'news.kind'),
        line: str(y['line'], 'news.line'),
        count: num(y['count'], 'news.count'),
        ...(stop !== undefined ? { stop } : {}),
        ...(draftId !== undefined ? { draftId } : {}),
        seen: y['seen'] === true,
      };
    }),
  };
}
export function parseWholeNow(v: unknown, p = 'job'): WholeNowWire {
  const o = obj(v, p);
  return {
    ...parseWholeLine(v, p),
    asked: str(o['asked'], `${p}.asked`),
    where: strArr(o['where'], `${p}.where`),
    people: arr(o['people'], `${p}.people`).map((x) => {
      const y = obj(x, `${p}.people`);
      const opt = (k: string) => (y[k] === undefined ? {} : { [k]: str(y[k], `people.${k}`) });
      return {
        key: str(y['key'], 'people.key'),
        label: str(y['label'], 'people.label'),
        waits: y['waits'] === true,
        ...opt('at'),
        ...opt('day'),
        ...opt('end'),
        ...opt('missed'),
        ...opt('phone'),
      };
    }),
    more: num(o['more'], `${p}.more`),
    old: arr(o['old'], `${p}.old`).map((x) => {
      const y = obj(x, `${p}.old`);
      return {
        id: str(y['id'], 'old.id'),
        started: str(y['started'], 'old.started'),
        ended: str(y['ended'], 'old.ended'),
        account: parseAccount(y['account'], 'old.account'),
      };
    }),
  };
}
export const parseWholeNowReply = (b: unknown): WholeNowWire => parseWholeNow(obj(b, 'body')['job']);
export const parseWholeLines = (b: unknown): readonly WholeLineWire[] =>
  arr(obj(b, 'body')['jobs'], 'jobs').map((x, i) => parseWholeLine(x, `jobs[${i}]`));
