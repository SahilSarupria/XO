/**
 * What of a reading may be used without a person. A reading that is `read` is used whole. One that needs review only because of
 * some rows (a record with no identifier, a cell XO could not read) is used without those rows, and the rows are shown on their own.
 * Totals and subtotals were never records and are counted, not used. A person who accepts a reading as it is accepts it whole.
 */
import type { DocumentReading, ReadValue } from '@xo/document-fields';

export const usableReading = (r: DocumentReading, accepted = false): boolean => accepted || r.status === 'read' || r.rowsUsable === true;

/** The rows of a table that may be used: all of them when accepted, otherwise all but the held ones. */
export function usableRows(
  r: DocumentReading,
  table: string,
  accepted = false,
): { readonly row: Readonly<Record<string, ReadValue>>; readonly index: number }[] {
  const held = new Set(accepted ? [] : (r.heldRows?.[table] ?? []));
  return (r.tables[table] ?? []).map((row, index) => ({ row, index })).filter((x) => !held.has(x.index));
}

/** The document's row number of a read row, when any of its values says where it came from. */
export const documentRowOf = (row: Readonly<Record<string, ReadValue>>): number | undefined =>
  Object.values(row).find((v) => v.at !== undefined)?.at?.row;

/** In words: the rows held and the totals left out, for a person; undefined when there are none. */
export function heldInWords(r: DocumentReading, table: string): string | undefined {
  const held = r.heldRows?.[table] ?? [];
  const summaries = r.summaryRows?.[table] ?? [];
  const parts: string[] = [];
  if (held.length > 0) {
    const rows = held.map((i) => documentRowOf(r.tables[table]?.[i] ?? {})).filter((n): n is number => n !== undefined);
    const why = [
      ...new Set(r.notRead.filter((n) => n.table === table && n.row !== undefined && held.includes(n.row - 1)).map((n) => n.field)),
    ];
    parts.push(
      `${held.length} row${held.length === 1 ? '' : 's'} held for a person${rows.length > 0 ? ` (document row${rows.length === 1 ? '' : 's'} ${rows.join(', ')})` : ''}${why.length > 0 ? `: no ${why.join(' or ').replace(/_/g, ' ')} read` : ''}`,
    );
  }
  if (summaries.length > 0)
    parts.push(
      `${summaries.length} total or subtotal row${summaries.length === 1 ? '' : 's'} left out (document row${summaries.length === 1 ? '' : 's'} ${summaries.join(', ')})`,
    );
  return parts.length > 0 ? parts.join('; ') : undefined;
}
