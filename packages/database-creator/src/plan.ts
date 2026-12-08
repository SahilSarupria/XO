import { quoted, sqlIdentifier } from './identifiers.js';
import type { Cell, ColumnPlan, DatabasePlan, SourceTable, SqlType, TablePlan } from './types.js';

/** Integers that survive a round trip through a JavaScript number exactly (up to 15 digits, no leading zero). */
const INTEGER_TEXT = /^-?(0|[1-9][0-9]{0,14})$/;
/** Plain decimals. A leading zero or a grouping comma is not a decimal here, so `0012` and `1,23,456` stay text. */
const DECIMAL_TEXT = /^-?(0|[1-9][0-9]{0,14})\.[0-9]{1,12}$/;

/** The SQL type that holds every non-empty value of a column without changing it. Anything unclear is TEXT. */
export function typeOf(values: readonly Cell[]): SqlType {
  let integer = true;
  let real = true;
  let seen = false;
  for (const v of values) {
    if (v === null) continue;
    seen = true;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return 'TEXT';
      if (!Number.isInteger(v) || !Number.isSafeInteger(v)) integer = false;
      continue;
    }
    if (typeof v === 'string') {
      if (!INTEGER_TEXT.test(v)) integer = false;
      if (!INTEGER_TEXT.test(v) && !DECIMAL_TEXT.test(v)) real = false;
      continue;
    }
    return 'TEXT'; // booleans and anything else keep their written form
  }
  if (!seen) return 'TEXT';
  if (integer) return 'INTEGER';
  if (real) return 'REAL';
  return 'TEXT';
}

/** Whether a stored cell can be written as its type without changing its value. Used by the planner, the writer and the read-back check. */
export function fitsType(value: Cell, type: SqlType): boolean {
  if (value === null) return true;
  if (type === 'TEXT') return true;
  if (typeof value === 'number') return Number.isFinite(value) && (type === 'REAL' || Number.isInteger(value));
  if (typeof value === 'string') return type === 'REAL' ? INTEGER_TEXT.test(value) || DECIMAL_TEXT.test(value) : INTEGER_TEXT.test(value);
  return false;
}

/** Plan the database for `tables`: one table per source, one column per header, types inferred from the values. Pure. */
export function planDatabase(tables: readonly SourceTable[]): DatabasePlan {
  const notes: string[] = [];
  const tableNames = new Set<string>();
  const planned: TablePlan[] = tables.map((t, ti) => {
    const columnNames = new Set<string>();
    const name = sqlIdentifier(t.source, tableNames, `table_${ti + 1}`);
    if (t.header.length === 0) notes.push(`${t.source}: no header row; nothing can be planned for it`);
    const width = t.header.length;
    const ragged = t.rows.filter((r) => r.length !== width).length;
    if (ragged > 0)
      notes.push(
        `${t.source}: ${ragged} row(s) have a different number of cells than the header; missing cells are empty, extra cells are not stored`,
      );
    const columns: ColumnPlan[] = t.header.map((header, index) => {
      const values = t.rows.map((r) => (index < r.length ? (r[index] ?? null) : null));
      const type = typeOf(values);
      const nullable = values.some((v) => v === null);
      const present = values.filter((v): v is Exclude<Cell, null> => v !== null);
      const unique = !nullable && new Set(present.map(String)).size === present.length;
      const colName = sqlIdentifier(header, columnNames, `column_${index + 1}`);
      if (type === 'REAL')
        notes.push(
          `${t.source} / ${header}: decimal amounts are stored as floating-point numbers; exact money needs whole minor units (not yet supported)`,
        );
      return { name: colName, source: header, index, type, nullable, unique };
    });
    const key = columns.find((c) => c.unique && !c.nullable);
    return {
      name,
      source: t.source,
      columns,
      rowCount: t.rows.length,
      ...(key !== undefined ? { primaryKey: key.name } : {}),
    };
  });
  return { tables: planned, notes };
}

/** The CREATE TABLE statements for a plan, in order. Identifiers are quoted; no value ever appears in SQL text. */
export function createStatements(plan: DatabasePlan): string[] {
  return plan.tables.map((t) => {
    const cols = t.columns.map((c) => {
      const parts = [quoted(c.name), c.type];
      if (!c.nullable && t.primaryKey !== c.name) parts.push('NOT NULL');
      return parts.join(' ');
    });
    if (t.primaryKey !== undefined) cols.push(`PRIMARY KEY (${quoted(t.primaryKey)})`);
    return `CREATE TABLE ${quoted(t.name)} (${cols.join(', ')})`;
  });
}
