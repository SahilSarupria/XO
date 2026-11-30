/**
 * Phase 1.2 (ADR 0069) — what to read out of a kind of document, as data. A schema names typed fields (one value each) and tables
 * (repeating rows of typed columns), and the arithmetic the values must satisfy. Domain packs supply schemas (a payment advice, a
 * brokerage statement, an invoice); nothing about any domain is written in code.
 */

export type FieldType = 'text' | 'identifier' | 'number' | 'money' | 'percent' | 'date' | 'enum';
export const FIELD_TYPES: readonly FieldType[] = ['text', 'identifier', 'number', 'money', 'percent', 'date', 'enum'];

export interface FieldDef {
  /** `snake_case`, unique within its schema (or table). */
  readonly name: string;
  readonly type: FieldType;
  /** How a person would say it. */
  readonly label: string;
  /** What it means, for the model and for people. */
  readonly description?: string;
  /** Other names the document may use for it (a column header, a label before a colon). */
  readonly aliases?: readonly string[];
  /** A required field that is not read makes the reading incomplete. */
  readonly required?: boolean;
  /** `enum` only: the allowed values, and words a document may use for each. */
  readonly options?: readonly string[];
  readonly optionAliases?: Readonly<Record<string, readonly string[]>>;
}

export interface TableDef {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly columns: readonly FieldDef[];
  /** Fewer rows than this makes the reading incomplete (default 0). */
  readonly minRows?: number;
}

/**
 * Arithmetic and plausibility the values must satisfy. A failed check never changes a value: the reading is marked for review and
 * the values involved are named.
 * - `sum`: the column of a table adds up to a field.
 * - `row_product`: in every row, `result` = `a` × `b` ÷ `divisor` (for example brokerage = premium × rate ÷ 100).
 * - `row_sum`: in every row, `result` = the sum of `parts` (for example net = gross − tax, written as parts with signs).
 * - `date_order`: one date is not after another.
 */
export type CheckDef =
  | {
      readonly id: string;
      readonly kind: 'sum';
      readonly table: string;
      readonly column: string;
      readonly equals: string;
      readonly tolerance?: number;
    }
  | {
      readonly id: string;
      readonly kind: 'row_product';
      readonly table: string;
      readonly result: string;
      readonly a: string;
      readonly b: string;
      readonly divisor?: number;
      readonly tolerance?: number;
    }
  | {
      readonly id: string;
      readonly kind: 'row_sum';
      readonly table: string;
      readonly result: string;
      readonly parts: readonly { readonly column: string; readonly sign: 1 | -1 }[];
      readonly tolerance?: number;
    }
  | { readonly id: string; readonly kind: 'date_order'; readonly earlier: string; readonly later: string };

export interface DocumentSchema {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  /** What kind of document this reads, in plain words (shown to the model as the task). */
  readonly description: string;
  readonly fields: readonly FieldDef[];
  readonly tables: readonly TableDef[];
  readonly checks: readonly CheckDef[];
  /** How numeric dates are written (`03/11/2026`): day first by default. */
  readonly dateOrder?: 'DMY' | 'MDY' | 'YMD';
  /** The currency a money value is in when the document does not say (an ISO code). */
  readonly currency?: string;
}

const NAME = /^[a-z][a-z0-9_]{0,63}$/;
const ID = /^[a-z][a-z0-9_.-]{0,99}$/;

export class SchemaError extends Error {
  override readonly name = 'SchemaError';
}

/** Validates a schema from outside (a domain pack, a request); the message names the first problem. */
export function validateSchema(v: unknown): DocumentSchema {
  const bad = (m: string): never => {
    throw new SchemaError(m);
  };
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('a schema is an object');
  const s = v as Record<string, unknown>;
  if (typeof s['id'] !== 'string' || !ID.test(s['id'])) bad('"id" is lower case letters, digits, dots, dashes and underscores');
  if (!Number.isInteger(s['version']) || (s['version'] as number) < 1) bad('"version" is a whole number from 1');
  if (typeof s['label'] !== 'string' || s['label'].trim() === '' || s['label'].length > 200) bad('"label" is a short name');
  if (typeof s['description'] !== 'string' || s['description'].length > 2000) bad('"description" says what the document is');
  const field = (f: unknown, at: string): FieldDef => {
    if (typeof f !== 'object' || f === null) return bad(`${at} is an object`);
    const o = f as Record<string, unknown>;
    if (typeof o['name'] !== 'string' || !NAME.test(o['name'])) bad(`${at}.name is snake_case`);
    if (!FIELD_TYPES.includes(o['type'] as FieldType)) bad(`${at}.type is one of ${FIELD_TYPES.join(', ')}`);
    if (typeof o['label'] !== 'string' || o['label'].trim() === '') bad(`${at}.label is required`);
    const strs = (k: string, max: number) => {
      const x = o[k];
      if (x === undefined) return;
      if (!Array.isArray(x) || x.length > max || x.some((y) => typeof y !== 'string' || y.trim() === '' || y.length > 200))
        bad(`${at}.${k} is a list of words`);
    };
    strs('aliases', 30);
    strs('options', 50);
    if (o['type'] === 'enum' && (!Array.isArray(o['options']) || o['options'].length === 0)) bad(`${at} is an enum without options`);
    if (o['type'] !== 'enum' && o['options'] !== undefined) bad(`${at} has options but is not an enum`);
    return o as unknown as FieldDef;
  };
  const unique = (names: string[], at: string) => {
    if (new Set(names).size !== names.length) bad(`${at} has a name twice`);
  };
  if (!Array.isArray(s['fields']) || s['fields'].length > 100) bad('"fields" is a list (at most 100)');
  const fields = (s['fields'] as unknown[]).map((f, i) => field(f, `fields[${i}]`));
  unique(
    fields.map((f) => f.name),
    'fields',
  );
  if (!Array.isArray(s['tables']) || s['tables'].length > 10) bad('"tables" is a list (at most 10)');
  const tables = (s['tables'] as unknown[]).map((t, i) => {
    if (typeof t !== 'object' || t === null) return bad(`tables[${i}] is an object`);
    const o = t as Record<string, unknown>;
    if (typeof o['name'] !== 'string' || !NAME.test(o['name'])) bad(`tables[${i}].name is snake_case`);
    if (typeof o['label'] !== 'string' || o['label'].trim() === '') bad(`tables[${i}].label is required`);
    if (!Array.isArray(o['columns']) || o['columns'].length === 0 || o['columns'].length > 40) bad(`tables[${i}].columns is a list`);
    const cols = (o['columns'] as unknown[]).map((c, j) => field(c, `tables[${i}].columns[${j}]`));
    unique(
      cols.map((c) => c.name),
      `tables[${i}].columns`,
    );
    return o as unknown as TableDef;
  });
  unique([...fields.map((f) => f.name), ...tables.map((t) => t.name)], 'the schema');
  if (!Array.isArray(s['checks']) || s['checks'].length > 50) bad('"checks" is a list (at most 50)');
  const fieldType = (n: string) => fields.find((f) => f.name === n)?.type;
  const col = (t: string, c: string) => tables.find((x) => x.name === t)?.columns.find((x) => x.name === c)?.type;
  const numeric = (t: FieldType | undefined) => t === 'number' || t === 'money' || t === 'percent';
  for (const [i, c] of (s['checks'] as Record<string, unknown>[]).entries()) {
    const at = `checks[${i}]`;
    if (typeof c?.['id'] !== 'string' || !NAME.test(c['id'])) bad(`${at}.id is snake_case`);
    switch (c['kind']) {
      case 'sum':
        if (!numeric(col(String(c['table']), String(c['column']))) || !numeric(fieldType(String(c['equals']))))
          bad(`${at}: a sum adds a numeric column to a numeric field`);
        break;
      case 'row_product':
        for (const k of ['result', 'a', 'b'])
          if (!numeric(col(String(c['table']), String(c[k])))) bad(`${at}.${k} is a numeric column of ${String(c['table'])}`);
        break;
      case 'row_sum':
        if (!numeric(col(String(c['table']), String(c['result'])))) bad(`${at}.result is a numeric column`);
        if (
          !Array.isArray(c['parts']) ||
          (c['parts'] as Record<string, unknown>[]).some(
            (p) => !numeric(col(String(c['table']), String(p?.['column']))) || (p['sign'] !== 1 && p['sign'] !== -1),
          )
        )
          bad(`${at}.parts are numeric columns with a sign of 1 or -1`);
        break;
      case 'date_order':
        if (fieldType(String(c['earlier'])) !== 'date' || fieldType(String(c['later'])) !== 'date') bad(`${at} compares two date fields`);
        break;
      default:
        bad(`${at}.kind is sum, row_product, row_sum or date_order`);
    }
  }
  if (s['dateOrder'] !== undefined && !['DMY', 'MDY', 'YMD'].includes(s['dateOrder'] as string)) bad('"dateOrder" is DMY, MDY or YMD');
  if (s['currency'] !== undefined && (typeof s['currency'] !== 'string' || !/^[A-Z]{3}$/.test(s['currency'])))
    bad('"currency" is an ISO code');
  return s as unknown as DocumentSchema;
}
