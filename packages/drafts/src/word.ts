/** ADR 0137 — the page as a Word file: headings, lists and tables of its own, so that it can be changed there like any other. */
import { crc32 } from 'node:zlib';
import { cellsOf } from './page.js';

const x = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
/** What is still open is marked in yellow, so that nobody sends it by mistake. */
const runs = (s: string, bold = false): string =>
  s
    .split(/(\[[^[\]\n]{1,160}\])/)
    .filter((p) => p !== '')
    .map((p) => {
      const open = /^\[.+\]$/.test(p);
      const pr = `${bold ? '<w:b/>' : ''}${open ? '<w:highlight w:val="yellow"/>' : ''}`;
      return `<w:r>${pr !== '' ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${x(p)}</w:t></w:r>`;
    })
    .join('');
const para = (
  s: string,
  o: { readonly style?: string; readonly list?: boolean; readonly bold?: boolean; readonly right?: boolean; readonly tight?: boolean } = {},
): string => {
  const pr = [
    o.style !== undefined ? `<w:pStyle w:val="${o.style}"/>` : '',
    o.list === true ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : '',
    o.tight === true ? '<w:spacing w:before="40" w:after="40"/>' : '',
    o.right === true ? '<w:jc w:val="right"/>' : '',
  ].join('');
  return `<w:p>${pr !== '' ? `<w:pPr>${pr}</w:pPr>` : ''}${runs(s, o.bold)}</w:p>`;
};
const FIGURE = /^[\s−(-]*(?:[₹$€£¥]\s?)?[\d,.]+\s?%?\)?$|^\[/;
function table(rows: readonly (readonly string[])[]): string {
  const n = Math.max(...rows.map((r) => r.length));
  const right = Array.from({ length: n }, (_, k) => k > 0 && rows.slice(1).every((r) => (r[k] ?? '') === '' || FIGURE.test(r[k]!)));
  const line =
    '<w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/>';
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${line}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(n)}</w:tblGrid>${rows
    .map((r, i) => {
      const bold = i === 0 || /^total\b/i.test(r[0] ?? '');
      return `<w:tr>${i === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: n }, (_, k) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para(r[k] ?? '', { bold, right: right[k]!, tight: true })}</w:tc>`).join('')}</w:tr>`;
    })
    .join('')}</w:tbl><w:p/>`;
}
function body(text: string): string {
  const out: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.trim() === '') continue;
    if (cellsOf(l) !== undefined) {
      const rows: string[][] = [];
      for (; i < lines.length && cellsOf(lines[i]!) !== undefined; i++) rows.push(cellsOf(lines[i]!)!);
      i--;
      out.push(table(rows));
      continue;
    }
    const h = /^(#{1,2})\s+(.+)$/.exec(l);
    if (h !== null) out.push(para(h[2]!, { style: h[1] === '#' ? 'Heading1' : 'Heading2' }));
    else if (/^-\s+/.test(l)) out.push(para(l.replace(/^-\s+/, ''), { list: true }));
    else out.push(para(l));
  }
  return out.join('');
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const style = (id: string, name: string, size: number, before: number) =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
const STYLES = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style('Heading1', 'heading 1', 34, 0)}${style('Heading2', 'heading 2', 26, 240)}</w:styles>`;
const NUMBERS = `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** A .docx with this text. The same text gives the same bytes. */
export function wordFile(text: string): Uint8Array {
  const parts: readonly (readonly [string, string])[] = [
    [
      '[Content_Types].xml',
      `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ],
    [
      'word/document.xml',
      `${HEAD}<w:document ${W}><w:body>${body(text)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/></Relationships>`,
    ],
    ['word/styles.xml', STYLES],
    ['word/numbering.xml', NUMBERS],
  ];
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, content] of parts) {
    const [n, data] = [Buffer.from(name), Buffer.from(content)];
    const fields = (b: Buffer, o: number) => {
      b.writeUInt16LE(20, o);
      b.writeUInt16LE(0x0800, o + 2);
      // the first of January 1980, so that the same page is the same file
      b.writeUInt16LE(0x21, o + 8);
      b.writeUInt32LE(crc32(data), o + 10);
      b.writeUInt32LE(data.length, o + 14);
      b.writeUInt32LE(data.length, o + 18);
      b.writeUInt16LE(n.length, o + 22);
    };
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    fields(l, 4);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    fields(c, 6);
    c.writeUInt32LE(at, 42);
    local.push(l, n, data);
    central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end]));
}
