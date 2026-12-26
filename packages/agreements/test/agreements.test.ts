import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clash, hold, holdAll, quoteHolds, ratesSaid, suggestTerms, termOn, type Line, type Term } from '../src/index.js';

const term = (o: Partial<Term> = {}): Term => ({
  termId: 't1',
  party: 'Northwind Ltd',
  rate: 15,
  per: 'percent',
  from: '2026-01-01',
  basis: { kind: 'said' },
  ...o,
});
const line = (o: Partial<Line> = {}): Line => ({
  id: 'x1',
  reference: 'A-1',
  party: 'NORTHWIND LTD.',
  base: 100_000,
  amount: 15_000,
  got: 0,
  period: '2026-04',
  ...o,
});

test('a line asked for below the agreed rate shows what nobody asked for; the rest of it is only not paid yet', () => {
  const h = hold(line({ amount: 12_500 }), [term()]);
  assert.equal(h.finding, 'asked_too_little');
  assert.equal(h.missing, 2_500);
  assert.equal(h.why, 'asked for at 12.5%; 15% was agreed');
  // paid in full as asked: still short by the same
  assert.equal(hold(line({ amount: 12_500, got: 12_500 }), [term()]).missing, 2_500);
  // the difference came in anyway: nothing is missing
  assert.equal(hold(line({ amount: 12_500, got: 15_000 }), [term()]).finding, 'as_agreed');
  // asked too little, and paid at a lower rate still: all of it is short
  const both = hold(line({ amount: 12_500, got: 10_000, paidAtOtherRate: true }), [term()]);
  assert.equal(both.missing, 5_000);
});

test('a payment at a lower rate is told from a part payment', () => {
  const short = (id: string, base: number, got: number, o: Partial<Line> = {}) =>
    line({ id, reference: id, base, amount: base * 0.15, got, ...o });
  const missing = (...ls: Line[]) => holdAll(ls, [term()]).held.map((h) => h.missing);
  // one short payment may be a part of it, however round the rate it comes to
  const one = holdAll([short('a', 100_000, 12_500)], [term()]).held[0]!;
  assert.deepEqual([one.finding, one.missing, one.why], ['as_agreed', 0, 'asked for at 15%, as agreed; a part of it has come']);
  // the same lower rate on two lines is a rate
  assert.deepEqual(missing(short('a', 100_000, 12_500), short('b', 48_200, 6_025)), [2_500, 1_205]);
  assert.equal(holdAll([short('a', 100_000, 12_500), short('b', 48_200, 6_025)], [term()]).held[0]!.why, 'paid at 12.5%; 15% was agreed');
  // a line recorded and paid in full at the lower rate shows the payer uses it
  assert.deepEqual(missing(short('a', 100_000, 12_500), line({ id: 'b', base: 80_000, amount: 10_000, got: 10_000 })), [2_500, 2_000]);
  // two part payments that come to different rates, or to a half each, are not
  assert.deepEqual(
    missing(short('a', 100_000, 4_000), short('b', 60_000, 3_000), short('c', 60_000, 4_500), short('d', 40_000, 3_000)),
    [0, 0, 0, 0],
  );
  // the payment's own paper says another rate: once is enough
  assert.deepEqual(missing(short('a', 100_000, 7_500, { paidAtOtherRate: true })), [7_500]);
  // a small base: any amount is near some rate, so nothing is said
  assert.deepEqual(missing(short('a', 2_000, 250), short('b', 2_000, 250)), [0, 0]);
});

test('it shows what the business asked for beyond the agreement too', () => {
  const h = hold(line({ amount: 17_500 }), [term()]);
  assert.deepEqual([h.finding, h.tooMuch, h.missing], ['asked_too_much', 2_500, 0]);
});

test('where the day, the base or the rate leaves doubt it says why and counts nothing', () => {
  const changed = [term(), term({ termId: 't2', rate: 18, from: '2026-04-15' })];
  assert.equal(hold(line({ amount: 1 }), changed).why, 'the rate changed inside its month');
  assert.equal(hold(line({ amount: 15_000, period: '2026-05' }), changed).missing, 3_000);
  const noPeriod = line({ amount: 15_000, period: undefined, dueDate: '2026-05-20' });
  assert.match(hold(noPeriod, changed).why, /changed shortly before it was due/);
  assert.equal(hold({ ...noPeriod, dueDate: '2026-12-20' }, changed).missing, 3_000);
  assert.match(hold(line({ base: undefined }), [term()]).why, /worked out from/);
  assert.match(hold(line({ party: 'Other' }), [term()]).why, /no rate is on record/);
  assert.match(hold(line({ period: '2025-12' }), [term()]).why, /no rate on record holds for its day/);
  assert.match(hold(line({ aside: 'in dispute' }), [term()]).why, /in dispute/);
  for (const l of [line({ base: undefined, amount: 1 }), line({ party: 'Other' })]) assert.equal(hold(l, [term()]).missing, 0);
  // the same rate confirmed again inside the month is no change
  assert.equal(hold(line(), [term(), term({ termId: 't2', from: '2026-04-15' })]).finding, 'as_agreed');
});

test('a term for one kind of work comes before the general one, and a term that ended does not hold', () => {
  const terms = [
    term(),
    term({ termId: 't2', rate: 20, startsWith: 'ren-' }),
    term({ termId: 't3', rate: 9, until: '2026-02-28', startsWith: 'NEW' }),
  ];
  assert.equal(termOn(terms, line({ reference: 'REN-77' }), '2026-04-02')?.termId, 't2');
  assert.equal(termOn(terms, line({ reference: 'NEW-1' }), '2026-04-02')?.termId, 't1');
  assert.equal(termOn(terms, line({ reference: 'NEW-1' }), '2026-02-28')?.termId, 't3');
});

test('an amount for each unit is held the same way', () => {
  const each = [term({ rate: 45, per: 'each' })];
  const h = hold(line({ base: 100, amount: 4_000 }), each);
  assert.deepEqual([h.finding, h.missing], ['asked_too_little', 500]);
  assert.match(h.why, /40 each; 45 each was agreed/);
});

test('by company: what is missing, what is too much, and why some lines say nothing', () => {
  const r = holdAll(
    [line({ amount: 12_500 }), line({ id: 'x2', amount: 17_500 }), line({ id: 'x3', base: undefined }), line({ id: 'x4', party: 'Other' })],
    [term()],
  );
  assert.equal(r.missing, 2_500);
  assert.equal(r.tooMuch, 2_500);
  assert.deepEqual(r.parties[0], {
    party: 'NORTHWIND LTD.',
    lines: 3,
    missing: 2_500,
    missingLines: 1,
    tooMuch: 2_500,
    tooMuchLines: 1,
    cannotTell: 1,
    doubts: [{ why: 'the line does not say what its amount was worked out from', lines: 1 }],
  });
});

test('rates are suggested from history only where most lines carry them, with the month a new one starts', () => {
  const many = (month: string, rate: number, n: number, from = 0) =>
    Array.from({ length: n }, (_, i) =>
      line({ id: `${month}-${i + from}`, base: 10_000 + i * 370, amount: Math.round((10_000 + i * 370) * rate) / 100, period: month }),
    );
  const lines = [...many('2026-01', 12.5, 4), ...many('2026-02', 12.5, 4), ...many('2026-02', 3, 1, 9), ...many('2026-03', 15, 6)];
  assert.deepEqual(suggestTerms(lines, []), [
    { party: 'NORTHWIND LTD.', rate: 12.5, per: 'percent', from: '2026-01-01', until: '2026-02-28', lines: 8, of: 9 },
    { party: 'NORTHWIND LTD.', rate: 15, per: 'percent', from: '2026-03-01', lines: 6, of: 6 },
  ]);
  assert.deepEqual(suggestTerms(lines, [term()]), [], 'a company with a rate on record is not guessed at');
  assert.deepEqual(suggestTerms(many('2026-01', 12.5, 4), []), [], 'four lines are too few');
});

test('the words behind a rate must be in the document and say it', () => {
  const text = 'Clause 4.\n  The Company shall pay 15% of net\npremium on renewals, and 7.5 per cent on new business.';
  assert.deepEqual(
    ratesSaid(text).map((x) => x.rate),
    [15, 7.5],
  );
  assert.match(ratesSaid(text)[0]!.quote, /shall pay 15% of net premium/);
  assert.equal(quoteHolds(text, 'shall pay 15% of net premium', 15), 'yes');
  assert.equal(quoteHolds(text, 'shall pay 15% of net premium', 18), 'other_rate');
  assert.equal(quoteHolds(text, 'shall pay 18% of net premium', 18), 'not_in_document');
});

test('two terms from the same day for the same lines clash', () => {
  assert.equal(clash(term({ rate: 20 }), [term()])?.termId, 't1');
  assert.equal(clash(term({ rate: 20, startsWith: 'REN' }), [term()]), undefined);
});
