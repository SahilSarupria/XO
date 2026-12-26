import assert from 'node:assert/strict';
import { test } from 'node:test';
import { better, closest, trackRecord, type Decision } from '../src/index.js';

let n = 0;
const d = (amount: number, said: Decision['said'], company?: string, at = '2026-11-01'): Decision => ({
  decisionId: `d${++n}`,
  said,
  why: 'w',
  by: 'p',
  at,
  facts: { amount },
  ...(company !== undefined ? { company: { fact: 'customer', name: company } } : {}),
});

test('the same company comes first, then the nearest facts, then the latest', () => {
  const [far, near, alder, older] = [
    d(90_000, 'no'),
    d(11_000, 'go_ahead'),
    d(40_000, 'go_ahead', 'Alder'),
    d(11_000, 'no', undefined, '2026-01-01'),
  ];
  const got = closest({ facts: { amount: 11_500 }, company: { name: 'ALDER ' } }, [far, older, near, alder]);
  assert.deepEqual(
    got.map((x) => [x.decision.decisionId, x.sameCompany]),
    [
      [alder.decisionId, true],
      [near.decisionId, false],
      [older.decisionId, false],
    ],
  );
  assert.deepEqual(closest({ facts: {} }, []), []);
  assert.deepEqual(trackRecord([far, near, alder, older]), { times: 4, wentAhead: 2, refused: 2 });
});

test('a rule set aside nearly every time shows a better number, one that still asks where a person said no', () => {
  const when = "amount > 10000 && kind == 'a (b) || c'";
  const ok = [12_300, 11_000, 14_800, 10_500, 13_100].map((a) => d(a, 'go_ahead'));
  assert.equal(better(when, ok.slice(0, 4)), undefined, 'four times is too few');
  assert.deepEqual(better(when, ok), {
    when: "amount > 15000 && kind == 'a (b) || c'",
    change: { kind: 'number', fact: 'amount', from: 10_000, to: 15_000 },
    notAsked: 5,
    stillAsked: 0,
  });
  assert.equal(better(when, [...ok, d(40_000, 'no')])!.when, "amount > 15000 && kind == 'a (b) || c'");
  // a refusal just above the highest that went ahead: the round number would let it through, the exact one does not
  assert.equal(better(when, [...ok, d(14_900, 'no')])!.when, "amount > 14800 && kind == 'a (b) || c'");
  // refused in the middle of what went ahead: no number separates them
  assert.equal(better(when, [...ok, d(12_000, 'no')]), undefined);
  // refused as often as not: the rule does its work
  assert.equal(better(when, [...ok, d(12_000, 'no'), d(12_000, 'no')]), undefined);
  // asks below, written the other way round
  const low = [40, 35, 48, 30, 45].map((a) => d(a, 'go_ahead'));
  assert.equal(better('50 >= amount', low)!.when, 'amount < 30');
  assert.equal(better('amount < 50 || late', low), undefined, 'an "or" is left alone');
  assert.equal(better('late', low), undefined);
});

test('when only one company is ever let through, the better rule leaves that company out', () => {
  const ok = [12_000, 90_000, 15_000, 60_000, 30_000].map((a) => d(a, 'go_ahead', 'Alder Traders'));
  const b = better('amount > 10000', [...ok, d(20_000, 'no', 'Birch')])!;
  assert.deepEqual(
    [b.when, b.change, b.stillAsked],
    ['amount > 10000 && customer != "Alder Traders"', { kind: 'company', name: 'Alder Traders' }, 1],
  );
  assert.equal(better('amount > 10000', [...ok, d(20_000, 'no', 'alder traders')]), undefined, 'refused there too');
});
