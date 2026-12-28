/**
 * ADR 0161 — what goes with what is found by what each number is counted in: hours times pounds an hour are pounds, square metres over square metres a litre
 * are litres. Every way of taking the numbers together is tried, and the one that leaves nothing over is taken. Where two leave nothing over there is no
 * telling, and nothing is taken.
 */
import { measureOf, stem, type Dim, type Term, between, CALENDAR } from './terms.js';
import { over, q, times, type Expr } from './model.js';
import { clean } from './work.js';

export interface Chain {
  readonly factor: number;
  readonly up: readonly Term[];
  readonly down: readonly Term[];
  readonly score: number;
  readonly left: number;
}
const FIXED = new Set(['$', 'hour', 'gram', 'litre', 'metre']);
/** What is left of the measures once they are taken together, as a cost: nothing for a sum that comes out, and nothing at all where it cannot be. */
function settle(d: Record<string, number>, target: Dim): { readonly factor: number; readonly cost: number } | undefined {
  const x: Record<string, number> = { ...d };
  for (const [k, n] of Object.entries(target)) x[k] = (x[k] ?? 0) - n;
  let cost = 0;
  let factor = 1;
  const things = () => Object.keys(x).filter((k) => x[k] !== 0 && k !== '?' && !FIXED.has(k) && !(k in CALENDAR));
  // "each": of whatever there are several of
  while ((x['?'] ?? 0) < 0) {
    const k = things().find((y) => x[y]! > 0) ?? ((x['day'] ?? 0) > 0 ? undefined : undefined);
    if (k === undefined) break;
    x[k]! -= 1;
    x['?']! += 1;
  }
  while ((x['?'] ?? 0) > 0) {
    const k = things().find((y) => x[y]! < 0);
    if (k === undefined) break;
    x[k]! += 1;
    x['?']! -= 1;
  }
  for (const k of FIXED) if ((x[k] ?? 0) !== 0) return undefined;
  const cal = Object.keys(CALENDAR);
  for (;;) {
    const [a, b] = [cal.find((k) => (x[k] ?? 0) > 0), cal.find((k) => (x[k] ?? 0) < 0)];
    if (a === undefined || b === undefined) break;
    factor *= CALENDAR[a]! >= CALENDAR[b]! ? between(a, b) : 1 / between(b, a);
    x[a]! -= 1;
    x[b]! += 1;
    cost += 0.4;
  }
  for (const k of cal) {
    const n = x[k] ?? 0;
    if (n > 0) cost += k === 'day' ? n : 5 * n;
    if (n < 0) cost += 2.5 * -n;
  }
  for (const k of [...things(), '?']) {
    const n = x[k] ?? 0;
    if (n > 0) cost += n;
    if (n < 0) cost += (k === '?' ? 1 : 4) * -n;
  }
  return { factor, cost };
}
/** The way to take these together so that they come to what is wanted. `must` is always used, the others where they fit. */
export function chain(target: Dim, must: readonly Term[], may: readonly Term[] = [], most = 3.5): Chain | undefined {
  const all = [...must, ...may.filter((x) => !must.includes(x))].slice(0, 9);
  let best: Chain | undefined;
  let same = false;
  const signs = new Array<number>(all.length).fill(0);
  const visit = (i: number): void => {
    if (i < all.length) {
      for (const s of i < must.length ? [1, -1] : [1, -1, 0]) {
        signs[i] = s;
        visit(i + 1);
      }
      return;
    }
    const d: Record<string, number> = {};
    let factor = 1;
    let turned = 0;
    let used = 0;
    all.forEach((x, k) => {
      const s = signs[k]!;
      if (s === 0) return;
      used += 1;
      // of two that would do, the one that stands nearer
      if (must[0] !== undefined && k >= must.length) turned += 0.01 * Math.abs(x.i - must[0].i);
      if (s < 0) turned += Object.values(x.dim).some((n) => n < 0) ? 0.6 : 0.3;
      factor *= s > 0 ? x.scale : 1 / x.scale;
      for (const [b, n] of Object.entries(x.dim)) d[b] = (d[b] ?? 0) + s * n;
    });
    if (used === 0) return;
    const r = settle(d, target);
    if (r === undefined || r.cost > most) return;
    const score = 3 * used - r.cost - turned;
    if (best === undefined || score > best.score + 1e-9) {
      best = {
        factor: clean(factor * r.factor),
        up: all.filter((_, k) => signs[k] === 1),
        down: all.filter((_, k) => signs[k] === -1),
        score,
        left: r.cost,
      };
      same = false;
    } else if (Math.abs(score - best.score) < 1e-9) same = true;
  };
  visit(0);
  return same ? undefined : best;
}
/** The chain as an expression over the quantities its numbers became. */
export function chainExpr(c: Chain, idOf: (x: Term) => string): Expr {
  let e: Expr | undefined;
  for (const x of c.up) e = e === undefined ? q(idOf(x)) : times(e, q(idOf(x)));
  if (c.factor !== 1) {
    // "÷ 60" is plainer than "× 0.0166"
    const turned = clean(1 / c.factor);
    if (c.factor < 1 && Math.abs(turned - Math.round(turned)) < 1e-6 && e !== undefined) e = over(e, Math.round(turned));
    else e = e === undefined ? c.factor : times(e, c.factor);
  }
  for (const x of c.down) e = over(e ?? 1, q(idOf(x)));
  return e ?? 1;
}
/** What a thing is measured in: "how many hours", "how many tickets". */
export const dimOf = (word: string): Dim => {
  const m = measureOf(word);
  return m === undefined ? { [stem(word)]: 1 } : { [m.base]: 1 };
};
