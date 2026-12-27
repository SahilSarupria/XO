/**
 * ADR 0143 — everybody on the list walks the line, each at their own pace. This is only the bookkeeping: who comes on, who is due at which
 * stop, who has left because they need nothing more, and where each one ended. It does nothing itself; what is done is told back to it, and
 * at any moment every one who ever came on is in exactly one place.
 */
import { ends, type Plan, type Stop, type StopWhen } from './plan.js';

/** Needs nothing more; still needs it at the end of the line; got to the end where nothing says more; not on the list any more. */
export type End = 'done' | 'left' | 'through' | 'gone';
/** Why an email did not reach somebody. */
export type Missed = 'no_address' | 'came_back' | 'not_sent' | 'said_no';
export interface Walker {
  /** The row, with the day it is about where the line goes by a day of theirs. */
  readonly key: string;
  readonly row: string;
  readonly on: string;
  /** The stop it is at, of those everybody goes through. */
  readonly next: number;
  /** The same, of those for who is done. */
  readonly side: number;
  /** The day it left the stop before. */
  readonly last: string;
  readonly times?: number;
  /** It needed it at some time while it was here: only then is there something to be done with. */
  readonly needed?: true;
  /** A person said this one needs nothing more. */
  readonly off?: true;
  /** It needed nothing more when the list was last looked at. Where it is, and what is counted, goes by this. */
  readonly settled?: true;
  /** Waiting at this stop for a person to say yes. */
  readonly waits?: string;
  readonly been: readonly string[];
  readonly missed?: Missed;
  readonly end?: End;
  readonly ended?: string;
}
export interface Round {
  readonly id: string;
  readonly started: string;
  readonly walkers: readonly Walker[];
  /** Rows that were here when it began, where only those who come after are meant. */
  readonly seen?: readonly string[];
  readonly ended?: string;
}
/** A row of the list as it is now. */
export interface RowNow {
  readonly row: string;
  /** It meets the conditions the line is for. */
  readonly fits: boolean;
  /** It still needs it; always so where nothing in the list says when it does not. */
  readonly open: boolean;
  /** The stops that are for some only, and not for this one. */
  readonly not: readonly string[];
  readonly days: Readonly<Record<string, string | undefined>>;
  /** The day they asked to be reminded on: until then nobody reminds them, and then somebody does. */
  readonly later?: string;
}
export interface Now {
  readonly day: string;
  /** 0 to 23, where the business is. */
  readonly hour: number;
  /** Stops a person said it is time for, since this round began. */
  readonly said?: ReadonlySet<string>;
}
export interface Due {
  readonly stop: string;
  readonly keys: readonly string[];
}
/** Nothing that was to happen on a later day happens before this hour of it. */
export const FROM_HOUR = 8;
/** After the last stop, how long XO still looks whether somebody is done, where something happens then. */
export const LINGER_DAYS = 90;
/** How late something for a day of theirs may still be done. */
const LATE_DAYS = 14;

const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number): string => new Date(ms(day) + n * 86_400_000).toISOString().slice(0, 10);
const mainOf = (p: Plan) => p.stops.filter((s) => s.who !== 'done');
const sideOf = (p: Plan) => p.stops.filter((s) => s.who === 'done');

/** The day a stop is due for somebody, or nothing while that cannot be said; and the last day it still makes sense. */
export function dueDay(when: StopWhen, last: string, days: RowNow['days']): { readonly from: string; readonly until?: string } | undefined {
  switch (when.kind) {
    case 'then':
    case 'done':
      return { from: last };
    case 'after':
      return { from: addDays(last, when.days) };
    case 'on': {
      const w = new Date(ms(last)).getUTCDay();
      return { from: addDays(last, (when.weekday - w + 7) % 7 || 7) };
    }
    case 'of_month': {
      const t = new Date(ms(last));
      const here = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), when.day)).toISOString().slice(0, 10);
      return {
        from: here > last ? here : new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, when.day)).toISOString().slice(0, 10),
      };
    }
    // a person says when, and `said` is told by the caller
    case 'asked':
      return undefined;
    case 'date':
      return { from: when.day < last ? last : when.day };
    case 'day': {
      const d = days[when.column];
      if (d === undefined) return undefined;
      const from = addDays(d, when.days);
      return { from, until: when.days < 0 ? d : addDays(from, LATE_DAYS) };
    }
  }
}
const clockOf = (p: Plan): Extract<StopWhen, { kind: 'day' }> | undefined =>
  mainOf(p)
    .map((s) => s.when)
    .find((w): w is Extract<StopWhen, { kind: 'day' }> => w.kind === 'day');

/** Nothing of the line itself has reached them yet. */
const fresh = (w: Walker): boolean => w.next === 0 && (w.times ?? 0) === 0;
/** A letter that is sent again, the next time. */
const againAt = (s: Stop, w: Walker): { readonly from: string } | undefined =>
  (w.times ?? 0) > 0 && s.do === 'write' && s.again !== undefined ? { from: addDays(w.last, s.again.days) } : undefined;
/** Their own day for a reminder comes before the line's, once something has reached them. */
const laterFor = (s: Stop, w: Walker, row: RowNow | undefined): { readonly from: string } | undefined =>
  s.do === 'write' && s.who === 'open' && row?.later !== undefined && row.later > w.last && !fresh(w) ? { from: row.later } : undefined;

export function begin(p: Plan, id: string, rows: ReadonlyMap<string, RowNow>, now: Now): Round {
  const each = p.start.kind === 'each';
  const walkers = each ? [] : [...rows.values()].filter((r) => r.fits).map((r) => walker(r.row, r.row, now.day));
  return {
    id,
    started: now.day,
    walkers,
    ...(each && clockOf(p) === undefined ? { seen: [...rows.values()].filter((r) => r.fits).map((r) => r.row) } : {}),
  };
}
const walker = (key: string, row: string, day: string): Walker => ({ key, row, on: day, next: 0, side: 0, last: day, been: [] });

/** Who came on since. */
function join(p: Plan, r: Round, rows: ReadonlyMap<string, RowNow>, now: Now): Round {
  if (p.start.kind !== 'each') return r;
  const clock = clockOf(p);
  const here = new Set(r.walkers.map((w) => w.key));
  const add: Walker[] = [];
  if (clock === undefined) {
    const seen = new Set(r.seen ?? []);
    for (const x of rows.values()) if (x.fits && !seen.has(x.row) && !here.has(x.row)) add.push(walker(x.row, x.row, now.day));
    return add.length === 0 ? r : { ...r, walkers: [...r.walkers, ...add], seen: [...seen, ...add.map((w) => w.row)] };
  }
  for (const x of rows.values()) {
    const day = x.days[clock.column];
    if (!x.fits || day === undefined) continue;
    const key = `${x.row}|${day}`;
    if (here.has(key)) continue;
    const due = dueDay(clock, day, x.days)!;
    // what was long over when it began is not made up for
    const fair = clock.days < 0 ? day >= r.started : due.from >= r.started;
    if (fair && now.day >= due.from && now.day <= due.until!) add.push(walker(key, x.row, now.day));
  }
  return add.length === 0 ? r : { ...r, walkers: [...r.walkers, ...add] };
}

/**
 * Where everybody is now, and who is due where. With no rows (the list cannot be read) nobody moves: a file that is gone for a moment is no
 * reason to think that everybody has left.
 */
export function walk(
  p: Plan,
  round: Round,
  rows: ReadonlyMap<string, RowNow> | undefined,
  now: Now,
): { readonly round: Round; readonly due: readonly Due[] } {
  if (round.ended !== undefined || rows === undefined) return { round, due: [] };
  const r = join(p, round, rows, now);
  const main = mainOf(p);
  const side = sideOf(p);
  const due = new Map<string, string[]>();
  const put = (s: Stop, w: Walker) => due.set(s.id, [...(due.get(s.id) ?? []), w.key]);
  const ready = (s: Stop, at: { readonly from: string; readonly until?: string }, w: Walker): 'now' | 'wait' | 'late' => {
    if (at.until !== undefined && now.day > at.until) return 'late';
    if (now.day < at.from) return 'wait';
    // the same day something else was done for them is as good a time as any
    const later = s.when.kind !== 'then' && s.when.kind !== 'done' && at.from !== w.on;
    return later && now.day === at.from && now.hour < FROM_HOUR ? 'wait' : 'now';
  };
  const waitsFor = (s: Stop) => s.when.kind === 'asked' && now.said?.has(s.id) !== true;
  const atOf = (at: ReturnType<typeof dueDay>, s: Stop, w: Walker) =>
    s.when.kind === 'asked' ? 'now' : at === undefined ? 'late' : ready(s, at, w);
  const walkers = r.walkers.map((w0): Walker => {
    let w = w0;
    if (w.end !== undefined || w.waits !== undefined) return w;
    const row = rows.get(w.row);
    const stop = (end: End): Walker => ({ ...w, end, ended: now.day });
    if (row === undefined) return stop('gone');
    // nothing has reached them yet, and they are none of those it is for any more
    if (!ends(p) && !row.fits && fresh(w)) return stop('gone');
    const done = w.off === true || (ends(p) && !row.open);
    if (ends(p) && row.open && w.needed !== true) w = { ...w, needed: true };
    const { settled: _s, ...unsettled } = w;
    w = done ? { ...unsettled, settled: true } : unsettled;
    if (done && w.needed === true) {
      while (w.side < side.length) {
        const s = side[w.side]!;
        if (row.not.includes(s.id)) {
          w = { ...w, side: w.side + 1 };
          continue;
        }
        const how = waitsFor(s) ? 'wait' : atOf(dueDay(s.when, w.last, row.days), s, w);
        if (how === 'late') {
          w = { ...w, side: w.side + 1 };
          continue;
        }
        if (how === 'now') put(s, w);
        return w;
      }
    }
    while (w.next < main.length) {
      const s = main[w.next]!;
      const skip = () => {
        const { times: _t, ...x } = w;
        w = { ...x, next: w.next + 1 };
      };
      // done: no reminder, and no letter that was for those who still need it, or that is sent again
      const over = done && (s.who === 'open' || (w.times ?? 0) > 0 || (!row.fits && fresh(w)));
      if (over || row.not.includes(s.id)) {
        skip();
        continue;
      }
      const at = laterFor(s, w, row) ?? againAt(s, w) ?? dueDay(s.when, w.last, row.days);
      const how = waitsFor(s) ? 'wait' : atOf(at, s, w);
      if (how === 'late') {
        skip();
        continue;
      }
      if (how === 'now') put(s, w);
      return w;
    }
    if (done) return stop('done');
    if (!ends(p)) return stop('through');
    // something happens once they are done: XO goes on looking for a while
    return side.length > 0 && now.day < addDays(w.last, LINGER_DAYS) ? w : stop('left');
  });
  const all = walkers.every((w) => w.end !== undefined);
  return {
    round: { ...r, walkers, ...(p.start.kind !== 'each' && all ? { ended: now.day } : {}) },
    due: [...due].map(([stop, keys]) => ({ stop, keys })),
  };
}

const change = (r: Round, keys: readonly string[], f: (w: Walker) => Walker): Round => {
  const of = new Set(keys);
  return { ...r, walkers: r.walkers.map((w) => (of.has(w.key) ? f(w) : w)) };
};
/** They wait at a stop until a person has said yes or no. */
export const waitAt = (r: Round, stop: string, keys: readonly string[]): Round => change(r, keys, (w) => ({ ...w, waits: stop }));
/** A person takes somebody off the line: they called, it is settled, whatever no list shows. */
export const takeOff = (r: Round, keys: readonly string[]): Round =>
  change(r, keys, (w) => (w.end !== undefined ? w : { ...w, off: true }));
/**
 * Somebody who was done, or had every letter behind them, is asked for something once more: they come back to the last letter that goes to
 * those who still need it, on the day their row says.
 */
export function bringBack(p: Plan, r: Round, rows: readonly string[]): Round {
  const at = mainOf(p)
    .map((s) => s.do === 'write' && s.who === 'open')
    .lastIndexOf(true);
  const of = new Set(rows);
  const back = (w: Walker) => of.has(w.row) && w.waits === undefined && (w.end !== undefined || w.next > at);
  if (at < 0 || !r.walkers.some(back)) return r;
  const { ended: _e, ...open } = r;
  return {
    ...open,
    walkers: r.walkers.map((w) => {
      if (!back(w)) return w;
      const { end: _n, ended: _d, settled: _s, off: _o, times: _t, ...x } = w;
      return { ...x, next: at };
    }),
  };
}
export const freeAgain = (r: Round, keys: readonly string[]): Round =>
  change(r, keys, (w) => {
    const { waits: _w, ...x } = w;
    return x;
  });
/** A stop is behind them: what it was for was done, or could not be, and why. */
export function passed(p: Plan, r: Round, stop: string, keys: readonly string[], day: string, missed?: Missed): Round {
  const s = p.stops.find((x) => x.id === stop);
  if (s === undefined) return freeAgain(r, keys);
  return change(r, keys, (w0) => {
    const { waits: _w, times: before, ...w } = w0;
    const been = missed === undefined ? [...w.been, stop] : w.been;
    const base = { ...w, been, last: day, ...(missed !== undefined ? { missed } : {}) };
    if (s.who === 'done') return { ...base, side: w.side + 1, ...(before !== undefined ? { times: before } : {}) };
    const times = (w0.times ?? 0) + 1;
    const again = s.do === 'write' && s.again !== undefined && missed === undefined && times < s.again.most;
    return again ? { ...base, times } : { ...base, next: w.next + 1 };
  });
}
/** Those who wait for a yes and need nothing any more, or are not on the list: what was written for them is out of date. */
export function outOfDate(p: Plan, r: Round, rows: ReadonlyMap<string, RowNow>): readonly string[] {
  return r.walkers
    .filter((w) => {
      if (w.waits === undefined || w.end !== undefined) return false;
      const row = rows.get(w.row);
      if (row === undefined) return true;
      if (w.off === true) return true;
      const s = p.stops.find((x) => x.id === w.waits);
      if (fresh(w) && s?.who !== 'done' && !row.fits) return true;
      return ends(p) && (s?.who === 'done' ? row.open : s?.who === 'open' ? !row.open : (w.times ?? 0) > 0 && !row.open);
    })
    .map((w) => w.key);
}

/** The stop they are at or on their way to; none where all are behind them and XO only looks whether they are done. */
const nextFor = (p: Plan, w: Walker): Stop | undefined =>
  (w.settled === true && w.needed === true ? sideOf(p)[w.side] : undefined) ?? mainOf(p)[w.next];
/** Where somebody still on the line goes next, and the day; no day where a person has to say so, or nobody can tell yet. */
export function comingOf(p: Plan, w: Walker, row: RowNow | undefined): { readonly stop: string; readonly day?: string } | undefined {
  if (w.end !== undefined) return undefined;
  if (w.waits !== undefined) return { stop: w.waits };
  const s = nextFor(p, w);
  if (s === undefined) return undefined;
  if (s.when.kind === 'asked') return { stop: s.id };
  const at = laterFor(s, w, row) ?? againAt(s, w) ?? dueDay(s.when, w.last, row?.days ?? {});
  return at === undefined ? { stop: s.id } : { stop: s.id, day: at.from };
}

export interface Account {
  readonly all: number;
  readonly done: number;
  readonly left: number;
  readonly through: number;
  readonly gone: number;
  /** On the line still, by the stop they are at or on their way to; `end` for those with all behind them who still need it. */
  readonly at: Readonly<Record<string, number>>;
  /** Waiting for a person, among those. */
  readonly waiting: number;
  /** An email did not reach them, wherever they are now. */
  readonly missed: number;
}
/** Every one who ever came on, each in one place: the parts always add up to all of them. */
export function accountOf(p: Plan, r: Round): Account {
  const n = { done: 0, left: 0, through: 0, gone: 0 };
  const at: Record<string, number> = {};
  let waiting = 0;
  for (const w of r.walkers) {
    if (w.end !== undefined) n[w.end]++;
    else {
      const s = w.waits ?? nextFor(p, w)?.id ?? 'end';
      at[s] = (at[s] ?? 0) + 1;
      if (w.waits !== undefined) waiting++;
    }
  }
  return { all: r.walkers.length, ...n, at, waiting, missed: r.walkers.filter((w) => w.missed !== undefined).length };
}
