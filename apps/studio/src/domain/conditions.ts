/**
 * X1 — a decision's checks and safety rules as an expert builds them: a fact, a comparison and a value, joined by "and". Studio
 * writes the condition in the decision trees' expression language and reads it back; a condition it cannot read as clauses (an
 * "or", a calculation) stays as written and is edited as text.
 */
import type { DraftFact, PlainValue } from '../platform/wire-drafts';

export type Op = '==' | '!=' | '<' | '<=' | '>' | '>=';
export interface Clause {
  readonly fact: string;
  readonly op: Op;
  readonly value: PlainValue;
}

export const OPS_FOR: Readonly<Record<DraftFact['type'], readonly Op[]>> = {
  number: ['>', '>=', '<', '<=', '==', '!='],
  string: ['==', '!='],
  boolean: ['=='],
};

export const OP_WORDS: Readonly<Record<Op, string>> = {
  '==': 'is',
  '!=': 'is not',
  '<': 'is less than',
  '<=': 'is at most',
  '>': 'is more than',
  '>=': 'is at least',
};

const literal = (v: PlainValue): string =>
  typeof v === 'number' ? String(v) : typeof v === 'boolean' ? String(v) : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The clauses as an expression: `amount > 5000 && receipt == true`. */
export function exprOf(clauses: readonly Clause[]): string {
  return clauses.map((c) => `${c.fact} ${c.op} ${literal(c.value)}`).join(' && ');
}

const CLAUSE = /^\s*([a-z][a-z0-9_]*)\s*(==|!=|<=|>=|<|>)\s*(-?\d+(?:\.\d+)?|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|true|false)\s*$/;

/** The clauses of a condition, or undefined when it is not a plain "and" of comparisons. */
export function clausesOf(expr: string): Clause[] | undefined {
  if (/\|\||[()?:!](?!=)/.test(expr)) return undefined;
  const parts = expr.split('&&');
  const out: Clause[] = [];
  for (const p of parts) {
    const m = CLAUSE.exec(p);
    if (m === null) return undefined;
    const raw = m[3]!;
    const value: PlainValue =
      raw === 'true' ? true : raw === 'false' ? false : /^['"]/.test(raw) ? raw.slice(1, -1).replace(/\\(.)/g, '$1') : Number(raw);
    out.push({ fact: m[1]!, op: m[2] as Op, value });
  }
  return out.length > 0 ? out : undefined;
}

const human = (name: string, facts: readonly DraftFact[]) => facts.find((f) => f.name === name)?.description || name.replace(/_/g, ' ');

/** A clause as a person reads it: "the refund asked for is more than 5000", "receipt is no". */
export function clauseWords(c: Clause, facts: readonly DraftFact[]): string {
  const v = typeof c.value === 'boolean' ? (c.value ? 'yes' : 'no') : typeof c.value === 'string' ? `“${c.value}”` : String(c.value);
  return `${human(c.fact, facts)} ${OP_WORDS[c.op]} ${v}`;
}

export function conditionWords(expr: string, facts: readonly DraftFact[]): string | undefined {
  const cs = clausesOf(expr);
  return cs === undefined ? undefined : cs.map((c) => clauseWords(c, facts)).join(' and ');
}

/** A value typed into a box, as the fact's type: "12,500" is 12500, "yes" is true. */
export function valueFor(type: DraftFact['type'] | 'outcome', raw: string): PlainValue {
  if (type === 'number') {
    const n = Number(raw.replace(/[,\s₹]/g, ''));
    return Number.isFinite(n) && raw.trim() !== '' ? n : raw;
  }
  if (type === 'boolean') return ['yes', 'true', '1'].includes(raw.trim().toLowerCase());
  return raw;
}

/** A name for something new that is not one of `taken`: `check_3`, `outcome_2`. */
export function freshId(prefix: string, taken: Iterable<string>, separator = '_'): string {
  const t = new Set(taken);
  for (let i = 1; ; i++) if (!t.has(`${prefix}${separator}${i}`)) return `${prefix}${separator}${i}`;
}

/** A fact's name from what a person calls it: "Days since purchase" → days_since_purchase. */
export const factName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(?=\d)/, 'f_')
    .slice(0, 64);
