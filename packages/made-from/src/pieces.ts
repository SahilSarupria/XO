/**
 * ADR 0127 — a finished document as pieces a person would point at: a paragraph, or a row of a table with what each column is called.
 * Every character of a piece knows where it stands in the file, so a figure can be changed in place and everything around it (type,
 * colour, layout) stays as it was. Word, PowerPoint, Excel, web pages, Markdown, text and CSV can be changed; a PDF can only be read.
 */
import { crc32, deflateRawSync } from 'node:zlib';
import { readCentralDirectory, readZipEntry, tabularFromXlsx, ZipFormatError, type ZipEntry } from '@xo/compiler';

export interface Cell {
  readonly from: number;
  readonly to: number;
  /** What its column is called; empty where the table does not say. */
  readonly head: string;
  /** Worked out by the sheet itself, so it is not changed here. */
  readonly formula?: true;
}
export interface Piece {
  readonly id: number;
  readonly text: string;
  /** The heading it stands under. */
  readonly under?: string;
  /** Set for a row of a table. */
  readonly cells?: readonly Cell[];
  /** Where it stands, for a person: "Slide 3", "Sheet: Prices". */
  readonly where?: string;
}
export interface Finished {
  readonly pieces: readonly Piece[];
  /** Whether a figure in it can be changed and the file written again. */
  readonly canChange: boolean;
}
export interface Change {
  readonly piece: number;
  readonly from: number;
  readonly to: number;
  /** What stands there now: a change made for another version of the file is refused. */
  readonly was: string;
  readonly now: string;
}
export const FINISHED = {
  extensions: ['.docx', '.pptx', '.xlsx', '.html', '.htm', '.md', '.txt', '.csv', '.pdf'],
  bytes: 20 * 1024 * 1024,
  pieces: 20_000,
} as const;
export class CannotRead extends Error {}

/** Where each character of a piece stands in its part of the file: its start and its length there. */
interface Placed {
  readonly part: string;
  readonly at: readonly number[];
  readonly len: readonly number[];
}
interface Read extends Finished {
  readonly placed: readonly Placed[];
  readonly parts: ReadonlyMap<string, string>;
  /** How text is written in the file. */
  readonly escape: (s: string) => string;
  readonly zip?: { readonly buf: Buffer; readonly entries: Map<string, ZipEntry> };
  /** Excel: the cell each cell of a piece is, by piece. */
  readonly refs?: readonly (readonly string[])[];
}

// ---- text ---------------------------------------------------------------------------------------------------------------------------

const run = (from: number, n: number): { at: number[]; len: number[] } => ({
  at: Array.from({ length: n }, (_, i) => from + i),
  len: Array.from({ length: n }, () => 1),
});
class Pieces {
  readonly pieces: Piece[] = [];
  readonly placed: Placed[] = [];
  under = '';
  add(text: string, p: Placed, more: Pick<Piece, 'cells' | 'where'> = {}): void {
    if (text.trim() === '' || this.pieces.length >= FINISHED.pieces) return;
    this.pieces.push({ id: this.pieces.length, text, ...(this.under !== '' ? { under: this.under } : {}), ...more });
    this.placed.push(p);
  }
}
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
function fromText(raw: string): Pieces {
  const out = new Pieces();
  let at = raw.startsWith('\uFEFF') ? 1 : 0;
  const lines = raw.slice(at).split('\n');
  let heads: string[] | undefined;
  for (const [i, l] of lines.entries()) {
    const line = l.replace(/\r$/, '');
    const h = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (h !== null) out.under = h[1]!;
    const isRow = line.includes('|') && (heads !== undefined || RULE.test(lines[i + 1] ?? ''));
    if (!isRow) heads = undefined;
    if (isRow && !RULE.test(line)) {
      const cells: { from: number; to: number }[] = [];
      let start = /^\s*\|/.exec(line)?.[0].length ?? 0;
      for (let k = start; k <= line.length; k++)
        if (k === line.length || (line[k] === '|' && line[k - 1] !== '\\')) {
          if (k < line.length || line.slice(start).trim() !== '') cells.push({ from: start, to: k });
          start = k + 1;
        }
      const said = cells.map((c) =>
        line
          .slice(c.from, c.to)
          .replace(/\*\*|__|`/g, '')
          .trim(),
      );
      if (heads === undefined) heads = said;
      out.add(
        line,
        { part: '', ...run(at, line.length) },
        { cells: cells.map((c, k) => ({ ...c, head: said === heads ? '' : (heads![k] ?? '') })) },
      );
    } else if (!isRow) out.add(line, { part: '', ...run(at, line.length) });
    at += l.length + 1;
  }
  return out;
}
function fromCsv(raw: string): Pieces {
  const out = new Pieces();
  const first = raw.split('\n').slice(0, 5).join('\n');
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  let heads: string[] | undefined;
  let [i, row]: [number, { from: number; to: number }[]] = [raw.startsWith('\uFEFF') ? 1 : 0, []];
  let start = i;
  const line = i;
  let from = line;
  const end = (to: number) => {
    const cells = row.map((c) => ({ from: c.from - from, to: c.to - from }));
    const text = raw.slice(from, to);
    const said = cells.map((c) => text.slice(c.from, c.to).trim());
    if (heads === undefined && said.filter((s) => s !== '').length > 1) {
      heads = said;
      out.add(text, { part: '', ...run(from, text.length) }, { cells: cells.map((c) => ({ ...c, head: '' })) });
    } else out.add(text, { part: '', ...run(from, text.length) }, { cells: cells.map((c, k) => ({ ...c, head: heads?.[k] ?? '' })) });
    row = [];
  };
  for (; i <= raw.length; i++) {
    const c = raw[i];
    if (c === '"' && raw.slice(start, i).trim() === '') {
      const open = i + 1;
      let j = open;
      while (j < raw.length && !(raw[j] === '"' && raw[j + 1] !== '"')) j += raw[j] === '"' ? 2 : 1;
      row.push({ from: open, to: j });
      i = j + 1;
      while (i < raw.length && raw[i] !== sep && raw[i] !== '\n') i++;
      start = -1;
    }
    if (i >= raw.length || raw[i] === sep || raw[i] === '\n') {
      if (start !== -1) row.push({ from: start, to: raw[i - 1] === '\r' && raw[i] === '\n' ? i - 1 : i });
      if (i >= raw.length || raw[i] === '\n') {
        end(raw[i - 1] === '\r' ? i - 1 : Math.min(i, raw.length));
        from = i + 1;
      }
      start = i + 1;
    }
  }
  return out;
}

// ---- marked up: Word, PowerPoint, web pages ------------------------------------------------------------------------------------------

const ENTITY: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  euro: '€',
  pound: '£',
  hellip: '…',
  bull: '•',
  rarr: '→',
  times: '×',
};
const code = (b: string): string | undefined => {
  const n = b.startsWith('#x') || b.startsWith('#X') ? parseInt(b.slice(2), 16) : b.startsWith('#') ? parseInt(b.slice(1), 10) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 0xffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCharCode(n) : ENTITY[b];
};
interface Marks {
  /** A piece ends where one of these begins or ends. */
  readonly block: ReadonlySet<string>;
  /** Text counts only inside these; absent: everywhere. */
  readonly text?: ReadonlySet<string>;
  readonly row: string;
  readonly cell: ReadonlySet<string>;
  readonly table: string;
  /** Nothing in these is read. */
  readonly skip: ReadonlySet<string>;
  /** Written as a space. */
  readonly gap: ReadonlySet<string>;
}
const WORD: Marks = {
  block: new Set(['w:p']),
  text: new Set(['w:t']),
  row: 'w:tr',
  cell: new Set(['w:tc']),
  table: 'w:tbl',
  skip: new Set(['w:del', 'mc:Fallback', 'w:instrText']),
  gap: new Set(['w:tab', 'w:br', 'w:cr']),
};
const SLIDE: Marks = {
  ...WORD,
  block: new Set(['a:p']),
  text: new Set(['a:t']),
  row: 'a:tr',
  cell: new Set(['a:tc']),
  table: 'a:tbl',
  skip: new Set(['mc:Fallback']),
  gap: new Set(['a:br', 'a:tab']),
};
const PAGE: Marks = {
  block: new Set(
    'p div li h1 h2 h3 h4 h5 h6 section article header footer main ul ol blockquote pre figcaption caption dt dd title body nav aside button label option summary details form'.split(
      ' ',
    ),
  ),
  row: 'tr',
  cell: new Set(['td', 'th']),
  table: 'table',
  skip: new Set(['script', 'style', 'template', 'noscript', 'svg', 'head']),
  gap: new Set(['br', 'hr']),
};
function fromMarks(raw: string, m: Marks, part: string, out: Pieces, where?: string): void {
  let [text, at, len]: [string, number[], number[]] = ['', [], []];
  let row: { from: number; to: number }[] | undefined;
  let cellFrom = 0;
  let heads: string[] | undefined;
  const outer: (typeof heads | null)[] = [];
  let depth = 0;
  let [skipping, into]: [string | undefined, number] = [undefined, 0];
  let heading = '';
  let title = false;
  let counted = 0;
  const put = (s: string, from: number, n: number) => {
    text += s;
    at.push(from);
    len.push(n);
  };
  const clear = () => ([text, at, len] = ['', [], []]);
  const end = () => {
    if (row !== undefined) return;
    if (heading !== '' && text.trim() !== '') out.under = text.replace(/\s+/g, ' ').trim();
    out.add(text, { part, at, len }, where !== undefined ? { where } : {});
    clear();
  };
  for (let i = 0; i < raw.length;) {
    // "1 < 2" in a web page is no tag
    if (raw[i] !== '<' || !/[a-zA-Z/!?]/.test(raw[i + 1] ?? '')) {
      const next = raw.indexOf('<', i + 1);
      const to = next < 0 ? raw.length : next;
      if (skipping === undefined && (m.text === undefined || counted > 0))
        for (let k = i; k < to;) {
          const e = raw[k] === '&' ? /^&(#x?[0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/.exec(raw.slice(k, k + 12)) : null;
          const said = e !== null ? code(e[1]!) : undefined;
          if (e !== null && said !== undefined) {
            put(said, k, e[0].length);
            k += e[0].length;
          } else {
            // a line break in a web page's source is a space
            const c = raw[k]!;
            if (m.text === undefined && /\s/.test(c) && c !== '\u00a0') {
              if (text !== '' && !/\s$/.test(text)) put(' ', k, 1);
            } else put(c, k, 1);
            k++;
          }
        }
      i = to;
      continue;
    }
    if (raw.startsWith('<!--', i)) {
      const e = raw.indexOf('-->', i);
      i = e < 0 ? raw.length : e + 3;
      continue;
    }
    const gt = raw.indexOf('>', i);
    if (gt < 0) break;
    const t = /^<(\/?)([A-Za-z][A-Za-z0-9:]*)/.exec(raw.slice(i, Math.min(gt + 1, i + 80)));
    const self = raw[gt - 1] === '/';
    i = gt + 1;
    if (t === null) continue;
    const name = m === PAGE ? t[2]!.toLowerCase() : t[2]!;
    const closing = t[1] === '/';
    if (skipping !== undefined) {
      if (name === skipping && !self) into += closing ? -1 : 1;
      if (into === 0) skipping = undefined;
      continue;
    }
    if (m.skip.has(name) && !closing && !self) {
      [skipping, into] = [name, 1];
      continue;
    }
    if (m.text?.has(name) === true && !self) counted += closing ? -1 : 1;
    if (m.gap.has(name) && !closing) {
      if (text !== '') put(' ', gt, 0);
      continue;
    }
    if (name === m.table) {
      if (!closing) {
        end();
        depth++;
        outer.push(heads ?? null);
        heads = undefined;
      } else if (depth > 0) {
        depth--;
        heads = outer.pop() ?? undefined;
      }
      continue;
    }
    if (name === m.row && !self) {
      if (!closing) {
        end();
        [row, cellFrom] = [[], 0];
      } else if (row !== undefined) {
        const cells = row;
        row = undefined;
        const said = cells.map((c) => text.slice(c.from, c.to).replace(/\s+/g, ' ').trim());
        // a box around text is not a table
        if (cells.length > 1) {
          const first = heads === undefined;
          if (first) heads = said;
          out.add(
            text,
            { part, at, len },
            { cells: cells.map((c, k) => ({ ...c, head: first ? '' : (heads![k] ?? '') })), ...(where !== undefined ? { where } : {}) },
          );
        } else out.add(text, { part, at, len }, where !== undefined ? { where } : {});
        clear();
      }
      continue;
    }
    if (m.cell.has(name) && row !== undefined && !self) {
      if (!closing) {
        if (text !== '') put(' ', gt, 0);
        cellFrom = text.length;
      } else row.push({ from: cellFrom, to: text.length });
      continue;
    }
    if (m.block.has(name)) {
      if (row !== undefined) {
        if (text !== '' && closing) put(' ', i, 0);
        continue;
      }
      if (closing || self || m === PAGE) end();
      heading = title && !closing ? 'title' : '';
      if (!closing && m === PAGE && /^h[1-6]$/.test(name)) heading = name;
      continue;
    }
    if (name === 'p:ph') title = /\btype="(?:ctrTitle|title)"/.test(raw.slice(gt - 80 < 0 ? 0 : gt - 80, gt));
    if (name === 'p:sp' && closing) title = false;
    if (name === 'w:pStyle' && /w:val="(?:Heading|Title)/i.test(raw.slice(i - 80 < 0 ? 0 : i - 80, i))) heading = 'style';
  }
  row = undefined;
  end();
}
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---- files ---------------------------------------------------------------------------------------------------------------------------

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
function readFile(extension: string, bytes: Uint8Array, plain?: string): Read {
  const ext = extension.toLowerCase();
  if (ext === '.pdf') {
    if (plain === undefined) throw new CannotRead('this PDF has no text in it');
    const p = fromText(plain);
    return { pieces: p.pieces, placed: p.placed, parts: new Map(), canChange: false, escape: (s) => s };
  }
  if (ext === '.md' || ext === '.txt' || ext === '.csv' || ext === '.html' || ext === '.htm') {
    const raw = decode(bytes);
    const page = ext === '.html' || ext === '.htm';
    let p = new Pieces();
    if (page) fromMarks(raw, PAGE, '', p);
    else p = ext === '.csv' ? fromCsv(raw) : fromText(raw);
    return { pieces: p.pieces, placed: p.placed, parts: new Map([['', raw]]), canChange: true, escape: page ? xml : (s) => s };
  }
  try {
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = readCentralDirectory(buf);
    const text = (n: string) => {
      const e = entries.get(n);
      return e === undefined ? undefined : readZipEntry(buf, e).toString('utf8');
    };
    const zip = { buf, entries };
    const p = new Pieces();
    const parts = new Map<string, string>();
    if (ext === '.docx') {
      for (const n of ['word/document.xml', 'word/footnotes.xml', 'word/endnotes.xml']) {
        const t = text(n);
        if (t === undefined) continue;
        parts.set(n, t);
        fromMarks(t, WORD, n, p);
      }
      if (!parts.has('word/document.xml')) throw new CannotRead('this is not a Word document');
      return { pieces: p.pieces, placed: p.placed, parts, canChange: true, escape: xml, zip };
    }
    if (ext === '.pptx') {
      const slides = [...entries.keys()]
        .flatMap((n) => (/^ppt\/slides\/slide\d+\.xml$/.test(n) ? [{ n, k: Number(/(\d+)\.xml$/.exec(n)![1]) }] : []))
        .sort((a, b) => a.k - b.k);
      if (slides.length === 0) throw new CannotRead('this presentation has no slides');
      for (const { n, k } of slides) {
        const t = text(n)!;
        parts.set(n, t);
        p.under = '';
        fromMarks(t, SLIDE, n, p, `Slide ${k}`);
      }
      return { pieces: p.pieces, placed: p.placed, parts, canChange: true, escape: xml, zip };
    }
    if (ext === '.xlsx') return readWorkbook(bytes, p, parts, zip, text);
  } catch (e) {
    if (e instanceof ZipFormatError) throw new CannotRead(e.message);
    throw e;
  }
  throw new CannotRead(`XO keeps ${FINISHED.extensions.join(', ')} as finished documents, not ${ext === '' ? 'this file' : ext}`);
}
/** A row of a sheet as one line, each cell known by its address. */
function readWorkbook(
  bytes: Uint8Array,
  p: Pieces,
  parts: Map<string, string>,
  zip: { readonly buf: Buffer; readonly entries: Map<string, ZipEntry> },
  text: (n: string) => string | undefined,
): Read {
  const t = tabularFromXlsx(bytes);
  if (!t.ok) throw new CannotRead('this workbook cannot be read');
  const files = sheetFiles(text);
  const refs: string[][] = [];
  for (const s of t.value.sheets) {
    if (s.hidden === true) continue;
    const sets = t.value.recordSets.filter((r) => r.sheet === s.name);
    const headsAt = (row: number, column: number) => {
      const r = sets.find((x) => x.records.some((y) => y.row === row));
      return r?.headerRow === undefined ? '' : (r.columns.find((c) => c.column === column)?.header ?? '');
    };
    for (const row of s.rows) {
      const heads = new Map(row.cells.map((c) => [c.column, headsAt(row.row, c.column)]));
      let line = '';
      const cells: Cell[] = [];
      const own: string[] = [];
      for (const c of row.cells) {
        const said = c.kind === 'date' && c.date !== undefined ? c.date.iso.slice(0, 10) : c.raw;
        if (line !== '') line += '  ';
        cells.push({
          from: line.length,
          to: line.length + said.length,
          head: heads.get(c.column) ?? '',
          ...(c.formula !== undefined ? { formula: true as const } : {}),
        });
        own.push(c.ref.split('!').at(-1)!);
        line += said;
      }
      if (line.trim() === '' || p.pieces.length >= FINISHED.pieces) continue;
      p.add(
        line,
        { part: files.get(s.name ?? '') ?? '', at: [], len: [] },
        { cells, ...(s.name !== undefined ? { where: `Sheet: ${s.name}` } : {}) },
      );
      refs.push(own);
    }
  }
  for (const f of new Set(files.values())) {
    const x = text(f);
    if (x !== undefined) parts.set(f, x);
  }
  return { pieces: p.pieces, placed: p.placed, parts, canChange: true, escape: xml, zip, refs };
}
function sheetFiles(text: (n: string) => string | undefined): Map<string, string> {
  const rels = new Map(
    [...(text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)].flatMap((m) => {
      const [id, target] = [/\bId="([^"]+)"/.exec(m[0])?.[1], /\bTarget="([^"]+)"/.exec(m[0])?.[1]];
      return id === undefined || target === undefined ? [] : [[id, target.startsWith('/') ? target.slice(1) : `xl/${target}`] as const];
    }),
  );
  const out = new Map<string, string>();
  for (const m of (text('xl/workbook.xml') ?? '').matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[0])?.[1];
    const f = rels.get(/\br:id="([^"]+)"/.exec(m[0])?.[1] ?? '');
    if (name !== undefined && f !== undefined)
      out.set(
        name.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITY[e]!),
        f,
      );
  }
  return out;
}

/** `plain`: the text of a PDF, read elsewhere. */
export function readFinished(extension: string, bytes: Uint8Array, plain?: string): Finished {
  const r = readFile(extension, bytes, plain);
  return { pieces: r.pieces, canChange: r.canChange };
}

/** The same file with these figures changed and nothing else. Refused whole if one of them no longer stands where it was. */
export function changeFinished(extension: string, bytes: Uint8Array, changes: readonly Change[]): Uint8Array {
  const r = readFile(extension, bytes);
  if (!r.canChange) throw new CannotRead('this kind of file can be read here but not changed');
  const edits = new Map<string, { from: number; to: number; put: string }[]>();
  const sheets = new Map<string, Map<string, { said: string; whole: boolean }>>();
  for (const [k, c] of changes.entries()) {
    const p = r.pieces[c.piece];
    const at = r.placed[c.piece];
    if (p === undefined || at === undefined || p.text.slice(c.from, c.to) !== c.was || c.from >= c.to)
      throw new CannotRead('the document says something else here than it did: read it again first');
    if (changes.some((o, j) => j < k && o.piece === c.piece && o.from < c.to && c.from < o.to))
      throw new CannotRead('two changes to one place');
    if (r.refs !== undefined) {
      const i = p.cells!.findIndex((x) => c.from >= x.from && c.to <= x.to);
      const cell = p.cells![i];
      if (cell === undefined || cell.formula === true) throw new CannotRead('this cell is worked out by the sheet itself');
      const by = sheets.get(at.part) ?? new Map<string, { said: string; whole: boolean }>();
      const text = by.get(r.refs[c.piece]![i]!)?.said ?? p.text.slice(cell.from, cell.to);
      // from the end, so that an earlier change in the cell does not move this one
      by.set(r.refs[c.piece]![i]!, { said: text.replace(c.was, () => c.now), whole: c.from === cell.from && c.to === cell.to });
      sheets.set(at.part, by);
      continue;
    }
    const list = edits.get(at.part) ?? [];
    const cell = p.cells?.find((x) => c.from >= x.from && c.to <= x.to);
    // in a CSV cell without quotes a comma would begin the next one
    const loose = extension.toLowerCase() === '.csv' && cell !== undefined && p.text[cell.from - 1] !== '"';
    let put: string | undefined = loose ? c.now.replace(/,/g, '') : c.now;
    for (let i = c.from; i < c.to;) {
      let j = i;
      while (j + 1 < c.to && at.at[j + 1] === at.at[j]! + at.len[j]!) j++;
      list.push({ from: at.at[i]!, to: at.at[j]! + at.len[j]!, put: put !== undefined ? r.escape(put) : '' });
      put = undefined;
      i = j + 1;
    }
    edits.set(at.part, list);
  }
  const done = new Map<string, string>();
  for (const [part, list] of edits) {
    let t = r.parts.get(part)!;
    for (const e of [...list].sort((a, b) => b.from - a.from)) t = t.slice(0, e.from) + e.put + t.slice(e.to);
    done.set(part, t);
  }
  for (const [part, cells] of sheets) {
    let t = r.parts.get(part);
    if (t === undefined) throw new CannotRead('this sheet cannot be changed');
    for (const [ref, v] of cells) t = changeCell(t, ref, v.said, v.whole);
    done.set(part, t);
  }
  if (r.zip === undefined) return new TextEncoder().encode(done.get('') ?? r.parts.get('')!);
  if (sheets.size > 0) {
    // the sheet works its formulas out again when it is opened
    const book = readZipEntry(r.zip.buf, r.zip.entries.get('xl/workbook.xml')!).toString('utf8');
    done.set(
      'xl/workbook.xml',
      /<calcPr\b/.test(book)
        ? book.replace(
            /<calcPr\b([^>]*?)\/?>(?:<\/calcPr>)?/,
            (_, a: string) => `<calcPr${a.replace(/\s*fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`,
          )
        : book.replace(/<\/workbook>/, '<calcPr fullCalcOnLoad="1"/></workbook>'),
    );
  }
  return zipWith(r.zip.buf, r.zip.entries, done);
}
const EPOCH = Date.UTC(1899, 11, 30);
function changeCell(sheet: string, ref: string, said: string, whole: boolean): string {
  const at = new RegExp(`<c\\b(?=[^>]*\\br="${ref}")([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`).exec(sheet);
  if (at === null) throw new CannotRead(`cell ${ref} is not where it was`);
  const attrs = at[1]!;
  const kind = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(said);
  let put: string;
  if (kind === 'n' && whole) {
    const n = day !== null ? (Date.parse(`${said}T00:00:00Z`) - EPOCH) / 86_400_000 : Number(said.replace(/,/g, ''));
    if (!Number.isFinite(n)) throw new CannotRead(`cell ${ref} holds a number, and “${said}” is not one`);
    put = `<c${attrs}><v>${n}</v></c>`;
  } else put = `<c${attrs.replace(/\s*\bt="[^"]+"/, '')} t="inlineStr"><is><t xml:space="preserve">${xml(said)}</t></is></c>`;
  return sheet.slice(0, at.index) + put + sheet.slice(at.index + at[0].length);
}
/** The archive as it was, byte for byte, but for the parts that changed. */
function zipWith(buf: Buffer, entries: Map<string, ZipEntry>, changed: ReadonlyMap<string, string>): Uint8Array {
  const [files, central]: [Buffer[], Buffer[]] = [[], []];
  let offset = 0;
  for (const e of entries.values()) {
    const o = e.localOffset;
    const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
    const next = changed.get(e.name);
    const data = next === undefined ? undefined : Buffer.from(next, 'utf8');
    const body = data === undefined ? buf.subarray(start, start + e.compressedSize) : deflateRawSync(data);
    const [method, crc, size] = data === undefined ? [e.method, e.crc, e.uncompressedSize] : [8, crc32(data) >>> 0, data.length];
    const name = Buffer.from(e.name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(method, 8);
    head.writeUInt32LE(0x00210000, 10);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(size, 22);
    head.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(0x00210000, 12);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(size, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    files.push(head, name, body);
    central.push(c, name);
    offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.size, 8);
  end.writeUInt16LE(entries.size, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...files, dir, end]));
}
