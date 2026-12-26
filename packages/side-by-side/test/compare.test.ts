import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellOf, compare, compareBest, gridOf, gridsIn, sameCell, standing, type Grid, type Time } from '../src/index.js';
import { make } from './make.js';

const DMY = { ours: 'DMY', theirs: 'DMY' } as const;
const same = (a: string, b: string) => sameCell(cellOf(a), cellOf(b), DMY);

test('two cells say the same however they are written, and a small whole number is not a short longer one', () => {
  for (const [a, b] of [
    ['1,20,000', '₹120000.00'],
    ['(1,200)', '-1200'],
    ['3 Jan 2026', '2026-01-03'],
    ['03/01/2026', 'January 3, 2026'],
    ['due 3 Jan', '2026-01-03'],
    ['Yes', '✓'],
    ['no', '✗'],
    ['—', ''],
    ['n/a', 'none'],
    ['Smith, John', 'John Smith'],
    ['Pune; Mumbai', 'Mumbai, Pune'],
    ['18%', '0.18'],
    ['14 days', '14'],
    ['007', '7'],
    ['**Paid**', 'paid'],
  ])
    assert.equal(same(a!, b!), 'same', `${a} = ${b}`);
  assert.equal(same('1.2 lakh', '118750'), 'rounded');
  assert.equal(same('1234.5678', '1234.57'), 'rounded');
  for (const [a, b] of [
    ['3', '3.4'],
    ['45,000', '4,500'],
    ['3 Jan 2026', '4 Jan 2026'],
    ['INV-1021', 'INV-1022'],
    ['yes', 'no'],
    ['14 days', '14 weeks'],
    ['Pune', ''],
    ['12,400 Cr', '12.4 crore'],
  ])
    assert.equal(same(a!, b!), 'differs', `${a} ≠ ${b}`);
});

test('a result is read as a table, cells of a sheet, a CSV, or a list, and prose is not one', () => {
  const [md] = gridsIn('Here:\n\n| Name | Days |\n|---|---:|\n| **Asha** | 4 |\n| Ben \\| Co | 2 |\n\nAnything else?');
  assert.deepEqual(md, {
    headers: ['Name', 'Days'],
    rows: [
      ['Asha', '4'],
      ['Ben | Co', '2'],
    ],
  });
  assert.deepEqual(gridsIn('Name\tDays\nAsha\t4\nBen\t2')[0]!.rows, [
    ['Asha', '4'],
    ['Ben', '2'],
  ]);
  assert.deepEqual(gridsIn('Name,Note\n"Lee, Ann","said ""yes"""\nBen,no')[0]!.rows[0], ['Lee, Ann', 'said "yes"']);
  assert.deepEqual(gridsIn('1. Asha – 4 days – 3 Jan\n2. Ben – 2 days – 5 Jan')[0]!.rows[1], ['Ben', '2 days', '5 Jan']);
  assert.deepEqual(gridsIn('- Asha\n  - Days: 4\n- Ben\n  - Days: 2')[0], {
    headers: ['', 'Days'],
    rows: [
      ['Asha', '4'],
      ['Ben', '2'],
    ],
  });
  assert.deepEqual(gridsIn('Asha Rao\nBen Li')[0]!.rows, [['Asha Rao'], ['Ben Li']]);
  assert.deepEqual(gridsIn('I looked at both files. They seem fine, and nothing needs to be done.'), []);
  // titles over a table in a sheet
  assert.deepEqual(
    gridOf([
      ['Leave report', ''],
      ['', ''],
      ['Name', 'Days'],
      ['Asha', '4'],
      ['Ben', '2'],
    ])!.headers,
    ['Name', 'Days'],
  );
});

const OURS: Grid = {
  headers: ['Supplier', 'Amount due', 'Due date', 'City'],
  rows: [
    ['Asha Caterers Pvt Ltd', '45000', '2026-01-03', 'Pune'],
    ['Bloom Florists', '118750.50', '2026-01-05', 'Mumbai'],
    ['City Tents', '9200', '2026-01-12', 'Pune'],
    ['Dhol Beats', '15000', '2026-02-01', 'Nashik'],
  ],
};
test('what differs is named by row and column; a longer name, a total and a column only one has are not differences', () => {
  const r = compareBest(
    [OURS],
    gridsIn(
      '| Vendor | Amount (₹) | Due | Note |\n|---|---|---|---|\n| Asha Caterers | ₹45,000 | 3 Jan 2026 | paid by card |\n| Bloom Florists | ₹1,18,750.50 | 5 Jan 2026 | |\n| City Tents | ₹9,000 | 12 January 2026 | |\n| Extra Lights | ₹2,000 | 14 January 2026 | |\n| **Total** | ₹1,74,750.50 | | |',
    ),
  );
  assert.ok(r.ok);
  assert.deepEqual(r.result.differences, [
    { kind: 'cell', row: 'City Tents', column: 'Amount due', ours: '9200', theirs: '₹9,000' },
    { kind: 'only_ours', row: 'Dhol Beats' },
    { kind: 'only_theirs', row: 'Extra Lights' },
  ]);
  assert.deepEqual(r.result.rows, { ours: 4, theirs: 4, both: 3 });
  assert.equal(r.result.spelt, 1);
  assert.equal(r.result.totals, 1);
  assert.deepEqual(r.result.notCompared, { ours: ['City'], theirs: ['Note'], wording: [] });
});

test('months written first are told from days written first by what the other says', () => {
  const r = compareBest(
    [OURS],
    gridsIn('Vendor\tDue\nAsha Caterers Pvt Ltd\t01/03/2026\nBloom Florists\t01/05/2026\nCity Tents\t01/12/2026\nDhol Beats\t02/01/2026'),
  );
  assert.ok(r.ok);
  assert.deepEqual(r.result.differences, []);
});

test('the result of other work is not compared', () => {
  assert.deepEqual(compareBest([OURS], gridsIn('| Student | Grade |\n|---|---|\n| Ravi | A |\n| Mina | B |')), {
    ok: false,
    why: 'columns',
  });
  assert.deepEqual(
    compare(OURS, {
      headers: ['Supplier', 'Amount due'],
      rows: [
        ['Zed Works', '5'],
        ['Yam Foods', '6'],
      ],
    }),
    { ok: false, why: 'rows' },
  );
  assert.deepEqual(compareBest([OURS], []), { ok: false, why: 'nothing' });
});

test('eight kinds of work, five ways of writing, known mistakes put in: they are found, and nothing else is', () => {
  let [put, missed, wrong, cells] = [0, 0, 0, 0];
  for (let seed = 0; seed < 400; seed++) {
    const m = make(seed);
    const r = compareBest([m.ours], gridsIn(m.text));
    assert.ok(r.ok, `${seed}: ${m.work}, ${m.shape}`);
    const found = new Set(
      r.result.differences.map((d) => `${d.row.replace(/\s(?:Pvt Ltd|\(new\)|Jr)$/, '')}|${d.kind === 'cell' ? d.column : ''}`),
    );
    put += m.put.size;
    cells += r.result.cells.compared;
    missed += [...m.put].filter((p) => !found.has(p)).length;
    wrong += [...found].filter((p) => !m.put.has(p)).length;
  }
  // 20,000 of them were measured by hand: 16 of 58,726 mistakes missed, 8 false alarms in 1.1 million values
  assert.ok(put > 1000 && cells > 20_000);
  assert.ok(missed <= 2 && wrong <= 2, `${missed} missed, ${wrong} wrong of ${put}`);
});

const time = (n: number, o: Partial<Time> = {}): Time => ({
  timeId: `t${n}`,
  at: `2026-01-${String(n).padStart(2, '0')}T09:00:00Z`,
  design: 'd1',
  ours: `o${n}`,
  theirs: `x${n}`,
  differences: [],
  ...o,
});
test('XO is ready after so many times in a row, by what a person said; a mistake, a changed design and the same two results again do not count', () => {
  const diff = (right?: 'ours' | 'theirs' | 'either') => [
    { id: 'd1', kind: 'only_ours' as const, row: 'A', ...(right !== undefined ? { right } : {}) },
  ];
  assert.deepEqual(standing([time(1), time(2)], 'd1', 3), {
    states: { t1: 'right', t2: 'right' },
    inARow: 2,
    need: 3,
    toSay: 0,
    ready: false,
  });
  assert.equal(standing([time(1), time(2, { differences: diff('ours') }), time(3, { differences: diff('either') })], 'd1', 3).ready, true);
  const waits = standing([time(1), time(2), time(3), time(4, { differences: diff() })], 'd1', 3);
  assert.deepEqual([waits.inARow, waits.toSay, waits.ready], [3, 1, false]);
  assert.equal(standing([time(1), time(2), time(3, { differences: diff('theirs') }), time(4)], 'd1', 3).inARow, 1);
  const again = standing([time(1), time(2, { ours: 'o1', theirs: 'x1' })], 'd1', 2);
  assert.deepEqual([again.states['t2'], again.inARow], ['again', 1]);
  assert.deepEqual(standing([time(1), time(2)], 'd2', 1).states, { t1: 'before', t2: 'before' });
});
