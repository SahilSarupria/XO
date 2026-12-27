import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  behind,
  changeView,
  dayNumber,
  draw,
  periodWords,
  readQuestion,
  suggestViews,
  tablesIn,
  titleOf,
  written,
  type OurWord,
  type Table,
  type View,
} from '../src/index.js';

const today = dayNumber('2026-12-26');
const day = (n: number) => new Date((today - n) * 86_400_000).toISOString().slice(0, 10);
const of = <T>(a: readonly T[], i: number): T => a[(i * 7 + (i % 3)) % a.length]!;
const file = (name: string, head: string[], n: number, f: (i: number) => (string | number)[]) =>
  tablesIn({ key: name, name, tables: [{ rows: [head, ...Array.from({ length: n }, (_, i) => f(i).map(String))] }] });
const sales = file('sales.csv', ['Day', 'Shop', 'Takings (£)', 'Bikes sold'], 180, (i) => [
  day(i),
  of(['Leith', 'Cowgate', 'Portobello'], i),
  (400 + ((i * 37) % 300)).toFixed(2),
  i % 9,
]);
const visits = file('appointments.xlsx', ['Appointment no', 'Date', 'Clinician', 'Status', 'Length (min)', 'Patient email'], 120, (i) => [
  `A-${1000 + i}`,
  // some days have more of them than others
  day(Math.floor(i * 0.8)),
  of(['Dr Rao', 'Dr Ellis', 'Nurse Pike'], i),
  of(['Attended', 'Cancelled', 'No show', 'Attended'], i),
  15 * (1 + (i % 4)),
  i % 7 ? `p${i}@x.example` : '',
]);
const gifts = file('donations 2026.csv', ['Received', 'Donor', 'Campaign', 'Amount'], 90, (i) => [
  day(i * 3),
  `Donor ${i % 40}`,
  of(['Winter appeal', 'Roof fund', 'General'], i),
  `$${20 + ((i * 13) % 400)}`,
]);
const bills = file('invoices.xlsx', ['Invoice no', 'Customer', 'Issued on', 'Net amount', 'Tax', 'Gross amount', 'Status'], 60, (i) => [
  `INV-${i + 200}`,
  of(['Asha Traders', 'Birla Mills', 'Chitra & Co', 'Dev Exports'], i),
  day(i * 5),
  `₹${(50_000 + i * 1111).toLocaleString('en-IN')}`,
  `₹${9000 + i * 200}`,
  `₹${(59_000 + i * 1311).toLocaleString('en-IN')}`,
  of(['Paid', 'Overdue', 'Open'], i),
]);
const spending = tablesIn({
  key: 'budget',
  name: 'budget.xlsx',
  tables: [
    {
      name: 'Spending',
      rows: [
        ['Department', 'Jan 2026', 'Feb 2026', 'Mar 2026', 'Total'],
        ['Marketing', '1200', '1300', '900', '3400'],
        ['Travel', '300', '250', '', '550'],
        ['Total', '1500', '1550', '900', '3950'],
      ],
    },
  ],
});
const all = [...sales, ...visits, ...gifts, ...bills, ...spending];
const seen = (q: string, tables: readonly Table[], words: readonly OurWord[] = []): string => {
  const r = readQuestion(q, tables, words, today);
  if (r === undefined) return '-';
  if (!r.ok) return `${r.why} ${r.word}: ${r.choices.map((c) => c.label).join(', ')}`;
  const p = draw(
    r.view,
    tables.find((t) => t.id === r.view.table)!,
    today,
  );
  return `${p.as} | ${p.title} | ${p.value === undefined ? '' : written(p.value, p.unit)}`;
};

test('questions as people write them, over tables of five trades', () => {
  const asked: [string, readonly Table[], string][] = [
    ['How much did each shop take in November?', sales, 'bars | Takings (£) by shop: November 2026 | £16,455'],
    ['total takings last month', sales, 'number | Takings (£): last month (November 2026) | £16,455'],
    ['How much did we take in Leith last week?', sales, 'number | Takings (£): Leith, last week (14 Dec to 20 Dec 2026) | £1,599'],
    ['which shop took the most in October?', sales, 'bars | Takings (£) by shop: October 2026 | £16,737'],
    ['how many bikes did Portobello sell in November', sales, 'number | Bikes sold: Portobello, November 2026 | 37'],
    ['Leith vs Cowgate takings in November', sales, 'bars | Takings (£) by shop: Leith or Cowgate, November 2026 | £10,900'],
    ['how many shops do we have', sales, 'number | How many: shop | 3'],
    ['days where takings were over 650', sales, 'table | Sales: takings (£) over 650 | '],
    ['average takings per day', sales, 'line | Usual takings (£) in a day | £550'],
    ['which day of the week is busiest', sales, 'bars | Sales by weekday | 180'],
    ['how many appointments were cancelled last month', visits, 'number | Appointments: Cancelled, last month (November 2026) | 9'],
    ['no shows by month', visits, 'line | Appointments by month: No show | 30'],
    ['average length by clinician', visits, 'bars | Average length (min) by clinician | '],
    ['appointments without a patient email', visits, 'table | Appointments: no patient email | '],
    ['appointments over 45 minutes', visits, 'table | Appointments: length (min) over 45 | '],
    ['donations by campaign', gifts, 'bars | Amount by campaign | $19,065'],
    ['top 5 donors', gifts, 'bars | Amount by donor | $19,065'],
    ['net amount overdue', bills, 'number | Net amount: Overdue | ₹16,77,710'],
    ['list overdue invoices for Birla', bills, 'table | Invoices: Overdue, Birla Mills | '],
    ['tax last quarter', bills, 'number | Tax: last quarter (Jul to Sep 2026) | ₹2,57,400'],
    ['spending by month', spending, 'line | Spending by month | 3,950'],
    ['how much did we spend on travel in february', all, 'number | Spending: Travel, February 2026 | 250'],
    ['takings by shop', all, 'bars | Takings (£) by shop | £98,970'],
    // what is not known is asked, with what could be meant
    ['turnover by shop', sales, 'word turnover: Takings (£), Bikes sold'],
    ['what was our turnover last month?', sales, 'word turnover: Takings (£)'],
    ['takings by branch', sales, 'word branch: Shop'],
    ['how much is overdue', bills, 'which : Net amount, Tax, Gross amount'],
    ['amount by customer', bills, 'which amount: Net amount, Gross amount'],
    ['how much did we take in Dundee', sales, 'nothing_called Dundee: Leith, Portobello, Cowgate'],
    // about something else: left alone
    ['How much notice do we give in the Leith lease?', all, '-'],
    ['How many days notice do we need?', all, '-'],
    ['What does our handbook say about returns?', all, '-'],
    ['Who is our landlord?', all, '-'],
    ['Write an email to Asha Traders', all, '-'],
    ['Remind every customer whose invoice is overdue', all, '-'],
    ['What is our refund policy?', all, '-'],
  ];
  const wrong = asked.flatMap(([q, t, want]) => (seen(q, t) === want ? [] : [`${q}\n  got  ${seen(q, t)}\n  want ${want}`]));
  assert.deepEqual(wrong, []);
});

const tickets = file('Support tickets.csv', ['Ticket', 'Opened', 'Closed', 'Category', 'Priority', 'Picked by', 'Hours spent'], 60, (i) => [
  `T-${i}`,
  `${day(Math.floor(i * 0.8))} 1${i % 10}:05`,
  i % 5 === 0 ? '' : day(Math.floor(i * 0.8)),
  of(['Billing', 'Login', 'Email'], i),
  of(['High', 'Low'], i),
  of(['Nadia', 'Omar'], Math.floor(i / 3)),
  String(1 + (i % 7)),
]);
const register = file('Attendance.xlsx', ['Date', 'Class', 'Present', 'Absent'], 60, (i) => [
  day(Math.floor(i / 3)),
  of(['3A', '3B', '4A'], i),
  String(20 + (i % 5)),
  String(i % 4),
]);

test('what is said and not understood is never passed over: XO asks, or leaves the question alone', () => {
  for (const [q, table, want] of [
    // the day a ticket was opened stands there with its time of day
    ['tickets opened last month', tickets, 'table'],
    // “open” is no heading here, and is not the day something was opened
    ['how many high priority tickets are still open?', tickets, 'asks open'],
    ['who picked the most tickets', tickets, 'bars Picked by'],
    // “not” belongs to nothing
    ['tickets not by category', tickets, 'none'],
    ['tickets by category not billing', tickets, 'bars Category'],
    ['tickets by category', tickets, 'bars Category'],
    ['hours spent compared with the month before', tickets, 'number against'],
    // the same number of rows every day says nothing
    ['attendance over time', register, 'asks'],
    ['attendance by class', register, 'asks'],
    ['absent by class', register, 'bars Class'],
  ] as const) {
    const r = readQuestion(q, table, [], today);
    const got =
      r === undefined
        ? 'none'
        : r.ok
          ? [r.view.as, r.view.by?.column, r.view.against !== undefined ? 'against' : undefined].filter((x) => x !== undefined).join(' ')
          : r.why === 'nothing_called'
            ? 'none'
            : `asks ${r.word}`.trim();
    assert.equal(got, want, q);
  }
});

test('the numbers are the ones the rows add up to', () => {
  const t = sales[0]!;
  const rows = t.cells.filter((r) => r[0]! >= '2026-11-01' && r[0]! <= '2026-11-30');
  const r = readQuestion('takings by shop in November', sales, [], today);
  assert.ok(r?.ok);
  const p = draw(r.view, t, today);
  for (const x of p.points!) {
    const sum = rows.filter((c) => c[1] === x.label).reduce((a, c) => a + Number(c[2]), 0);
    assert.equal(x.value, sum);
    const b = behind(r.view, t, today, x.key);
    assert.equal(b.count, x.rows);
    assert.equal(
      b.rows.reduce((a, c) => a + Number(c[2]), 0),
      sum,
      'and the rows shown behind it are those',
    );
  }
  assert.equal(p.from.rows, rows.length);
  assert.deepEqual(draw(r.view, t, today), p, 'asked twice, the same twice');
});

test('a gap is a gap, and what could not be counted is said', () => {
  const [t] = tablesIn({
    key: 'k',
    name: 'visits.csv',
    tables: [
      {
        rows: [
          ['Day', 'Site', 'Cost'],
          ['2026-12-01', 'A', '10'],
          ['2026-12-02', 'A', ''],
          ['', 'B', '7'],
          ['2026-12-04', 'B', '5'],
          ['2026-12-05', 'A', 'n/a'],
          ['2026-12-05', 'B', '4'],
          ['Total', '', '26'],
        ],
      },
    ],
  });
  const r = readQuestion('cost by day in December', [t!], [], today);
  assert.ok(r?.ok);
  const p = draw(r.view, t!, today);
  assert.deepEqual(
    p.points!.map((x) => x.value),
    [10, null, null, 5, 4],
  );
  assert.deepEqual(p.leftOut, [
    { why: 'no_number', rows: 2 },
    { why: 'no_day', rows: 1 },
  ]);
  assert.match(p.says!, /Nothing to show for 2 of the 5/);
  assert.equal(p.value, 19, 'the row of totals is not one of the rows');
});

test('times: a month with no year, what is still going on, the same days a year before', () => {
  const at = (q: string) => {
    const r = readQuestion(`takings ${q}`, sales, [], today);
    assert.ok(r?.ok, q);
    return { v: r.view, p: draw(r.view, sales[0]!, today) };
  };
  assert.equal(periodWords(at('in January').v.days!.period, today), 'January 2026');
  assert.equal(periodWords(at('last november').v.days!.period, today), 'November 2026');
  assert.equal(periodWords(at('between 1 November 2026 and 7 November 2026').v.days!.period, today), '1 Nov to 7 Nov 2026');
  assert.equal(periodWords(at('in the last 3 months').v.days!.period, today), 'the past 3 months (27 Sep to 26 Dec 2026)');
  assert.equal(at('in November compared with October').p.then, 'October 2026');
  // 26 days of December are held against 26 days of November
  assert.equal(at('this month vs last month').p.then, 'November 2026');
  assert.equal(at('this month compared with the month before').p.then, '1 Nov to 26 Nov 2026');
  assert.equal(at('in November compared with the same month last year').p.then, 'November 2025');
  // kept as "last month", so that in January it is December
  const [last] = [at('last month').v];
  assert.equal(periodWords(last.days!.period, dayNumber('2027-01-05')), 'last month (December 2026)');
});

test('what changed: where the difference is, not a guess at why', () => {
  const r = readQuestion('why were takings down in November?', sales, [], today);
  assert.ok(r?.ok);
  const p = draw(r.view, sales[0]!, today);
  assert.equal(p.says, 'Down £282 in all. Cowgate moved the most: down £582.');
  assert.deepEqual([p.points![0]!.label, p.points![0]!.was! - p.points![0]!.value!], ['Cowgate', 582]);
});

test('a word is learned once, for a column, for rows like these, or as adding nothing', () => {
  const words: OurWord[] = [
    { word: 'turnover', means: { kind: 'column', source: 'sales.csv', column: 'Takings (£)' } },
    { word: 'branch', means: { kind: 'column', source: 'sales.csv', column: 'Shop' } },
    { word: 'the seaside', means: { kind: 'rows', source: 'sales.csv', test: { column: 'Shop', is: ['portobello'] } } },
    { word: '', means: { kind: 'column', source: 'invoices.xlsx', column: 'Gross amount' } },
  ];
  assert.equal(seen('turnover by branch last month', sales, words), 'bars | Takings (£) by shop: last month (November 2026) | £16,455');
  assert.equal(seen('turnover at the seaside in November', sales, words), 'number | Takings (£): Portobello, November 2026 | £5,555');
  assert.match(seen('how much is overdue', bills, words), /^number \| Gross amount: Overdue/);
});

test('a picture is changed in a few words', () => {
  const r = readQuestion('takings by shop in November', sales, [], today);
  assert.ok(r?.ok);
  let v: View = r.view;
  const say = (q: string) => {
    const n = changeView(q, v, sales[0]!, [], today);
    if (n === undefined) return '-';
    v = n;
    const p = draw(v, sales[0]!, today);
    return `${p.as} | ${p.title}`;
  };
  assert.equal(say('what about October?'), 'bars | Takings (£) by shop: October 2026');
  assert.equal(say('only Leith'), 'bars | Takings (£) by shop: Leith, October 2026');
  assert.equal(say('by week'), 'line | Takings (£) by week: Leith, October 2026');
  assert.equal(say('and bikes sold?'), 'line | Bikes sold by week: Leith, October 2026');
  assert.equal(say('by shop'), 'bars | Bikes sold by shop: October 2026');
  assert.equal(say('without Leith'), 'bars | Bikes sold by shop: not Leith, October 2026');
  assert.equal(say('as a table'), 'table | Bikes sold by shop: not Leith, October 2026');
  assert.equal(say('thanks!'), '-');
  assert.equal(say('Who is our landlord?'), '-');
});

test('a column that is gone is said, and a first look at a table is worth having', () => {
  const v = suggestViews(sales[0]!);
  assert.deepEqual(
    v.map((x) => titleOf(x, sales[0]!, today)),
    ['Takings (£) by week', 'Takings (£) by shop', 'Sales by shop'],
  );
  assert.deepEqual(suggestViews(visits[0]!).map((x) => titleOf(x, visits[0]!, today))[0], 'Appointments by week');
  for (const t of all) for (const x of suggestViews(t)) assert.ok(draw(x, t, today).from.rows > 0);
  // what one of each thing costs is not added up
  const shelf = file('prices.csv', ['Item', 'Price', 'In stock'], 20, (i) => [`Thing ${i}`, `£${5 + i}.40`, String(i % 7)]);
  assert.ok(suggestViews(shelf[0]!).every((x) => x.column !== 'Price' || x.of === 'average'));
});
