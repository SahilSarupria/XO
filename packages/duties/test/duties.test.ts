import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptSince, occurrences, problemWith, wordsMissing, type Done, type DutyTerms, type Marks } from '../src/index.js';

const monthly = (o: Partial<DutyTerms> = {}): DutyTerms => ({
  title: 'File the return',
  every: 'month',
  due: { day: 20, monthsAfter: 1 },
  from: '2026-09-01',
  shownBy: { kind: 'word' },
  ...o,
});
const done = (on: string, due: string): Done => ({ on, due, recordedAt: `${on}T10:00:00.000Z`, by: 'asha', shown: { kind: 'word' } });
const show = (t: DutyTerms, marks: Marks, today: string) => occurrences(t, marks, today).map((o) => [o.period, o.due, o.state]);

test('a duty that comes back is due for every period up to the next one', () => {
  assert.deepEqual(show(monthly(), {}, '2026-12-26'), [
    ['2026-09', '2026-10-20', 'late'],
    ['2026-10', '2026-11-20', 'late'],
    ['2026-11', '2026-12-20', 'late'],
    ['2026-12', '2027-01-20', 'ahead'],
  ]);
  assert.deepEqual(show(monthly({ from: '2026-12-01' }), {}, '2027-01-14'), [['2026-12', '2027-01-20', 'due_soon']]);
});

test('quarters, half years and years follow the month a year starts in, and are named after it', () => {
  const t = monthly({ every: 'quarter', yearStarts: 4, due: { day: 31, monthsAfter: 1 }, from: '2026-07-01' });
  assert.deepEqual(show(t, {}, '2027-01-28'), [
    ['2026-Q2', '2026-10-31', 'late'],
    ['2026-Q3', '2027-01-31', 'due_soon'],
  ]);
  const o = occurrences(t, {}, '2027-02-10')[2]!;
  assert.deepEqual([o.first, o.last], ['2027-01-01', '2027-03-31'], 'the fourth quarter of 2026 to 27');
  assert.deepEqual(
    show(monthly({ every: 'half_year', yearStarts: 4, due: { day: 15, monthsAfter: 0 }, from: '2026-04-01' }), {}, '2026-10-01'),
    [
      ['2026-H1', '2026-09-15', 'late'],
      ['2026-H2', '2027-03-15', 'ahead'],
    ],
  );
  assert.deepEqual(
    show(monthly({ every: 'year', yearStarts: 4, due: { day: 30, monthsAfter: 6 }, from: '2024-05-10' }), {}, '2026-08-01'),
    [
      ['2024', '2025-09-30', 'late'],
      ['2025', '2026-09-30', 'ahead'],
    ],
  );
  // a day a month does not have is its last day, in a leap year too
  assert.equal(occurrences(monthly({ due: { day: 31, monthsAfter: 1 }, from: '2028-01-01' }), {}, '2028-01-05')[0]!.due, '2028-02-29');
});

test('something that happens once, and something that ends', () => {
  assert.deepEqual(show(monthly({ every: 'once', due: undefined, on: '2027-01-15' }), {}, '2026-12-26'), [
    ['2027-01-15', '2027-01-15', 'ahead'],
  ]);
  assert.deepEqual(
    show(monthly({ until: '2026-10-31' }), {}, '2026-12-26').map((x) => x[0]),
    ['2026-09', '2026-10'],
  );
});

test('done on the day counts, done later is late for good, and a day moved is the day', () => {
  const marks: Marks = {
    '2026-09': { done: done('2026-10-20', '2026-10-20') },
    '2026-10': { done: done('2026-11-21', '2026-11-20') },
    '2026-11': { moved: { to: '2026-12-31', why: 'extended for everyone', by: 'asha', at: 'x' } },
  };
  assert.deepEqual(show(monthly(), marks, '2026-12-26'), [
    ['2026-09', '2026-10-20', 'done'],
    ['2026-10', '2026-11-20', 'done_late'],
    ['2026-11', '2026-12-31', 'due_soon'],
    ['2026-12', '2027-01-20', 'ahead'],
  ]);
  // the day is set to the 10th afterwards: what was kept stays as it was
  assert.equal(show(monthly({ due: { day: 10, monthsAfter: 1 } }), marks, '2026-12-26')[0]![2], 'done');
});

test('how it was kept counts what is over, and never what was not needed', () => {
  const marks: Marks = {
    '2026-06': { done: done('2026-07-25', '2026-07-20') },
    '2026-07': { done: done('2026-08-19', '2026-08-20') },
    '2026-08': { notNeeded: { why: 'nothing to file', by: 'a', at: 'x' } },
    '2026-09': { done: done('2026-10-01', '2026-10-20') },
    '2026-10': { done: done('2026-11-20', '2026-11-20') },
  };
  const all = occurrences(monthly({ from: '2026-06-01' }), marks, '2026-12-01');
  assert.deepEqual(keptSince(all, '2025-12-01'), { times: 4, onTime: 3, doneLate: 1, stillLate: 0, inARow: 3 });
  const later = occurrences(monthly({ from: '2026-06-01' }), marks, '2026-12-26');
  assert.deepEqual(keptSince(later, '2026-08-01'), { times: 4, onTime: 3, doneLate: 0, stillLate: 1, inARow: 0 });
});

test('terms that make no sense are named, and a document must hold every word', () => {
  assert.match(problemWith(monthly({ due: undefined }))!, /by which day/);
  assert.match(problemWith(monthly({ due: { day: 32, monthsAfter: 1 } }))!, /1 to 31/);
  assert.match(problemWith(monthly({ until: '2026-01-01' }))!, /ends before/);
  assert.equal(problemWith(monthly()), undefined);
  assert.deepEqual(wordsMissing('ACKNOWLEDGEMENT  No. 7\nNov-2026', ['acknowledgement no', 'Nov 2026', 'Alder']), ['Alder']);
  assert.deepEqual(wordsMissing('unpaid', ['paid']), ['paid'], 'a part of a word is not the word');
});

test('one done before its day does not hide the next, and a later day does not hide what was kept', () => {
  const t: DutyTerms = { title: 'x', every: 'month', due: { day: 20, monthsAfter: 1 }, from: '2026-10-01', shownBy: { kind: 'word' } };
  const done = (on: string, due: string) => ({
    done: { on, recordedAt: `${on}T00:00:00.000Z`, by: 'p', due, shown: { kind: 'word' as const } },
  });
  // November's, due on 20 December, is done on the 5th: what comes next is December's
  const early = occurrences(t, { '2026-10': done('2026-11-18', '2026-11-20'), '2026-11': done('2026-12-05', '2026-12-20') }, '2026-12-06');
  assert.deepEqual(
    early.map((o) => [o.period, o.state]),
    [
      ['2026-10', 'done'],
      ['2026-11', 'done'],
      ['2026-12', 'ahead'],
    ],
  );
  // the day is moved out by three months for all of them: November stays kept
  const later = occurrences({ ...t, due: { day: 20, monthsAfter: 4 } }, { '2026-11': done('2026-12-05', '2026-12-20') }, '2026-12-06');
  assert.deepEqual(
    later.map((o) => [o.period, o.state]),
    [
      ['2026-10', 'ahead'],
      ['2026-11', 'done'],
      ['2026-12', 'ahead'],
    ],
  );
  // marks of another rhythm, or from before it starts, are not waited for
  const other = occurrences(
    { ...t, from: '2026-11-01' },
    { '2026-Q3': done('2026-10-01', '2026-10-01'), '2026-01': done('2026-02-01', '2026-02-01') },
    '2026-12-06',
  );
  assert.deepEqual(
    other.map((o) => o.period),
    ['2026-11'],
  );
});
