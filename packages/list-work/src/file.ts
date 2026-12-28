/** ADR 0139 — a list as a file: an Excel workbook whose days are days and whose amounts add up, or a CSV. */
import { crc32, deflateRawSync } from 'node:zlib';
import { columnsOf, type List } from './list.js';
import { readAmount, readDay, serialDay, spaced, type DayForm, type Order } from './values.js';

export interface SheetOut {
  readonly name: string;
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** Cells to be marked, by row and column. */
  readonly marked?: (row: number, column: number) => boolean;
  /** Cells the workbook works out itself: the formula as Excel writes it, what it comes to now, and how it is written. */
  readonly formula?: (row: number, column: number) => CellFormula | undefined;
}
export interface CellFormula {
  readonly f?: string;
  readonly v: number;
  /** A number format, like `"£"#,##0.00`; none for a plain number. */
  readonly as?: string;
}
const x = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
const letters = (k: number): string => (k < 26 ? '' : letters(Math.floor(k / 26) - 1)) + String.fromCharCode(65 + (k % 26));
const DAY_AS: Readonly<Record<DayForm, string>> = {
  'yyyy-mm-dd': 'yyyy\\-mm\\-dd',
  'dd/mm/yyyy': 'dd/mm/yyyy',
  'mm/dd/yyyy': 'mm/dd/yyyy',
  'dd.mm.yyyy': 'dd\\.mm\\.yyyy',
  'dd-mm-yyyy': 'dd\\-mm\\-yyyy',
  'mm-dd-yyyy': 'mm\\-dd\\-yyyy',
  'd mmm yyyy': 'd\\ mmm\\ yyyy',
  'd mmmm yyyy': 'd\\ mmmm\\ yyyy',
  'mmm d, yyyy': 'mmm\\ d\\,\\ yyyy',
  'mmmm d, yyyy': 'mmmm\\ d\\,\\ yyyy',
};
/** Names a workbook takes: 31 letters, none of a few signs, each once. */
export function sheetNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.map((n) => {
    const base = (
      n
        .replace(/[\\/?*[\]:]/g, ' ')
        .replace(/^'|'$/g, '')
        .replace(/\s+/g, ' ')
        .trim() || 'Sheet'
    ).slice(0, 31);
    let out = base;
    for (let i = 2; seen.has(out.toLowerCase()); i++) out = `${base.slice(0, 31 - String(i).length - 3)} (${i})`;
    seen.add(out.toLowerCase());
    return out;
  });
}

export function excel(sheets: readonly SheetOut[]): Buffer {
  const formats: string[] = [];
  const style = new Map<string, number>();
  // 0 plain, 1 heading, 2 wrapped; then one for each way a number or a day is written, plain and marked
  const xfs = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>',
  ];
  const styleOf = (code: string, marked: boolean): number => {
    const key = `${marked ? 'm' : ''}${code}`;
    const have = style.get(key);
    if (have !== undefined) return have;
    let id = 0;
    if (code === '@') id = 49;
    else if (code !== '') {
      const i = formats.indexOf(code);
      id = 164 + (i >= 0 ? i : formats.push(code) - 1);
    }
    xfs.push(
      `<xf numFmtId="${id}" fontId="0" fillId="${marked ? 3 : 0}" borderId="0" xfId="0"${id !== 0 ? ' applyNumberFormat="1"' : ''}${marked ? ' applyFill="1"' : ''}/>`,
    );
    style.set(key, xfs.length - 1);
    return xfs.length - 1;
  };
  const names = sheetNames(sheets.map((s) => s.name));
  const parts: { path: string; text: string }[] = [];
  sheets.forEach((s, n) => {
    const l: List = {
      key: '',
      file: '',
      name: '',
      head: s.head,
      rows: s.rows.map((cells, i) => ({ at: i + 2, cells })),
      empty: [],
      above: [],
    };
    const cols = columnsOf(l);
    const width = s.head.map((h, k) =>
      Math.min(48, Math.max(8, h.length + 3, ...s.rows.slice(0, 300).map((r) => (r[k] ?? '').length + 2))),
    );
    const cell = (v: string, r: number, k: number): string => {
      const ref = `${letters(k)}${r + 2}`;
      const marked = s.marked?.(r, k) === true;
      const own = s.formula?.(r, k);
      if (own !== undefined && Number.isFinite(own.v))
        return `<c r="${ref}" s="${styleOf(own.as ?? '', marked)}">${own.f !== undefined ? `<f>${x(own.f)}</f>` : ''}<v>${own.v}</v></c>`;
      const t = v;
      if (t === '') return marked ? `<c r="${ref}" s="${styleOf('', true)}"/>` : '';
      const c = cols[k]!;
      if (c.is === 'day') {
        const order: Order | undefined = c.order === 'dmy' || c.order === 'mdy' ? c.order : undefined;
        const d = readDay(t, order);
        // a day before 1900 or one that could be two is kept as it is written
        if (
          d !== undefined &&
          d.or === undefined &&
          d.form !== 'serial' &&
          d.n >= -25_508 &&
          !/\d[:.]\d{2}\s*(?:am|pm)?$/i.test(t.replace(/^\S+/, ''))
        )
          return `<c r="${ref}" s="${styleOf(DAY_AS[d.form], marked)}"><v>${d.n + 25_569}</v></c>`;
        const n = serialDay(t);
        if (n !== undefined) return `<c r="${ref}" s="${styleOf(DAY_AS['yyyy-mm-dd'], marked)}"><v>${n + 25_569}</v></c>`;
      }
      if (c.is === 'amount') {
        const a = readAmount(t);
        const digits = t.replace(/\D/g, '');
        if (a !== undefined && digits.length <= 15 && !/^-?0\d/.test(t.trim())) {
          const two = /[.,]\d{2}\D*$/.test(t);
          const grouped = /\d,\d{2,3}/.test(t);
          const base = `${grouped ? '#,##' : ''}0${two ? '.00' : /[.,]\d+\D*$/.test(t) && !grouped ? `.${'0'.repeat(Math.min(6, /[.,](\d+)\D*$/.exec(t)![1]!.length))}` : ''}`;
          const code =
            a.percent === true
              ? `${base}%`
              : a.sign !== undefined
                ? `"${a.sign}${/^[A-Z]/.test(a.sign) ? ' ' : ''}"${base}`
                : grouped || two
                  ? base
                  : '';
          return `<c r="${ref}" s="${styleOf(code, marked)}"><v>${a.percent === true ? a.n / 100 : a.n}</v></c>`;
        }
      }
      // a code with a nought in front, a long number, a phone: text, or the sheet would change it
      const asText = /^[+0-9]/.test(t.trim());
      return `<c r="${ref}" s="${styleOf(asText ? '@' : '', marked)}" t="inlineStr"><is><t xml:space="preserve">${x(t)}</t></is></c>`;
    };
    const headRow = `<row r="1">${s.head.map((h, k) => `<c r="${letters(k)}1" s="1" t="inlineStr"><is><t xml:space="preserve">${x(h)}</t></is></c>`).join('')}</row>`;
    const rows = s.rows.map((r, i) => `<row r="${i + 2}">${s.head.map((_, k) => cell(r[k] ?? '', i, k)).join('')}</row>`).join('');
    const last = `${letters(Math.max(0, s.head.length - 1))}${s.rows.length + 1}`;
    parts.push({
      path: `xl/worksheets/sheet${n + 1}.xml`,
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"${n === 0 ? ' tabSelected="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${width.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${headRow}${rows}</sheetData>${s.rows.length > 0 ? `<autoFilter ref="A1:${last}"/>` : ''}</worksheet>`,
    });
  });
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.length > 0 ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${x(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF3F1"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF1D6"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs></styleSheet>`;
  const ns = 'http://schemas.openxmlformats.org';
  return zip([
    {
      path: '[Content_Types].xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    },
    {
      path: '_rels/.rels',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      path: 'xl/workbook.xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${names.map((s, i) => `<sheet name="${x(s)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      path: 'xl/_rels/workbook.xml.rels',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { path: 'xl/styles.xml', text: styles },
    ...parts,
  ]);
}

function zip(files: readonly { readonly path: string; readonly text: string }[]): Buffer {
  const out: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const [name, raw] = [Buffer.from(f.path, 'utf8'), Buffer.from(f.text, 'utf8')];
    const data = deflateRawSync(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(0x5a210000, 10);
    h.writeUInt32LE(crc32(raw), 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    h.copy(c, 6, 4, 30);
    c.writeUInt32LE(at, 42);
    out.push(h, name, data);
    central.push(c, name);
    at += h.length + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, end]);
}

/** A comma between, quotes where they are needed; a cell that a sheet would run as a formula is made text. */
export function csv(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const one = (v: string): string => {
    const t = /^[=@\t\r]|^[+-](?![\d\s().]*$)/.test(v) ? `'${v}` : v;
    return /[",\r\n]|^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return `\ufeff${[head, ...rows].map((r) => r.map(one).join(',')).join('\r\n')}\r\n`;
}
export const cellOf = (s: string): string => spaced(s);
