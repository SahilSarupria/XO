/**
 * Phase 1.2 (ADR 0069) — a stored source as `@xo/document-fields` reads it: its text, and the tables it holds. The compiler's own
 * readers open the bytes (the same ones that compile and verify evidence), so a value read here and a value cited as evidence come
 * from the same reading of the same bytes.
 */
import { createDefaultSourceFrontendRegistry, type CanonicalSource, type DocumentSection } from '@xo/compiler';
import type { DocumentInput } from '@xo/document-fields';
import { buildCompilerSourceInput } from '../compilations/source-input-adapter.js';

const registry = createDefaultSourceFrontendRegistry();

/** The compiler's reading of the bytes (for its kind proposals) and the document's text and tables, or why it cannot be read. */
export function readableSource(
  extension: string,
  bytes: Uint8Array,
  name: string,
): { readonly canonical: CanonicalSource; readonly input: DocumentInput } | { readonly problem: string } {
  const ingested = registry.ingest(buildCompilerSourceInput(extension, bytes, name));
  if (!ingested.ok) return { problem: `XO cannot open this ${extension === '' ? 'file' : `${extension} file`}` };
  const input = documentInputFromCanonical(ingested.value);
  return 'problem' in input ? input : { canonical: ingested.value, input };
}

/** The document's text and tables, or why it cannot be read. */
export function documentInputOf(extension: string, bytes: Uint8Array, name: string): DocumentInput | { readonly problem: string } {
  const ingested = registry.ingest(buildCompilerSourceInput(extension, bytes, name));
  if (!ingested.ok) return { problem: 'XO cannot open this document' };
  return documentInputFromCanonical(ingested.value);
}

export const SCANNED =
  'It has no text in it: its pages are pictures (a scan). XO does not read scans yet. Supply the file the sender exported (a spreadsheet or a PDF with text), or set it aside.';

export function documentInputFromCanonical(src: CanonicalSource): DocumentInput | { readonly problem: string } {
  if (src.content.kind !== 'document') return { problem: 'this source has no text XO can read (an image needs reading first)' };
  const c = src.content;
  const tables: { name?: string; rows: string[][] }[] = [];
  // spreadsheets and CSV: each sheet as a grid (a date cell as its date, so it reads as one)
  for (const sheet of c.tables?.sheets ?? []) {
    const width = Math.max(0, ...sheet.rows.flatMap((r) => r.cells.map((x) => x.column)));
    const rows = sheet.rows.map((r) => {
      const out = Array.from({ length: width }, () => '');
      for (const cell of r.cells)
        out[cell.column - 1] = cell.kind === 'date' && cell.date !== undefined ? cell.date.iso.slice(0, 10) : cell.raw;
      return out;
    });
    tables.push({ ...(sheet.name !== undefined ? { name: sheet.name } : {}), rows });
  }
  // tables in PDFs and Word documents: consecutive table rows, split where the source marks a new table
  let current: string[][] | undefined;
  const walk = (s: DocumentSection): void => {
    for (const b of s.blocks) {
      if (b.kind !== 'table_row') {
        current = undefined;
        continue;
      }
      if (current === undefined || b.tableStart === true) {
        current = [];
        tables.push({ rows: current });
      }
      current.push([...b.cells]);
    }
    for (const sub of s.subsections) {
      current = undefined;
      walk(sub);
    }
  };
  // a spreadsheet's sheets are its tables; the parsed document holds the same rows again (dates as serial numbers), so it is
  // walked only for documents with no sheets (PDF, Word)
  if (tables.length === 0) walk(c.parsed.root);
  // a scan: pages of pictures with no text and no tables in them. Said as such, so a person supplies the exported file instead
  if (src.sourceType === 'pdf' && tables.length === 0 && c.plainText.replace(/\s/g, '').length < 40) return { problem: SCANNED };
  return { text: c.plainText, tables };
}
