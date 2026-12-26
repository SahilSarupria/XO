import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { beyond, mayGo, recordOf, type Done, type Terms } from '../src/index.js';

const done = (n: number, over: Partial<Done> = {}, from = 0): Done[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `d${from + i}`,
    at: `2026-10-${String(1 + Math.floor((from + i) / 4)).padStart(2, '0')}T0${(from + i) % 4}:00:00.000Z`,
    party: ['Alder', 'Birch'][i % 2]!,
    amount: 100 * (1 + (i % 5)),
    how: 'approved',
    ...over,
  }));

test('nothing is asked for until enough were right in a row, and the limits are what was approved', () => {
  assert.equal(recordOf(done(19)).offer, undefined);
  assert.equal(recordOf(done(19)).toGo, 1);
  assert.deepEqual(recordOf(done(20)).offer, { parties: ['Alder', 'Birch'], maxAmount: 500, maxADay: 4, oneIn: 10 });
});

test('one mistake starts the count again, from the day it came to light', () => {
  const before = done(30);
  const wrong = before.map((d, i) => (i === 4 ? { ...d, mistake: { at: '2026-10-20T00:00:00.000Z', why: 'wrong amount' } } : d));
  const r = recordOf(wrong);
  assert.deepEqual([r.inARow, r.toGo, r.mistakes, r.offer], [0, 20, 1, undefined]);
  const again = recordOf([...wrong, ...done(20, { at: '2026-10-25T00:00:00.000Z' }, 100)]);
  assert.equal(again.offer !== undefined, true);
});

test('what XO did under a permission counts as right, but never widens the next one', () => {
  const own = done(40, { how: 'trusted', amount: 9_999, party: 'Cedar' }, 200).map((d) => ({ ...d, at: '2026-11-01T00:00:00.000Z' }));
  assert.equal(recordOf(own).offer, undefined, 'nothing a person approved to go by');
  const r = recordOf([...done(20), ...own]);
  assert.deepEqual(r.offer, { parties: ['Alder', 'Birch'], maxAmount: 500, maxADay: 4, oneIn: 10 });
});

test('a person may ask for less than the record supports, never for more', () => {
  const offer = recordOf(done(20)).offer!;
  const t: Terms = { parties: ['alder'], maxAmount: 300, maxADay: 2, oneIn: 5, until: '2026-12-31' };
  const say = (x: Partial<Terms>) => beyond({ ...t, ...x }, offer, '2026-11-01');
  assert.equal(say({}), undefined);
  assert.equal(say({ parties: ['Cedar'] }), 'nobody has approved one to Cedar yet');
  assert.equal(say({ maxAmount: 501 }), 'the largest a person approved is 500');
  assert.equal(say({ maxADay: 5 }), 'the most a person approved in a day is 4');
  assert.equal(say({ oneIn: 50 }), 'a person sees at least one in 10');
  assert.equal(say({ until: '2027-03-01' }), 'it is given for at most 90 days at a time');
  assert.equal(say({ until: '2026-10-01' }), 'the last day has passed');
  assert.equal(say({ parties: [] }), 'name at least one company');
});

test('each one is held to the terms, and one in so many is always shown to a person', () => {
  const t: Terms = { parties: ['Alder'], maxAmount: 300, maxADay: 2, oneIn: 10, until: '2026-12-31' };
  const ids = Array.from({ length: 400 }, (_, i) => `draft_${i}`);
  const looks = ids.filter((id) => {
    const d = mayGo(t, { id, party: 'alder', amount: 300 }, 0, '2026-12-01');
    return !d.go && d.kind === 'look';
  });
  assert.ok(looks.length > 25 && looks.length < 60, `${looks.length} of 400 shown`);
  const id = ids.find((x) => !looks.includes(x))!;
  assert.deepEqual(mayGo(t, { id, party: 'Alder', amount: 300 }, 0, '2026-12-01'), { go: true });
  const why = (x: object, n = 0, day = '2026-12-01') => {
    const d = mayGo(t, { id, party: 'Alder', amount: 300, ...x }, n, day);
    return d.go ? 'go' : d.kind;
  };
  assert.deepEqual(
    [why({ party: 'Birch' }), why({ amount: 301 }), why({}, 2), why({}, 0, '2027-01-01'), why({ id: looks[0] })],
    ['outside', 'outside', 'today', 'outside', 'look'],
  );
});
