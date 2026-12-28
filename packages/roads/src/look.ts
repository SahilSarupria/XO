/**
 * ADR 0152 — where every step stands: when it can begin, when it is done, how long it may still slip before the day does, and the one string of
 * steps the day hangs on. Worked out anew from what is known today; nothing is guessed about how things will go.
 */
import { Calendar, type Road, type Step } from './model.js';

export interface StepNow {
  readonly from: string;
  readonly to: string;
  readonly days: number;
  /** The last day it can be done without the day slipping. */
  readonly latest: string;
  /** Working days it may slip; below nothing, that many are missing. */
  readonly spare: number;
  /** On the string the day hangs on. */
  readonly tight: boolean;
  /** It should be done by now, and nobody has said that it is. */
  readonly due: boolean;
  /** Working days later than when the plan was taken; below nothing, earlier. */
  readonly moved: number;
}
export interface RoadNow {
  readonly steps: ReadonlyMap<string, StepNow>;
  /** When the last of it is done. */
  readonly finish: string;
  /** When it has to be. */
  readonly limit: string;
  /** Working days the day has to spare: as much as the step that has least. Below nothing, that many are missing. */
  readonly spare: number;
  /** Only what is for the day itself is still to do. */
  readonly ready?: true;
  /** The steps one behind the other that decide the finish, first to last. */
  readonly string: readonly string[];
  /** Steps that wait for each other in a ring; their waiting is left out. */
  readonly ring: readonly string[];
}
export const lengthOf = (s: Step, c: Calendar): number =>
  s.event === true && s.from === undefined && s.to === undefined
    ? 0
    : s.loose !== true && s.from !== undefined && s.to !== undefined && s.to >= s.from
      ? Math.max(1, c.between(c.before(s.from), s.to))
      : Math.max(1, s.days ?? 1);

/** The steps in an order in which each comes behind what it waits for; those in a ring are named. */
export function inOrder(steps: readonly Step[]): { readonly order: readonly Step[]; readonly ring: readonly string[] } {
  const here = new Map(steps.filter((s) => s.off !== true).map((s) => [s.id, s]));
  const left = new Map([...here.values()].map((s) => [s.id, s.after.filter((l) => here.has(l.on) && l.on !== s.id).length]));
  const next = new Map<string, string[]>();
  for (const s of here.values())
    for (const l of s.after) if (here.has(l.on) && l.on !== s.id) next.set(l.on, [...(next.get(l.on) ?? []), s.id]);
  const order: Step[] = [];
  const free = [...here.values()].filter((s) => left.get(s.id) === 0);
  for (let i = 0; i < free.length; i++) {
    const s = free[i]!;
    order.push(s);
    for (const n of next.get(s.id) ?? []) {
      left.set(n, left.get(n)! - 1);
      if (left.get(n) === 0) free.push(here.get(n)!);
    }
  }
  const ring = [...here.keys()].filter((id) => !order.some((s) => s.id === id));
  return { order: [...order, ...ring.map((id) => here.get(id)!)], ring };
}
const later = (...d: (string | undefined)[]): string => d.reduce<string>((a, b) => (b !== undefined && b > a ? b : a), '');
const sooner = (a: string | undefined, b: string): string => (a === undefined || b < a ? b : a);

export function lookAt(r: Road, today: string): RoadNow {
  const c = new Calendar(r);
  const { order, ring } = inOrder(r.steps);
  const loop = new Set(ring);
  const at = new Map<string, { from: string; to: string; days: number; by: string | undefined; due: boolean }>();
  const first = c.next(r.start);
  for (const s of order) {
    const days = lengthOf(s, c);
    const waits = s.after.filter((l) => at.has(l.on) && !(loop.has(s.id) && loop.has(l.on)));
    const last = waits.reduce<string | undefined>((a, l) => (a === undefined || at.get(l.on)!.to > at.get(a)!.to ? l.on : a), undefined);
    const ready = last === undefined ? first : at.get(last)!.to;
    if (s.done !== undefined) {
      const from = s.begun ?? sooner(s.done, c.begin(s.done, days || 1));
      at.set(s.id, { from: from > s.done ? s.done : from, to: s.done, days, by: undefined, due: false });
      continue;
    }
    if (days === 0) {
      const d = s.hard === true && s.from !== undefined ? s.from : last === undefined ? first : ready;
      at.set(s.id, { from: d, to: d, days, by: last, due: d < today });
      continue;
    }
    // a day somebody gave holds it back; with only its last day said, it begins as late as that allows
    const own = s.from ?? (s.to !== undefined ? c.begin(s.to, days) : undefined);
    const free = last === undefined ? first : later(first, c.after(ready));
    let from = s.hard === true && own !== undefined ? own : later(own === undefined ? undefined : own, free);
    let by = s.hard === true ? undefined : from === free ? last : undefined;
    if (s.begun !== undefined) [from, by] = [s.begun, undefined];
    // a day that was given is kept even where nobody works on it
    if (from !== own && s.begun === undefined) from = c.next(from);
    let to = days === 1 ? from : c.end(from, days);
    if (s.hard === true && s.to !== undefined && s.to >= from) to = s.to;
    // done somewhere in its stretch: by the end of it, unless it begins too late for that
    if (s.loose === true && s.to !== undefined && s.to > to && s.begun === undefined) to = s.to;
    if (s.until !== undefined) to = s.until;
    const due = to < today;
    // not done by now: it is done today at the earliest
    if (due) to = c.next(today);
    at.set(s.id, { from: from > to ? to : from, to, days, by, due });
  }
  const own = (s: Step) => s.to ?? s.from;
  const end = order.reduce<Step | undefined>((a, s) => (a === undefined || at.get(s.id)!.to > at.get(a.id)!.to ? s : a), undefined);
  const last = end === undefined ? first : at.get(end.id)!.to;
  const limit = r.day === undefined ? last : r.before === true ? c.before(r.day) : r.day;
  /** Said for the day itself, or for after it, it has its own: "take everything down on Sunday". */
  const mustBy = (s: Step): string => (r.day !== undefined && own(s) !== undefined && own(s)! > limit ? own(s)! : limit);
  // backwards from the day: the last day each can be done
  const latest = new Map<string, string>();
  for (const s of [...order].reverse()) {
    let l = mustBy(s);
    for (const n of order) {
      if (n.done !== undefined || !n.after.some((x) => x.on === s.id) || (loop.has(s.id) && loop.has(n.id)) || !latest.has(n.id)) continue;
      const d = at.get(n.id)!.days;
      const start = n.hard === true ? at.get(n.id)!.from : d === 0 ? latest.get(n.id)! : c.begin(latest.get(n.id)!, d);
      l = sooner(l, d === 0 && n.hard !== true ? start : c.before(start));
    }
    latest.set(s.id, l);
  }
  const spareOf = (s: Step) => c.between(at.get(s.id)!.to, latest.get(s.id)!);
  // the one that has the least to spare, and of those the last, holds the day
  const open = order.filter((s) => s.done === undefined);
  // what is for the day itself, the day before it or for after it holds nothing up, unless it slips
  const eve = (s: Step): boolean =>
    r.day !== undefined && s.from !== undefined && s.from === s.to && s.until === undefined && s.from <= r.day && c.after(s.from) >= r.day;
  const free = (open.length > 0 ? open : order).filter((s) => (mustBy(s) === limit && s.hard !== true && !eve(s)) || spareOf(s) < 0);
  const ready = r.day !== undefined && open.length > 0 && open.length < order.length && free.length === 0;
  const count = free.length > 0 ? free : open.length > 0 ? open : order;
  const least = Math.min(...count.map(spareOf), order.length === 0 ? 0 : Infinity);
  const holds = count
    .filter((s) => spareOf(s) === least)
    .reduce<Step | undefined>((a, s) => (a === undefined || at.get(s.id)!.to >= at.get(a.id)!.to ? s : a), undefined);
  const string: string[] = [];
  for (let id = holds?.id; id !== undefined && !string.includes(id); id = at.get(id)!.by) string.unshift(id);
  const steps = new Map(
    order.map((s): [string, StepNow] => {
      const x = at.get(s.id)!;
      return [
        s.id,
        {
          from: x.from,
          to: x.to,
          // said to go on until a day, it takes as long as that
          days: s.until !== undefined && s.done === undefined ? Math.max(1, c.between(c.before(x.from), x.to)) : x.days,
          latest: latest.get(s.id)!,
          spare: spareOf(s),
          tight: string.includes(s.id),
          due: x.due,
          moved: s.was === undefined ? 0 : c.between(s.was.to, x.to),
        },
      ];
    }),
  );
  // nothing is left that could hold the day: there is all the time until then
  return {
    steps,
    finish: last,
    limit,
    spare: ready ? Math.max(0, c.between(today, limit)) : least,
    ...(ready ? { ready } : {}),
    string,
    ring,
  };
}
