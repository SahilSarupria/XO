/**
 * ADR 0148 — who could take a place, and for everybody else what stands in the way. Where exactly one thing does, that one thing is a way out
 * a person can choose. Nothing is guessed: somebody is put there on paper, and the plan is checked again.
 */
import { checkPlan, type Fault } from './check.js';
import type { Placed, Problem } from './model.js';

export interface Could {
  readonly unit: string;
  /** How many places they have now. */
  readonly has: number;
  /** What would be broken by it: the ids of rules, or `free`, `twice`, `own`. Nothing: they can. */
  readonly stops: readonly string[];
  /** Wishes that would no longer be met. */
  readonly less: number;
  /** The places in the way, where it is another place of theirs. */
  readonly other: readonly string[];
}
const key = (f: Fault): string => `${f.rule}|${[...f.units].sort().join(',')}|${[...f.places].sort().join(',')}`;

/** Everybody not in the place already, those who can first, then those with the fewest places. */
export function couldTake(p: Problem, placed: Placed, place: string, leaving: readonly string[] = []): readonly Could[] {
  const without: Placed = { ...placed, [place]: (placed[place] ?? []).filter((u) => !leaving.includes(u)) };
  const roomy: Problem = {
    ...p,
    places: p.places.map((x) => (x.id === place ? { ...x, max: Math.max(x.max, without[place]!.length + 1) } : x)),
  };
  const before = new Set(checkPlan(roomy, without).faults.map(key));
  const count = (u: string) => Object.values(without).filter((h) => h.includes(u)).length;
  return p.units
    .filter((u) => !without[place]!.includes(u.id) && !leaving.includes(u.id))
    .map((u): Could => {
      const after = checkPlan(roomy, { ...without, [place]: [...without[place]!, u.id] }).faults.filter((f) => !before.has(key(f)));
      const hard = after.filter((f) => f.must);
      return {
        unit: u.id,
        has: count(u.id),
        stops: [...new Set(hard.map((f) => f.rule))],
        less: after.length - hard.length,
        other: [...new Set(hard.flatMap((f) => f.places))].filter((x) => x !== place),
      };
    })
    .sort((a, b) => a.stops.length - b.stops.length || a.less - b.less || a.has - b.has);
}

export interface Change {
  readonly place: string;
  readonly out: readonly string[];
  readonly in: readonly string[];
}
/** What is different between two plans, place by place. */
export function changesOf(before: Placed, after: Placed): readonly Change[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((place) => {
    const [a, b] = [before[place] ?? [], after[place] ?? []];
    const out = a.filter((u) => !b.includes(u));
    const into = b.filter((u) => !a.includes(u));
    return out.length + into.length > 0 ? [{ place, out, in: into }] : [];
  });
}
