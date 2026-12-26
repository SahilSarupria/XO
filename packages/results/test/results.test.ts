import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fee, monthIsOver, recovered, sinceClosed, totals, type AskedFor, type ResultLine } from '../src/index.js';

const asked = (o: Partial<AskedFor> = {}): AskedFor => ({
  id: 'x1',
  reference: 'A-1',
  party: 'Northwind',
  askedOn: '2026-10-10',
  agreed: 15_000,
  missing: 2_500,
  why: 'asked for at 12.5%; 15% was agreed',
  ...o,
});
const on = (day: string, amount: number) => ({ day, amount });

test('only money beyond what was coming anyway counts, only after it was asked for, and never more than was missing', () => {
  // the 12,500 that was asked for all along is no result; the 2,500 after the letter is
  assert.deepEqual(recovered(asked(), [on('2026-10-01', 12_500), on('2026-11-03', 2_500)]), [on('2026-11-03', 2_500)]);
  // all in one payment afterwards: the same 2,500
  assert.deepEqual(recovered(asked(), [on('2026-11-03', 15_000)]), [on('2026-11-03', 2_500)]);
  // the ordinary amount alone, afterwards: nothing
  assert.deepEqual(recovered(asked(), [on('2026-11-03', 12_500)]), []);
  // it came by itself before anybody asked: nothing
  assert.deepEqual(recovered(asked(), [on('2026-09-01', 15_000)]), []);
  // some of it before, the rest after, in two parts, and then too much
  assert.deepEqual(recovered(asked(), [on('2026-09-01', 13_500), on('2026-10-20', 1_000), on('2026-11-20', 9_000)]), [
    on('2026-10-20', 1_000),
    on('2026-11-20', 500),
  ]);
  assert.deepEqual(recovered(asked(), []), []);
});

const line = (id: string, amount: number, o: Partial<ResultLine> = {}): ResultLine => ({
  id,
  kind: 'found',
  label: id,
  amount,
  currency: 'INR',
  how: 'h',
  ref: 'ledger:l',
  ...o,
});

test('only accepted lines are results; the fee is a share of them, never above the cap, and never below nothing', () => {
  const t = totals([line('a', 1_000), line('b', 500), line('c', 200)], { a: { say: 'accepted' }, b: { say: 'struck_out', why: 'ours' } });
  assert.deepEqual(t, { shown: 1_700, accepted: 1_000, struckOut: 500, undecided: 200 });
  const terms = { sharePercent: 10, capAMonth: 5_000, currency: 'INR' };
  assert.deepEqual(fee(terms, 1_000), { amount: 100, capped: false, carry: 0 });
  assert.deepEqual(fee(terms, 90_000), { amount: 5_000, capped: true, carry: 0 });
  assert.deepEqual(fee(terms, -400), { amount: 0, capped: false, carry: -400 });
  assert.deepEqual(fee(terms, 1_000, -400), { amount: 60, capped: false, carry: 0 });
});

test('a closed month stays as it is; the next one takes back what went back and adds what is on record only now, once', () => {
  const was = { month: '2026-10', line: line('found:n', 1_000), accepted: true };
  const now = (amount: number) => [{ month: '2026-10', line: line('found:n', amount) }];
  const back = sinceClosed([was], now(400));
  assert.deepEqual(
    back.map((l) => [l.kind, l.amount, l.origin]),
    [['given_back', -600, '2026-10|found:n']],
  );
  // once that is closed in November, nothing more changes
  assert.deepEqual(sinceClosed([was, { month: '2026-11', line: back[0]!, accepted: true }], now(400)), []);
  assert.deepEqual(sinceClosed([was], now(1_000)), []);
  assert.deepEqual(
    sinceClosed([was], now(1_250)).map((l) => [l.kind, l.amount]),
    [['found', 250]],
  );
  // a company nobody knew had paid in that month
  assert.equal(sinceClosed([was], [...now(1_000), { month: '2026-10', line: line('found:m', 70) }])[0]!.amount, 70);
  // struck out: nothing was counted, so nothing is taken back
  assert.deepEqual(sinceClosed([{ ...was, accepted: false }], now(0)), []);
  // a month that is still open is not touched
  assert.deepEqual(sinceClosed([was], [...now(1_000), { month: '2026-11', line: line('found:m', 70) }]), []);
});

test('a month can be closed only after it ends', () => {
  assert.equal(monthIsOver('2026-11', '2026-12-01'), true);
  assert.equal(monthIsOver('2026-12', '2026-12-31'), false);
});
