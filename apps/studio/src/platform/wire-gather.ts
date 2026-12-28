/** ADR 0146, 0147 — asking people for something, as Studio reads it: before anybody is asked, and how far each of them is. */
import { arr, num, obj, optStr, str, strArr } from './wire';
import type { ColumnWire, CondWire } from './wire-ways';

export type AnswerKindWire = 'text' | 'long' | 'number' | 'date' | 'time' | 'yes_no' | 'choice' | 'email' | 'phone' | 'file';
/** One thing that is asked: sent back as it came, but for what a person changed. */
export interface GatherAskWire {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  readonly kind: AnswerKindWire;
  readonly choices?: readonly string[];
  readonly other?: true;
  readonly column?: string;
  readonly day?: string;
  readonly on?: string;
  readonly none?: true;
  readonly check?: true;
}
export interface GatherPlanWire {
  readonly mode: 'list' | 'open';
  readonly name: string;
  readonly about?: string;
  readonly where: readonly CondWire[];
  readonly asks: readonly GatherAskWire[];
  readonly until?: string;
  readonly again?: number;
  readonly purpose?: string;
  readonly [more: string]: unknown;
}
export interface MessageWire {
  readonly subject: string;
  readonly body: string;
}
export interface GatherDraftWire {
  readonly asked: string;
  readonly plan: GatherPlanWire;
  readonly list?: { readonly id: string; readonly name: string; readonly rows: number };
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly unsure: boolean;
  readonly columns: readonly ColumnWire[];
  readonly who: string;
  readonly meant: number;
  readonly people: readonly { readonly id: string; readonly label: string; readonly missing: number; readonly mail: boolean }[];
  readonly count: number;
  readonly more: number;
  readonly lack: Readonly<Record<string, number>>;
  readonly offers: readonly GatherAskWire[];
  readonly refused: readonly string[];
  readonly doubts: readonly string[];
  readonly pages: readonly string[];
  readonly letters?: {
    readonly first: MessageWire;
    readonly remind?: MessageWire;
    readonly headers: readonly string[];
    readonly row: readonly string[];
    readonly like: string;
  };
  readonly remind?: { readonly days: number; readonly most: number };
  readonly canMail: boolean;
  readonly noPlace: boolean;
  readonly cannot?: string;
}
export type PieceStateWire = 'missing' | 'in' | 'look' | 'cannot';
export interface PieceWire {
  readonly id: string;
  readonly ask: string;
  readonly of?: string;
  readonly state: PieceStateWire;
  readonly value?: string;
  readonly files?: readonly { readonly sourceId: string; readonly name: string }[];
  readonly had?: string;
  readonly look?: string;
  readonly cannot?: string;
  readonly read: boolean;
  /** Somebody here has yet to look at it. */
  readonly check: boolean;
}
export type StandingWire = 'waiting' | 'opened' | 'some' | 'done' | 'off';
export interface GatherPersonWire {
  readonly id: string;
  readonly label: string;
  readonly mail: boolean;
  readonly standing: StandingWire;
  readonly pieces: readonly PieceWire[];
  readonly later?: string;
  readonly off?: { readonly note?: string; readonly here: boolean };
  readonly path?: string;
}
export interface GatherCountWire {
  readonly people: number;
  readonly done: number;
  readonly some: number;
  readonly opened: number;
  readonly waiting: number;
  readonly off: number;
  readonly look: number;
  readonly asks: readonly {
    readonly id: string;
    readonly of: number;
    readonly in: number;
    readonly look: number;
    readonly cannot: number;
  }[];
}
export interface GatherLineWire {
  readonly gatherId: string;
  readonly name: string;
  readonly at: string;
  readonly mode: 'list' | 'open';
  readonly count: GatherCountWire;
  readonly until?: string;
  readonly closes: string;
  readonly over: boolean;
  readonly fresh: number;
  readonly waits: number;
}
/** What they said, taken together: how many in all, or how many of each. */
export interface TallyWire {
  readonly ask: string;
  readonly n: number;
  readonly look?: number;
  readonly sum?: number;
  readonly mean?: number;
  readonly bars?: readonly { readonly label: string; readonly count: number }[];
  readonly rest?: number;
}
export interface GatherNowWire extends GatherLineWire {
  readonly asked: string;
  readonly asks: readonly GatherAskWire[];
  readonly people: readonly GatherPersonWire[];
  readonly more: number;
  readonly tally: readonly TallyWire[];
  readonly twice?: number;
  readonly how: 'mail' | 'links';
  readonly list?: string;
  readonly fills: boolean;
  readonly filled?: { readonly at: string; readonly cells: number };
  readonly place?: string;
  readonly path?: string;
  readonly job?: {
    readonly jobId: string;
    readonly letters: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly next?: { readonly day: string; readonly count: number };
    readonly held?: string;
  };
}

const KINDS: readonly AnswerKindWire[] = ['text', 'long', 'number', 'date', 'time', 'yes_no', 'choice', 'email', 'phone', 'file'];
const ask = (v: unknown, p: string): GatherAskWire => {
  const o = obj(v, p);
  return {
    ...(o as unknown as GatherAskWire),
    id: str(o['id'], `${p}.id`),
    title: str(o['title'], `${p}.title`),
    question: str(o['question'], `${p}.question`),
    kind: KINDS.find((k) => k === o['kind']) ?? 'text',
    ...(o['choices'] !== undefined ? { choices: strArr(o['choices'], `${p}.choices`) } : {}),
  };
};
const plan = (v: unknown, p: string): GatherPlanWire => {
  const o = obj(v, p);
  return {
    ...(o as unknown as GatherPlanWire),
    mode: o['mode'] === 'open' ? 'open' : 'list',
    name: str(o['name'], `${p}.name`),
    where: arr(o['where'], `${p}.where`) as readonly CondWire[],
    asks: arr(o['asks'], `${p}.asks`).map((x, i) => ask(x, `${p}.asks[${i}]`)),
  };
};
export const parseGatherPlan = (v: unknown): GatherPlanWire => plan(v, 'plan');
export const parseMessage = (v: unknown, p: string): MessageWire => {
  const o = obj(v, p);
  return { subject: str(o['subject'], `${p}.subject`), body: str(o['body'], `${p}.body`) };
};
export function parseGatherDraft(v: unknown, p = 'draft'): GatherDraftWire {
  const o = obj(v, p);
  const list = o['list'] === undefined ? undefined : obj(o['list'], `${p}.list`);
  const letters = o['letters'] === undefined ? undefined : obj(o['letters'], `${p}.letters`);
  const remind = o['remind'] === undefined ? undefined : obj(o['remind'], `${p}.remind`);
  return {
    asked: str(o['asked'], `${p}.asked`),
    plan: plan(o['plan'], `${p}.plan`),
    ...(list !== undefined
      ? { list: { id: str(list['id'], 'list.id'), name: str(list['name'], 'list.name'), rows: num(list['rows'], 'list.rows') } }
      : {}),
    lists: arr(o['lists'], `${p}.lists`).map((x) => {
      const y = obj(x, 'list');
      return { id: str(y['id'], 'list.id'), name: str(y['name'], 'list.name') };
    }),
    unsure: o['unsure'] === true,
    columns: arr(o['columns'], `${p}.columns`) as readonly ColumnWire[],
    who: str(o['who'], `${p}.who`),
    meant: num(o['meant'], `${p}.meant`),
    people: arr(o['people'], `${p}.people`).map((x) => {
      const y = obj(x, 'person');
      return {
        id: str(y['id'], 'person.id'),
        label: str(y['label'], 'person.label'),
        missing: num(y['missing'], 'person.missing'),
        mail: y['mail'] === true,
      };
    }),
    count: num(o['count'], `${p}.count`),
    more: num(o['more'], `${p}.more`),
    lack: obj(o['lack'], `${p}.lack`) as Readonly<Record<string, number>>,
    offers: arr(o['offers'], `${p}.offers`).map((x, i) => ask(x, `${p}.offers[${i}]`)),
    refused: strArr(o['refused'], `${p}.refused`),
    doubts: strArr(o['doubts'], `${p}.doubts`),
    pages: strArr(o['pages'], `${p}.pages`),
    ...(letters !== undefined
      ? {
          letters: {
            first: parseMessage(letters['first'], 'letters.first'),
            ...(letters['remind'] !== undefined ? { remind: parseMessage(letters['remind'], 'letters.remind') } : {}),
            headers: strArr(letters['headers'], 'letters.headers'),
            row: strArr(letters['row'], 'letters.row'),
            like: str(letters['like'], 'letters.like'),
          },
        }
      : {}),
    ...(remind !== undefined ? { remind: { days: num(remind['days'], 'remind.days'), most: num(remind['most'], 'remind.most') } } : {}),
    canMail: o['canMail'] === true,
    noPlace: o['noPlace'] === true,
    ...(o['cannot'] !== undefined ? { cannot: str(o['cannot'], `${p}.cannot`) } : {}),
  };
}
const count = (v: unknown, p: string): GatherCountWire => {
  const o = obj(v, p);
  const k = (n: string) => num(o[n], `${p}.${n}`);
  return {
    people: k('people'),
    done: k('done'),
    some: k('some'),
    opened: k('opened'),
    waiting: k('waiting'),
    off: k('off'),
    look: k('look'),
    asks: arr(o['asks'], `${p}.asks`).map((x) => {
      const y = obj(x, 'ask');
      return {
        id: str(y['id'], 'ask.id'),
        of: num(y['of'], 'ask.of'),
        in: num(y['in'], 'ask.in'),
        look: num(y['look'], 'ask.look'),
        cannot: num(y['cannot'], 'ask.cannot'),
      };
    }),
  };
};
const line = (v: unknown, p: string): GatherLineWire => {
  const o = obj(v, p);
  return {
    gatherId: str(o['gatherId'], `${p}.gatherId`),
    name: str(o['name'], `${p}.name`),
    at: str(o['at'], `${p}.at`),
    mode: o['mode'] === 'open' ? 'open' : 'list',
    count: count(o['count'], `${p}.count`),
    ...(o['until'] !== undefined ? { until: str(o['until'], `${p}.until`) } : {}),
    closes: str(o['closes'], `${p}.closes`),
    over: o['over'] === true,
    fresh: num(o['fresh'], `${p}.fresh`),
    waits: num(o['waits'], `${p}.waits`),
  };
};
const files = (v: unknown): PieceWire['files'] =>
  arr(v, 'files').map((x) => {
    const o = obj(x, 'file');
    return { sourceId: str(o['sourceId'], 'file.sourceId'), name: str(o['name'], 'file.name') };
  });
export function parseGathering(v: unknown, p = 'gathering'): GatherNowWire {
  const o = obj(v, p);
  const job = o['job'] === undefined ? undefined : obj(o['job'], `${p}.job`);
  const next = job?.['next'] === undefined ? undefined : obj(job['next'], 'next');
  const filled = o['filled'] === undefined ? undefined : obj(o['filled'], 'filled');
  return {
    ...line(v, p),
    asked: str(o['asked'], `${p}.asked`),
    asks: arr(o['asks'], `${p}.asks`).map((x, i) => ask(x, `${p}.asks[${i}]`)),
    people: arr(o['people'], `${p}.people`).map((x, i): GatherPersonWire => {
      const y = obj(x, `${p}.people[${i}]`);
      const off = y['off'] === undefined ? undefined : obj(y['off'], 'off');
      const standing = str(y['standing'], 'standing');
      return {
        id: str(y['id'], 'person.id'),
        label: str(y['label'], 'person.label'),
        mail: y['mail'] === true,
        standing: standing === 'opened' || standing === 'some' || standing === 'done' || standing === 'off' ? standing : 'waiting',
        pieces: arr(y['pieces'], 'pieces').map((z): PieceWire => {
          const q = obj(z, 'piece');
          const s = str(q['state'], 'piece.state');
          return {
            id: str(q['id'], 'piece.id'),
            ask: str(q['ask'], 'piece.ask'),
            state: s === 'in' || s === 'look' || s === 'cannot' ? s : 'missing',
            read: q['read'] === true,
            check: q['check'] === true,
            ...(optStr(q['of'], 'of') !== undefined ? { of: str(q['of'], 'of') } : {}),
            ...(optStr(q['value'], 'value') !== undefined ? { value: str(q['value'], 'value') } : {}),
            ...(q['files'] !== undefined ? { files: files(q['files'])! } : {}),
            ...(optStr(q['had'], 'had') !== undefined ? { had: str(q['had'], 'had') } : {}),
            ...(optStr(q['look'], 'look') !== undefined ? { look: str(q['look'], 'look') } : {}),
            ...(optStr(q['cannot'], 'cannot') !== undefined ? { cannot: str(q['cannot'], 'cannot') } : {}),
          };
        }),
        ...(optStr(y['later'], 'later') !== undefined ? { later: str(y['later'], 'later') } : {}),
        ...(off !== undefined
          ? {
              off: { here: off['here'] === true, ...(optStr(off['note'], 'note') !== undefined ? { note: str(off['note'], 'note') } : {}) },
            }
          : {}),
        ...(optStr(y['path'], 'path') !== undefined ? { path: str(y['path'], 'path') } : {}),
      };
    }),
    more: num(o['more'], `${p}.more`),
    tally: arr(o['tally'], `${p}.tally`).map((x): TallyWire => {
      const y = obj(x, 'tally');
      const opt = (k: string) => (y[k] === undefined ? {} : { [k]: num(y[k], `tally.${k}`) });
      return {
        ask: str(y['ask'], 'tally.ask'),
        n: num(y['n'], 'tally.n'),
        ...opt('look'),
        ...opt('sum'),
        ...opt('mean'),
        ...opt('rest'),
        ...(y['bars'] !== undefined
          ? {
              bars: arr(y['bars'], 'tally.bars').map((b) => {
                const z = obj(b, 'bar');
                return { label: str(z['label'], 'bar.label'), count: num(z['count'], 'bar.count') };
              }),
            }
          : {}),
      };
    }),
    ...(o['twice'] !== undefined ? { twice: num(o['twice'], `${p}.twice`) } : {}),
    how: o['how'] === 'mail' ? 'mail' : 'links',
    ...(o['list'] !== undefined ? { list: str(o['list'], `${p}.list`) } : {}),
    fills: o['fills'] === true,
    ...(filled !== undefined ? { filled: { at: str(filled['at'], 'filled.at'), cells: num(filled['cells'], 'filled.cells') } } : {}),
    ...(typeof o['place'] === 'string' ? { place: o['place'] } : {}),
    ...(o['path'] !== undefined ? { path: str(o['path'], `${p}.path`) } : {}),
    ...(job !== undefined
      ? {
          job: {
            jobId: str(job['jobId'], 'job.jobId'),
            letters: arr(job['letters'], 'job.letters').map((x) => {
              const y = obj(x, 'letter');
              return { workflowId: str(y['workflowId'], 'workflowId'), runId: str(y['runId'], 'runId'), count: num(y['count'], 'count') };
            }),
            ...(next !== undefined ? { next: { day: str(next['day'], 'next.day'), count: num(next['count'], 'next.count') } } : {}),
            ...(job['held'] !== undefined ? { held: str(job['held'], 'job.held') } : {}),
          },
        }
      : {}),
  };
}
export const parseGatherDraftReply = (b: unknown): GatherDraftWire | null => {
  const d = obj(b, 'body')['draft'];
  return d === null ? null : parseGatherDraft(d);
};
export const parseGatheringReply = (b: unknown): GatherNowWire => parseGathering(obj(b, 'body')['gathering']);
export const parseGatherLines = (b: unknown): readonly GatherLineWire[] =>
  arr(obj(b, 'body')['gatherings'], 'gatherings').map((x, i) => line(x, `gatherings[${i}]`));
