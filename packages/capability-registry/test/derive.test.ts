// X16: which facts can be computed from which columns, and their values against the run's date.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { derivationFor, deriveValue, parseDay } from '../src/index.js';

const cols = [
  { header: 'Policy No', role: 'identifier' as const },
  { header: 'Expiry Date', role: 'date' as const },
  { header: 'Due Date', role: 'date' as const },
  { header: 'Date of Birth', role: 'date' as const },
  { header: 'Invoice Amount', role: 'money' as const },
  { header: 'Amount Paid', role: 'money' as const },
];

test('X16: the fact names that are derived, and the ones that are not guessed', () => {
  assert.deepEqual(derivationFor('days_until_expiry', cols), { kind: 'days_until', column: 'Expiry Date' });
  assert.deepEqual(derivationFor('days_to_expiry', cols), { kind: 'days_until', column: 'Expiry Date' });
  assert.deepEqual(derivationFor('days_overdue', [cols[2]!]), { kind: 'days_since', column: 'Due Date' }, 'the only date');
  assert.deepEqual(derivationFor('days_past_due', cols), { kind: 'days_since', column: 'Due Date' });
  assert.deepEqual(derivationFor('age', cols), { kind: 'years_since', column: 'Date of Birth' });
  assert.deepEqual(derivationFor('invoice_amount_minus_amount_paid', cols), { kind: 'difference', a: 'Invoice Amount', b: 'Amount Paid' });
  assert.equal(derivationFor('days_overdue', cols), undefined, 'three dates and no word to choose one: not guessed');
  assert.equal(derivationFor('days', cols), undefined, 'no direction');
  assert.equal(derivationFor('claims_last_year', cols), undefined);
  assert.equal(derivationFor('days_until_expiry', cols, new Set(['Expiry Date'])), undefined, 'a column already used');
});

test('X16: dates as businesses write them', () => {
  const d = (y: number, m: number, day: number) => Date.UTC(y, m - 1, day);
  assert.equal(parseDay('2026-05-13'), d(2026, 5, 13));
  assert.equal(parseDay('2026-05-13T10:00:00Z'), d(2026, 5, 13));
  assert.equal(parseDay('03/04/2026'), d(2026, 4, 3), 'day first');
  assert.equal(parseDay('04/23/2026'), d(2026, 4, 23), 'month first only when it must be');
  assert.equal(parseDay('3-Apr-2026'), d(2026, 4, 3));
  assert.equal(parseDay('April 3, 2026'), d(2026, 4, 3));
  assert.equal(parseDay('46115'), d(2026, 4, 3), 'a spreadsheet serial');
  assert.equal(parseDay('31/02/2026'), undefined);
  assert.equal(parseDay('soon'), undefined);
});

test('X16: values against the run date; an unreadable source leaves the fact blank', () => {
  const row = {
    'Expiry Date': '2026-05-13',
    'Due Date': '20/04/2026',
    'Date of Birth': '1990-05-02',
    'Invoice Amount': '₹1,200.50',
    'Amount Paid': '1,000',
  };
  assert.equal(deriveValue({ kind: 'days_until', column: 'Expiry Date' }, row, '2026-05-01'), '12');
  assert.equal(deriveValue({ kind: 'days_since', column: 'Due Date' }, row, '2026-05-01'), '11');
  assert.equal(deriveValue({ kind: 'years_since', column: 'Date of Birth' }, row, '2026-05-01'), '35', 'the day before the birthday');
  assert.equal(deriveValue({ kind: 'years_since', column: 'Date of Birth' }, row, '2026-05-02'), '36');
  assert.equal(deriveValue({ kind: 'difference', a: 'Invoice Amount', b: 'Amount Paid' }, row, '2026-05-01'), '200.5');
  assert.equal(deriveValue({ kind: 'days_until', column: 'Expiry Date' }, { 'Expiry Date': 'n/a' }, '2026-05-01'), '');
});
