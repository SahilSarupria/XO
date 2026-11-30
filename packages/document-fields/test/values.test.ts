import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { datesFrom, datesIn, enumOptionIn, findQuote, numbersIn, parseValue, quoteSupports, type FieldDef } from '../src/index.js';

const money: FieldDef = { name: 'amount', type: 'money', label: 'Amount' };
describe('values', () => {
  it('reads numbers as written: Indian and international grouping, currency marks, negatives', () => {
    assert.deepEqual(numbersIn('Rs. 1,23,456.78'), [123456.78]);
    assert.deepEqual(numbersIn('₹1,234,567.80 and INR 500'), [1234567.8, 500]);
    assert.deepEqual(numbersIn('(1,200.00)'), [-1200]);
    assert.deepEqual(numbersIn('-75'), [-75]);
    assert.deepEqual(numbersIn('Invoice INV2026 dated'), []);
    assert.deepEqual(numbersIn('1,2,3'), []);
  });
  it('reads dates day first by default, and in words', () => {
    assert.deepEqual(datesIn('paid on 03/11/2026'), ['2026-11-03']);
    assert.deepEqual(datesIn('paid on 03/11/2026', 'MDY'), ['2026-03-11']);
    assert.deepEqual(datesIn('3rd Nov 2026'), ['2026-11-03']);
    assert.deepEqual(datesIn('November 3, 2026'), ['2026-11-03']);
    assert.deepEqual(datesIn('03-Nov-26'), ['2026-11-03']);
    assert.deepEqual(datesIn('31/02/2026'), []);
    assert.deepEqual(datesFrom('we will pay by 5 December', '2026-11-22'), ['2026-12-05']);
    assert.deepEqual(datesFrom('by Jan 10th', '2026-11-22'), ['2027-01-10']);
    assert.deepEqual(datesFrom('on 03/12/2026', '2026-11-22'), ['2026-12-03']);
  });
  it('a value is one value: none or several is a problem, never a guess', () => {
    assert.deepEqual(parseValue(money, 'Rs 1,200'), { value: 1200 });
    assert.deepEqual(parseValue(money, '1,200 or 1,300'), { problem: 'more than one number' });
    assert.deepEqual(parseValue({ name: 'd', type: 'date', label: 'D' }, 'n/a'), { problem: 'no date' });
    const mode: FieldDef = {
      name: 'mode',
      type: 'enum',
      label: 'Mode',
      options: ['neft', 'cheque'],
      optionAliases: { neft: ['NEFT/RTGS'] },
    };
    assert.equal(enumOptionIn(mode, 'Paid by NEFT/RTGS'), 'neft');
    assert.equal(enumOptionIn(mode, 'neft or cheque'), undefined);
  });
  it('a quote must say the value, compared after normalizing whitespace and dashes', () => {
    assert.ok(findQuote('Total  brokerage –\nRs 4,500', 'Total brokerage - Rs 4,500') >= 0);
    assert.equal(quoteSupports(money, 4500, 'Total brokerage Rs 4,500'), true);
    assert.equal(quoteSupports(money, 4600, 'Total brokerage Rs 4,500'), false);
    assert.equal(quoteSupports(money, -4500, 'Total brokerage Rs 4,500'), false);
    assert.equal(quoteSupports({ name: 'd', type: 'date', label: 'D' }, '2026-11-03', 'dated 03.11.2026'), true);
  });
});
