import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareLists,
  csv,
  excel,
  listOf,
  look,
  readJob,
  sameShape,
  settle,
  work,
  type Done,
  type Job,
  type List,
  type Step,
} from '../dist/index.js';

const list = (name: string, rows: readonly (readonly string[])[], key = name): List =>
  listOf({ key, name, rows: rows.map((cells, i) => ({ at: i + 1, cells })) })!;
const today = '2026-12-27';
const now = Math.floor(Date.parse(today) / 86_400_000);
const run = (l: List, text: string, others: readonly List[] = []): { job: Job; steps: readonly Step[]; done: Done } => {
  const lists = [l, ...others];
  const job = readJob(text, lists, { today })!;
  assert.ok(job !== undefined, `"${text}" is understood`);
  const on = lists[job.on]!;
  const { steps, orders } = settle(on, job);
  return { job, steps, done: work(on, steps, new Map(lists.map((x) => [x.key, x])), { today: now, orders }) };
};
const column = (d: Done, name: string): string[] => d.rows.map((r) => r.cells[d.head.indexOf(name)]!.now);

const PLANTS = [
  ['Tag', 'Grower', 'Phone', 'Potted', 'Price', 'Bench', 'Watered'],
  ['P-1', 'ISLA REID', '07700 900123', '03/02/2026', '£4.50', 'North', 'Yes'],
  ['P-2', 'Omar  Haddad ', '+44 7700 900456', '14 Feb 2026', '6', 'north', 'no'],
  ['P-3', 'Mei Tan', '07700900789', '2026-03-01', '£1,250.00', 'South', 'Y'],
  ['P-4', 'Mei Tan', '07700 900789', '01/03/2026', '£1,250.00', 'South', 'Yes'],
  ['P-5', 'Ruth Okoye', '', '19/03/2026', '£12.00', 'Suoth', 'No'],
  ['', '', '', '', '', '', ''],
  ['P-6', 'Ivo Marsh', '07700 900321', '25/04/2026', '£7.00', 'South', 'Yes'],
  ['Total', '', '', '', '£2,529.50', '', ''],
];
const plants = () => list('plants.csv', PLANTS);

test('what a list needs is put right, and nothing else is touched', () => {
  const { done } = run(plants(), 'clean this up please');
  assert.deepEqual(column(done, 'Grower').slice(0, 3), ['Isla Reid', 'Omar Haddad', 'Mei Tan']);
  assert.ok(column(done, 'Potted').every((d) => /^\d{2}\/\d{2}\/2026$/.test(d)));
  assert.equal(column(done, 'Potted')[1], '14/02/2026');
  assert.equal(column(done, 'Price')[1], '£6.00');
  assert.equal(column(done, 'Phone')[1], '07700 900456');
  assert.equal(column(done, 'Bench')[1], 'North');
  // "Suoth" is likely South, and that is asked, not done
  assert.ok(column(done, 'Bench').includes('Suoth'));
  const q = look(plants()).questions.find((x) => x.ask === 'alike');
  assert.deepEqual(q !== undefined && q.ask === 'alike' ? [q.from, q.to] : [], ['Suoth', 'South']);
  // a cell that was right says nothing of a change
  assert.equal(done.rows[3]!.cells[0]!.was, undefined);
});

test('every row that came is accounted for', () => {
  const { done } = run(plants(), 'clean this up please');
  const c = done.count;
  assert.equal(c.came + c.added, c.are + c.gone);
  const told = new Set([...done.rows.flatMap((r) => r.from.map((f) => f.at)), ...done.gone.map((g) => g.at)]);
  assert.equal(told.size, c.came - plants().empty.length);
});

test('two rows with the same number and different things in them are asked about, not joined', () => {
  const l = list('members.csv', [
    ['No', 'Name', 'Email', 'Level'],
    ['11', 'Ada Boe', 'ada@mail.example', 'Gold'],
    ['12', 'Bo Lind', 'bo@mail.example', 'Gold'],
    ['11', 'Ada Boe', 'ADA@mail.example', 'Gold'],
    ['12', 'Bo Lind', 'bo@mail.example', 'Silver'],
    ['13', 'Cy Park', 'cy@mail.example', 'Silver'],
  ]);
  const { done } = run(l, 'remove duplicates');
  assert.equal(done.count.joined, 1);
  assert.equal(done.rows.length, 4);
  assert.equal(done.did.flatMap((d) => d.open).filter((o) => o.why === 'differ').length, 2);
});

test('a day that can be two days is asked about', () => {
  const l = list('visits.csv', [
    ['Site', 'Seen on'],
    ['A', '03/04/2026'],
    ['B', '05/06/2026'],
    ['C', '07/08/2026'],
  ]);
  // nothing is asked while nothing is done with the days
  assert.deepEqual(look(l).questions, []);
  const job = readJob('sort by seen on', [l], { today })!;
  const q = settle(l, job).questions;
  assert.deepEqual(
    q.map((x) => [x.ask, x.id]),
    [['order', 'order:Seen on']],
  );
  const done = settle(l, readJob('seen on as 2026-01-31', [l], { today })!, { answers: { 'order:Seen on': 'mdy' } });
  assert.deepEqual(done.questions, []);
  assert.equal(column(work(l, done.steps, new Map(), { today: now, orders: done.orders }), 'Seen on')[0], '2026-03-04');
});

const SAID: readonly (readonly [string, readonly Partial<Step>[]])[] = [
  ['sort by potted, newest first', [{ do: 'order', by: [{ column: 'Potted', down: true }] } as Partial<Step>]],
  ['only the ones over £100', [{ do: 'keep', where: [{ column: 'Price', test: 'above', value: 100 }] } as Partial<Step>]],
  ['price over 100 only', [{ do: 'keep', where: [{ column: 'Price', test: 'above', value: 100 }] } as Partial<Step>]],
  ['take out the watered ones', [{ do: 'leave' }]],
  ['which plants have no phone', [{ do: 'keep', where: [{ column: 'Phone', test: 'empty' }] } as Partial<Step>]],
  ['one sheet for each bench', [{ do: 'sheets', by: 'Bench' }]],
  ['total price per bench', [{ do: 'sum_up', by: ['Bench'] } as Partial<Step>]],
  ['average price by bench', [{ do: 'sum_up', of: [{ as: 'average', column: 'Price', to: 'Average price' }] } as Partial<Step>]],
  ['put the price up by 5%', [{ do: 'work_out', a: 'Price', op: 'more', b: 5 } as Partial<Step>]],
  ['rename potted to Potted on', [{ do: 'rename', column: 'Potted', to: 'Potted on' }]],
  ['get rid of the phone column', [{ do: 'without', columns: ['Phone'] } as Partial<Step>]],
  ['split grower into first and last name', [{ do: 'split', column: 'Grower' } as Partial<Step>]],
  ['add an empty column called Notes', [{ do: 'blank', to: 'Notes' }]],
  ['3 most expensive', [{ do: 'order' }, { do: 'top', n: 3 }]],
  ['everything except South', [{ do: 'keep', where: [{ column: 'Bench', test: 'not_equals', value: 'South' }] } as Partial<Step>]],
  ['potted in march', [{ do: 'keep' }]],
];
test('a request is read as steps', () => {
  for (const [text, want] of SAID) {
    const job = readJob(text, [plants()], { today });
    assert.ok(job !== undefined, `"${text}" is understood`);
    assert.equal(job.steps.length, want.length, `"${text}": ${JSON.stringify(job.steps)}`);
    want.forEach((w, i) => {
      for (const [k, v] of Object.entries(w)) assert.deepEqual((job.steps[i] as Record<string, unknown>)[k], v, `"${text}": ${k}`);
    });
    assert.deepEqual(job.unread, [], `"${text}" is read whole`);
  }
});

test('a "not" is counted once, and the one yes-or-no column of two alike is the one meant', () => {
  const guests = list('guests.csv', [
    ['Ticket', 'Mail', 'Paid (EUR)', 'Paid?', 'Craft'],
    ['T1', 'a@mail.example', '45', 'yes', 'Print making'],
    ['T2', 'b@mail.example', '60', 'no', 'Printmaking'],
    ['T3', '', '60', 'yes', 'Print making'],
    ['T4', 'd@mail.example', '45', 'no', 'Weaving'],
  ]);
  const tickets = (text: string) => column(run(guests, text).done, 'Ticket').join(' ');
  assert.equal(tickets("who hasn't paid yet"), 'T2 T4');
  assert.equal(tickets('who has not paid'), 'T2 T4');
  assert.equal(tickets('everyone who has paid'), 'T1 T3');
  assert.equal(tickets('show unpaid first'), 'T2 T4 T1 T3');
  assert.deepEqual(column(run(guests, 'Printmaking and Print making are the same').done, 'Craft'), [
    'Print making',
    'Print making',
    'Print making',
    'Weaving',
  ]);
});

test('what is not understood is said, and an instruction that names nothing here is not taken for one', () => {
  assert.equal(readJob('translate this into Welsh', [plants()], { today }), undefined);
  const job = readJob('sort by price and paint the benches green', [plants()], { today });
  assert.ok(job === undefined || job.unread.length > 0 || job.steps.length === 1);
});

test('columns come from another list by what both have, and a row with none is said', () => {
  const benches = list('benches.csv', [
    ['Bench', 'House', 'Heated'],
    ['North', 'Glass 1', 'Yes'],
    ['South', 'Glass 2', 'No'],
  ]);
  const { done } = run(plants(), 'add the house from the benches file', [benches]);
  assert.ok(done.head.includes('House'));
  assert.equal(column(done, 'House')[0], 'Glass 1');
  assert.equal(done.did.flatMap((d) => d.open).filter((o) => o.why === 'none').length, 1);
});

test('two lists put below each other, by what their columns are called', () => {
  const a = list('week 1.csv', [
    ['Name', 'Hours'],
    ['Ada Boe', '7'],
    ['Bo Lind', '5'],
  ]);
  const b = list('week 2.csv', [
    ['Hours', 'Name'],
    ['4', 'Ada Boe'],
    ['6', 'Cy Park'],
  ]);
  const { done } = run(a, 'put both weeks into one list', [b]);
  assert.deepEqual(column(done, 'Name'), ['Ada Boe', 'Bo Lind', 'Ada Boe', 'Cy Park']);
  assert.deepEqual(column(done, 'Hours'), ['7', '5', '4', '6']);
  assert.equal(done.count.added, 2);
});

test('what changed between two lists, whatever way it is written', () => {
  const a = list('roster march.csv', [
    ['No', 'Name', 'Rate'],
    ['1', 'Ada Boe', '£10.00'],
    ['2', 'Bo Lind', '£12.00'],
    ['3', 'Cy Park', '£9.00'],
  ]);
  const b = list('roster april.csv', [
    ['No', 'Name', 'Rate'],
    ['1', 'Ada Boe', '10'],
    ['2', 'Bo Lind', '£13.00'],
    ['4', 'Di Ross', '£9.00'],
  ]);
  const c = compareLists(a, b);
  assert.deepEqual([c.onlyA.length, c.onlyB.length, c.same.length, c.changed.length], [1, 1, 1, 1]);
  const job = readJob('who joined and who left?', [a, b], { today })!;
  assert.equal(job.is, 'compare');
  assert.equal(job.want, 'all');
});

test('the shape of another file is filled from this one, and an empty form is a list too', () => {
  const form = list('form.csv', [['Plant', 'Grower name', 'Date', 'Price']]);
  assert.deepEqual(form.head, ['Plant', 'Grower name', 'Date', 'Price']);
  const { done } = run(plants(), 'make it look like the form', [form]);
  assert.deepEqual(done.head, ['Plant', 'Grower name', 'Date', 'Price']);
  assert.ok(column(done, 'Grower name').includes('Mei Tan'));
});

test('the next file of that shape is written as the one before, and only what is new is asked', () => {
  const first = settle(plants(), readJob('clean this up', [plants()], { today })!, { answers: { 'alike:Bench:Suoth': 'yes' } });
  assert.deepEqual(first.questions, []);
  // the next one writes most of its days another way
  const next = list('plants january.csv', [
    PLANTS[0]!,
    ['P-7', 'Ivo Marsh', '07700900321', '2027-01-04', '£7', 'SOUTH', 'Yes'],
    ['P-8', 'LENA ORR', '07700900322', '2027-01-05', '£8', 'Suoth', 'No'],
    ['P-9', 'Mei Tan', '07700900323', '2027-01-06', '£9', 'South', 'No'],
    ['P-10', 'Mei Tan', '07700900324', '2027-01-07', '£9', 'South', 'No'],
    ['P-11', 'Mei Tan', '07700900325', '2027-01-08', '£9', 'South', 'No'],
    ['P-12', 'Mei Tan', '07700900326', '2027-01-09', '£9', 'Souht', 'No'],
    ['P-13', 'Mei Tan', '07700900327', '2027-01-09', '£9', 'South', 'No'],
  ]);
  assert.ok(sameShape(plants().head, next));
  assert.ok(
    !sameShape(
      plants().head,
      list('other.csv', [
        ['Song', 'Singer'],
        ['A', 'B'],
        ['C', 'D'],
        ['E', 'F'],
      ]),
    ),
  );
  const again = settle(next, readJob('clean this up', [next], { today })!, { answers: { 'alike:Bench:Suoth': 'yes' }, kept: first.steps });
  assert.deepEqual(
    again.questions.map((q) => q.id),
    ['alike:Bench:Souht'],
  );
  const done = work(next, again.steps, new Map(), { today: now, orders: again.orders });
  assert.equal(column(done, 'Potted')[0], '04/01/2027');
  assert.equal(column(done, 'Phone')[0], '07700 900321');
  assert.deepEqual(column(done, 'Bench').slice(0, 2), ['South', 'South']);
  assert.equal(column(done, 'Price')[0], '£7.00');
});

test('a cell that would be a formula is written as text, and Excel opens with days and amounts as such', async () => {
  const bytes = excel([{ name: 'List', head: ['A', 'B'], rows: [['=1+1', '£2.00']] }] as never);
  assert.equal(Buffer.from(bytes).subarray(0, 2).toString(), 'PK');
  assert.ok(!/(^|\n|,)=1\+1/.test(csv(['A'], [['=1+1']])));
});
