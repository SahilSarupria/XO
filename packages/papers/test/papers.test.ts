/** ADR 0144, 0145: papers of kinds that have nothing to do with each other, made here line by line, so that what stands on them is known. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addsUp,
  asTaught,
  calmed,
  doubles,
  foundIn,
  groupsOf,
  know,
  linesOf,
  listAll,
  nearly,
  placeOf,
  plain,
  pointedAt,
  readAsk,
  readKnown,
  readPile,
  sameMake,
  framePrints,
  suggest,
  titleOf,
  type Paper,
  type Word,
} from '../src/index.js';

/** Text at a place, in points on an A4 page; letters as wide as they are on the whole. */
type Put = readonly [x: number, y: number, text: string, size?: number, right?: true];
const W = 595;
const H = 842;
export const paper = (puts: readonly Put[], from: 'text' | 'picture' = 'text', sure = 1): Paper => {
  const words: Word[] = [];
  for (const [x, y, text, size = 10, right] of puts) {
    const wide = (s: string) => s.length * size * 0.5;
    let at = right === true ? x - wide(text) : x;
    for (const w of text.split(' ')) {
      const up = /[\p{Lu}\dbdfhklt£$€₹()/%&]/u.test(w) ? 0.72 : 0.5;
      const down = /[gjpqy,;()/@]/.test(w) ? 0.2 : 0;
      words.push({ text: w, x0: at / W, x1: (at + wide(w)) / W, y0: (y - up * size) / H, y1: (y + down * size) / H, sure });
      at += wide(`${w} `);
    }
  }
  return { pages: 1, read: [{ page: 1, width: W, height: H, from, words }] };
};
const bill = (no: string, day: string, due: string, net: string, tax: string, total: string, to = 'Kiln Street Studio') =>
  paper([
    [40, 60, 'Harbour & Finch', 22],
    [40, 78, '12 Quay Street, Leith · 0131 555 0142 · VAT GB 288 4410 21', 8],
    [40, 120, 'Bill to'],
    [40, 134, to],
    [380, 120, 'Invoice number'],
    [550, 120, no, 10, true],
    [380, 134, 'Invoice date'],
    [550, 134, day, 10, true],
    [380, 148, 'Due date'],
    [550, 148, due, 10, true],
    [40, 200, 'Description'],
    [340, 200, 'Qty', 10, true],
    [440, 200, 'Price', 10, true],
    [550, 200, 'Amount', 10, true],
    [40, 216, 'Oak shelf'],
    [340, 216, '2', 10, true],
    [440, 216, '£20.00', 10, true],
    [550, 216, '£40.00', 10, true],
    [40, 232, 'Brass hinge pair'],
    [340, 232, '3', 10, true],
    [440, 232, '£10.00', 10, true],
    [550, 232, '£30.00', 10, true],
    [380, 270, 'Subtotal'],
    [550, 270, net, 10, true],
    [380, 284, 'VAT 20%'],
    [550, 284, tax, 10, true],
    [380, 300, 'Total due', 12],
    [550, 300, total, 12, true],
  ]);
const TWO = [
  { id: 'a', paper: bill('HF-2041', '14 November 2026', '14 December 2026', '£70.00', '£14.00', '£84.00') },
  { id: 'b', paper: bill('HF-2077', '20 November 2026', '20 December 2026', '£100.00', '£20.00', '£120.00', 'Marram House') },
];
const values = (ask: string, papers = TWO) => readPile(papers, readAsk(ask).wants).map((r) => r.values.map((v) => v?.value));

test('what is asked in ordinary words, read off papers, each value with its place', () => {
  assert.deepEqual(values('put these in a table with who sent it, the invoice number, the date and the total'), [
    ['Harbour & Finch', 'HF-2041', '2026-11-14', 84],
    ['Harbour & Finch', 'HF-2077', '2026-11-20', 120],
  ]);
  assert.deepEqual(values('when each one has to be paid, how much tax is on it and who it is to'), [
    ['2026-12-14', 14, 'Kiln Street Studio'],
    ['2026-12-20', 20, 'Marram House'],
  ]);
  const [row] = readPile(TWO, readAsk('the total').wants);
  const at = row!.values[0]!;
  assert.equal(at.label, 'Total due');
  assert.ok(at.doubt === undefined && at.spot.x0 > 0.8 && Math.abs(at.spot.y0 - 0.346) < 0.01, JSON.stringify(at.spot));
  // nothing is made up: what no paper says stays empty
  assert.deepEqual(values('the mileage and the breed'), [
    [undefined, undefined],
    [undefined, undefined],
  ]);
});

test('requests are taken apart: columns, lines, a sum, a list they go into', () => {
  const said = (t: string) => {
    const a = readAsk(t);
    return [a.wants.map((w) => w.title), a.lines, a.sum, a.into];
  };
  assert.deepEqual(said('make a spreadsheet of these'), [[], false, false, undefined]);
  assert.deepEqual(said('can you pull out invoice no, supplier and amount from all of these pdfs'), [
    ['Invoice no', 'Supplier', 'Amount'],
    false,
    false,
    undefined,
  ]);
  assert.deepEqual(said('what do these add up to?'), [['Sender', 'Date', 'Total'], false, true, undefined]);
  assert.deepEqual(said('every item with the price, please'), [['Price'], true, false, undefined]);
  assert.deepEqual(said('add these to my list of bills'), [[], false, false, 'bills']);
  assert.deepEqual(said('type these up for me'), [[], false, false, undefined]);
  assert.deepEqual(said('table of these with date, shop and total, one row per receipt'), [
    ['Date', 'Shop', 'Total'],
    false,
    false,
    undefined,
  ]);
});

test('forms, certificates, letters and agreements say it in their own way', () => {
  const form = paper([
    [40, 60, 'Membership form', 20],
    [40, 100, 'FULL NAME', 7],
    [320, 100, 'DATE OF BIRTH', 7],
    [40, 116, 'Asha Bose', 13],
    [320, 116, '05/11/1990', 13],
    [40, 150, 'MEMBERSHIP TYPE', 7],
    [320, 150, 'START DATE', 7],
    [40, 166, 'Yearly', 13],
    [320, 166, '13/12/2026', 13],
  ]);
  const got = (p: Paper, ask: string) => readPile([{ id: 'x', paper: p }], readAsk(ask).wants)[0]!.values.map((v) => v?.value);
  assert.deepEqual(got(form, 'name, date of birth, membership type and start date'), ['Asha Bose', '1990-11-05', 'Yearly', '2026-12-13']);
  const certificate = paper([
    [180, 80, 'BRIGHTWATER TRAINING'],
    [120, 130, 'Certificate of Achievement', 26],
    [220, 170, 'This is to certify that'],
    [200, 200, 'Ben Hartley', 22],
    [210, 226, 'has successfully completed'],
    [180, 250, 'Emergency First Aid at Work', 15],
    [200, 290, 'Date of award: 3rd October 2026'],
    [200, 306, 'Valid until 3rd October 2029'],
    [200, 340, 'Certificate no. FA120934'],
  ]);
  assert.deepEqual(got(certificate, 'who, which course, when it expires and the certificate number'), [
    'Ben Hartley',
    'Emergency First Aid at Work',
    '2029-10-03',
    'FA120934',
  ]);
  const agreement = paper([
    [150, 60, 'TENANCY AGREEMENT', 18],
    [40, 100, 'THIS AGREEMENT is made on 4 May 2026 between:'],
    [40, 130, '(1) Carla Novak (“the Landlord”); and'],
    [40, 146, '(2) Dev Okafor (“the Tenant”).'],
    [40, 180, '2. Term. The tenancy begins on 18 May 2026 for a fixed term of 12 months.'],
    [40, 196, '3. Rent. The rent is £950.00 per month, payable in advance on the first day of each month.'],
    [40, 212, '4. Deposit. The Tenant shall pay a deposit of £1,090.00 before moving in.'],
  ]);
  assert.deepEqual(got(agreement, 'landlord, tenant, start date, rent and deposit'), [
    'Carla Novak',
    'Dev Okafor',
    '2026-05-18',
    950,
    1090,
  ]);
  const asks = paper([
    [40, 60, 'Application for employment', 16],
    [40, 100, '1. What is your name?'],
    [40, 114, 'Orla Quigley'],
    [40, 140, '2. Which post are you applying for?'],
    [40, 154, 'Night baker'],
    [40, 180, '3. How much notice must you give?'],
    [40, 194, '2 weeks'],
  ]);
  assert.deepEqual(got(asks, 'name, post applied for and notice'), ['Orla Quigley', 'Night baker', '2 weeks']);
});

test('where two values fit, or none is named, a person is asked, with what else it could be', () => {
  const p = paper([
    [40, 60, 'T. Varga Roofing', 18],
    [420, 60, '16 November 2026'],
    [40, 120, 'Following my visit on 12 November 2026 I can do the work.'],
  ]);
  const [r] = readPile([{ id: 'x', paper: p }], readAsk('the date').wants);
  assert.equal(r!.values[0]!.value, '2026-11-16');
  assert.ok(r!.values[0]!.doubt !== undefined, 'no word on the paper says that this is its date');
  // 03/04: nobody can tell which is the month, unless another paper or the business does
  const either = (order?: 'DMY' | 'MDY') =>
    readPile(
      [
        {
          id: 'x',
          paper: paper([
            [40, 60, 'Fenland Power', 20],
            [40, 100, 'Bill date: 03/04/2026'],
          ]),
        },
      ],
      readAsk('the date').wants,
      order !== undefined ? { order } : {},
    )[0]!.values[0]!;
  assert.deepEqual([either().doubt, either('MDY').value, either('MDY').doubt], ['order', '2026-03-04', undefined]);
});

test('columns are suggested by the papers, and different papers are told apart', () => {
  const known = TWO.map((p) => know(p.id, p.paper));
  assert.deepEqual(
    suggest(groupsOf(known)).map((w) => w.title),
    ['Sender', 'Invoice number', 'Bill to', 'Invoice date', 'Due date', 'Subtotal', 'Vat 20%', 'Total due'],
  );
  assert.equal(titleOf(known[0]!), 'Invoices');
  assert.equal(groupsOf(known).length, 1);
});

test('a row for each line, from papers laid out differently', () => {
  const till = paper([
    [60, 40, 'THE COPPER POT', 16],
    [60, 70, '24/07/2026 14:10'],
    [40, 100, '2 Oat latte'],
    [200, 100, '8.40', 10, true],
    [40, 114, '1 Toastie'],
    [200, 114, '4.95', 10, true],
    [40, 128, '10 Cheese scone'],
    [200, 128, '71.30', 10, true],
    [40, 150, 'TOTAL', 13],
    [200, 150, '£84.65', 13, true],
  ]);
  const known = [know('a', TWO[0]!.paper), know('t', till)];
  const all = listAll(known, readAsk('every item with the quantity and amount').wants, (w) => readKnown(known, w));
  assert.deepEqual(
    all.columns.map((c) => c.title),
    ['Sender', 'Date', 'Description', 'Qty', 'Amount'],
  );
  assert.deepEqual(
    all.rows.map((r) => r.cells.slice(2).map((c) => c?.value)),
    [
      ['Oak shelf', 2, 40],
      ['Brass hinge pair', 3, 30],
      ['Oat latte', 2, 8.4],
      ['Toastie', 1, 4.95],
      ['Cheese scone', 10, 71.3],
    ],
  );
  assert.deepEqual(
    all.rows.map((r) => r.id),
    ['a', 'a', 't', 't', 't'],
  );
});

test('shown once: the next paper of that make is read at the same place, and another sender’s is not', () => {
  // the number stands under the name of the sender, with nothing beside it that says what it is
  const slip = (no: string, who: string) =>
    paper([
      [40, 60, 'Spoke & Chain', 20],
      [470, 60, no, 14],
      [40, 100, 'Name'],
      [120, 100, who],
      [40, 116, 'Bike'],
      [120, 116, 'Brompton'],
      [40, 132, 'Collected by'],
      [140, 132, 'the owner'],
    ]);
  const [first, second] = [know('1', slip('1204', 'Asha Bose')), know('2', slip('1377', 'Ben Hartley'))];
  const w = readAsk('ticket number').wants[0]!;
  const p = pointedAt(first, w, { page: 1, x0: 0.8, y0: 0.06, x1: 0.8, y1: 0.065 })!;
  assert.equal(String(p.read.value), '1204');
  assert.equal(String(asTaught(second, w, [p.taught])?.value), '1377');
  assert.ok(sameMake(framePrints(first), framePrints(second)) >= 0.5);
  assert.equal(asTaught(know('x', TWO[0]!.paper), w, [p.taught]), undefined);
  assert.ok(
    !JSON.stringify(p.taught).includes('Spoke') && !JSON.stringify(p.taught).includes('Asha'),
    'what is kept says nothing of the paper',
  );
});

test('a place with no word beside it is found by what stands around it, however long the list above it is', () => {
  // a name in nobody's words, under a list that is longer on one paper than on the next
  const note = (no: string, items: readonly string[], who: string | undefined) => {
    const y = 200 + items.length * 18;
    return paper([
      [40, 60, 'NORTHGATE DAIRY LTD', 20],
      [40, 100, 'Note no.'],
      [140, 100, no],
      [40, 180, 'Goods'],
      [550, 180, 'Amount', 10, true],
      ...items.flatMap((x, i): Put[] => [
        [40, 200 + i * 18, x],
        [550, 200 + i * 18, `£${(i + 2) * 11}.50`, 10, true],
      ]),
      [380, y + 10, 'Total'],
      [550, y + 10, '£99.00', 10, true],
      ...(who === undefined ? [] : [[40, y + 60, who, 13] as Put]),
      [40, y + 76, 'Goods remain ours until paid for', 8],
    ]);
  };
  const w = readAsk('who delivered it').wants[0]!;
  const first = know('1', note('881', ['Whole milk', 'Oat drink', 'Butter'], 'Tomas Varga'));
  const p = pointedAt(first, w, { page: 1, x0: 0.09, y0: 0.37, x1: 0.09, y1: 0.37 })!;
  assert.equal(p.read.value, 'Tomas Varga');
  const on = (items: readonly string[], who?: string) => asTaught(know('2', note('902', items, who)), w, [p.taught]);
  assert.deepEqual([on(['Whole milk'], 'Orla Quigley')?.value, on(['Whole milk'], 'Orla Quigley')?.doubt], ['Orla Quigley', undefined]);
  assert.equal(on(['Milk', 'Cream', 'Butter', 'Eggs', 'Yoghurt'], 'Sana Rahman')?.value, 'Sana Rahman');
  // nobody signed it: nothing is taken for the name
  assert.equal(on(['Whole milk']), undefined);
  assert.ok(!/varga|northgate/i.test(JSON.stringify(p.taught)));
});

test('what a new kind of paper taught: numbers that are not the paper’s own, lists without a head, and names in capitals', () => {
  const roaster = (no: string, day: string, items: readonly (readonly [string, string, string, string])[], total: string) =>
    paper([
      [160, 60, 'CANAL COFFEE ROASTERS', 22],
      [40, 110, `Invoice: ${no}`],
      [200, 110, `Date: ${day}`],
      ...items.flatMap(([a, q, p, x], i): Put[] => [
        [40, 160 + i * 18, a],
        [340, 160 + i * 18, q, 10, true],
        [440, 160 + i * 18, p, 10, true],
        [550, 160 + i * 18, x, 10, true],
      ]),
      [380, 240, 'Total', 12],
      [550, 240, total, 12, true],
      [40, 300, 'Sort code 20-11-43, account 55512340'],
      [480, 40, 'Page 1 of 1', 8],
    ]);
  const pile = [
    {
      id: 'a',
      paper: roaster(
        'CCR5512',
        '1 December 2026',
        [
          ['House blend', '14', '£16.50', '£231.00'],
          ['Decaf', '4', '£18.25', '£73.00'],
        ],
        '£304.00',
      ),
    },
    { id: 'b', paper: roaster('CCR5560', '15 December 2026', [['House blend', '16', '£16.50', '£264.00']], '£264.00') },
  ];
  const { wants } = readAsk('sender, number, date and total');
  const rows = readPile(pile, wants);
  assert.deepEqual(
    rows.map((r) => r.values.map((v) => v?.value)),
    [
      ['Canal Coffee Roasters', 'CCR5512', '2026-12-01', 304],
      ['Canal Coffee Roasters', 'CCR5560', '2026-12-15', 264],
    ],
  );
  // one account number on both would not make them one paper
  const same = rows.map((r) => ({ ...r, values: r.values.map((v, i) => (i === 1 ? { ...v!, value: '55512340' } : v)) }));
  assert.equal(doubles(same, wants).size, 0);
  assert.equal(doubles([rows[0]!, { ...rows[0]!, id: 'again' }], wants).get('again'), 'a');
  // of two amounts on a line the last is what it comes to, and one line is a list where its own sum says so
  const lists = pile.map((x) => linesOf(know(x.id, x.paper))!);
  assert.deepEqual(
    lists[0]!.columns.map((c) => c.title),
    ['What', 'Quantity', 'Price each', 'Amount'],
  );
  assert.deepEqual(
    lists.flatMap((l) => l.rows.map((r) => r.map((c) => c?.value))),
    [
      ['House blend', 14, 16.5, 231],
      ['Decaf', 4, 18.25, 73],
      ['House blend', 16, 16.5, 264],
    ],
  );
  assert.deepEqual(['NORTHGATE DAIRY LTD', 'HOUSE OF LINEN', 'IKEA UK', 'Kiln & Co', 'KPMG'].map(calmed), [
    'Northgate Dairy Ltd',
    'House of Linen',
    'IKEA UK',
    'Kiln & Co',
    'KPMG',
  ]);
  // a business that has them on a list of its own writes them as it does there
  const ours = readPile(pile, wants, { names: new Map([['canalcoffeeroasters', 'Canal Coffee (Bristol)']]) });
  assert.equal(ours[0]!.values[0]?.value, 'Canal Coffee (Bristol)');
  assert.equal(ours[0]!.values[0]?.text, 'CANAL COFFEE ROASTERS');
});

test('requests as people type them', () => {
  const said = (t: string) => readAsk(t).wants.map((w) => w.title);
  assert.deepEqual(said('Can you type up these forms? name, date of birth and phone'), ['Name', 'Date of birth', 'Phone']);
  assert.deepEqual(said('these are the new timesheets, get me employee, week and hours'), ['Employee', 'Week', 'Hours']);
  assert.deepEqual(said('supplier | date | net + vat'), ['Supplier', 'Date', 'Net', 'Vat']);
  assert.deepEqual(said('Receipts from the trip. Need date merchant and total incl. vat'), ['Date', 'Merchant', 'Total incl vat']);
  assert.deepEqual(said('who are these from and when are they due'), ['Sender', 'Due']);
  assert.deepEqual(said('turn these receipts into an expense list'), []);
  assert.deepEqual(readAsk('one row per product, with quantity').lines, true);
  assert.equal(readAsk('how much to renew').wants[0]?.kind, 'money');
});

test('amounts read off a picture: a sign taken for a figure, a point that was lost, and what the sums prove', () => {
  assert.deepEqual(
    [...addsUp([706.02, 127.08, 833.1])].sort((a, b) => a - b),
    [127.08, 706.02, 833.1],
  );
  const shot = paper(
    [
      [40, 60, 'Suryodaya Stationers', 22],
      [40, 120, 'Taxable value 2706.02'],
      [40, 136, 'IGST @ 18% 2127.08'],
      [40, 156, 'Amount payable 2833.10', 14],
    ],
    'picture',
    0.9,
  );
  const r = readPile([{ id: 'x', paper: shot }], readAsk('the total and the tax').wants)[0]!.values;
  assert.deepEqual(
    r.map((v) => [v?.value, v?.doubt]),
    [
      [833.1, undefined],
      [127.08, undefined],
    ],
  );
  const lost = paper(
    [
      [40, 60, 'GREENLEAF', 20],
      [40, 100, 'MILK'],
      [200, 100, '27.20', 10, true],
      [40, 114, 'TEA'],
      [200, 114, '10.32', 10, true],
      [40, 140, 'BALANCE DUE'],
      [200, 140, '£7879', 10, true],
    ],
    'picture',
    0.9,
  );
  const t = readPile([{ id: 'x', paper: lost }], readAsk('the total').wants)[0]!.values[0]!;
  assert.deepEqual([t.value, t.doubt], [78.79, 'blurred']);
});

test('days, amounts, numbers and names as they are written in different places', () => {
  const v = (s: string, order?: 'DMY' | 'MDY') => foundIn(s, order !== undefined ? { order } : {}).map((f) => f.value);
  assert.deepEqual(v('Friday, 5 March 2027, from 15:00')[0], '2027-03-05');
  assert.deepEqual(v('1.234,56 €'), [1234.56]);
  assert.deepEqual(v('₹1,23,456.00'), [123456]);
  assert.deepEqual(v('07/30/2026'), ['2026-07-30']);
  assert.deepEqual(v('07/05/2026', 'MDY'), ['2026-07-05']);
  assert.deepEqual(v('5682 6507 17'), ['5682 6507 17']);
  assert.deepEqual(
    foundIn('attn. Dr Mona Eklund, Leith').map((f) => f.value),
    ['Mona Eklund'],
  );
  assert.ok(nearly(plain('Zara Igbal'), plain('Zara Iqbal')) && !nearly(plain('Ben Cole'), plain('Dan Cole')));
  const k = know('a', TWO[0]!.paper);
  assert.equal(
    placeOf(k, '2026-12-14')
      ?.words.map((w) => w.text)
      .join(' '),
    '14 December 2026',
  );
  assert.equal(placeOf(k, 999), undefined);
});
