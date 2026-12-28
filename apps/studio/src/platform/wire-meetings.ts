/** ADR 0164 to 0167 — what was agreed in a meeting, as Studio reads it: days, who has what and what became of it were worked out by XO. */
import { arr, num, obj, optStr, str, strArr } from './wire';
import { parseRoadLetter, type RoadLetterWire } from './wire-roads';

export type AgreedKindWire = 'task' | 'decision' | 'open';
export type AgreedAskWire = 'maybe' | 'kind' | 'past' | 'said' | 'who' | 'day';
export type AgreedStandWire = 'done' | 'late' | 'stuck' | 'today' | 'soon' | 'ahead' | 'none';
export type MeetingShowWire = 'letters' | 'agenda' | 'open' | 'late' | 'decided' | 'people';
export type MatchKindWire = 'done' | 'moved' | 'again' | 'instead' | 'answer';
export interface AgreedItemWire {
  readonly id: string;
  readonly kind: AgreedKindWire;
  readonly text: string;
  readonly about?: string;
  readonly who: readonly string[];
  readonly by?: string;
  readonly when?: string;
  readonly stand: AgreedStandWire;
  readonly line: string;
  readonly ask?: AgreedAskWire;
  readonly done?: string;
  readonly stuck?: string;
  readonly first?: string;
  readonly times: number;
  readonly fresh: boolean;
  readonly now?: string;
}
export interface MatchWire {
  readonly at: number;
  readonly what: MatchKindWire;
  readonly item: string;
  readonly text: string;
  readonly words: string;
}
export interface SeatWire {
  readonly name: string;
  readonly you: boolean;
  readonly open: number;
  readonly done: number;
  readonly late: number;
  readonly mail: boolean;
}
export interface FoundWire {
  readonly meetingId: string;
  readonly name: string;
  readonly day: string;
  readonly id: string;
  readonly text: string;
  readonly now?: string;
}
export interface MeetingWire {
  readonly meetingId: string;
  readonly name: string;
  readonly unnamed: boolean;
  readonly day: string;
  readonly dayWords: string;
  readonly today: string;
  readonly next?: string;
  readonly nextWords?: string;
  readonly no: number;
  readonly kept: boolean;
  readonly ended: boolean;
  readonly says: string;
  readonly people: readonly SeatWire[];
  readonly team: readonly string[];
  readonly items: readonly AgreedItemWire[];
  readonly asks: readonly string[];
  readonly left: readonly { readonly line: string; readonly why: string }[];
  readonly since?: {
    readonly no: number;
    readonly words: string;
    readonly matches: readonly MatchWire[];
    readonly done: readonly string[];
    readonly still: number;
  };
  readonly maybe?: { readonly meetingId: string; readonly name: string; readonly day: string; readonly open: number };
  readonly agenda: {
    readonly questions: readonly string[];
    readonly waiting: readonly string[];
    readonly due: readonly string[];
    readonly later: readonly string[];
    readonly text: string;
  };
  readonly text: string;
  readonly undo: boolean;
  readonly handed?: string;
  readonly byModel: boolean;
  /** Written freely: more of it is read wrong. */
  readonly loose: boolean;
  readonly news: readonly {
    readonly at: string;
    readonly who: string;
    readonly item: string;
    readonly text: string;
    readonly did: string;
    readonly until?: string;
    readonly why?: string;
    readonly fresh: boolean;
  }[];
  readonly sent?: {
    readonly at: string;
    readonly jobId?: string;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
    readonly over: boolean;
    readonly people: number;
  };
}
export interface MeetingChangedWire {
  readonly meeting: MeetingWire;
  readonly said: string;
  readonly quiet: boolean;
  readonly item?: string;
  readonly who?: string;
  readonly show?: MeetingShowWire;
}
export interface MeetingLineWire {
  readonly meetingId: string;
  readonly name: string;
  readonly day: string;
  readonly next?: string;
  readonly today: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly says: string;
  readonly open: number;
  readonly late: number;
  readonly questions: number;
  readonly done: number;
  readonly first?: { readonly text: string; readonly by?: string; readonly who: readonly string[]; readonly late: boolean };
}
type O = Record<string, unknown>;
const text = <K extends string>(o: O, k: K): { readonly [P in K]?: string } => {
  const v = optStr(o[k], k);
  return (v === undefined ? {} : { [k]: v }) as { readonly [P in K]?: string };
};
const one = <T extends string>(v: unknown, all: readonly T[], or: T): T => all.find((x) => x === v) ?? or;
const KINDS: readonly AgreedKindWire[] = ['task', 'decision', 'open'];
const ASKS: readonly AgreedAskWire[] = ['maybe', 'kind', 'past', 'said', 'who', 'day'];
const STANDS: readonly AgreedStandWire[] = ['done', 'late', 'stuck', 'today', 'soon', 'ahead', 'none'];
const SHOWS: readonly MeetingShowWire[] = ['letters', 'agenda', 'open', 'late', 'decided', 'people'];
const MATCHES: readonly MatchKindWire[] = ['done', 'moved', 'again', 'instead', 'answer'];
export const meetingShowOf = (v: unknown): MeetingShowWire | undefined => SHOWS.find((x) => x === v);
const item = (v: unknown): AgreedItemWire => {
  const o = obj(v, 'item');
  return {
    id: str(o['id'], 'item.id'),
    kind: one(o['kind'], KINDS, 'task'),
    text: str(o['text'], 'item.text'),
    ...text(o, 'about'),
    who: strArr(o['who'], 'item.who'),
    ...text(o, 'by'),
    ...text(o, 'when'),
    stand: one(o['stand'], STANDS, 'none'),
    line: str(o['line'], 'item.line'),
    ...(o['ask'] !== undefined ? { ask: one(o['ask'], ASKS, 'kind') } : {}),
    ...text(o, 'done'),
    ...text(o, 'stuck'),
    ...text(o, 'first'),
    times: num(o['times'], 'item.times'),
    fresh: o['fresh'] === true,
    ...text(o, 'now'),
  };
};
export function parseFound(v: unknown): FoundWire {
  const o = obj(v, 'found');
  return {
    meetingId: str(o['meetingId'], 'found.meetingId'),
    name: str(o['name'], 'found.name'),
    day: str(o['day'], 'found.day'),
    id: str(o['id'], 'found.id'),
    text: str(o['text'], 'found.text'),
    ...text(o, 'now'),
  };
}
export function parseMeeting(v: unknown): MeetingWire {
  const o = obj(v, 'meeting');
  const since = o['since'] === undefined ? undefined : obj(o['since'], 'since');
  const maybe = o['maybe'] === undefined ? undefined : obj(o['maybe'], 'maybe');
  const a = obj(o['agenda'], 'agenda');
  const sent = o['sent'] === undefined ? undefined : obj(o['sent'], 'sent');
  return {
    meetingId: str(o['meetingId'], 'meetingId'),
    name: str(o['name'], 'name'),
    unnamed: o['unnamed'] === true,
    day: str(o['day'], 'day'),
    dayWords: str(o['dayWords'], 'dayWords'),
    today: str(o['today'], 'today'),
    ...text(o, 'next'),
    ...text(o, 'nextWords'),
    no: num(o['no'], 'no'),
    kept: o['kept'] === true,
    ended: o['ended'] === true,
    says: str(o['says'], 'says'),
    people: arr(o['people'], 'people').map((x) => {
      const p = obj(x, 'seat');
      return {
        name: str(p['name'], 'seat.name'),
        you: p['you'] === true,
        open: num(p['open'], 'seat.open'),
        done: num(p['done'], 'seat.done'),
        late: num(p['late'], 'seat.late'),
        mail: p['mail'] === true,
      };
    }),
    team: strArr(o['team'], 'team'),
    items: arr(o['items'], 'items').map(item),
    asks: strArr(o['asks'], 'asks'),
    left: arr(o['left'], 'left').map((x) => {
      const l = obj(x, 'left');
      return { line: str(l['line'], 'left.line'), why: str(l['why'], 'left.why') };
    }),
    ...(since !== undefined
      ? {
          since: {
            no: num(since['no'], 'since.no'),
            words: str(since['words'], 'since.words'),
            done: strArr(since['done'], 'since.done'),
            still: num(since['still'], 'since.still'),
            matches: arr(since['matches'], 'matches').map((x) => {
              const m = obj(x, 'match');
              return {
                at: num(m['at'], 'match.at'),
                what: one(m['what'], MATCHES, 'again'),
                item: str(m['item'], 'match.item'),
                text: str(m['text'], 'match.text'),
                words: str(m['words'], 'match.words'),
              };
            }),
          },
        }
      : {}),
    ...(maybe !== undefined
      ? {
          maybe: {
            meetingId: str(maybe['meetingId'], 'maybe.meetingId'),
            name: str(maybe['name'], 'maybe.name'),
            day: str(maybe['day'], 'maybe.day'),
            open: num(maybe['open'], 'maybe.open'),
          },
        }
      : {}),
    agenda: {
      questions: strArr(a['questions'], 'questions'),
      waiting: strArr(a['waiting'], 'waiting'),
      due: strArr(a['due'], 'due'),
      later: strArr(a['later'], 'later'),
      text: str(a['text'], 'agenda.text'),
    },
    text: str(o['text'], 'text'),
    undo: o['undo'] === true,
    ...text(o, 'handed'),
    byModel: o['byModel'] === true,
    loose: o['loose'] === true,
    news: arr(o['news'], 'news').map((x) => {
      const n = obj(x, 'news');
      return {
        at: str(n['at'], 'news.at'),
        who: str(n['who'], 'news.who'),
        item: str(n['item'], 'news.item'),
        text: str(n['text'], 'news.text'),
        did: str(n['did'], 'news.did'),
        ...text(n, 'until'),
        ...text(n, 'why'),
        fresh: n['fresh'] === true,
      };
    }),
    ...(sent !== undefined
      ? {
          sent: {
            at: str(sent['at'], 'sent.at'),
            ...text(sent, 'jobId'),
            waits: arr(sent['waits'], 'waits').map((x) => {
              const w = obj(x, 'wait');
              return { workflowId: str(w['workflowId'], 'workflowId'), runId: str(w['runId'], 'runId'), count: num(w['count'], 'count') };
            }),
            ...text(sent, 'held'),
            over: sent['over'] === true,
            people: num(sent['people'], 'sent.people'),
          },
        }
      : {}),
  };
}
export function parseMeetingChanged(v: unknown): MeetingChangedWire {
  const o = obj(v, 'body');
  const show = meetingShowOf(o['show']);
  return {
    meeting: parseMeeting(o['meeting']),
    said: optStr(o['said'], 'said') ?? '',
    quiet: o['quiet'] === true,
    ...text(o, 'item'),
    ...text(o, 'who'),
    ...(show !== undefined ? { show } : {}),
  };
}
export function parseMeetings(v: unknown): readonly MeetingLineWire[] {
  return arr(obj(v, 'body')['meetings'], 'meetings').map((x) => {
    const o = obj(x, 'line');
    const f = o['first'] === undefined ? undefined : obj(o['first'], 'first');
    return {
      meetingId: str(o['meetingId'], 'meetingId'),
      name: str(o['name'], 'name'),
      day: str(o['day'], 'day'),
      ...text(o, 'next'),
      today: str(o['today'], 'today'),
      kept: o['kept'] === true,
      ...text(o, 'handed'),
      says: str(o['says'], 'says'),
      open: num(o['open'], 'open'),
      late: num(o['late'], 'late'),
      questions: num(o['questions'], 'questions'),
      done: num(o['done'], 'done'),
      ...(f !== undefined
        ? { first: { text: str(f['text'], 'first.text'), ...text(f, 'by'), who: strArr(f['who'], 'first.who'), late: f['late'] === true } }
        : {}),
    };
  });
}
export type MeetingLetterWire = RoadLetterWire;
export const parseMeetingLetter = parseRoadLetter;
