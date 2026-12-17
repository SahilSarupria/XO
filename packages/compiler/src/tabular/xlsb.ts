/**
 * Understanding workstream, D5 (ADR 0079) — the Excel binary workbook (.xlsb), read into the same typed cells as .xlsx, so
 * everything downstream (discovery, field reading, evidence) treats both alike. The parts are BIFF12 records (MS-XLSB): a record is
 * a variable-length type (1–2 bytes, 7 bits each) and a variable-length size (1–4 bytes), then its payload.
 *
 * Read: the sheets and their visibility (workbook.bin), the date system, shared strings, number formats (to mark date cells exactly
 * as .xlsx does: only where the cell's own format is a date), every cell kind (blank, RK and IEEE numbers, strings, booleans,
 * errors, and formula results as cached, never evaluated), and merged ranges. Hostile input is refused loudly, as for .xlsx: the
 * hardened ZIP reader's limits, records that run past their part, string lengths past the cell limit, and the tabular limits.
 */
import { readCentralDirectory, readZipEntry, type ZipEntry } from '../sources/zip-reader.js';
import { TABULAR_LIMITS, type TabularLimits } from './limits.js';
import { cellRef } from './refs.js';
import type { SheetGrid, TabularCell, TabularFinding } from './types.js';
import { decodeXmlEntities, isDateFormatCode, plainNumber, serialToIso, type XlsxWorkbook } from './xlsx.js';

export class XlsbRefusal extends Error {}

const BRT = {
  ROW_HDR: 0,
  CELL_BLANK: 1,
  CELL_RK: 2,
  CELL_ERROR: 3,
  CELL_BOOL: 4,
  CELL_REAL: 5,
  CELL_ST: 6,
  CELL_ISST: 7,
  FMLA_STRING: 8,
  FMLA_NUM: 9,
  FMLA_BOOL: 10,
  FMLA_ERROR: 11,
  SST_ITEM: 19,
  FMT: 44,
  XF: 47,
  WB_PROP: 153,
  BUNDLE_SH: 156,
  MERGE_CELL: 176,
  BEGIN_CELL_XFS: 617,
  END_CELL_XFS: 618,
} as const;

const ERRORS: Readonly<Record<number, string>> = {
  0x00: '#NULL!',
  0x07: '#DIV/0!',
  0x0f: '#VALUE!',
  0x17: '#REF!',
  0x1d: '#NAME?',
  0x24: '#NUM!',
  0x2a: '#N/A',
  0x2b: '#GETTING_DATA',
};

const BUILTIN_DATE_FORMATS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

interface Rec {
  readonly type: number;
  readonly data: Buffer;
}

/** Every record of a part, in order. */
export function* records(buf: Buffer, part: string): Generator<Rec> {
  let at = 0;
  while (at < buf.length) {
    let type = 0;
    for (let i = 0; i < 2; i++) {
      if (at >= buf.length) throw new XlsbRefusal(`the part "${part}" ends inside a record type`);
      const b = buf[at++]!;
      type |= (b & 0x7f) << (7 * i);
      if ((b & 0x80) === 0) break;
    }
    let size = 0;
    for (let i = 0; i < 4; i++) {
      if (at >= buf.length) throw new XlsbRefusal(`the part "${part}" ends inside a record size`);
      const b = buf[at++]!;
      size |= (b & 0x7f) << (7 * i);
      if ((b & 0x80) === 0) break;
    }
    if (at + size > buf.length) throw new XlsbRefusal(`a record in "${part}" runs past the end of the part`);
    yield { type, data: buf.subarray(at, at + size) };
    at += size;
  }
}

/** XLWideString: a 32-bit character count, then UTF-16LE. `null` for the nullable form's 0xFFFFFFFF. */
function wideString(d: Buffer, at: number, limits: TabularLimits): { value: string | null; end: number } {
  if (at + 4 > d.length) throw new XlsbRefusal('a string is cut off');
  const n = d.readUInt32LE(at);
  if (n === 0xffffffff) return { value: null, end: at + 4 };
  if (n > limits.maxCellChars) throw new XlsbRefusal(`a string is longer than ${limits.maxCellChars} characters`);
  const end = at + 4 + n * 2;
  if (end > d.length) throw new XlsbRefusal('a string runs past its record');
  return { value: d.toString('utf16le', at + 4, end), end };
}

/**
 * A sheet declaration (BrtBundleSh): its state and tab id, then its relationship id and its name. Workbooks saved by Excel 2007
 * carry four more bytes before the strings (POI reads them the same way): the layout that reads the record exactly, to its last
 * byte, is the one used.
 */
function sheetDeclaration(d: Buffer, limits: TabularLimits): { rid: string | null; name: string | null } {
  let first: unknown;
  for (const at of [8, 12]) {
    try {
      const rid = wideString(d, at, limits);
      const name = wideString(d, rid.end, limits);
      if (name.end === d.length) return { rid: rid.value, name: name.value };
    } catch (e) {
      first ??= e;
    }
  }
  if (first instanceof XlsbRefusal) throw first;
  throw new XlsbRefusal('a sheet declaration cannot be read');
}

/** An RK number: 30 bits of an integer or of the high half of a double, optionally divided by 100. */
export function rkValue(rk: number): number {
  const x100 = (rk & 1) !== 0;
  let v: number;
  if ((rk & 2) !== 0) v = (rk | 0) >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    v = b.readDoubleLE(0);
  }
  return x100 ? v / 100 : v;
}

const numberText = (n: number): string => (Number.isFinite(n) ? plainNumber(String(n)) : 'NaN');

export function readXlsbParts(bytes: Uint8Array, limits: TabularLimits = TABULAR_LIMITS): XlsxWorkbook {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = readCentralDirectory(buf);
  const bin = (name: string): Buffer | undefined => {
    const e: ZipEntry | undefined = entries.get(name);
    return e === undefined ? undefined : readZipEntry(buf, e);
  };
  const workbook = bin('xl/workbook.bin');
  if (workbook === undefined) throw new XlsbRefusal('the archive has no xl/workbook.bin, so it is not an Excel binary workbook');

  const relsXml = bin('xl/_rels/workbook.bin.rels')?.toString('utf8') ?? '';
  if (/<!DOCTYPE|<!ENTITY/i.test(relsXml)) throw new XlsbRefusal('the workbook relationships declare a DOCTYPE or entities');
  const targets = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]*)"/.exec(m[1] ?? '')?.[1];
    const target = /\bTarget="([^"]*)"/.exec(m[1] ?? '')?.[1];
    if (id !== undefined && target !== undefined)
      targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${decodeXmlEntities(target).replace(/^\.\//, '')}`);
  }

  let dateSystem: 1900 | 1904 = 1900;
  const decls: { name: string; rid: string; hidden: boolean }[] = [];
  for (const r of records(workbook, 'xl/workbook.bin')) {
    if (r.type === BRT.WB_PROP && r.data.length >= 4) dateSystem = (r.data.readUInt32LE(0) & 1) !== 0 ? 1904 : 1900;
    if (r.type === BRT.BUNDLE_SH) {
      if (r.data.length < 8) throw new XlsbRefusal('a sheet declaration is cut off');
      const state = r.data.readUInt32LE(0);
      const { rid, name } = sheetDeclaration(r.data, limits);
      decls.push({ name: name ?? `Sheet${decls.length + 1}`, rid: rid ?? '', hidden: state === 1 || state === 2 });
    }
  }
  if (decls.length > limits.maxSheets) throw new XlsbRefusal(`it has ${decls.length} sheets (limit ${limits.maxSheets})`);

  const shared: string[] = [];
  const sst = bin('xl/sharedStrings.bin');
  if (sst !== undefined)
    for (const r of records(sst, 'xl/sharedStrings.bin'))
      if (r.type === BRT.SST_ITEM) shared.push(wideString(r.data, 1, limits).value ?? '');

  const custom = new Map<number, string>();
  const xfs: { code?: string; date: boolean }[] = [];
  const styles = bin('xl/styles.bin');
  if (styles !== undefined) {
    let inCellXfs = false;
    for (const r of records(styles, 'xl/styles.bin')) {
      if (r.type === BRT.FMT && r.data.length >= 2) custom.set(r.data.readUInt16LE(0), wideString(r.data, 2, limits).value ?? '');
      else if (r.type === BRT.BEGIN_CELL_XFS) inCellXfs = true;
      else if (r.type === BRT.END_CELL_XFS) inCellXfs = false;
      else if (r.type === BRT.XF && inCellXfs && r.data.length >= 4) {
        const id = r.data.readUInt16LE(2);
        const code = custom.get(id);
        xfs.push({
          ...(code !== undefined ? { code } : {}),
          date: code !== undefined ? isDateFormatCode(code) : BUILTIN_DATE_FORMATS.has(id),
        });
      }
    }
  }

  const findings: TabularFinding[] = [];
  const sheets: SheetGrid[] = [];
  let total = 0;
  for (const [i, d] of decls.entries()) {
    const path = targets.get(d.rid);
    if (path === undefined) throw new XlsbRefusal(`sheet "${d.name}" has no resolvable worksheet part`);
    const part = bin(path);
    if (part === undefined) throw new XlsbRefusal(`sheet "${d.name}" points to a missing part "${path}"`);
    if (d.hidden)
      findings.push({
        code: 'HIDDEN_SHEET',
        ref: d.name,
        message: `sheet "${d.name}" is hidden in the workbook; its data was read and is marked hidden`,
      });
    const rows = new Map<number, TabularCell[]>();
    const merges: string[] = [];
    let row = 0;
    for (const r of records(part, path)) {
      if (r.type === BRT.ROW_HDR) {
        if (r.data.length < 4) throw new XlsbRefusal(`a row in sheet "${d.name}" is cut off`);
        row = r.data.readUInt32LE(0) + 1;
        if (row > limits.maxRows) throw new XlsbRefusal(`sheet "${d.name}" has more than ${limits.maxRows} rows`);
        continue;
      }
      if (r.type === BRT.MERGE_CELL && r.data.length >= 16) {
        const [r1, r2, c1, c2] = [0, 4, 8, 12].map((o) => r.data.readUInt32LE(o) + 1) as [number, number, number, number];
        merges.push(`${cellRef(undefined, c1, r1)}:${cellRef(undefined, c2, r2)}`);
        continue;
      }
      if (r.type < BRT.CELL_BLANK || r.type > BRT.FMLA_ERROR) continue;
      if (r.data.length < 8) throw new XlsbRefusal(`a cell in sheet "${d.name}" is cut off`);
      const column = r.data.readUInt32LE(0) + 1;
      if (column > limits.maxColumns) throw new XlsbRefusal(`sheet "${d.name}" has a cell past column ${limits.maxColumns}`);
      const style = xfs[r.data.readUIntLE(4, 3)];
      const v = r.data.subarray(8);
      let raw: string;
      let kind: TabularCell['kind'];
      switch (r.type) {
        case BRT.CELL_BLANK:
          continue;
        case BRT.CELL_RK:
          raw = numberText(rkValue(v.readUInt32LE(0)));
          kind = style?.date === true ? 'date' : 'number';
          break;
        case BRT.CELL_REAL:
        case BRT.FMLA_NUM:
          raw = numberText(v.readDoubleLE(0));
          kind = style?.date === true ? 'date' : 'number';
          break;
        case BRT.CELL_ST:
        case BRT.FMLA_STRING:
          raw = wideString(v, 0, limits).value ?? '';
          kind = 'string';
          break;
        case BRT.CELL_ISST: {
          const idx = v.readUInt32LE(0);
          if (idx >= shared.length)
            throw new XlsbRefusal(`a cell in sheet "${d.name}" points to shared string ${idx}, which does not exist`);
          raw = shared[idx]!;
          kind = 'string';
          break;
        }
        case BRT.CELL_BOOL:
        case BRT.FMLA_BOOL:
          raw = v[0] === 1 ? '1' : '0';
          kind = 'boolean';
          break;
        default:
          raw = ERRORS[v[0] ?? 0] ?? '#ERROR';
          kind = 'error';
      }
      if (raw.length === 0 || raw === 'NaN') continue;
      if (++total > limits.maxCells) throw new XlsbRefusal(`it has more than ${limits.maxCells} values`);
      const serial = kind === 'date' ? Number(raw) : undefined;
      const cells = rows.get(row) ?? [];
      cells.push({
        ref: cellRef(d.name, column, row),
        row,
        column,
        raw,
        kind,
        ...(style?.code !== undefined ? { numberFormat: style.code } : {}),
        ...(serial !== undefined && serial >= 0 ? { date: { serial, system: dateSystem, iso: serialToIso(serial, dateSystem) } } : {}),
      });
      rows.set(row, cells);
    }
    sheets.push({
      name: d.name,
      index: i + 1,
      rows: [...rows.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([n, cells]) => ({ row: n, cells: cells.sort((a, b) => a.column - b.column) })),
      merges,
      ...(d.hidden ? { hidden: true } : {}),
    });
  }
  return { sheets, dateSystem, findings };
}
