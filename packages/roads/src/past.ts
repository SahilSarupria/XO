/**
 * ADR 0155 — how long things have taken here. Counted from the day a step could begin to the day it was done, in plans that were really gone
 * through. It says what happened, and is no word on what will.
 */
import { Calendar, type Road, type Step } from './model.js';
import { rootsOf } from './change.js';

export interface Took {
  readonly title: string;
  readonly planned?: number;
  readonly took: number;
  readonly road: string;
  readonly done: string;
}
export function tookIn(r: Road): readonly Took[] {
  const c = new Calendar(r);
  const by = new Map(r.steps.map((s) => [s.id, s]));
  return r.steps.flatMap((s): Took[] => {
    if (s.done === undefined || s.off === true || s.event === true || s.hard === true) return [];
    const ready = s.after.reduce<string | undefined>((a, l) => {
      const d = by.get(l.on)?.done;
      return d !== undefined && (a === undefined || c.after(d) > a) ? c.after(d) : a;
    }, undefined);
    const plan = s.was?.from ?? s.from;
    const from = s.begun ?? (ready !== undefined && (plan === undefined || ready > plan) ? ready : plan);
    // without a beginning there is no telling how long it took
    if (from === undefined || from > s.done) return [];
    const planned = s.was !== undefined && s.loose !== true ? Math.max(1, c.between(c.before(s.was.from), s.was.to)) : s.days;
    return [
      {
        title: s.title,
        ...(planned !== undefined ? { planned } : {}),
        took: Math.max(1, c.between(c.before(from), s.done)),
        road: r.name,
        done: s.done,
      },
    ];
  });
}
export interface Before {
  /** What it took: the middle one, where it was done several times. */
  readonly days: number;
  readonly times: number;
  readonly road: string;
}
/** What the same step took before; nothing where none is plainly the same. */
export function before(s: Pick<Step, 'title'>, all: readonly Took[]): Before | undefined {
  const mine = [...new Set(rootsOf(s.title))];
  if (mine.length === 0) return undefined;
  const like = all.filter((t) => {
    const its = [...new Set(rootsOf(t.title))];
    const n = mine.filter((x) => its.includes(x)).length;
    return n > 0 && n >= Math.ceil(0.6 * Math.max(mine.length, its.length)) && (n > 1 || mine.length === 1 || its.length === 1);
  });
  if (like.length === 0) return undefined;
  const days = like.map((t) => t.took).sort((a, b) => a - b);
  const last = [...like].sort((a, b) => b.done.localeCompare(a.done))[0]!;
  return { days: days[Math.floor((days.length - 1) / 2)]!, times: like.length, road: last.road };
}
/** How the time things took stands to the time they were planned for, once there are a few of them. */
export function factor(all: readonly Took[]): { readonly times: number; readonly steps: number } | undefined {
  const known = all.filter((t) => t.planned !== undefined);
  if (known.length < 5) return undefined;
  const [took, planned] = known.reduce(([a, b], t) => [a + t.took, b + t.planned!], [0, 0]);
  return { times: Math.round((took! / planned!) * 10) / 10, steps: known.length };
}
