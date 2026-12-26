import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import {
  CannotRead,
  changeFinished,
  check,
  dayOf,
  figuresIn,
  groupingOf,
  readFinished,
  Shelf,
  trace,
  writeLike,
  type Source,
} from '../src/index.js';
import { measure } from './measure.js';

const bytes = (s: string) => new TextEncoder().encode(s);
export function zip(files: Record<string, string>): Uint8Array {
  const [out, dir]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [n, t] of Object.entries(files)) {
    const [name, data] = [Buffer.from(n), Buffer.from(t)];
    const body = deflateRawSync(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(data) >>> 0, 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    h.copy(c, 10, 8, 30);
    c.writeUInt32LE(at, 42);
    out.push(h, name, body);
    dir.push(c, name);
    at += 30 + name.length + body.length;
  }
  const d = Buffer.concat(dir);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(Object.keys(files).length, 8);
  e.writeUInt16LE(Object.keys(files).length, 10);
  e.writeUInt32LE(d.length, 12);
  e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...out, d, e]));
}

test('figures are read with where they stand, and what only looks like one is none', () => {
  const raws = (s: string) => figuresIn(s).map((f) => `${f.raw}=${f.n}`);
  assert.deepEqual(raws('Total sales were ₹1,24,500 in 2026, up 12% (from 1.2 lakh).'), ['₹1,24,500=124500', '12%=12', '1.2 lakh=120000']);
  assert.deepEqual(raws('1. See INV-204, v1.2.3, 10-12 days, the 3rd floor, call 9876543210'), []);
  assert.deepEqual(raws('Loss (1,200.50) and -45'), ['(1,200.50)=-1200.5', '-45=-45']);
  assert.deepEqual(raws('by 14 March 2027 at 6:30 pm'), [`14 March 2027=${dayOf('2027-03-14')}`, '6:30 pm=1110']);
});

test('another value is written the way the one before was', () => {
  const as = (raw: string, n: number, usual: 'indian' | 'western' = 'indian') => writeLike(figuresIn(raw)[0]!, n, usual);
  assert.equal(as('₹1,18,200', 124500), '₹1,24,500');
  assert.equal(as('$118,200.00', 1245000.5, 'western'), '$1,245,000.50');
  assert.equal(as('1.2 lakh', 131200), '1.3 lakh');
  assert.equal(as('34.0%', 33.868), '33.9%');
  assert.equal(as('(1,200)', 90), '90');
  assert.equal(as('Mar 3, 2027', dayOf('2027-04-21')), 'Apr 21, 2027');
  assert.equal(as('14th March 2027', dayOf('2027-05-01')), '1st May 2027');
  assert.equal(as('03/04/2027', dayOf('2027-12-25')), '25/12/2027');
  assert.equal(as('6:30 PM', 9 * 60), '9:00 AM');
  assert.equal(groupingOf(['₹24,500', 'and 1,18,200']), 'indian');
  assert.equal(groupingOf(['$24,500', 'and 118,200']), 'western');
});

const DOCX = {
  '[Content_Types].xml': '<Types/>',
  'word/document.xml':
    '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Sales &amp; costs</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">We sold </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>₹27,1</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>5,568</w:t></w:r><w:r><w:t xml:space="preserve"> in November.</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Sales</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>North</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4,200</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
};
test('a figure in a Word document is changed in place, across runs, and everything else stays byte for byte', () => {
  const b = zip(DOCX);
  const d = readFinished('.docx', b);
  assert.deepEqual(
    d.pieces.map((p) => p.text.trim()),
    ['Sales & costs', 'We sold ₹27,15,568 in November.', 'Region  Sales', 'North  4,200'],
  );
  assert.deepEqual(
    d.pieces[3]!.cells!.map((c) => c.head),
    ['Region', 'Sales'],
  );
  const [f, g] = [figuresIn(d.pieces[1]!.text)[0]!, figuresIn(d.pieces[3]!.text)[0]!];
  const out = changeFinished('.docx', b, [
    { piece: 1, from: f.from, to: f.to, was: f.raw, now: '₹28,27,567' },
    { piece: 3, from: g.from, to: g.to, was: g.raw, now: '5,100' },
  ]);
  assert.deepEqual(
    readFinished('.docx', out).pieces.map((p) => p.text.trim()),
    ['Sales & costs', 'We sold ₹28,27,567 in November.', 'Region  Sales', 'North  5,100'],
  );
  assert.throws(() => changeFinished('.docx', b, [{ piece: 1, from: f.from, to: f.to, was: '₹1', now: '₹2' }]), CannotRead);
});

test('slides, web pages, CSV and Markdown the same way; a PDF can only be read', () => {
  const slide = (t: string) =>
    `<p:sld><p:sp><p:nvPr><p:ph type="title"/></p:nvPr><p:txBody><a:p><a:r><a:t>November</a:t></a:r></a:p></p:txBody></p:sp><p:sp><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sp></p:sld>`;
  const files: [string, Uint8Array][] = [
    ['.pptx', zip({ 'ppt/slides/slide2.xml': slide('Second'), 'ppt/slides/slide1.xml': slide('Total 4,200') })],
    ['.html', bytes('<h1>November</h1><p>Total <b>4,</b>200 &amp; 1 < 2</p><script>4,200</script>')],
    ['.md', bytes('# November\n\nTotal 4,200\n')],
    ['.csv', bytes('Name,Amount\nTotal,"4,200"\n')],
  ];
  for (const [ext, b] of files) {
    const d = readFinished(ext, b);
    const at = d.pieces.filter((p) => figuresIn(p.text).some((f) => f.raw === '4,200'));
    assert.equal(at.length, 1, ext);
    const f = figuresIn(at[0]!.text).find((x) => x.raw === '4,200')!;
    const out = changeFinished(ext, b, [{ piece: at[0]!.id, from: f.from, to: f.to, was: f.raw, now: '5,100' }]);
    const again = readFinished(ext, out).pieces;
    assert.equal(again.length, d.pieces.length, ext);
    assert.ok(again.some((p) => p.text.includes('5,100')) && !again.some((p) => p.text.includes('4,200')), ext);
  }
  const pdf = readFinished('.pdf', bytes(''), 'Total 4,200');
  assert.equal(pdf.canChange, false);
  assert.throws(() => changeFinished('.pdf', bytes(''), []), CannotRead);
});

test('what a figure came from is found by the words around it, read again in the next version, and never guessed', () => {
  const src = (north: string, deposit: string): Source[] => [
    {
      key: 'a',
      name: 'sales.csv',
      tables: [
        {
          rows: [
            ['Region', 'Amount'],
            ['North', north],
            ['South', '1300'],
            ['North', '700'],
          ],
        },
      ],
    },
    { key: 'b', name: 'contract.pdf', tables: [], text: `The security deposit payable is ${deposit} on signing.` },
  ];
  const doc = readFinished(
    '.md',
    bytes('North sold 4,900 in all. The security deposit is ₹45,000. We are 4,900 km from home. The van costs ₹45,000.'),
  );
  const { rests, figures } = trace(doc, new Shelf(src('4200', '₹45,000')));
  assert.equal(figures, 4);
  assert.deepEqual(
    rests.map((r) => [r.raw, r.source]),
    [
      ['4,900', 'a'],
      ['₹45,000', 'b'],
    ],
  );
  const later = new Shelf(src('5000', '₹50,000'));
  assert.deepEqual(
    rests.map((r) => check(r, later)),
    [
      { is: 'wrong', n: 5700 },
      { is: 'wrong', n: 50000 },
    ],
  );
  assert.deepEqual(check(rests[1]!, new Shelf([])), { is: 'gone' });
});

test('measured on made-up documents: most of what became wrong is caught with the right value, and nothing true is called wrong', () => {
  const { out } = measure(700_000, 300);
  assert.ok(out.caught / out.changed > 0.95, JSON.stringify(out));
  assert.ok(out.caughtWrongValue <= 3 && out.falseAlarm + out.noiseAlarm <= 1, JSON.stringify(out));
});
