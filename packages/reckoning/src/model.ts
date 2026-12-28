/**
 * ADR 0160 — a sum as named quantities and the lines worked out of them. Nothing here is written by a model: a quantity was said, was read from a list of the
 * business, or is worked out by a program.
 */
export type Kind = 'money' | 'percent' | 'number';
export interface Quantity {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  /** What it is counted in: "tickets", "hours", "m²". */
  readonly unit?: string;
  /** What it is paid or counted for: "per ticket", "a month". */
  readonly per?: string;
  /** Nothing where it is still open. */
  readonly value?: number;
  /** The words it was read from. */
  readonly said?: string;
  /** The words that stood before it: "saves us". */
  readonly hint?: string;
  /** There are only whole ones of it: tickets, buses. */
  readonly whole?: true;
  /** Left out of the sum for now. */
  readonly off?: true;
  /** What is taken when it is left out: nothing of a cost, and one of a factor. */
  readonly none?: number;
  /** Read from a list of the business. */
  readonly from?: Figure;
  /** Taken for granted, since nobody said it. */
  readonly guess?: string;
}
/** A figure of the business's own: the question that gives it, and when it was last looked up. */
export interface Figure {
  readonly asked: string;
  readonly list: string;
  readonly words: string;
  readonly at: string;
}
export type Op = '+' | '-' | '*' | '/' | '^';
export type Expr =
  | number
  | { readonly q: string }
  | { readonly line: string }
  | { readonly op: Op; readonly a: Expr; readonly b: Expr }
  /** So many percent of one: 0.2 of "20%". */
  | { readonly share: Expr }
  /** Only whole ones: rounded up. */
  | { readonly up: Expr };
export interface Line {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  readonly unit?: string;
  readonly per?: string;
  readonly expr: Expr;
  readonly whole?: true;
}
export interface Goal {
  readonly line: string;
  readonly op: 'is' | 'least' | 'most';
  readonly value: number;
}
export interface Sum {
  readonly name: string;
  readonly currency?: string;
  readonly quantities: readonly Quantity[];
  readonly lines: readonly Line[];
  /** The line that is the answer; or, where one quantity gives way, that quantity. */
  readonly answer: string;
  readonly free?: string;
  readonly goal?: Goal;
  /** How it was before: "from £3.20 to £3.50". */
  readonly before?: Readonly<Record<string, number>>;
  /** Numbers that were said and are not used, in their own words. */
  readonly unused?: readonly string[];
  /** Where one more cost goes, and what a cost of each is times. */
  readonly adds?: { readonly line: string; readonly each?: string };
}
export const LIMITS = { quantities: 24, lines: 16, name: 80, said: 160, text: 4_000 } as const;
export const quantityOf = (s: Pick<Sum, 'quantities'>, id: string): Quantity | undefined => s.quantities.find((q) => q.id === id);
export const lineOf = (s: Pick<Sum, 'lines'>, id: string): Line | undefined => s.lines.find((l) => l.id === id);

// ---- to write them shortly --------------------------------------------------------------------------------------------------------------------

export const q = (id: string): Expr => ({ q: id });
export const ln = (id: string): Expr => ({ line: id });
const both =
  (op: Op) =>
  (a: Expr, b: Expr): Expr => ({ op, a, b });
export const [plus, minus, times, over, power] = [both('+'), both('-'), both('*'), both('/'), both('^')] as const;
export const share = (e: Expr): Expr => ({ share: e });
export const up = (e: Expr): Expr => ({ up: e });
export const allOf = (list: readonly Expr[], how: (a: Expr, b: Expr) => Expr): Expr =>
  list.length === 0 ? 0 : list.reduce((a, b) => how(a, b));
/** "20% on top", "15% off". */
export const more = (e: Expr, pct: Expr): Expr => times(e, plus(1, share(pct)));
export const less = (e: Expr, pct: Expr): Expr => times(e, minus(1, share(pct)));
