import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountOf, accountsIn, current, holds, ibanHolds, isSame, seenOnPaper, shown, type KeptAccount } from '../src/index.js';

const only = (t: string) => accountsIn(t).map((a) => [a.kind, a.number, a.bank ?? null]);

test('accounts are read where a paper says so, in the ways papers say it', () => {
  assert.deepEqual(only('Bank: HDFC\nA/C No.: 5010 0123 4567 89\nIFSC: HDFC0001234'), [['account', '50100123456789', 'HDFC0001234']]);
  assert.deepEqual(only('Account number (current)\n 00112233\nSort code 20-00-00'), [['account', '112233', '20-00-00']]);
  assert.deepEqual(only('Pay to IBAN GB82 WEST 1234 5698 7654 32 by Friday'), [['iban', 'GB82WEST12345698765432', null]]);
  assert.deepEqual(only('UPI ID: alder.traders@okicici'), [['handle', 'ALDER.TRADERS@OKICICI', null]]);
  // what looks like one and is not
  assert.deepEqual(only('Order 5010012345678 of 12-11-2026, phone 98765 43210. On account of 2,00,000 paid.'), []);
  assert.deepEqual(only('IBAN GB82 WEST 1234 5698 7654 33'), [], 'the check digits do not hold');
  assert.deepEqual(only('write to accounts@alder.example'), []);
  assert.equal(ibanHolds('DE89 3704 0044 0532 0130 00'), true);
});

test('a cell of a list is an account only when it is nothing else, and it is never shown whole', () => {
  assert.deepEqual(
    [accountOf('0050100123456789')?.number, accountOf('12,500'), accountOf('AL-2041'), accountOf('12345')],
    ['50100123456789', undefined, undefined, undefined],
  );
  assert.equal(shown({ kind: 'account', number: '50100123456789' }), '6789');
  assert.equal(shown({ kind: 'handle', number: 'ALDER.TRADERS@OKICICI' }), 'al…@okicici');
});

test('the first is taken as it is, another is held until it is confirmed, and the number itself is not kept', () => {
  let n = 0;
  const id = () => `a${++n}`;
  const [a, b] = [accountOf('50100123456789')!, accountOf('918273645500')!];
  let k: readonly KeptAccount[] = [];
  assert.equal(holds(k, a), undefined, 'nothing is known yet');
  const step = (x: typeof a, sourceId: string) => {
    const r = seenOnPaper(k, x, { sourceId, at: '2026-12-01T00:00:00.000Z' }, id);
    k = r.kept;
    return r.what;
  };
  assert.deepEqual([step(a, 's1'), step(a, 's1'), step(a, 's2'), step(b, 's3')], ['first', 'known', 'known', 'new']);
  assert.equal(JSON.stringify(k).includes('50100123456789'), false);
  assert.deepEqual([k[0]!.papers.map((p) => p.sourceId), k[1]!.state, isSame(k[1]!, b)], [['s2', 's1'], 'new', true]);
  assert.deepEqual([holds(k, a), holds(k, b), holds(k, accountOf('777788889999')!)], [undefined, 'new', 'unknown']);
  k = k.map((x) => (x.accountId === 'a2' ? { ...x, state: 'confirmed' as const } : { ...x, state: 'old' as const }));
  assert.deepEqual([holds(k, a), holds(k, b), current(k)!.accountId], ['old', undefined, 'a2']);
  assert.equal(step(a, 's9'), 'again', 'an account they left, or that was never theirs, on a new paper is said');
  // when the only one so far was refused, the next is first again: nobody has said where they are paid
  assert.equal(seenOnPaper([{ ...k[0]!, state: 'refused' }], b, { sourceId: 's', at: 'x' }, id).what, 'first');
});
