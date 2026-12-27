import { WireParseError, arr, bool, num, obj, optStr, str, strArr } from './wire';
import { parseView, type ViewWire } from './wire-pictures';

/**
 * ADR 0133 to 0135 — what a person wants in parts they can change, the ways to it, what they asked to be told, and what XO finished.
 * Studio shows it and sends it back; which rows and how many is the platform's to say.
 */
export type ActWire = 'reach' | 'list' | 'watch' | 'aim' | 'hand' | 'write';
export interface CondWire {
  readonly column: string;
  readonly test: string;
  readonly value?: string | number;
  /** Any of these: "broken or worn". */
  readonly or?: readonly string[];
  readonly days?: number;
  readonly than?: string;
}
export interface ScheduleWire {
  readonly every: 'hour' | 'day' | 'week' | 'month';
  readonly at?: string;
  readonly weekday?: number;
  readonly day?: number;
  /** Monday to Friday. */
  readonly working?: true;
  readonly timezone: string;
}
export type WhenWire = { readonly kind: 'now' | 'new' } | { readonly kind: 'every'; readonly schedule: ScheduleWire };
export interface WantWire {
  readonly about: string;
  readonly where: readonly CondWire[];
  readonly act: ActWire;
  readonly when: WhenWire;
  readonly say?: string;
  readonly direction?: 'down' | 'up';
  readonly top?: { readonly column: string; readonly n: number; readonly least?: true; readonly day?: true };
}
export interface WayWire {
  readonly id: string;
  readonly act: ActWire;
  readonly destination?: string;
  readonly where?: readonly CondWire[];
  readonly title: string;
  readonly does: string;
  readonly strip: readonly { readonly icon: string; readonly label: string }[];
  readonly reaches: number;
  /** The row the first email is about. */
  readonly first?: { readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly left: readonly { readonly count: number; readonly why: string }[];
  readonly yours: number;
  readonly byHand?: number;
  readonly needs: readonly { readonly what: string; readonly where: string }[];
  readonly because: readonly string[];
  readonly best: boolean;
}
export interface ColumnWire {
  readonly header: string;
  readonly kind: 'words' | 'number' | 'day' | 'text' | 'address';
  readonly values: readonly string[];
}
export interface NamedWire {
  readonly id: string;
  readonly name: string;
}
export interface WaysWire {
  readonly asked: string;
  readonly want?: WantWire;
  readonly list?: NamedWire;
  readonly lists: readonly NamedWire[];
  readonly columns: readonly ColumnWire[];
  readonly words: { readonly where: readonly string[]; readonly when: string; readonly top?: string };
  readonly rows?: {
    readonly of: number;
    readonly count: number;
    readonly headers: readonly string[];
    readonly sample: readonly (readonly string[])[];
  };
  readonly ways: readonly WayWire[];
  readonly message?: { readonly subject: string; readonly body: string };
  readonly unused: readonly string[];
  readonly lost: boolean;
  readonly gap?: string;
  readonly noAddress?: string;
  readonly channel?: 'text' | 'call';
  readonly byModel: boolean;
}
const ACTS: readonly string[] = ['reach', 'list', 'watch', 'aim', 'hand', 'write'];
const act = (v: unknown, p: string): ActWire => {
  const s = str(v, p);
  if (!ACTS.includes(s)) throw new WireParseError(p, ACTS.join(', '));
  return s as ActWire;
};
const named = (v: unknown, p: string): NamedWire => {
  const o = obj(v, p);
  return { id: str(o['id'], `${p}.id`), name: str(o['name'], `${p}.name`) };
};
const cond = (v: unknown, p: string): CondWire => {
  const o = obj(v, p);
  const value = o['value'];
  return {
    column: str(o['column'], `${p}.column`),
    test: str(o['test'], `${p}.test`),
    ...(typeof value === 'string' || typeof value === 'number' ? { value } : {}),
    ...(o['or'] !== undefined ? { or: strArr(o['or'], `${p}.or`) } : {}),
    ...(o['days'] !== undefined ? { days: num(o['days'], `${p}.days`) } : {}),
    ...(o['than'] !== undefined ? { than: str(o['than'], `${p}.than`) } : {}),
  };
};
export function parseSchedule(v: unknown, p = 'schedule'): ScheduleWire {
  const o = obj(v, p);
  const every = str(o['every'], `${p}.every`);
  if (every !== 'hour' && every !== 'day' && every !== 'week' && every !== 'month') throw new WireParseError(p, 'hour, day, week or month');
  return {
    every,
    timezone: str(o['timezone'], `${p}.timezone`),
    ...(o['at'] !== undefined ? { at: str(o['at'], `${p}.at`) } : {}),
    ...(o['weekday'] !== undefined ? { weekday: num(o['weekday'], `${p}.weekday`) } : {}),
    ...(o['day'] !== undefined ? { day: num(o['day'], `${p}.day`) } : {}),
    ...(o['working'] === true ? { working: true as const } : {}),
  };
}
export function parseWant(v: unknown, p = 'want'): WantWire {
  const o = obj(v, p);
  const w = obj(o['when'], `${p}.when`);
  const kind = str(w['kind'], `${p}.when.kind`);
  if (kind !== 'now' && kind !== 'new' && kind !== 'every') throw new WireParseError(`${p}.when.kind`, 'now, new or every');
  const top = o['top'] === undefined ? undefined : obj(o['top'], `${p}.top`);
  return {
    about: str(o['about'], `${p}.about`),
    where: arr(o['where'], `${p}.where`).map((c, i) => cond(c, `${p}.where[${i}]`)),
    act: act(o['act'], `${p}.act`),
    when: kind === 'every' ? { kind, schedule: parseSchedule(w['schedule'], `${p}.when.schedule`) } : { kind },
    ...(o['say'] !== undefined ? { say: str(o['say'], `${p}.say`) } : {}),
    ...(o['direction'] === 'down' || o['direction'] === 'up' ? { direction: o['direction'] } : {}),
    ...(top !== undefined
      ? {
          top: {
            column: str(top['column'], 'top.column'),
            n: num(top['n'], 'top.n'),
            ...(top['least'] === true ? { least: true as const } : {}),
            ...(top['day'] === true ? { day: true as const } : {}),
          },
        }
      : {}),
  };
}
function parseWay(v: unknown, p: string): WayWire {
  const o = obj(v, p);
  const first = o['first'] === undefined ? undefined : obj(o['first'], `${p}.first`);
  return {
    id: str(o['id'], `${p}.id`),
    act: act(o['act'], `${p}.act`),
    ...(o['destination'] !== undefined ? { destination: str(o['destination'], `${p}.destination`) } : {}),
    ...(o['where'] !== undefined ? { where: arr(o['where'], `${p}.where`).map((c) => cond(c, `${p}.where`)) } : {}),
    title: str(o['title'], `${p}.title`),
    does: str(o['does'], `${p}.does`),
    strip: arr(o['strip'], `${p}.strip`).map((s) => {
      const x = obj(s, `${p}.strip`);
      return { icon: str(x['icon'], 'icon'), label: str(x['label'], 'label') };
    }),
    reaches: num(o['reaches'], `${p}.reaches`),
    ...(first !== undefined
      ? { first: { headers: strArr(first['headers'], 'first.headers'), row: strArr(first['row'], 'first.row') } }
      : {}),
    left: arr(o['left'], `${p}.left`).map((l) => {
      const x = obj(l, `${p}.left`);
      return { count: num(x['count'], 'count'), why: str(x['why'], 'why') };
    }),
    yours: num(o['yours'], `${p}.yours`),
    ...(o['byHand'] !== undefined ? { byHand: num(o['byHand'], `${p}.byHand`) } : {}),
    needs: arr(o['needs'], `${p}.needs`).map((n) => {
      const x = obj(n, `${p}.needs`);
      return { what: str(x['what'], 'what'), where: str(x['where'], 'where') };
    }),
    because: strArr(o['because'], `${p}.because`),
    best: o['best'] === true,
  };
}
export function parseWays(v: unknown, p = 'ways'): WaysWire {
  const o = obj(v, p);
  const words = obj(o['words'], `${p}.words`);
  const rows = o['rows'] === undefined ? undefined : obj(o['rows'], `${p}.rows`);
  const message = o['message'] === undefined ? undefined : obj(o['message'], `${p}.message`);
  const channel = optStr(o['channel'], `${p}.channel`);
  return {
    asked: str(o['asked'], `${p}.asked`),
    ...(o['want'] !== undefined ? { want: parseWant(o['want'], `${p}.want`) } : {}),
    ...(o['list'] !== undefined ? { list: named(o['list'], `${p}.list`) } : {}),
    lists: arr(o['lists'], `${p}.lists`).map((l) => named(l, `${p}.lists`)),
    columns: arr(o['columns'], `${p}.columns`).map((c) => {
      const x = obj(c, `${p}.columns`);
      const kind = str(x['kind'], 'kind');
      return {
        header: str(x['header'], 'header'),
        kind: kind === 'words' || kind === 'number' || kind === 'day' || kind === 'address' ? kind : 'text',
        values: x['values'] === undefined ? [] : strArr(x['values'], 'values'),
      };
    }),
    words: {
      where: strArr(words['where'], `${p}.words.where`),
      when: str(words['when'], `${p}.words.when`),
      ...(words['top'] !== undefined ? { top: str(words['top'], `${p}.words.top`) } : {}),
    },
    ...(rows !== undefined
      ? {
          rows: {
            of: num(rows['of'], 'rows.of'),
            count: num(rows['count'], 'rows.count'),
            headers: strArr(rows['headers'], 'rows.headers'),
            sample: arr(rows['sample'], 'rows.sample').map((r) => strArr(r, 'rows.sample')),
          },
        }
      : {}),
    ways: arr(o['ways'], `${p}.ways`).map((w, i) => parseWay(w, `${p}.ways[${i}]`)),
    ...(message !== undefined ? { message: { subject: str(message['subject'], 'subject'), body: str(message['body'], 'body') } } : {}),
    unused: strArr(o['unused'], `${p}.unused`),
    lost: o['lost'] === true,
    ...(o['gap'] !== undefined ? { gap: str(o['gap'], `${p}.gap`) } : {}),
    ...(o['noAddress'] !== undefined ? { noAddress: str(o['noAddress'], `${p}.noAddress`) } : {}),
    ...(channel === 'text' || channel === 'call' ? { channel } : {}),
    byModel: o['byModel'] === true,
  };
}
export const parseWaysReply = (b: unknown): WaysWire | null => {
  const w = obj(b, 'body')['ways'];
  return w === null || w === undefined ? null : parseWays(w);
};
export interface WantedRows {
  readonly headers: readonly string[];
  readonly count: number;
  readonly rows: readonly (readonly string[])[];
}
export function parseWantedRows(b: unknown): WantedRows {
  const o = obj(b, 'body');
  return {
    headers: strArr(o['headers'], 'headers'),
    count: num(o['count'], 'count'),
    rows: arr(o['rows'], 'rows').map((r) => strArr(r, 'rows')),
  };
}

/** When a person asked to be told, on the picture it is about. */
export type TellWire =
  | { readonly kind: 'figure'; readonly than: 'over' | 'under'; readonly n: number }
  | { readonly kind: 'regular'; readonly schedule: ScheduleWire; readonly words: string };
export function parseTell(v: unknown, p = 'tell'): TellWire {
  const o = obj(v, p);
  if (o['kind'] === 'figure') return { kind: 'figure', than: o['than'] === 'over' ? 'over' : 'under', n: num(o['n'], `${p}.n`) };
  if (o['kind'] === 'regular')
    return { kind: 'regular', schedule: parseSchedule(o['schedule'], `${p}.schedule`), words: str(o['words'], `${p}.words`) };
  throw new WireParseError(`${p}.kind`, 'figure or regular');
}
export type WatchOnWire =
  | { readonly kind: 'rows'; readonly want: WantWire }
  | { readonly kind: 'figure'; readonly view: ViewWire; readonly than: 'over' | 'under'; readonly n: number }
  | { readonly kind: 'regular'; readonly view: ViewWire; readonly schedule: ScheduleWire }
  | { readonly kind: 'page'; readonly ask: string; readonly schedule: ScheduleWire };
export interface ToldWire {
  readonly at: string;
  readonly line: string;
  readonly count: number;
  readonly blind: boolean;
  readonly seen: boolean;
  /** The page that was written then. */
  readonly draftId?: string;
}
export interface WatchWire {
  readonly watchId: string;
  readonly name: string;
  readonly kind: 'rows' | 'figure' | 'regular' | 'page';
  readonly ask?: string;
  readonly want?: WantWire;
  readonly view?: ViewWire;
  readonly since: string;
  readonly mail: boolean;
  readonly now: string | null;
  readonly looked: string | null;
  readonly blind: string | null;
  readonly told: readonly ToldWire[];
}
const orNull = (v: unknown, p: string): string | null => (v === null || v === undefined ? null : str(v, p));
export function parseWatch(v: unknown, p = 'watch'): WatchWire {
  const o = obj(v, p);
  const kind = str(o['kind'], `${p}.kind`);
  if (kind !== 'rows' && kind !== 'figure' && kind !== 'regular' && kind !== 'page')
    throw new WireParseError(`${p}.kind`, 'rows, figure, regular or page');
  return {
    watchId: str(o['watchId'], `${p}.watchId`),
    name: str(o['name'], `${p}.name`),
    kind,
    ...(o['ask'] !== undefined ? { ask: str(o['ask'], `${p}.ask`) } : {}),
    ...(o['want'] !== undefined ? { want: parseWant(o['want'], `${p}.want`) } : {}),
    ...(o['view'] !== undefined ? { view: parseView(o['view'], `${p}.view`) } : {}),
    since: str(o['since'], `${p}.since`),
    mail: bool(o['mail'], `${p}.mail`),
    now: orNull(o['now'], `${p}.now`),
    looked: orNull(o['looked'], `${p}.looked`),
    blind: orNull(o['blind'], `${p}.blind`),
    told: arr(o['told'], `${p}.told`).map((t) => {
      const x = obj(t, `${p}.told`);
      return {
        at: str(x['at'], 'at'),
        line: str(x['line'], 'line'),
        count: num(x['count'], 'count'),
        blind: x['blind'] === true,
        seen: x['seen'] === true,
        ...(x['draftId'] !== undefined ? { draftId: str(x['draftId'], 'draftId') } : {}),
      };
    }),
  };
}
export const parseWatches = (b: unknown): WatchWire[] =>
  arr(obj(b, 'body')['watches'], 'watches').map((w, i) => parseWatch(w, `watches[${i}]`));

export interface DoneWire {
  readonly month: string;
  readonly total: number;
  readonly by: readonly { readonly kind: string; readonly count: number }[];
  readonly days: readonly { readonly day: string; readonly count: number }[];
  readonly from: readonly { readonly name: string; readonly count: number; readonly workflowId?: string }[];
  readonly minutes: number;
}
export function parseDone(v: unknown, p = 'done'): DoneWire {
  const o = obj(v, p);
  return {
    month: str(o['month'], `${p}.month`),
    total: num(o['total'], `${p}.total`),
    by: arr(o['by'], `${p}.by`).map((b) => {
      const x = obj(b, `${p}.by`);
      return { kind: str(x['kind'], 'kind'), count: num(x['count'], 'count') };
    }),
    days: arr(o['days'], `${p}.days`).map((d) => {
      const x = obj(d, `${p}.days`);
      return { day: str(x['day'], 'day'), count: num(x['count'], 'count') };
    }),
    from: arr(o['from'], `${p}.from`).map((f) => {
      const x = obj(f, `${p}.from`);
      return {
        name: str(x['name'], 'name'),
        count: num(x['count'], 'count'),
        ...(x['workflowId'] !== undefined ? { workflowId: str(x['workflowId'], 'workflowId') } : {}),
      };
    }),
    minutes: num(o['minutes'], `${p}.minutes`),
  };
}

/** The person's own time zone, for "every Monday at nine". */
export function myTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
