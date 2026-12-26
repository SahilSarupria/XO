/** ADR 0124 — XO's result next to the one people get today. */
import { arr, bool, num, obj, str } from './wire';
import { parseCalled, type CalledView } from './wire-lasting';

const list = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T[] => arr(v, p).map((x, i) => f(x, `${p}[${i}]`));
const orNull = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T | null => (v === null || v === undefined ? null : f(v, p));
const oneOf = <T extends string>(v: unknown, p: string, all: readonly T[], other: T): T => {
  const s = str(v, p);
  return (all as readonly string[]).includes(s) ? (s as T) : other;
};
export type TodayWith = 'claude' | 'chatgpt' | 'other' | 'hand';
export type RightView = 'ours' | 'theirs' | 'either';
export interface DifferenceView {
  readonly id: string;
  /** The same for all differences of one kind in one column. */
  readonly of: string;
  readonly kind: 'cell' | 'only_ours' | 'only_theirs';
  readonly row: string;
  readonly column: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
  readonly right: RightView | null;
}
export interface TimeView {
  readonly timeId: string;
  readonly at: string;
  readonly asOf: string;
  readonly by: CalledView;
  readonly app: string | null;
  readonly state: 'right' | 'wrong' | 'waiting' | 'again' | 'before';
  readonly found: {
    readonly by: string;
    readonly columns: readonly { readonly ours: string; readonly theirs: string }[];
    readonly notCompared: { readonly ours: readonly string[]; readonly theirs: readonly string[]; readonly wording: readonly string[] };
    readonly rows: { readonly ours: number; readonly theirs: number; readonly both: number };
    readonly cells: { readonly compared: number; readonly same: number; readonly rounded: number };
    readonly spelt: number;
    readonly totals: number;
  };
  readonly cannot: readonly string[];
  readonly differences: readonly DifferenceView[];
}
export interface SideView {
  readonly sideId: string;
  readonly workflowId: string;
  readonly name: string | null;
  readonly today: TodayWith;
  readonly need: number;
  readonly holds: boolean;
  readonly by: CalledView;
  readonly at: string;
  readonly inARow: number;
  readonly toSay: number;
  readonly ready: boolean;
  readonly times: number;
  readonly changed: boolean;
  readonly takenOut: number;
  readonly lastAt: string | null;
  readonly ended: {
    readonly how: 'took_over' | 'stopped';
    readonly at: string;
    readonly by: CalledView;
    readonly inARow: number;
    readonly early: boolean;
  } | null;
  readonly starts: string | null;
  readonly startsOnNew: boolean;
  readonly onlyNew: boolean;
  readonly all: readonly TimeView[];
}
export interface SidesView {
  readonly sides: readonly SideView[];
  readonly could: readonly { readonly workflowId: string; readonly name: string; readonly goal: string; readonly used: boolean }[];
}
const parseTime = (v: unknown, p: string): TimeView => {
  const o = obj(v, p);
  const f = obj(o['found'], `${p}.found`);
  const [rows, cells, not] = [obj(f['rows'], `${p}.rows`), obj(f['cells'], `${p}.cells`), obj(f['notCompared'], `${p}.notCompared`)];
  return {
    timeId: str(o['timeId'], `${p}.timeId`),
    at: str(o['at'], `${p}.at`),
    asOf: str(o['asOf'], `${p}.asOf`),
    by: parseCalled(o['by'], `${p}.by`),
    app: orNull(o['app'], `${p}.app`, str),
    state: oneOf(o['state'], `${p}.state`, ['right', 'wrong', 'waiting', 'again', 'before'], 'before'),
    found: {
      by: str(f['by'], `${p}.by`),
      columns: list(f['columns'], `${p}.columns`, (x, q) => ({
        ours: str(obj(x, q)['ours'], `${q}.ours`),
        theirs: str(obj(x, q)['theirs'], `${q}.theirs`),
      })),
      notCompared: {
        ours: list(not['ours'], `${p}.notCompared.ours`, str),
        theirs: list(not['theirs'], `${p}.notCompared.theirs`, str),
        wording: list(not['wording'], `${p}.notCompared.wording`, str),
      },
      rows: {
        ours: num(rows['ours'], `${p}.rows.ours`),
        theirs: num(rows['theirs'], `${p}.rows.theirs`),
        both: num(rows['both'], `${p}.rows.both`),
      },
      cells: {
        compared: num(cells['compared'], `${p}.cells.compared`),
        same: num(cells['same'], `${p}.cells.same`),
        rounded: num(cells['rounded'], `${p}.cells.rounded`),
      },
      spelt: num(f['spelt'], `${p}.spelt`),
      totals: num(f['totals'], `${p}.totals`),
    },
    cannot: list(o['cannot'], `${p}.cannot`, str),
    differences: list(o['differences'], `${p}.differences`, (x, q) => {
      const d = obj(x, q);
      return {
        id: str(d['id'], `${q}.id`),
        of: str(d['of'], `${q}.of`),
        kind: oneOf(d['kind'], `${q}.kind`, ['cell', 'only_ours', 'only_theirs'], 'cell'),
        row: str(d['row'], `${q}.row`),
        column: orNull(d['column'], `${q}.column`, str),
        ours: orNull(d['ours'], `${q}.ours`, str),
        theirs: orNull(d['theirs'], `${q}.theirs`, str),
        right: orNull(d['right'], `${q}.right`, (y, r) => oneOf(y, r, ['ours', 'theirs', 'either'], 'either')),
      };
    }),
  };
};
const parseSideAt = (v: unknown, p: string): SideView => {
  const o = obj(v, p);
  return {
    sideId: str(o['sideId'], `${p}.sideId`),
    workflowId: str(o['workflowId'], `${p}.workflowId`),
    name: orNull(o['name'], `${p}.name`, str),
    today: oneOf(o['today'], `${p}.today`, ['claude', 'chatgpt', 'other', 'hand'], 'other'),
    need: num(o['need'], `${p}.need`),
    holds: bool(o['holds'], `${p}.holds`),
    by: parseCalled(o['by'], `${p}.by`),
    at: str(o['at'], `${p}.at`),
    inARow: num(o['inARow'], `${p}.inARow`),
    toSay: num(o['toSay'], `${p}.toSay`),
    ready: bool(o['ready'], `${p}.ready`),
    times: num(o['times'], `${p}.times`),
    changed: bool(o['changed'], `${p}.changed`),
    takenOut: num(o['takenOut'], `${p}.takenOut`),
    lastAt: orNull(o['lastAt'], `${p}.lastAt`, str),
    ended: orNull(o['ended'], `${p}.ended`, (x, q) => {
      const e = obj(x, q);
      return {
        how: oneOf(e['how'], `${q}.how`, ['took_over', 'stopped'], 'stopped'),
        at: str(e['at'], `${q}.at`),
        by: parseCalled(e['by'], `${q}.by`),
        inARow: num(e['inARow'], `${q}.inARow`),
        early: bool(e['early'], `${q}.early`),
      };
    }),
    starts: orNull(o['starts'], `${p}.starts`, str),
    startsOnNew: bool(o['startsOnNew'], `${p}.startsOnNew`),
    onlyNew: bool(o['onlyNew'], `${p}.onlyNew`),
    all: o['all'] === undefined ? [] : list(o['all'], `${p}.all`, parseTime),
  };
};
export const parseSide = (v: unknown): SideView => parseSideAt(v, 'body');
export function parseSides(v: unknown): SidesView {
  const o = obj(v, 'body');
  return {
    sides: list(o['sides'], 'sides', parseSideAt),
    could: list(o['could'], 'could', (x, p) => ({
      workflowId: str(obj(x, p)['workflowId'], `${p}.workflowId`),
      name: str(obj(x, p)['name'], `${p}.name`),
      goal: str(obj(x, p)['goal'], `${p}.goal`),
      used: bool(obj(x, p)['used'], `${p}.used`),
    })),
  };
}
