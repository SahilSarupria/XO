/**
 * ADR 0160 — a sum worked out, and turned round: which value one quantity needs so that a line comes to what is wanted. Then what moves the answer most, and
 * the answer along one quantity as points of a curve, so that nobody has to work anything out on a screen.
 */
import { lineOf, quantityOf, type Expr, type Goal, type Quantity, type Sum } from './model.js';

const TINY = 1e-9;
/** 1.2 × 3 is 3.6 and not 3.5999999999999996. */
export const clean = (n: number): number => {
  if (!Number.isFinite(n)) return n;
  const r = Number(n.toPrecision(12));
  return Object.is(r, -0) ? 0 : r;
};
export type Values = ReadonlyMap<string, number>;
/** What a quantity counts as now: nothing said is nothing known, and one that is left out counts as none of it. */
export const valueOf = (x: Quantity): number | undefined => (x.off === true ? (x.none ?? 0) : x.value);

/** What an expression comes to, or nothing where something in it is not known or it cannot be: a number divided by nothing. */
export function worth(e: Expr, s: Sum, given: Values, deep = 0): number | undefined {
  if (typeof e === 'number') return e;
  if (deep > 40) return undefined;
  if ('q' in e) {
    if (given.has(e.q)) return given.get(e.q);
    const x = quantityOf(s, e.q);
    return x === undefined ? undefined : valueOf(x);
  }
  if ('line' in e) {
    const l = lineOf(s, e.line);
    return l === undefined ? undefined : worth(l.expr, s, given, deep + 1);
  }
  if ('share' in e) {
    const v = worth(e.share, s, given, deep + 1);
    return v === undefined ? undefined : v / 100;
  }
  if ('up' in e) {
    const v = worth(e.up, s, given, deep + 1);
    return v === undefined ? undefined : Math.ceil(clean(v) - TINY);
  }
  const a = worth(e.a, s, given, deep + 1);
  const b = worth(e.b, s, given, deep + 1);
  if (a === undefined || b === undefined) return undefined;
  const v = e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : e.op === '/' ? (b === 0 ? Number.NaN : a / b) : a ** b;
  return Number.isFinite(v) ? v : undefined;
}
export const lineAt = (s: Sum, id: string, given: Values = new Map()): number | undefined => {
  const v = worth({ line: id }, s, given);
  return v === undefined ? undefined : clean(v);
};

/**
 * The value `free` needs for the goal to hold. Nearly every sum is straight in each of its quantities, or straight in one divided by it; both are solved in one
 * step. For what is left the sign is looked for and halved in.
 */
export function solved(
  s: Sum,
  free: string,
  goal: Goal,
  given: Values = new Map(),
): { readonly exact: number; readonly value: number } | undefined {
  const f = (x: number): number | undefined => {
    const v = lineAt(s, goal.line, new Map([...given, [free, x]]));
    return v === undefined ? undefined : v - goal.value;
  };
  const x = quantityOf(s, free);
  if (x === undefined) return undefined;
  const exact = rootOf(f);
  if (exact === undefined || exact < -TINY) return undefined;
  if (x.whole !== true) return { exact, value: exact };
  if (goal.op === 'is') return { exact, value: Math.ceil(clean(exact) - TINY) };
  // the first whole one for which it holds: more of it or less of it, whichever way it goes
  const [low, high] = [Math.floor(clean(exact) + TINY), Math.ceil(clean(exact) - TINY)];
  const holds = (n: number) => {
    const v = f(n);
    return v !== undefined && (goal.op === 'least' ? v >= -1e-6 : v <= 1e-6);
  };
  return { exact, value: holds(low) ? low : high };
}
function rootOf(f: (x: number) => number | undefined): number | undefined {
  const straight = (g: (t: number) => number | undefined, at: readonly [number, number, number]): number | undefined => {
    const [a, b, c] = at.map(g);
    if (a === undefined || b === undefined || c === undefined) return undefined;
    const slope = (b - a) / (at[1] - at[0]);
    if (Math.abs(slope) < 1e-14) return undefined;
    const want = a + slope * (at[2] - at[0]);
    if (Math.abs(want - c) > 1e-7 * Math.max(1, Math.abs(a), Math.abs(b), Math.abs(c))) return undefined;
    return at[0] - a / slope;
  };
  const line = straight(f, [1, 2, 7]);
  if (line !== undefined) return clean(line);
  const turned = straight((t) => f(1 / t), [1, 2, 7]);
  if (turned !== undefined) return Math.abs(turned) < 1e-14 ? undefined : clean(1 / turned);
  let [low, at] = [f(1e-9), 1e-9];
  for (let x = 1e-6; x <= 1e12; x *= 1.6) {
    const v = f(x);
    if (v !== undefined && low !== undefined && Math.sign(v) !== Math.sign(low)) {
      let [a, b] = [at, x];
      for (let i = 0; i < 200; i += 1) {
        const m = (a + b) / 2;
        const y = f(m);
        if (y === undefined) return undefined;
        if (Math.sign(y) === Math.sign(low)) a = m;
        else b = m;
      }
      return clean((a + b) / 2);
    }
    if (v !== undefined) [low, at] = [v, x];
  }
  return undefined;
}

export interface Worked {
  /** Every quantity and every line there is a value for. */
  readonly values: Values;
  /** The answer before it was made whole: 133.3 tickets. */
  readonly exact?: number;
  /** The goal can not be reached by this quantity: every ticket loses money. */
  readonly never?: true;
  /** What has to be said before it can be worked out. */
  readonly open: readonly string[];
}
export function worked(s: Sum, given: Values = new Map()): Worked {
  const values = new Map<string, number>();
  for (const x of s.quantities) {
    const v = given.get(x.id) ?? (x.id === s.free ? undefined : valueOf(x));
    if (v !== undefined) values.set(x.id, v);
  }
  const open = s.quantities.filter((x) => x.id !== s.free && !values.has(x.id)).map((x) => x.id);
  let exact: number | undefined;
  let never: true | undefined;
  if (s.free !== undefined && s.goal !== undefined && open.length === 0 && !given.has(s.free)) {
    const r = solved(s, s.free, s.goal, values);
    if (r === undefined) never = true;
    else {
      values.set(s.free, clean(r.value));
      exact = r.exact;
    }
  }
  if (never !== true)
    for (const l of s.lines) {
      const v = lineAt(s, l.id, values);
      if (v !== undefined) values.set(l.id, v);
    }
  return { values, ...(exact !== undefined ? { exact } : {}), ...(never === true ? { never } : {}), open };
}
/** The answer with nothing rounded to whole ones, so that a small change shows. */
const smooth = (s: Sum, given: Values = new Map()): number | undefined => {
  if (s.free === undefined || s.goal === undefined) return lineAt(s, s.answer, given);
  const x = worked(s, given);
  return x.exact ?? x.values.get(s.answer);
};

// ---- what moves it most ------------------------------------------------------------------------------------------------------------------------

export interface Lever {
  readonly id: string;
  /** What the answer moves by when this is a tenth more, and a tenth less. */
  readonly up: number;
  readonly down: number;
  /** The longer of the two, against the longest of all: 1 for the one that moves it most. */
  readonly size: number;
}
export function levers(s: Sum): readonly Lever[] {
  const now = smooth(s);
  if (now === undefined) return [];
  const all = s.quantities.flatMap((x) => {
    const v = valueOf(x);
    if (x.id === s.free || x.off === true || v === undefined || v === 0) return [];
    const [a, b] = [smooth(s, new Map([[x.id, v * 1.1]])), smooth(s, new Map([[x.id, v * 0.9]]))];
    if (a === undefined || b === undefined) return [];
    return [{ id: x.id, up: clean(a - now), down: clean(b - now) }];
  });
  const most = Math.max(...all.map((l) => Math.max(Math.abs(l.up), Math.abs(l.down))), 0);
  if (most < TINY) return [];
  return all
    .map((l) => ({ ...l, size: clean(Math.max(Math.abs(l.up), Math.abs(l.down)) / most) }))
    .filter((l) => l.size > 0.001)
    .sort((a, b) => b.size - a.size || (a.id < b.id ? -1 : 1));
}

// ---- along one quantity ------------------------------------------------------------------------------------------------------------------------

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Curve {
  readonly along: string;
  /** What is drawn upwards: a line, or the quantity that gives way. */
  readonly of: string;
  readonly points: readonly Point[];
  readonly now?: Point;
  /** Where the goal is just met, or the line crosses nothing. */
  readonly turn?: Point;
  /** What the line has to come to. */
  readonly level?: number;
}
/** A step people count in: 1, 2, 5, 10, 20, 50, … */
export const niceStep = (span: number, about: number): number => {
  const raw = span / about;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return clean((m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p);
};
export const STEPS = 40;
/** From where to where one would look: around what it is now, never under nothing, and no more than all of it. */
export function rangeOf(x: Quantity, now: number): { readonly low: number; readonly high: number; readonly step: number } {
  if (x.kind === 'percent') {
    const high = now <= 10 ? 20 : now <= 25 ? 50 : 100;
    return { low: 0, high: Math.max(high, Math.ceil(now)), step: high / STEPS };
  }
  const whole = x.whole === true;
  if (now === 0) return { low: 0, high: whole ? STEPS : 100, step: whole ? 1 : 2.5 };
  let step = niceStep(now * 2, STEPS);
  if (whole) step = Math.max(1, Math.round(step));
  const steps = Math.max(8, Math.min(STEPS, Math.ceil((now * 2) / step)));
  return { low: 0, high: clean(step * steps), step };
}
export function curveOf(s: Sum, along: string): Curve | undefined {
  const x = quantityOf(s, along);
  if (x === undefined) return undefined;
  const w = worked(s);
  const at = w.values.get(along);
  if (at === undefined) return undefined;
  const turned = along === s.free && s.goal !== undefined;
  const of = turned ? s.goal.line : s.answer;
  const y = (v: number): number | undefined => {
    if (turned)
      return lineAt(
        s,
        of,
        new Map([...w.values].filter(([k]) => quantityOf(s, k) !== undefined).map(([k, n]) => [k, k === along ? v : n])),
      );
    return s.free === undefined ? lineAt(s, of, new Map([[along, v]])) : worked(s, new Map([[along, v]])).values.get(s.answer);
  };
  const r = rangeOf(x, at);
  const points: Point[] = [];
  for (let i = 0; clean(r.low + i * r.step) <= r.high + TINY; i += 1) {
    const v = clean(r.low + i * r.step);
    const h = y(v);
    if (h !== undefined) points.push({ x: v, y: clean(h) });
  }
  if (points.length < 3) return undefined;
  const here = y(at);
  const level = turned ? s.goal.value : undefined;
  const cross = turned ? w.exact : crossing(points);
  const turnY = turned ? level : cross === undefined ? undefined : 0;
  return {
    along,
    of,
    points,
    ...(here !== undefined ? { now: { x: at, y: clean(here) } } : {}),
    ...(cross !== undefined && turnY !== undefined ? { turn: { x: clean(cross), y: turnY } } : {}),
    ...(level !== undefined ? { level } : {}),
  };
}
/** Where a line goes through nothing, between two of its points. */
function crossing(points: readonly Point[]): number | undefined {
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1]!, points[i]!];
    if (a.y === 0 && i > 1) return a.x;
    if ((a.y < 0 && b.y > 0) || (a.y > 0 && b.y < 0)) return clean(a.x + ((b.x - a.x) * -a.y) / (b.y - a.y));
  }
  return undefined;
}
