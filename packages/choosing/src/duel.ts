/**
 * ADR 0156 — people find it hard to say how much something counts, and easy to say whether it is worth its price: "£240 more, for parking and twelve minutes
 * less to walk?" One such question at a time, always about the one that comes first and the next that could take its place. What is answered moves
 * what counts by as little as it takes for all the answers to hold.
 */
import { WEIGHT, type Answer, type Aspect, type Choice, type Level } from './model.js';
import { lookAt, spanOf, tableOf, weighed } from './look.js';
import { costOf } from './cost.js';

export interface Side {
  readonly aspect: string;
  /** How far apart they are: an amount, a number of days, or nothing where it is a yes against a no. */
  readonly by?: number;
  readonly share: number;
}
export interface Duel {
  /** The one that comes first now, and the one it is held against. */
  readonly first: string;
  readonly other: string;
  /** What the first has over the other, and what the other has over the first; most first. */
  readonly gains: readonly Side[];
  readonly gives: readonly Side[];
}
const same = (a: Answer, x: string, y: string) => (a.win === x && a.lose === y) || (a.win === y && a.lose === x);

/** What tells two of them apart, in what counts. */
export function between(c: Choice, a: string, b: string): Pick<Duel, 'gains' | 'gives'> {
  const of = weighed(c);
  const t = tableOf(c, of);
  const costs = new Map(c.options.map((o) => [o.id, costOf(c, o)]));
  const [x, y] = [c.options.find((o) => o.id === a)!, c.options.find((o) => o.id === b)!];
  const [gains, gives]: [Side[], Side[]] = [[], []];
  for (const s of of) {
    const [p, q] = [t.held.get(a)?.get(s.id), t.held.get(b)?.get(s.id)];
    if (p === undefined || q === undefined || p.open || q.open) continue;
    const d = p.low - q.low;
    if (Math.abs(d) < 1e-9) continue;
    const [u, v] = [spanOf(c, x, s, costs), spanOf(c, y, s, costs)];
    const plain = s.kind !== 'yes' && s.kind !== 'words' && u !== undefined && v !== undefined;
    (d > 0 ? gains : gives).push({
      aspect: s.id,
      share: Math.abs(d) * WEIGHT[s.counts],
      ...(plain ? { by: Math.round(Math.abs(u.low - v.low) * 100) / 100 } : {}),
    });
  }
  const most = (l: Side[]) => l.sort((m, n) => n.share - m.share || (m.aspect < n.aspect ? -1 : 1));
  return { gains: most(gains), gives: most(gives) };
}
/** The next question worth asking, or nothing where all that could take the first place were answered. */
export function duelOf(c: Choice): Duel | undefined {
  if (c.people === true) return undefined;
  const now = lookAt(c);
  if (now.first === undefined || now.blank === true || now.asks.length > 0) return undefined;
  const first = now.first;
  for (const o of now.order) {
    if (o.id === first || o.out !== undefined || o.beaten !== undefined) continue;
    if (c.answers.some((x) => same(x, first, o.id))) continue;
    const d = between(c, first, o.id);
    // where nothing speaks for the other one there is nothing to ask
    if (d.gives.length === 0 || d.gains.length === 0) continue;
    return { first, other: o.id, ...d };
  }
  return undefined;
}
/** How far the winner has to be ahead for an answer to hold. */
const AHEAD = 0.021;
/**
 * What counts, moved as little as it takes for every answer to hold. Nothing where no weighing of these respects gives all the answers: then something
 * counts that is not here.
 */
export function settled(c: Choice): Choice | undefined {
  const of = c.aspects.filter((a) => a.better !== 'open' || a.kind === 'words');
  const t = tableOf(c, of);
  const live = new Set(t.live.map((o) => o.id));
  const answers = c.answers.filter((x) => live.has(x.win) && live.has(x.lose));
  if (answers.length === 0) return c;
  const mid = (o: string, a: Aspect) => {
    const h = t.held.get(o)?.get(a.id);
    return h === undefined ? undefined : (h.low + h.high) / 2;
  };
  const known = of.filter((a) => mid(answers[0]!.win, a) !== undefined);
  // the ones that tell the pairs apart may move; at most eight of them, those that do so most
  const pull = (a: Aspect) => Math.max(...answers.map((x) => Math.abs(mid(x.win, a)! - mid(x.lose, a)!)));
  const move = known
    .filter((a) => pull(a) > 1e-9)
    .sort((a, b) => pull(b) - pull(a) || (a.name < b.name ? -1 : 1))
    .slice(0, 8);
  const rest = known.filter((a) => !move.includes(a));
  const diffs = answers.map((x) => move.map((a) => mid(x.win, a)! - mid(x.lose, a)!));
  const fixed = answers.map((x) => rest.reduce((n, a) => n + WEIGHT[a.counts] * (mid(x.win, a)! - mid(x.lose, a)!), 0));
  const restWeight = rest.reduce((n, a) => n + WEIGHT[a.counts], 0);
  let bestCost = Infinity;
  let bestLevels: readonly Level[] | undefined;
  const levels: Level[] = move.map(() => 0);
  const go = (i: number, cost: number): void => {
    if (cost >= bestCost) return;
    if (i === move.length) {
      const all = restWeight + levels.reduce<number>((n, l) => n + WEIGHT[l], 0);
      if (all === 0) return;
      if (answers.every((_x, k) => (fixed[k]! + diffs[k]!.reduce((n, d, j) => n + d * WEIGHT[levels[j]!], 0)) / all >= AHEAD)) {
        bestCost = cost;
        bestLevels = [...levels];
      }
      return;
    }
    const now = move[i]!.counts;
    // the nearest first; up before down where both are as near
    for (const l of ([0, 1, 2, 3] as const).slice().sort((a, b) => Math.abs(a - now) - Math.abs(b - now) || b - a)) {
      levels[i] = l;
      // to take something out of account altogether is more than one step
      go(i + 1, cost + Math.abs(l - now) + (l === 0 && now > 0 ? 0.5 : 0) + i * 1e-4);
    }
    levels[i] = 0;
  };
  go(0, 0);
  if (bestLevels === undefined) return undefined;
  const to = new Map(move.map((a, i) => [a.id, bestLevels![i]!]));
  return { ...c, aspects: c.aspects.map((a) => (to.has(a.id) ? { ...a, counts: to.get(a.id)! } : a)) };
}
