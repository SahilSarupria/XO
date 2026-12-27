/** ADR 0139 — the lists in a stored file, each row with the number it has there, and its days and amounts as the file shows them. */
import { listOf, writeAmount, writeDay, type DayForm, type List } from '@xo/list-work';
import { readableSource } from '../document-fields/input.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import type { Where } from '../ways/service.js';

export const LIST_FILES = new Set(['.csv', '.xlsx', '.xlsb']);
const BYTES = 20 * 1024 * 1024;

interface CellIn {
  readonly raw: string;
  readonly kind: string;
  readonly numberFormat?: string;
  readonly date?: { readonly iso: string };
}
/** The way a sheet shows its days, by the code of its number format. */
function dayForm(code: string | undefined): DayForm {
  const f = (code ?? '').toLowerCase().replace(/\[[^\]]*\]|\\|"[^"]*"|;.*$/g, '');
  if (/mmmm/.test(f)) return 'd mmmm yyyy';
  if (/mmm/.test(f)) return 'd mmm yyyy';
  const mark = /[/.-]/.exec(f)?.[0];
  if (/^\s*d/.test(f)) return mark === '.' ? 'dd.mm.yyyy' : mark === '-' ? 'dd-mm-yyyy' : 'dd/mm/yyyy';
  if (/^\s*m/.test(f) && mark === '/') return 'mm/dd/yyyy';
  return 'yyyy-mm-dd';
}
const DAY_MS = 86_400_000;
export function shownCell(c: CellIn): string {
  if (c.kind === 'date' && c.date !== undefined) {
    const t = Date.parse(c.date.iso.slice(0, 10));
    return Number.isNaN(t) ? c.raw : writeDay(Math.round(t / DAY_MS), dayForm(c.numberFormat));
  }
  if (c.kind === 'boolean') return c.raw === '1' ? 'Yes' : 'No';
  if (c.kind === 'number' && c.numberFormat !== undefined) {
    const n = Number(c.raw);
    const sign = /[£$€₹¥]/.exec(c.numberFormat)?.[0];
    if (Number.isFinite(n) && sign !== undefined)
      return writeAmount(n, { sign, cents: /\.0/.test(c.numberFormat), comma: false, ...(sign === '₹' ? { indian: true } : {}) });
    if (Number.isFinite(n) && /%/.test(c.numberFormat)) return `${Number((n * 100).toFixed(4))}%`;
  }
  return c.raw;
}

/** By what the bytes are: a file is read once in this process, however often it is looked at. */
const read = new Map<string, readonly List[]>();
export const listKey = (sourceId: string, sheet: number): string => `${sourceId}:${sheet}`;

/** Every list in a stored file, by the place of its sheet or table; none where it holds no list or cannot be read. */
export async function listsIn(c: Where, record: SourceRecord): Promise<readonly List[]> {
  const k = `${record.sourceId}/${record.digestSha256}`;
  const have = read.get(k);
  if (have !== undefined) return have;
  const bytes = await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).getContent(record.sourceId);
  let out: List[] = [];
  if (bytes.ok && record.byteSize <= BYTES)
    try {
      const r = readableSource(record.extension, bytes.value, record.originalFilename);
      if (!('problem' in r)) {
        const sheets = r.canonical.content.kind === 'document' ? (r.canonical.content.tables?.sheets ?? []) : [];
        const grids =
          sheets.length > 0
            ? sheets.map((sh) => {
                const width = Math.max(0, ...sh.rows.map((row) => row.cells.reduce((m, x) => Math.max(m, x.column), 0)));
                return {
                  sheet: sh.name,
                  rows: sh.rows.map((row) => {
                    const cells = Array.from({ length: width }, () => '');
                    for (const cell of row.cells) cells[cell.column - 1] = shownCell(cell);
                    return { at: row.row, cells };
                  }),
                };
              })
            : (r.input.tables ?? []).map((t) => ({ sheet: t.name, rows: t.rows.map((cells, i) => ({ at: i + 1, cells: [...cells] })) }));
        out = grids.flatMap((g, i) => {
          const l = listOf({
            key: listKey(record.sourceId, i),
            name: record.originalFilename,
            ...(grids.length > 1 && g.sheet !== undefined ? { sheet: g.sheet } : {}),
            rows: g.rows.filter((x) => x.at > 0),
          });
          return l === undefined || l.head.length < 2 ? [] : [l];
        });
      }
    } catch {
      out = [];
    }
  read.set(k, out);
  if (read.size > 60) read.delete(read.keys().next().value!);
  return out;
}
