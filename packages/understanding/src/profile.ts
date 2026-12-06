/**
 * The structure of a document's tables: where each table's header row is, what each column holds (shares of each shape), how many
 * records it has, and the label/value pairs above the header (a statement's own details). Structure only: a profile never carries
 * a cell value, so it can be shown, logged and compared without exposing a customer's data.
 */
import type { DocumentInput } from '@xo/document-fields';
import { headerKey } from './text.js';
import { SHAPES, shapeOf, type Shape } from './shapes.js';

export interface ColumnProfile {
  /** 0-based position in the table's rows. */
  readonly index: number;
  /** The header as written (structure, not data). */
  readonly header: string;
  readonly key: string;
  /** Share of data rows with a value. */
  readonly filled: number;
  /** Share of filled cells of each shape. */
  readonly shapes: Readonly<Partial<Record<Shape, number>>>;
  /** The shape of at least 60% of filled cells, or `mixed`. */
  readonly dominant: Shape | 'mixed';
  /** Distinct values over filled cells (1 = every value different: a key candidate). */
  readonly distinct: number;
}

export interface TableProfile {
  readonly table: number;
  readonly name?: string;
  /** 0-based row of the header. */
  readonly headerRow: number;
  readonly columns: readonly ColumnProfile[];
  /** Data rows under the header with at least two values. */
  readonly records: number;
  /** Label cells above the header that are followed by a value (a statement's own details): label key and the value's shape. */
  readonly details: readonly { readonly label: string; readonly key: string; readonly shape: Shape; readonly row: number }[];
}

export interface DocumentProfile {
  readonly tables: readonly TableProfile[];
  /** `Label: value` lines in the text: label key and the value's shape. */
  readonly labels: readonly { readonly label: string; readonly key: string; readonly shape: Shape }[];
}

const filledCells = (row: readonly string[]): number => row.filter((c) => c.trim() !== '').length;
const isWordy = (c: string): boolean => {
  const s = shapeOf(c);
  return s === 'text' || s === 'code';
};

/** The header row: among the first thirty, the one with most word-like cells that rows of values follow. */
export function findHeaderRow(rows: readonly (readonly string[])[]): number | undefined {
  let best: { row: number; score: number } | undefined;
  for (let h = 0; h < Math.min(30, rows.length); h++) {
    const cells = rows[h]!;
    const words = cells.filter((c) => c.trim() !== '' && isWordy(c)).length;
    if (words < 2) continue;
    // a header names columns: most of its filled cells are words, and the next rows are at least half as wide
    if (words < filledCells(cells) * 0.6) continue;
    const below = rows.slice(h + 1, h + 6).filter((r) => filledCells(r) >= Math.max(2, Math.floor(words / 2)));
    if (below.length === 0) continue;
    const valued = below.filter((r) => r.some((c) => c.trim() !== '' && !isWordy(c))).length;
    const score = words + valued * 2;
    if (best === undefined || score > best.score) best = { row: h, score };
  }
  return best?.row;
}

export function profileRows(rows: readonly (readonly string[])[], table = 0, name?: string): TableProfile | undefined {
  const headerRow = findHeaderRow(rows);
  if (headerRow === undefined) return undefined;
  const header = rows[headerRow]!;
  const data = rows.slice(headerRow + 1).filter((r) => filledCells(r) >= 2);
  const columns: ColumnProfile[] = [];
  header.forEach((h, index) => {
    if (h.trim() === '') return;
    const values = data.map((r) => (r[index] ?? '').trim()).filter((v) => v !== '');
    const counts: Partial<Record<Shape, number>> = {};
    for (const v of values) {
      const s = shapeOf(v);
      if (s !== 'empty') counts[s] = (counts[s] ?? 0) + 1;
    }
    const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
    const shares: Partial<Record<Shape, number>> = {};
    for (const s of SHAPES) if (counts[s] !== undefined) shares[s] = round(counts[s]! / total);
    const top = SHAPES.filter((s) => (shares[s] ?? 0) >= 0.6)[0];
    // numbers that are all whole and some fractional read as one kind of amount
    const numeric = (shares.decimal ?? 0) + (shares.integer ?? 0);
    const dominant: Shape | 'mixed' =
      top ?? (numeric >= 0.6 ? ((shares.decimal ?? 0) > 0 ? 'decimal' : 'integer') : total === 0 ? 'empty' : 'mixed');
    columns.push({
      index,
      header: h.trim(),
      key: headerKey(h),
      filled: data.length === 0 ? 0 : round(values.length / data.length),
      shapes: shares,
      dominant,
      distinct: values.length === 0 ? 0 : round(new Set(values.map((v) => v.toUpperCase())).size / values.length),
    });
  });
  const details: { label: string; key: string; shape: Shape; row: number }[] = [];
  rows.slice(0, headerRow).forEach((cells, row) =>
    cells.forEach((c, i) => {
      if (c.trim() === '' || !isWordy(c)) return;
      const next = cells.slice(i + 1).find((x) => x.trim() !== '');
      if (next === undefined) return;
      details.push({ label: c.trim().replace(/[:\s]+$/, ''), key: headerKey(c), shape: shapeOf(next), row });
    }),
  );
  return { table, ...(name !== undefined ? { name } : {}), headerRow, columns, records: data.length, details };
}

/** Every table of a document that has a header row, and the `Label: value` lines of its text. */
export function profileDocument(doc: DocumentInput): DocumentProfile {
  const tables: TableProfile[] = [];
  (doc.tables ?? []).forEach((t, i) => {
    const p = profileRows(t.rows, i, t.name);
    if (p !== undefined) tables.push(p);
  });
  const labels: { label: string; key: string; shape: Shape }[] = [];
  for (const line of doc.text.split(/\r?\n/).slice(0, 400)) {
    const m = /^\s*([^:]{1,80}?)\s*:\s+(.+?)\s*$/.exec(line);
    if (m !== null) labels.push({ label: m[1]!, key: headerKey(m[1]!), shape: shapeOf(m[2]!) });
  }
  return { tables, labels };
}

const round = (n: number): number => Math.round(n * 1000) / 1000;
