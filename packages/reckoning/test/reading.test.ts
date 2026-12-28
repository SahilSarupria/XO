import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boardOf, changed, heardOf, readFormulas, readSum, says, sumOf, worked, type Sum } from '../src/index.js';

const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8')) as T;
const near = (a: number | undefined, b: number): boolean =>
  a !== undefined && Math.abs(Math.abs(a) - Math.abs(b)) <= Math.max(0.006, Math.abs(b) * 1e-4);

test('sums out of sentences: none is wrong without a word: it names what it left out, or asks whether it was meant so', () => {
  const all = load<readonly { readonly t: string; readonly a: readonly number[] }[]>('sums');
  let right = 0;
  let open = 0;
  let named = 0;
  let asked = 0;
  const wrong: string[] = [];
  for (const { t, a } of all) {
    const r = readSum(t);
    if (r === undefined) {
      open += 1;
      continue;
    }
    const w = worked(r.sum);
    const good = near(w.values.get(r.sum.answer), a[0]!) && a.slice(1).every((x) => r.sum.lines.some((l) => near(w.values.get(l.id), x)));
    if (good) {
      right += 1;
      if (r.doubts.length > 0) asked += 1;
    } else if (r.doubts.length > 0) named += 1;
    else if ((r.sum.unused ?? []).length > 0) named += 1;
    else wrong.push(t);
    assert.ok(says(r.sum, w).length > 3, t);
  }
  assert.deepEqual(wrong, []);
  assert.equal(all.length, 614);
  assert.ok(right >= 480, `${right} right, ${open} open, ${named} with something left out or asked about`);
  // asking costs a tap: about half of those that are right
  assert.ok(asked <= right * 0.6, `${asked} of ${right} asked about`);
});
test('what is no sum is left alone', () => {
  for (const t of load<readonly string[]>('none')) assert.equal(readSum(t), undefined, t);
});
test('formulas as they are pasted', () => {
  for (const { t, a } of load<readonly { readonly t: string; readonly a: readonly number[] }[]>('formulas')) {
    const s = readFormulas(t);
    assert.ok(s !== undefined, t);
    assert.ok(near(worked(s).values.get(s.answer), a[0]!), `${t}: ${worked(s).values.get(s.answer)}`);
  }
  assert.equal(readFormulas('We met at 3 = nothing decided'), undefined);
});
test('what is said later changes that and nothing else', () => {
  let right = 0;
  let all = 0;
  const wrong: string[] = [];
  for (const { t, said } of load<readonly { readonly t: string; readonly said: readonly (readonly [string, number | string])[] }[]>(
    'later',
  )) {
    const first = (readSum(t)?.sum ?? readFormulas(t))!;
    assert.ok(first !== undefined, t);
    const before = JSON.stringify(first);
    for (const [say, want] of said) {
      all += 1;
      const h = heardOf(say, first);
      const s = h.changes.reduce<Sum>(changed, first);
      const got = worked(s).values.get(s.answer);
      const good = typeof want === 'number' ? h.missed.length === 0 && near(got, want) : h.changes.map((c) => c.kind).join('+') === want;
      if (good) right += 1;
      else if (h.missed.length === 0) wrong.push(`${t} / ${say}: ${got}`);
      assert.equal(JSON.stringify(first), before, 'the sum that stood there is not touched');
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(right >= all - 9, `${right} of ${all}`);
});
test('left out, and back in again, is as it was', () => {
  const s = readSum('A band costs £600, the hall £250, and tickets are £12. How many do we need to sell to break even?')!.sum;
  assert.equal(says(s), '71 tickets cover it, with £2 over.');
  for (const x of s.quantities.filter((y) => y.id !== s.free)) {
    const out = changed(s, { kind: 'off', id: x.id });
    assert.equal(worked(changed(out, { kind: 'on', id: x.id })).values.get(s.answer), 71);
  }
  const lost = changed(s, { kind: 'set', id: s.quantities.find((x) => /price/i.test(x.name))!.id, value: 0 });
  assert.match(says(lost), /never enough/);
});
test('numbers put where they belong make the sum that could not be read', () => {
  const b = boardOf('We need £900 for the trip. 25 kids sell biscuits at £1.50 a pack. How many packs does each kid have to sell?')!;
  const r = sumOf(b);
  assert.ok('sum' in r);
  assert.equal(worked(r.sum).values.get('q90'), 24);
  // three nights in one room, and breakfast for two on each of them
  const t = boardOf('What do 3 nights in a double room at €128 plus €9 breakfast per person per day cost for 2 people?')!;
  const nights = t.chips.find((c) => c.value === 3)!.id;
  const people = t.chips.find((c) => c.value === 2)!.id;
  const laid = {
    ...t,
    find: 'total' as const,
    chips: t.chips.map((c) => (c.value === 128 ? { ...c, by: [nights] } : c.value === 9 ? { ...c, by: [nights, people] } : c)),
  };
  const s = sumOf(laid);
  assert.ok('sum' in s);
  assert.equal(worked(s.sum).values.get(s.sum.answer), 438);
  assert.equal(s.sum.unused, undefined);
  // the price for one of the two
  const p = sumOf({ ...laid, find: 'price', over: people });
  assert.ok('sum' in p);
  assert.equal(worked(p.sum).values.get(p.sum.answer), 219);
  // nothing that comes in, and one asks how many
  assert.deepEqual(sumOf({ ...laid, find: 'many' }), { missing: 'Say what each one brings in.' });
  // a chip that is laid aside is no part of it, and one that nothing is times of is named
  const aside = sumOf({
    ...t,
    chips: t.chips.map((c) => ({ ...c, by: [], place: c.value === 9 ? ('none' as const) : c.place })),
    find: 'total',
  });
  assert.ok('sum' in aside);
  assert.equal(worked(aside.sum).values.get(aside.sum.answer), 128);
  assert.deepEqual(aside.sum.unused, ['3 nights', '2 people']);
});
