/**
 * ADR 0148 — a plan held against its rules, one after the other, by plain counting. It shares nothing with the way the plan was found, so that
 * a mistake there is seen here; and it is what is shown when a person moves somebody by hand.
 */
import {
  ALL,
  dayNo,
  follows,
  isFree,
  isPicked,
  isSpot,
  minutesBetween,
  MUST,
  overlaps,
  setsOf,
  weekOf,
  type Place,
  type Placed,
  type Problem,
  type Rule,
  type Unit,
} from './model.js';

export interface Fault {
  /** The rule it is about; `free` where they cannot, `twice` for two places at once, `full` where there is no room. */
  readonly rule: string;
  readonly units: readonly string[];
  readonly places: readonly string[];
  /** It must hold. The others are wishes. */
  readonly must: boolean;
}
export interface Checked {
  readonly faults: readonly Fault[];
  /** Places with fewer than they need, and how many are missing. */
  readonly gaps: readonly { readonly place: string; readonly missing: number }[];
  /** Units that should be somewhere and are nowhere. */
  readonly left: readonly string[];
}

export function checkPlan(p: Problem, placed: Placed): Checked {
  const faults: Fault[] = [];
  const byId = new Map(p.units.map((u) => [u.id, u]));
  const placeOf = new Map(p.places.map((x) => [x.id, x]));
  const mine = new Map<string, Place[]>(p.units.map((u) => [u.id, []]));
  const fault = (rule: string, units: readonly string[], places: readonly string[], must: boolean) =>
    faults.push({ rule, units, places, must });
  for (const x of p.places) {
    const here = placed[x.id] ?? [];
    if (here.length > x.max) fault('full', here, [x.id], true);
    if (new Set(here).size !== here.length) fault('twice', here, [x.id], true);
    for (const id of here) {
      const u = byId.get(id);
      if (u === undefined) continue;
      mine.get(id)!.push(x);
      if (!isFree(u.free, x)) fault('free', [id], [x.id], true);
    }
  }
  const rules = p.rules.filter((r) => r.off !== true);
  for (const u of p.units) {
    const at = mine.get(u.id)!;
    if (p.each === 'once' && at.length > 1)
      fault(
        'twice',
        [u.id],
        at.map((x) => x.id),
        true,
      );
    if (u.most !== undefined && at.length > u.most)
      fault(
        'own',
        [u.id],
        at.map((x) => x.id),
        true,
      );
    for (let i = 0; i < at.length; i++)
      for (let j = i + 1; j < at.length; j++) {
        const [a, b] = [at[i]!, at[j]!];
        if ((p.oneADay && a.day !== undefined && a.day === b.day) || overlaps(a, b)) fault('twice', [u.id], [a.id, b.id], true);
      }
  }
  for (const r of rules) ruled(p, r, placed, mine, fault);
  return {
    faults,
    gaps: p.places.flatMap((x) => {
      const missing = x.min - (placed[x.id]?.length ?? 0);
      return missing > 0 && placeOf.has(x.id) ? [{ place: x.id, missing }] : [];
    }),
    left: p.each === 'once' ? p.units.filter((u) => mine.get(u.id)!.length === 0).map((u) => u.id) : [],
  };
}

function ruled(
  p: Problem,
  r: Rule,
  placed: Placed,
  mine: ReadonlyMap<string, readonly Place[]>,
  fault: (rule: string, units: readonly string[], places: readonly string[], must: boolean) => void,
): void {
  const must = MUST.has(r.kind);
  const ids = (xs: readonly Place[]) => xs.map((x) => x.id);
  const inWeeks = (at: readonly Place[], per: 'all' | 'week'): (readonly Place[])[] => {
    if (per === 'all' || at.some((x) => x.day === undefined)) return [at];
    const m = new Map<number, Place[]>();
    for (const x of at) m.set(weekOf(x.day!), [...(m.get(weekOf(x.day!)) ?? []), x]);
    return [...m.values()];
  };
  const every = (f: (u: Unit, at: readonly Place[]) => void) => p.units.forEach((u) => f(u, mine.get(u.id)!));
  switch (r.kind) {
    case 'most':
      return every((u, at) => {
        if (r.who !== undefined && !isPicked(r.who, u)) return;
        const of = r.where === undefined ? at : at.filter((x) => isSpot(r.where!, x));
        for (const w of inWeeks(of, r.per)) if (w.length > r.n) fault(r.id, [u.id], ids(w), must);
      });
    case 'least': {
      const weeks = r.per === 'all' ? 1 : new Set(p.places.flatMap((x) => (x.day !== undefined ? [weekOf(x.day)] : []))).size || 1;
      return every((u, at) => {
        if (r.who !== undefined && !isPicked(r.who, u)) return;
        const w = inWeeks(at, r.per);
        if (at.length === 0 || w.length < weeks || w.some((x) => x.length < r.n)) if (r.n > 0) fault(r.id, [u.id], ids(at), must);
      });
    }
    case 'rest':
      return every((u, at) => {
        const s = [...at].sort((a, b) => (a.day ?? '').localeCompare(b.day ?? '') || (a.from ?? 0) - (b.from ?? 0));
        for (let i = 1; i < s.length; i++) {
          const m = minutesBetween(s[i - 1]!, s[i]!);
          if (m !== undefined && m < r.hours * 60) fault(r.id, [u.id], [s[i - 1]!.id, s[i]!.id], must);
        }
      });
    case 'next':
      return every((u, at) => {
        for (const a of at)
          for (const b of at) if ((a.day ?? '') < (b.day ?? '') && follows(a, b, r.first, r.then)) fault(r.id, [u.id], [a.id, b.id], must);
      });
    case 'row':
      return every((u, at) => {
        const no = (x: Place) => (r.of === 'week' ? weekOf(x.day!) : dayNo(x.day!));
        const days = [...new Set(at.flatMap((x) => (x.day !== undefined ? [no(x)] : [])))].sort((a, b) => a - b);
        let run = 1;
        for (let i = 1; i < days.length; i++) {
          run = days[i] === days[i - 1]! + 1 ? run + 1 : 1;
          if (run === r.n + 1) fault(r.id, [u.id], ids(at.filter((x) => no(x) <= days[i]! && no(x) >= days[i]! - r.n)), must);
        }
      });
    case 'not':
      return every((u, at) => {
        if (!isPicked(r.who, u)) return;
        const bad = at.filter((x) => isSpot(r.where, x));
        if (bad.length > 0) fault(r.id, [u.id], ids(bad), must);
      });
    case 'only':
      return every((u, at) => {
        if (!isPicked(r.who, u)) return;
        const bad = at.filter((x) => !isSpot(r.where, x));
        if (bad.length > 0) fault(r.id, [u.id], ids(bad), must);
      });
    case 'at':
      return every((u, at) => {
        if (!isPicked(r.who, u)) return;
        const wanted = p.places.filter((x) => isSpot(r.where, x));
        // one of the places meant will do for whoever is put somewhere once; the others are wanted on each
        const missing = p.each === 'once' ? (wanted.some((x) => at.includes(x)) ? [] : wanted) : wanted.filter((x) => !at.includes(x));
        if (missing.length > 0) fault(r.id, [u.id], ids(missing), must);
      });
    case 'together':
    case 'apart':
      for (const set of setsOf(r.by, p.units)) {
        const us = set.map((i) => p.units[i]!.id);
        const count = p.places.map((x) => ({ x, n: us.filter((id) => (placed[x.id] ?? []).includes(id)).length })).filter((c) => c.n > 0);
        if (r.kind === 'apart') {
          for (const c of count)
            if (c.n > 1)
              fault(
                r.id,
                us.filter((id) => placed[c.x.id]!.includes(id)),
                [c.x.id],
                must,
              );
        } else if (p.each === 'once' ? count.length > 1 : count.some((c) => c.n < us.length)) {
          fault(
            r.id,
            us,
            count.filter((c) => p.each === 'once' || c.n < us.length).map((c) => c.x.id),
            must,
          );
        }
      }
      return;
    case 'has':
      for (const x of p.places) {
        if (r.where !== undefined && !isSpot(r.where, x)) continue;
        const here = placed[x.id] ?? [];
        if (here.length === 0 && x.min === 0) continue;
        if (
          p.units.filter((u) => here.includes(u.id) && isPicked(r.who, u)).length <
          Math.min(r.n, Math.max(1, Math.min(x.max, r.n === ALL ? here.length : r.n)))
        )
          fault(r.id, [], [x.id], must);
      }
      return;
    // how far these are held is a matter of more or less, and is shown as numbers
    case 'mix':
    case 'same':
    case 'weigh':
    case 'even':
    case 'spaced':
      return;
  }
}
