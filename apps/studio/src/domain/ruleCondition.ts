/**
 * An organisation rule's "when", built from choices and read back in words. The platform reads the condition in its small
 * expression language over a row's columns (`claims_last_year > 3 && product == 'Landlord'`); a person picks a column, a
 * comparison and a value instead of writing it. Pure logic: no React, no requests.
 */

/** A column's name as a rule names it (the platform's `factName`): `Claims Last Year` → `claims_last_year`. */
export const factName = (header: string): string =>
  header
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, '_$1');

export const COMPARISONS = [
  { op: '==', words: 'is' },
  { op: '!=', words: 'is not' },
  { op: '>', words: 'is more than' },
  { op: '<', words: 'is less than' },
  { op: '>=', words: 'is at least' },
  { op: '<=', words: 'is at most' },
] as const;
export type Comparison = (typeof COMPARISONS)[number]['op'];

export interface Condition {
  readonly column: string;
  readonly op: Comparison;
  readonly value: string;
}

const NUMBER = /^[-+]?\d[\d,]*(?:\.\d+)?$/;

/** A value as the platform reads a row's value: yes/no as true/false, numbers as numbers, anything else as text. */
export function literal(value: string): string {
  const v = value.trim();
  const l = v.toLowerCase();
  if (l === 'yes' || l === 'true') return 'true';
  if (l === 'no' || l === 'false') return 'false';
  if (NUMBER.test(v)) return v.replace(/,/g, '');
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** The conditions, all of which must hold, as the platform's expression; empty when one is incomplete. */
export function expressionOf(conditions: readonly Condition[]): string {
  if (conditions.length === 0 || conditions.some((c) => c.column.trim() === '' || c.value.trim() === '')) return '';
  return conditions.map((c) => `${factName(c.column)} ${c.op} ${literal(c.value)}`).join(' && ');
}

/** A comparison that needs a number cannot take text (`product > 'Home'` is never true). */
export function conditionProblem(c: Condition): string | undefined {
  if (c.value.trim() === '') return undefined;
  const ordered = c.op === '>' || c.op === '<' || c.op === '>=' || c.op === '<=';
  return ordered && !NUMBER.test(c.value.trim()) ? 'A number, to compare more or less.' : undefined;
}

const TOKEN = /\s*(\|\||&&|==|!=|>=|<=|>|<|\(|\)|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[-+]?\d[\d.]*|[A-Za-z_][A-Za-z0-9_]*)\s*/y;

/**
 * A condition in words, when it is the plain kind the builder writes or close to it (`a == 'x' && b > 3`, with || too); else
 * undefined, and the caller shows the condition as it was written.
 */
export function conditionWords(when: string, headers: readonly string[] = []): string | undefined {
  const byFact = new Map(headers.map((h) => [factName(h), h]));
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < when.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(when);
    if (m === null || m[0] === '') return undefined;
    tokens.push(m[1]!);
    at = TOKEN.lastIndex;
  }
  const parts: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const [name, op, value, join] = [tokens[i], tokens[i + 1], tokens[i + 2], tokens[i + 3]];
    const cmp = COMPARISONS.find((c) => c.op === op);
    if (name === undefined || !/^[A-Za-z_]/.test(name) || cmp === undefined || value === undefined) return undefined;
    const column = byFact.get(name) ?? name.replace(/_/g, ' ');
    const shown =
      value === 'true' ? 'yes' : value === 'false' ? 'no' : /^['"]/.test(value) ? `“${value.slice(1, -1).replace(/\\(.)/g, '$1')}”` : value;
    parts.push(`${column.charAt(0).toUpperCase()}${column.slice(1)} ${cmp.words} ${shown}`);
    if (join === undefined) break;
    if (join !== '&&' && join !== '||') return undefined;
    parts.push(join === '&&' ? 'and' : 'or');
    i += 4;
  }
  return parts.join(' ');
}
