/**
 * ADR 0104 — a fair test. Two ways of doing something are tried on cases taken two by two, one of each pair to each way, by chance.
 * Whatever else changes (the season, the economy, who pays well) falls on both ways alike, so a difference that chance would seldom
 * produce is the way's doing. The answer comes from the draws themselves: every other way the pairs could have fallen is tried, and
 * the share of them that look as different as what happened is how likely chance alone is. Nothing about the world is assumed.
 *
 * It says "cannot tell" as readily as it names a winner, and it says before the start how large a difference it could see.
 */
import { createHash } from 'node:crypto';

export type Arm = 'a' | 'b';
export interface Outcome {
  /** Its place: 0 and 1 are the first pair. */
  readonly n: number;
  readonly arm: Arm;
  /** 0 to 1: the share of what was hoped for that came. */
  readonly value: number;
  /** In the unit it is about (money): what was asked for, and what came. */
  readonly asked: number;
  readonly got: number;
}
export interface ArmResult {
  readonly cases: number;
  readonly mean: number;
  readonly asked: number;
  readonly got: number;
}
export interface Comparison {
  readonly pairs: number;
  readonly a: ArmResult;
  readonly b: ArmResult;
  /** b less a, in shares (0.2 is 20 points), and the range it lies in, 19 times in 20. */
  readonly difference: number;
  readonly low: number;
  readonly high: number;
  /** How often chance alone would show a difference this large. */
  readonly chance: number;
  readonly verdict: Arm | 'cannot_tell';
  /** What the better way brought in on its own cases beyond what the other would have, with its range. */
  readonly extra: { readonly amount: number; readonly low: number; readonly high: number };
}

export const FAIR_TEST_LIMITS = { minPairs: 6, maxPairs: 200, chance: 0.05 } as const;
const EXACT_UP_TO = 14;
const DRAWS = 8192;

/** The sign patterns the pairs could have drawn: all of them while they are few, a fixed sample of them when they are many. */
function patterns(pairs: number, seed: string): { readonly signs: Int8Array; readonly rows: number; readonly exact: boolean } {
  const exact = pairs <= EXACT_UP_TO;
  const rows = exact ? 2 ** pairs : DRAWS;
  const signs = new Int8Array(rows * pairs);
  if (exact) for (let r = 0; r < rows; r++) for (let i = 0; i < pairs; i++) signs[r * pairs + i] = (r >> i) & 1 ? 1 : -1;
  else {
    // xorshift, seeded: the same test always gives the same answer
    let x = createHash('sha256').update(seed).digest().readUInt32LE(0) || 1;
    for (let k = 0; k < signs.length; k++) {
      x ^= x << 13;
      x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      signs[k] = x & 1024 ? 1 : -1;
    }
  }
  return { signs, rows, exact };
}

function chanceOf(d: readonly number[], shift: number, p: ReturnType<typeof patterns>): number {
  const m = d.length;
  const seen = Math.abs(d.reduce((s, x) => s + x - shift, 0));
  let as = 0;
  for (let r = 0; r < p.rows; r++) {
    let sum = 0;
    for (let i = 0; i < m; i++) sum += p.signs[r * m + i]! * (d[i]! - shift);
    if (Math.abs(sum) >= seen - 1e-9) as++;
  }
  return p.exact ? as / p.rows : (as + 1) / (p.rows + 1);
}

/** Half the width of the usual 95% range for a mean of this many differences (Student's t, by a close approximation). */
function halfWidth(d: readonly number[]): number {
  const df = d.length - 1;
  const m = d.reduce((s, x) => s + x, 0) / d.length;
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / df);
  const z = 1.96;
  const t = z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2);
  return (t * sd) / Math.sqrt(d.length);
}

const mean = (xs: readonly number[]) => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Compares the pairs that are complete. Cases without their partner are left out: they have nothing to be compared with. */
export function compare(outcomes: readonly Outcome[], seed: string): Comparison {
  const byPair = new Map<number, Partial<Record<Arm, Outcome>>>();
  for (const o of outcomes) {
    const k = Math.floor(o.n / 2);
    byPair.set(k, { ...byPair.get(k), [o.arm]: o });
  }
  const pairs = [...byPair.entries()]
    .sort(([x], [y]) => x - y)
    .flatMap(([, p]) => (p.a !== undefined && p.b !== undefined ? [{ a: p.a, b: p.b }] : []));
  const arm = (k: Arm): ArmResult => ({
    cases: pairs.length,
    mean: r4(mean(pairs.map((p) => p[k].value))),
    asked: r2(pairs.reduce((s, p) => s + p[k].asked, 0)),
    got: r2(pairs.reduce((s, p) => s + p[k].got, 0)),
  });
  const a = arm('a');
  const b = arm('b');
  const none = { pairs: pairs.length, a, b, difference: r4(b.mean - a.mean), low: -1, high: 1, chance: 1 };
  if (pairs.length < FAIR_TEST_LIMITS.minPairs) return { ...none, verdict: 'cannot_tell', extra: { amount: 0, low: 0, high: 0 } };
  const d = pairs.map((p) => p.b.value - p.a.value);
  const draws = patterns(pairs.length, seed);
  const chance = chanceOf(d, 0, draws);
  const at = mean(d);
  // the range: every difference that what happened would not contradict, found from each side
  const edge = (side: -1 | 1): number => {
    let inside = at;
    let outside: number = side;
    if (chanceOf(d, outside, draws) > FAIR_TEST_LIMITS.chance) return outside;
    for (let i = 0; i < 12; i++) {
      const mid = (inside + outside) / 2;
      if (chanceOf(d, mid, draws) > FAIR_TEST_LIMITS.chance) inside = mid;
      else outside = mid;
    }
    return inside;
  };
  // money that comes or does not makes for steps, where the draws alone give too narrow a range: the wider of the two is said
  const by = halfWidth(d);
  const low = Math.max(-1, Math.min(edge(-1), at - by));
  const high = Math.min(1, Math.max(edge(1), at + by));
  const verdict = chance > FAIR_TEST_LIMITS.chance || at === 0 ? 'cannot_tell' : at > 0 ? 'b' : 'a';
  const [size, lo, hi, on] = at >= 0 ? [at, low, high, b.asked] : [-at, -high, -low, a.asked];
  return {
    pairs: pairs.length,
    a,
    b,
    difference: r4(at),
    low: r4(low),
    high: r4(high),
    chance: r4(chance),
    verdict,
    extra: { amount: r2(size * on), low: r2(lo * on), high: r2(hi * on) },
  };
}

/** How much one case differs from the next, from cases already done. Without enough of them, as much as money that comes or does not. */
export function spreadOf(values: readonly number[]): number {
  if (values.length < 8) return 0.5;
  const m = mean(values);
  return Math.max(0.15, Math.sqrt(values.reduce((s, x) => s + (x - m) ** 2, 0) / (values.length - 1)));
}
/** The smallest difference a test of this many pairs would find four times in five. 1 means only all against nothing. */
export const canSpot = (pairs: number, spread: number): number =>
  Math.min(1, r4((3.2 * spread * Math.SQRT2) / Math.sqrt(Math.max(1, pairs - 2))));
/** How many pairs it takes to find a difference of this size four times in five. */
export const pairsToSpot = (difference: number, spread: number): number =>
  Math.min(
    FAIR_TEST_LIMITS.maxPairs,
    Math.max(FAIR_TEST_LIMITS.minPairs, 2 + Math.ceil(((3.2 * spread * Math.SQRT2) / Math.max(0.01, difference)) ** 2)),
  );

const pct = (n: number) => `${Math.round(n * 100)}%`;
const points = (n: number) => {
  const p = Math.round(Math.abs(n) * 100);
  return `${p} ${p === 1 ? 'point' : 'points'}`;
};
/** What a finished test says, in words. `won` names the ways; `days` is how long each case was measured. */
export function resultInWords(c: Comparison, names: { readonly a: string; readonly b: string }, days: number): string {
  const rates = `“${names.a}” brought in ${pct(c.a.mean)} within ${days} days, “${names.b}” ${pct(c.b.mean)}`;
  if (c.verdict === 'cannot_tell')
    return c.pairs < FAIR_TEST_LIMITS.minPairs
      ? `Too few cases to tell: ${c.pairs * 2} were measured, and it takes ${FAIR_TEST_LIMITS.minPairs * 2}.`
      : `It cannot tell the two apart: ${rates}, on ${c.pairs * 2} cases. A difference of up to ${points(Math.max(Math.abs(c.low), Math.abs(c.high)))} could still be there.`;
  const [better, worse] = c.verdict === 'b' ? [names.b, names.a] : [names.a, names.b];
  const odds = c.chance < 0.01 ? 'less than 1 time in 100' : `about ${Math.round(c.chance * 100)} times in 100`;
  return `“${better}” works better than “${worse}” here: ${rates}, on ${c.pairs * 2} cases. Chance alone would show this ${odds}.`;
}
