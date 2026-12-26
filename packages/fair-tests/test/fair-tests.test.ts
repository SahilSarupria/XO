import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canSpot, compare, pairsToSpot, resultInWords, spreadOf, type Outcome } from '../src/index.js';

/** Pairs with the given shares: [a, b] each. */
const of = (pairs: readonly (readonly [number, number])[], asked = 1000): Outcome[] =>
  pairs.flatMap(([a, b], i): Outcome[] => [
    { n: 2 * i, arm: i % 2 === 0 ? 'a' : 'b', value: i % 2 === 0 ? a : b, asked, got: asked * (i % 2 === 0 ? a : b) },
    { n: 2 * i + 1, arm: i % 2 === 0 ? 'b' : 'a', value: i % 2 === 0 ? b : a, asked, got: asked * (i % 2 === 0 ? b : a) },
  ]);
const rng = (seed: number) => {
  let i = 0;
  return () => createHash('sha256').update(`${seed}|${i++}`).digest().readUInt32BE(0) / 2 ** 32;
};

test('six pairs that all go one way are enough; five never are', () => {
  const six = compare(of(Array.from({ length: 6 }, () => [0, 1] as const)), 's');
  assert.equal(six.verdict, 'b');
  assert.equal(six.chance, 0.0313, 'two of the 64 ways the draws could have fallen look like this');
  assert.deepEqual([six.a.mean, six.b.mean, six.difference], [0, 1, 1]);
  assert.equal(compare(of(Array.from({ length: 5 }, () => [0, 1] as const)), 's').verdict, 'cannot_tell');
});

test('no difference is said as "cannot tell", with how large a one could still be there', () => {
  const same = compare(of(Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? [1, 0] : [0, 1]) as readonly [number, number])), 's');
  assert.equal(same.verdict, 'cannot_tell');
  assert.ok(same.low < 0 && same.high > 0);
  const said = resultInWords(same, { a: 'Now', b: 'Later' }, 14);
  assert.match(
    said,
    /^It cannot tell the two apart: “Now” brought in 50% within 14 days, “Later” 50%, on 24 cases\. A difference of up to \d+ points could still be there\.$/,
  );
});

test('the better way, what it brought in beyond the other, and the range it lies in', () => {
  const c = compare(
    of(
      Array.from({ length: 12 }, (_, i) => [i % 4 === 0 ? 1 : 0, i % 6 === 0 ? 0 : 1] as const),
      10_000,
    ),
    's',
  );
  assert.equal(c.verdict, 'b');
  assert.ok(Math.abs(c.extra.amount - c.difference * 120_000) < 10, 'the difference, on what was asked for in that way');
  assert.ok(c.extra.low > 0 && c.extra.low < c.extra.amount && c.extra.amount < c.extra.high);
  assert.match(
    resultInWords(c, { a: 'Nothing sent', b: 'Remind at once' }, 14),
    /^“Remind at once” works better than “Nothing sent” here: “Nothing sent” brought in 25% within 14 days, “Remind at once” 83%, on 24 cases\. Chance alone would show this (about \d+ times|less than 1 time) in 100\.$/,
  );
  // the other way round, the winner is a and the money is counted on its cases
  const back = compare(
    of(
      Array.from({ length: 12 }, (_, i) => [i % 6 === 0 ? 0 : 1, i % 4 === 0 ? 1 : 0] as const),
      10_000,
    ),
    's',
  );
  assert.equal(back.verdict, 'a');
  assert.equal(back.extra.amount, c.extra.amount);
});

test('a case whose partner is not there yet is left out', () => {
  const some = of(Array.from({ length: 7 }, () => [0, 1] as const)).filter((o) => o.n !== 13);
  assert.equal(compare(some, 's').pairs, 6);
});

test('two ways that are the same are called different no more than 1 time in 20, and a real difference is found', () => {
  const pays = rng(7);
  let wrong = 0;
  let found = 0;
  let covered = 0;
  const runs = 300;
  for (let r = 0; r < runs; r++) {
    const pair = (pa: number, pb: number) => [pays() < pa ? 1 : 0, pays() < pb ? 1 : 0] as const;
    if (compare(of(Array.from({ length: 12 }, () => pair(0.4, 0.4))), `n${r}`).verdict !== 'cannot_tell') wrong++;
    const real = compare(of(Array.from({ length: 12 }, () => pair(0.2, 0.8))), `d${r}`);
    if (real.verdict === 'b') found++;
    if (real.low <= 0.6 && real.high >= 0.6) covered++;
  }
  assert.ok(wrong / runs <= 0.05, `called different ${wrong} times in ${runs}`);
  assert.ok(found / runs >= 0.65, `found ${found} times in ${runs}`);
  assert.ok(covered / runs >= 0.92, `the range held the true difference ${covered} times in ${runs}`);
});

test('many pairs are answered from a fixed sample of the draws: the same answer every time', () => {
  const pays = rng(3);
  const many = of(Array.from({ length: 60 }, () => [pays() < 0.3 ? 1 : 0, pays() < 0.6 ? 1 : 0] as const));
  const one = compare(many, 'x');
  assert.deepEqual(one, compare(many, 'x'));
  assert.equal(one.verdict, 'b');
});

test('before it starts it says what it could see, and how many cases a smaller difference takes', () => {
  assert.equal(spreadOf([1, 0, 1]), 0.5, 'too few cases done: as uncertain as money that comes or does not');
  assert.ok(Math.abs(spreadOf([1, 0, 1, 0, 1, 0, 1, 0]) - 0.5345) < 0.001);
  assert.equal(canSpot(12, 0.5), 0.7155);
  assert.equal(pairsToSpot(0.41, 0.5), 33);
  assert.equal(pairsToSpot(0.01, 0.5), 200, 'never more than the limit');
  assert.equal(canSpot(6, 0.6), 1, 'the smallest test finds only all against nothing');
});
