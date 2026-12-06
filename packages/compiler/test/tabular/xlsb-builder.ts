/**
 * Test-only: a minimal Excel binary workbook (.xlsb) writer, written from MS-XLSB, so the reader is tested on files with the real
 * record layout (shared strings, RK and IEEE numbers, a date style, booleans, errors, a hidden sheet, a merged range).
 */
import { crc32 } from 'node:zlib';

export type XlsbCell = string | number | boolean | { readonly date: number } | { readonly error: number } | { readonly rk: number } | null;
export interface XlsbSheet {
  readonly name: string;
  readonly rows: readonly (readonly XlsbCell[])[];
  readonly hidden?: boolean;
  readonly merge?: readonly [number, number, number, number];
}

function varint(n: number, max: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < max; i++) {
    const b = n & 0x7f;
    n >>>= 7;
    if (n === 0) {
      out.push(b);
      return out;
    }
    out.push(b | 0x80);
  }
  throw new Error('too large');
}
const rec = (type: number, data: Buffer = Buffer.alloc(0)): Buffer =>
  Buffer.concat([Buffer.from(varint(type, 2)), Buffer.from(varint(data.length, 4)), data]);
const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const wide = (s: string): Buffer => Buffer.concat([u32(s.length), Buffer.from(s, 'utf16le')]);
const cell = (col: number, style: number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeUInt32LE(col);
  b.writeUIntLE(style, 4, 3);
  return b;
};

function zip(entries: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const crc = crc32(e.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, e.data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(e.data.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

export function xlsb(sheets: readonly XlsbSheet[], o: { readonly date1904?: boolean } = {}): Uint8Array {
  const shared: string[] = [];
  const sst = (s: string) => (shared.includes(s) ? shared.indexOf(s) : shared.push(s) - 1);
  const sheetBins = sheets.map((sh) => {
    const out: Buffer[] = [rec(129), rec(145)];
    sh.rows.forEach((cells, r) => {
      out.push(rec(0, Buffer.concat([u32(r), Buffer.alloc(13)])));
      cells.forEach((v, c) => {
        if (v === null) return;
        if (typeof v === 'string') out.push(rec(7, Buffer.concat([cell(c, 0), u32(sst(v))])));
        else if (typeof v === 'boolean') out.push(rec(4, Buffer.concat([cell(c, 0), Buffer.from([v ? 1 : 0])])));
        else if (typeof v === 'number') {
          const d = Buffer.alloc(8);
          d.writeDoubleLE(v);
          out.push(rec(5, Buffer.concat([cell(c, 0), d])));
        } else if ('date' in v) {
          const d = Buffer.alloc(8);
          d.writeDoubleLE(v.date);
          out.push(rec(5, Buffer.concat([cell(c, 1), d])));
        } else if ('rk' in v) out.push(rec(2, Buffer.concat([cell(c, 0), u32(v.rk)])));
        else out.push(rec(3, Buffer.concat([cell(c, 0), Buffer.from([v.error])])));
      });
    });
    out.push(rec(146));
    if (sh.merge !== undefined) out.push(rec(176, Buffer.concat(sh.merge.map(u32))));
    out.push(rec(130));
    return Buffer.concat(out);
  });
  const wbProp = rec(153, Buffer.concat([u32(o.date1904 === true ? 1 : 0), u32(0), wide('')]));
  const bundles = sheets.map((sh, i) =>
    rec(156, Buffer.concat([u32(sh.hidden === true ? 1 : 0), u32(i + 1), wide(`rId${i + 1}`), wide(sh.name)])),
  );
  const workbook = Buffer.concat([rec(131), wbProp, rec(143), ...bundles, rec(144), rec(132)]);
  const sstBin = Buffer.concat([
    rec(159, Buffer.concat([u32(shared.length), u32(shared.length)])),
    ...shared.map((s) => rec(19, Buffer.concat([Buffer.from([0]), wide(s)]))),
    rec(160),
  ]);
  // style 0: General; style 1: a custom date format (id 164)
  const xf = (fmt: number) => rec(47, Buffer.concat([u16(0xffff), u16(fmt), Buffer.alloc(12)]));
  const styles = Buffer.concat([
    rec(278),
    rec(615),
    rec(44, Buffer.concat([u16(164), wide('dd/mm/yyyy')])),
    rec(616),
    rec(617, u32(2)),
    xf(0),
    xf(164),
    rec(618),
    rec(279),
  ]);
  const rels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.bin"/>`,
    )
    .join('')}</Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="bin" ContentType="application/vnd.ms-excel.sheet.binary.macroEnabled.main"/></Types>`;
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(types) },
    { name: 'xl/workbook.bin', data: workbook },
    { name: 'xl/_rels/workbook.bin.rels', data: Buffer.from(rels) },
    { name: 'xl/sharedStrings.bin', data: sstBin },
    { name: 'xl/styles.bin', data: styles },
    ...sheetBins.map((d, i) => ({ name: `xl/worksheets/sheet${i + 1}.bin`, data: d })),
  ]);
}
