/**
 * ADR 0148 — finds who goes where. It begins with nobody anywhere and only ever makes moves that keep every rule that must hold, so what it
 * gives never breaks one; what it tries to better is, in this order: places left empty, people left out, wishes, changes to a plan that
 * stands, and how evenly it is shared. The same request gives the same plan. It is a generator so that whoever runs it can do other things
 * in between.
 */
import {
  ALL,
  dayNo,
  follows,
  isFree,
  isPicked,
  isSpot,
  minutesBetween,
  setsOf,
  sortsOf,
  weekOf,
  type Pick,
  type Placed,
  type Problem,
  type Spot,
} from './model.js';

export interface SolveOptions {
  /** Stay where they are, whatever else is moved. */
  readonly fixed?: Placed;
  /** Not there again: a person here took them off. */
  readonly barred?: Placed;
  /** The plan that stands: every difference from it counts. */
  readonly was?: Placed;
  /** More for a hard one. 1 is usual. */
  readonly effort?: number;
  readonly seed?: number;
}
const W = {
  gap: 20_000,
  left: 20_000,
  at: 5_000,
  has: 5_000,
  apart: 4_000,
  together: 4_000,
  least: 3_000,
  change: 900,
  weigh: 400,
  even: 24,
  sort: 14,
  space: 60,
  turn: 0.5,
  same: 90,
  mix: 70,
  met: 55,
  size: 6,
  extra: 160,
  order: 0.02,
} as const;

/** Numbers in the same order every time. */
export function dice(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function* solving(p: Problem, o: SolveOptions = {}): Generator<undefined, Placed> {
  const U = p.units.length;
  const X = p.places.length;
  if (U === 0 || X === 0) return Object.fromEntries(p.places.map((x) => [x.id, []]));
  const rand = dice(o.seed ?? 7);
  const pick = (n: number) => Math.floor(rand() * n);
  const rules = p.rules.filter((r) => r.off !== true);
  const uid = new Map(p.units.map((u, i) => [u.id, i]));
  const xid = new Map(p.places.map((x, i) => [x.id, i]));
  const who = (w: Pick | undefined) => Uint8Array.from(p.units, (u) => (w === undefined || isPicked(w, u) ? 1 : 0));

  const spots = (w: Spot | undefined) => Uint8Array.from(p.places, (x) => (w === undefined || isSpot(w, x) ? 1 : 0));

  // what may be at all
  const may = new Uint8Array(U * X);
  for (let u = 0; u < U; u++)
    for (let x = 0; x < X; x++) {
      const [un, pl] = [p.units[u]!, p.places[x]!];
      let ok = isFree(un.free, pl);
      for (const r of rules) {
        if (!ok) break;
        if (r.kind === 'not' && isPicked(r.who, un) && isSpot(r.where, pl)) ok = false;
        if (r.kind === 'only' && isPicked(r.who, un) && !isSpot(r.where, pl)) ok = false;
      }
      may[u * X + x] = ok ? 1 : 0;
    }
  for (const [x, us] of Object.entries(o.barred ?? {}))
    for (const u of us) if (uid.has(u) && xid.has(x)) may[uid.get(u)! * X + xid.get(x)!] = 0;
  const rest = rules.flatMap((r) => (r.kind === 'rest' ? [r.hours * 60] : []));
  const need = rest.length > 0 ? Math.max(...rest) : 0;
  const nexts = rules.flatMap((r) => (r.kind === 'next' ? [r] : []));
  const clash = new Uint8Array(X * X);
  for (let x = 0; x < X; x++)
    for (let y = x + 1; y < X; y++) {
      const [a, b] = [p.places[x]!, p.places[y]!];
      const m = minutesBetween(a, b);
      if (
        (p.oneADay && a.day !== undefined && a.day === b.day) ||
        (m !== undefined && (m < 0 || m < need)) ||
        nexts.some((r) => follows(a, b, r.first, r.then))
      ) {
        clash[x * X + y] = 1;
        clash[y * X + x] = 1;
      }
    }
  const day = p.places.map((x) => (x.day === undefined ? undefined : dayNo(x.day)));
  const week = p.places.map((x) => (x.day === undefined ? 0 : weekOf(x.day)));
  const weeks = [...new Set(week)];
  const mosts = rules.flatMap((r) => (r.kind === 'most' ? [{ n: r.n, all: r.per === 'all', who: who(r.who), at: spots(r.where) }] : []));
  const leasts = rules.flatMap((r) => (r.kind === 'least' ? [{ n: r.n, all: r.per === 'all', who: who(r.who) }] : []));
  const runs = (of: 'week' | undefined) =>
    rules.flatMap((r) => (r.kind === 'row' && r.of === of ? [r.n] : [])).reduce((a, b) => (a === 0 ? b : Math.min(a, b)), 0);
  const row = runs(undefined);
  const rowWeeks = runs('week');
  const foes: number[][] = p.units.map(() => []);
  for (const r of rules)
    if (r.kind === 'apart')
      for (const s of setsOf(r.by, p.units)) for (const a of s) for (const b of s) if (a !== b && !foes[a]!.includes(b)) foes[a]!.push(b);
  const sets: (readonly number[])[] = [];
  const setsAt: number[][] = p.units.map(() => []);
  for (const r of rules)
    if (r.kind === 'together')
      for (const s of setsOf(r.by, p.units)) {
        sets.push(s);
        for (const u of s) setsAt[u]!.push(sets.length - 1);
      }
  const has = rules.flatMap((r) => (r.kind === 'has' ? [{ n: r.n, who: who(r.who), at: spots(r.where) }] : []));
  const wanted = rules.flatMap((r) =>
    r.kind === 'at' ? [{ who: who(r.who), at: p.places.flatMap((x, i) => (isSpot(r.where, x) ? [i] : [])) }] : [],
  );
  const met: number[][] = p.units.map(() => []);
  for (const [a, b] of p.met ?? []) {
    const [i, j] = [uid.get(a), uid.get(b)];
    if (i === undefined || j === undefined || i === j) continue;
    met[i]!.push(j);
    met[j]!.push(i);
  }
  const even = rules.some((r) => r.kind === 'even');
  const spaced = rules.some((r) => r.kind === 'spaced');
  const once = p.each === 'once';
  const total = p.places.reduce((n, x) => n + x.min, 0);
  // the number somebody had before counts where there are fewer turns than people; the sorts always do
  const few = !once && total < U;
  const beforeN = p.units.map((u) => (few ? (p.before?.[u.id]?.n ?? 0) : 0));
  const sortNames = [...new Set(p.places.flatMap((x) => sortsOf(x, p.places)))];
  const sorts = p.places.map((x) => sortsOf(x, p.places).map((s) => sortNames.indexOf(s)));
  const beforeS = p.units.map((u) => sortNames.map((s) => p.before?.[u.id]?.sorts[s] ?? 0));
  const values = (column: string) => {
    const names: string[] = [];
    const of = p.units.map((u) => {
      const v = (u.values[column] ?? '').trim().toLowerCase();
      if (!names.includes(v)) names.push(v);
      return names.indexOf(v);
    });
    const count = names.map((_n, i) => of.filter((v) => v === i).length);
    return { of, count };
  };
  const lastOf = (u: number) => p.before?.[p.units[u]!.id]?.last ?? '';
  const mixes = rules.flatMap((r) => (r.kind === 'mix' ? [values(r.column)] : []));
  const sames = rules.flatMap((r) => (r.kind === 'same' ? [values(r.column)] : []));
  const heavy = rules.some((r) => r.kind === 'weigh') ? p.units.map((u) => u.weight ?? 0) : undefined;
  const mean = heavy === undefined ? 1 : Math.max(1e-9, heavy.reduce((a, b) => a + b, 0) / X);
  const was = o.was === undefined ? undefined : new Uint8Array(U * X);
  if (was !== undefined)
    for (const [x, us] of Object.entries(o.was!)) for (const u of us) if (uid.has(u) && xid.has(x)) was[uid.get(u)! * X + xid.get(x)!] = 1;
  // turns go round in the order of the list, beginning with whoever had theirs the longest ago
  const turn = p.units.map((_u, i) => i).sort((a, b) => lastOf(a).localeCompare(lastOf(b)) || a - b);
  const rank = p.units.map((_u, i) => turn.indexOf(i));
  const slots = once && p.places.every((x) => x.max === 1);
  const fair = once ? U / X : 0;

  const at: number[][] = p.units.map(() => []);
  const inn: number[][] = p.places.map(() => []);
  const fixed = new Uint8Array(U * X);
  for (const [x, us] of Object.entries(o.fixed ?? {}))
    for (const u of us) {
      const [i, j] = [uid.get(u), xid.get(x)];
      if (i === undefined || j === undefined || at[i]!.includes(j)) continue;
      at[i]!.push(j);
      inn[j]!.push(i);
      fixed[i * X + j] = 1;
    }

  const can = (u: number, x: number): boolean => {
    if (may[u * X + x] === 0 || inn[x]!.length >= p.places[x]!.max) return false;
    const mine = at[u]!;
    if (once && mine.length > 0) return false;
    if (p.units[u]!.most !== undefined && mine.length >= p.units[u]!.most!) return false;
    for (const y of mine) if (y === x || clash[x * X + y] === 1) return false;
    for (const m of mosts) {
      if (m.who[u] === 0 || m.at[x] === 0) continue;
      let n = 0;
      for (const y of mine) if (m.at[y] === 1 && (m.all || week[y] === week[x])) n++;
      if (n >= m.n) return false;
    }
    if (row > 0 && day[x] !== undefined) {
      let run = 1;
      for (let d = day[x] - 1; mine.some((y) => day[y] === d); d--) run++;
      for (let d = day[x] + 1; mine.some((y) => day[y] === d); d++) run++;
      if (run > row) return false;
    }
    if (rowWeeks > 0) {
      let run = 1;
      for (let w = week[x]! - 1; mine.some((y) => week[y] === w); w--) run++;
      for (let w = week[x]! + 1; mine.some((y) => week[y] === w); w++) run++;
      if (run > rowWeeks) return false;
    }
    for (const f of foes[u]!) if (inn[x]!.includes(f)) return false;
    return true;
  };

  const unitCost = (u: number): number => {
    const mine = at[u]!;
    let c = 0;
    if (once && mine.length === 0) c += W.left;
    if (even && !once) {
      c += W.even * (mine.length + beforeN[u]!) ** 2;
      for (let s = 0; s < sortNames.length; s++) {
        let n = beforeS[u]![s]!;
        for (const x of mine) if (sorts[x]!.includes(s)) n++;
        c += W.sort * n * n;
      }
    }
    for (const l of leasts) {
      if (l.who[u] === 0) continue;
      if (l.all) c += W.least * Math.max(0, l.n - mine.length);
      else for (const w of weeks) c += W.least * Math.max(0, l.n - mine.filter((x) => week[x] === w).length);
    }
    for (const w of wanted) {
      if (w.who[u] === 0 || w.at.length === 0) continue;
      const n = w.at.filter((x) => mine.includes(x)).length;
      c += once ? (n > 0 ? 0 : W.at) : W.at * (w.at.length - n);
    }
    if (spaced && mine.length > 0) {
      for (const x of mine) c += W.turn * Math.abs((x % U) - rank[u]!);
      const ds = mine.map((x) => day[x] ?? x);
      const last = p.before?.[p.units[u]!.id]?.last;
      if (last !== undefined) ds.push(dayNo(last));
      ds.sort((a, b) => a - b);
      for (let i = 1; i < ds.length; i++) c += (W.space * 7) / Math.max(1, ds[i]! - ds[i - 1]!);
    }
    if (was !== undefined)
      for (let x = 0; x < X; x++) {
        const here = mine.includes(x);
        if (here !== (was[u * X + x] === 1) && (here || may[u * X + x] === 1)) c += W.change;
      }
    if (slots && mine.length > 0) c += W.order * (mine[0]! - u) ** 2;
    return c;
  };
  const placeCost = (x: number): number => {
    const here = inn[x]!;
    const pl = p.places[x]!;
    const missing = pl.min - here.length;
    let c = 0;
    if (missing > 0) c += W.gap * missing + 40 * missing * missing;
    else if (!once) c += W.extra * -missing;
    if (once && !slots) c += W.size * (here.length - fair) ** 2;
    for (const h of has) {
      if (h.at[x] === 0) continue;
      let n = 0;
      for (const u of here) n += h.who[u]!;
      const want = h.n === ALL ? here.length : Math.min(h.n, pl.max);
      if (n < want) c += W.has * (want - n);
    }
    for (const m of mixes) {
      const size = once ? fair : Math.max(1, pl.min);
      for (let v = 0; v < m.count.length; v++) {
        let n = 0;
        for (const u of here) if (m.of[u] === v) n++;
        c += W.mix * (n - (size * m.count[v]!) / U) ** 2;
      }
    }
    if (p.met !== undefined) for (const u of here) for (const v of met[u]!) if (v > u && here.includes(v)) c += W.met;
    for (const m of sames) {
      const seen: number[] = [];
      for (const u of here) if (!seen.includes(m.of[u]!)) seen.push(m.of[u]!);
      c += W.same * seen.length;
    }
    if (heavy !== undefined) {
      let sum = 0;
      for (const u of here) sum += heavy[u]!;
      c += W.weigh * (sum / mean - 1) ** 2 * 10;
    }
    return c;
  };
  const setCost = (s: number): number => {
    const us = sets[s]!;
    const seen = new Map<number, number>();
    for (const u of us) for (const x of at[u]!) seen.set(x, (seen.get(x) ?? 0) + 1);
    if (once) return W.together * Math.max(0, seen.size - 1);
    let c = 0;
    for (const n of seen.values()) c += W.together * Math.min(n, us.length - n);
    return c;
  };
  const uc = p.units.map((_u, i) => unitCost(i));
  const pc = p.places.map((_x, i) => placeCost(i));
  const sc = sets.map((_s, i) => setCost(i));

  // a move is a list of people put in and taken out; it is done, weighed, and undone when it does not help
  type Step = readonly [u: number, x: number, add: boolean];
  const does = (u: number, x: number, add: boolean) => {
    if (add) {
      at[u]!.push(x);
      inn[x]!.push(u);
    } else {
      at[u]!.splice(at[u]!.indexOf(x), 1);
      inn[x]!.splice(inn[x]!.indexOf(u), 1);
    }
  };
  let T = 1;
  let now = uc.reduce((a, b) => a + b, 0) + pc.reduce((a, b) => a + b, 0) + sc.reduce((a, b) => a + b, 0);
  const attempt = (steps: readonly Step[]): boolean => {
    let i = 0;
    for (; i < steps.length; i++) {
      const [u, x, add] = steps[i]!;
      if (add ? !can(u, x) : fixed[u * X + x] === 1) break;
      does(u, x, add);
    }
    const undo = () => {
      for (let j = i - 1; j >= 0; j--) does(steps[j]![0], steps[j]![1], !steps[j]![2]);
    };
    if (i < steps.length) {
      undo();
      return false;
    }
    const us = new Set(steps.map((s) => s[0]));
    const xs = new Set(steps.map((s) => s[1]));
    const ss = new Set<number>();
    for (const u of us) for (const s of setsAt[u]!) ss.add(s);
    let d = 0;
    const nu = [...us].map((u) => [u, unitCost(u)] as const);
    const nx = [...xs].map((x) => [x, placeCost(x)] as const);
    const ns = [...ss].map((s) => [s, setCost(s)] as const);
    for (const [u, c] of nu) d += c - uc[u]!;
    for (const [x, c] of nx) d += c - pc[x]!;
    for (const [s, c] of ns) d += c - sc[s]!;
    if (d > 0 && (T <= 0 || rand() >= Math.exp(-d / T))) {
      undo();
      return false;
    }
    for (const [u, c] of nu) uc[u] = c;
    for (const [x, c] of nx) pc[x] = c;
    for (const [s, c] of ns) sc[s] = c;
    now += d;
    return true;
  };
  let best = now;
  let kept = inn.map((h) => [...h]);
  const keep = () => {
    if (now < best - 1e-6) {
      best = now;
      kept = inn.map((h) => [...h]);
    }
  };

  // those that belong together are moved as one, where a place can take them all
  const largest = Math.max(...p.places.map((x) => x.max));
  const atoms: number[][] = [];
  if (once) {
    const of = new Int32Array(U).fill(-1);
    for (const s of [...sets].sort((a, b) => b.length - a.length)) {
      const joined = [...new Set(s.flatMap((u) => (of[u]! >= 0 ? atoms[of[u]!]! : [u])))];
      if (joined.length > largest || joined.some((u) => foes[u]!.some((f) => joined.includes(f)))) continue;
      for (const u of joined) if (of[u]! >= 0) atoms[of[u]!] = [];
      atoms.push(joined);
      for (const u of joined) of[u] = atoms.length - 1;
    }
    for (let u = 0; u < U; u++) if (of[u]! < 0) atoms.push([u]);
    for (let i = atoms.length - 1; i >= 0; i--) if (atoms[i]!.length === 0) atoms.splice(i, 1);
  }
  const atomOf: (readonly number[])[] = [];
  for (const a of atoms) for (const u of a) atomOf[u] = a;
  const placeOfAtom = (a: readonly number[]) => at[a[0]!]![0];
  const someAt = (x: number) => atomOf[inn[x]![pick(inn[x]!.length)]!]!;

  // a first plan: the hardest to place first
  T = 0;
  if (once) {
    const room = (a: readonly number[]) => p.places.filter((_x, x) => a.every((u) => may[u * X + x] === 1)).length;
    const order = atoms.map((a, i) => ({ a, i, r: room(a) })).sort((x, y) => y.a.length - x.a.length || x.r - y.r || x.i - y.i);
    for (const { a } of order) {
      if (at[a[0]!]!.length > 0) continue;
      let to = -1;
      let cost = Infinity;
      for (let x = 0; x < X; x++) {
        if (inn[x]!.length + a.length > p.places[x]!.max || !a.every((u) => can(u, x))) continue;
        const free = p.places[x]!.max - inn[x]!.length - a.length;
        const c = slots ? x : placeCost(x) * 0.001 + free;
        if (c < cost) [to, cost] = [x, c];
      }
      if (to >= 0) attempt(a.map((u) => [u, to, true] as const));
      yield undefined;
    }
  } else {
    if (was !== undefined)
      for (let u = 0; u < U; u++)
        for (let x = 0; x < X; x++) if (was[u * X + x] === 1 && at[u]!.indexOf(x) < 0 && can(u, x)) attempt([[u, x, true]]);
    const scarce = p.places.map((pl, x) => ({ x, n: p.units.reduce((n, _u, u) => n + may[u * X + x]!, 0) - pl.min * 2 }));
    for (const { x } of scarce.sort((a, b) => a.n - b.n || a.x - b.x)) {
      while (inn[x]!.length < p.places[x]!.min) {
        let to = -1;
        let cost = Infinity;
        for (let u = 0; u < U; u++) {
          if (!can(u, x)) continue;
          const c = at[u]!.length * 10 + rand();
          if (c < cost) [to, cost] = [u, c];
        }
        if (to < 0 || !attempt([[to, x, true]])) break;
      }
      yield undefined;
    }
  }
  best = Infinity;
  keep();

  const rounds = Math.round(Math.min(900_000, 14_000 + 90 * U * Math.sqrt(X) + 130 * (once ? atoms.length : total)) * (o.effort ?? 1));
  const whole = once && atoms.some((a) => a.length > 1);
  const broken = whole && at.some((m) => m.length === 0);
  const hot = 1_200;
  const cold = 0.6;
  for (let i = 0; i < rounds; i++) {
    if (i % 400 === 0) yield undefined;
    T = hot * (cold / hot) ** (i / rounds);
    if (once) {
      const a = atoms[pick(atoms.length)]!;
      const x = pick(X);
      if (whole && X > 1 && rand() < (broken ? 0.12 : 0.03)) {
        // two or three places are emptied and filled once more, one family after the other
        const some = [x];
        while (some.length < Math.min(X, rand() < 0.5 ? 2 : 3)) {
          const y = pick(X);
          if (!some.includes(y)) some.push(y);
        }
        const here = some.flatMap((y) => inn[y]!.filter((u) => fixed[u * X + y] === 0).map((u) => [u, y] as const));
        const bunches = [...new Set(here.map(([u]) => atomOf[u]!))].map((q) => q.filter((u) => here.some(([v]) => v === u)));
        for (let k = bunches.length - 1; k > 0; k--) {
          const j = pick(k + 1);
          [bunches[k], bunches[j]] = [bunches[j]!, bunches[k]!];
        }
        const room = some.map((y) => p.places[y]!.max - inn[y]!.filter((u) => fixed[u * X + y] === 1).length);
        const put: [number, number][] = [];
        const part = rand() < 0.6;
        for (const q of bunches) {
          const one = room.findIndex((r) => r >= q.length);
          if (one >= 0) {
            room[one]! -= q.length;
            for (const u of q) put.push([u, some[one]!]);
          } else if (part)
            for (const u of q) {
              const k = room.findIndex((r) => r > 0);
              if (k < 0) break;
              room[k]!--;
              put.push([u, some[k]!]);
            }
        }
        if (
          put.length === here.length &&
          attempt([...here.map(([u, y]) => [u, y, false] as const), ...put.map(([u, y]) => [u, y, true] as const)])
        )
          keep();
        continue;
      }
      if (whole && rand() < (broken ? 0.45 : 0.08)) {
        // where not all of them fit whole, as few as can be are parted: one by one, or one for another
        const u = pick(U);
        const y = at[u]![0];
        if (y === x) continue;
        if (
          y === undefined
            ? attempt([[u, x, true]])
            : inn[x]!.length < p.places[x]!.max &&
              attempt([
                [u, y, false],
                [u, x, true],
              ])
        )
          keep();
        else if (inn[x]!.length > 0) {
          const v = inn[x]![pick(inn[x]!.length)]!;
          if (
            y === undefined
              ? attempt([
                  [v, x, false],
                  [u, x, true],
                  [v, pick(X), true],
                ])
              : attempt([
                  [u, y, false],
                  [v, x, false],
                  [u, x, true],
                  [v, y, true],
                ])
          )
            keep();
        }
        continue;
      }
      if (a.length > 1 && a.some((u) => at[u]![0] !== at[a[0]!]![0])) {
        // back together again
        if (
          attempt([
            ...a.flatMap((u) => (at[u]!.length > 0 ? [[u, at[u]![0]!, false] as const] : [])),
            ...a.map((u) => [u, x, true] as const),
          ])
        )
          keep();
        continue;
      }
      const from = placeOfAtom(a);
      if (from === undefined) {
        if (attempt(a.map((u) => [u, x, true] as const))) keep();
        else if (inn[x]!.length > 0) {
          // somebody makes room and goes elsewhere
          const b = someAt(x);
          const y = pick(X);
          if (
            y !== x &&
            b.every((u) => at[u]![0] === x) &&
            attempt([
              ...b.map((u) => [u, x, false] as const),
              ...a.map((u) => [u, x, true] as const),
              ...b.map((u) => [u, y, true] as const),
            ])
          )
            keep();
        }
        continue;
      }
      if (x === from) continue;
      if (rand() < 0.35 && attempt([...a.map((u) => [u, from, false] as const), ...a.map((u) => [u, x, true] as const)])) {
        keep();
        continue;
      }
      if (inn[x]!.length === 0) continue;
      // change places with as many as it takes
      const back: (readonly number[])[] = [];
      let n = 0;
      for (let k = 0; k < 6 && n + p.places[x]!.max - inn[x]!.length < a.length; k++) {
        const b = someAt(x);
        if (back.includes(b) || b.some((u) => at[u]![0] !== x)) continue;
        back.push(b);
        n += b.length;
      }
      if (back.length === 0) {
        const b = someAt(x);
        if (b.some((u) => at[u]![0] !== x)) continue;
        back.push(b);
      }
      if (
        attempt([
          ...a.map((u) => [u, from, false] as const),
          ...back.flatMap((b) => b.map((u) => [u, x, false] as const)),
          ...a.map((u) => [u, x, true] as const),
          ...back.flatMap((b) => b.map((u) => [u, from, true] as const)),
        ])
      )
        keep();
      continue;
    }
    let x = pick(X);
    if (rand() < 0.5) for (let k = 0; k < 8 && inn[x]!.length >= p.places[x]!.min; k++) x = pick(X);
    const u = pick(U);
    if (may[u * X + x] === 0 || inn[x]!.includes(u)) {
      if (inn[x]!.length > p.places[x]!.min && rand() < 0.3 && attempt([[inn[x]![pick(inn[x]!.length)]!, x, false]])) keep();
      continue;
    }
    const open = inn[x]!.length < p.places[x]!.max;
    const short = inn[x]!.length < p.places[x]!.min;
    if (short || (open && rand() < 0.1)) {
      if (attempt([[u, x, true]])) {
        keep();
        continue;
      }
      if (at[u]!.length === 0) continue;
      // they are somewhere that stands in the way: they come here, and somebody else goes there
      const y = at[u]!.find((q) => clash[x * X + q] === 1) ?? at[u]![pick(at[u]!.length)]!;
      const v = pick(U);
      if (
        v !== u && rand() < 0.85
          ? attempt([
              [u, y, false],
              [u, x, true],
              [v, y, true],
            ])
          : attempt([
              [u, y, false],
              [u, x, true],
            ])
      )
        keep();
      continue;
    }
    if (inn[x]!.length === 0) continue;
    const v = inn[x]![pick(inn[x]!.length)]!;
    const r = rand();
    if (r < 0.45 || at[u]!.length === 0) {
      if (
        attempt([
          [v, x, false],
          [u, x, true],
        ])
      )
        keep();
    } else {
      const y = at[u]!.find((q) => clash[x * X + q] === 1) ?? at[u]![pick(at[u]!.length)]!;
      if (y === x) continue;
      if (
        r < 0.9
          ? attempt([
              [v, x, false],
              [u, y, false],
              [u, x, true],
              [v, y, true],
            ])
          : attempt([
              [v, x, false],
              [u, y, false],
              [u, x, true],
              [pick(U), y, true],
            ])
      )
        keep();
    }
  }
  return Object.fromEntries(p.places.map((x, i) => [x.id, kept[i]!.map((u) => p.units[u]!.id)]));
}

export function solve(p: Problem, o: SolveOptions = {}): Placed {
  const g = solving(p, o);
  for (;;) {
    const r = g.next();
    if (r.done === true) return r.value;
  }
}
/** The same, letting others have their turn every few milliseconds. */
export async function solveInTurns(
  p: Problem,
  o: SolveOptions = {},
  breathe: () => Promise<void> = () => new Promise((r) => setImmediate(r)),
): Promise<Placed> {
  const g = solving(p, o);
  let since = Date.now();
  for (;;) {
    const r = g.next();
    if (r.done === true) return r.value;
    if (Date.now() - since > 12) {
      await breathe();
      since = Date.now();
    }
  }
}
