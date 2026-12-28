import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clean,
  curveOf,
  less,
  levers,
  lineAt,
  ln,
  minus,
  more,
  over,
  plus,
  q,
  quantityOf,
  solved,
  times,
  worked,
  type Expr,
  type Sum,
} from '../src/index.js';

/** A small wheel of numbers, the same every time. */
const wheel = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
/** Another way to the same figure: written out as text and worked out by the language itself. */
const text = (e: Expr, s: Sum, v: (id: string) => number): string => {
  if (typeof e === 'number') return `(${e})`;
  if ('q' in e) return `(${v(e.q)})`;
  if ('line' in e) return text(s.lines.find((l) => l.id === e.line)!.expr, s, v);
  if ('share' in e) return `(${text(e.share, s, v)}/100)`;
  if ('up' in e) return `Math.ceil(${text(e.up, s, v)}-1e-9)`;
  return `(${text(e.a, s, v)}${e.op === '^' ? '**' : e.op}${text(e.b, s, v)})`;
};
/** A job, an evening, a shop: something sold n times, with costs once and for each, and a percentage. */
function made(r: () => number): Sum {
  const n = (from: number, to: number, step = 1) => clean(Math.round((from + r() * (to - from)) / step) * step);
  const price = n(4, 90, 0.5);
  const quantities = [
    { id: 'q1', name: 'Tickets', kind: 'number' as const, unit: 'tickets', whole: true as const, value: n(5, 400) },
    { id: 'q2', name: 'Price', kind: 'money' as const, value: price },
    { id: 'q3', name: 'Hall', kind: 'money' as const, value: n(50, 3000, 5) },
    { id: 'q4', name: 'Food', kind: 'money' as const, value: n(0, price * 1.1, 0.1) },
    { id: 'q5', name: 'Fee', kind: 'percent' as const, value: n(1, 15, 0.5) },
    { id: 'q6', name: 'Band', kind: 'money' as const, value: n(0, 2000, 10) },
  ];
  return {
    name: '',
    quantities,
    lines: [
      { id: 'l1', name: 'Comes in', kind: 'money', expr: less(times(q('q1'), q('q2')), q('q5')) },
      { id: 'l2', name: 'Goes out', kind: 'money', expr: plus(plus(q('q3'), q('q6')), times(q('q1'), q('q4'))) },
      { id: 'l3', name: 'Left over', kind: 'money', expr: minus(ln('l1'), ln('l2')) },
    ],
    answer: 'l3',
  };
}

test('four hundred made-up sums come to what the language itself makes of them', () => {
  const r = wheel(7);
  for (let i = 0; i < 400; i += 1) {
    const s = made(r);
    const w = worked(s);
    for (const l of s.lines) {
      const other = new Function(`return ${text(l.expr, s, (id) => quantityOf(s, id)!.value!)}`)() as number;
      assert.ok(Math.abs(w.values.get(l.id)! - other) < 1e-6, `${l.name}: ${w.values.get(l.id)} and ${other}`);
    }
  }
});
test('turned round: with the number found it is met, and with one fewer it is not', () => {
  const r = wheel(11);
  let never = 0;
  for (let i = 0; i < 400; i += 1) {
    const s = made(r);
    const each = lineAt(s, 'l3', new Map([['q1', 2]]))! - lineAt(s, 'l3', new Map([['q1', 1]]))!;
    const want = Math.round(r() * 500);
    const x = solved(s, 'q1', { line: 'l3', op: 'least', value: want });
    if (each <= 0) {
      never += 1;
      assert.equal(x, undefined);
      continue;
    }
    assert.ok(x !== undefined && Number.isInteger(x.value));
    assert.ok(lineAt(s, 'l3', new Map([['q1', x.value]]))! >= want - 1e-6);
    assert.ok(lineAt(s, 'l3', new Map([['q1', x.value - 1]]))! < want);
    // and the price: exactly
    const p = solved(s, 'q2', { line: 'l3', op: 'least', value: want });
    if (p !== undefined) assert.ok(Math.abs(lineAt(s, 'l3', new Map([['q2', p.value]]))! - want) < 1e-4);
  }
  assert.ok(never > 0);
});
test('a price stands under the line, and is found there as well', () => {
  const s: Sum = {
    name: '',
    quantities: [
      { id: 'q1', name: 'Costs', kind: 'money', value: 600 },
      { id: 'q2', name: 'People', kind: 'number', whole: true, value: 40 },
    ],
    lines: [{ id: 'l1', name: 'For each', kind: 'money', expr: over(q('q1'), q('q2')) }],
    answer: 'l1',
  };
  assert.equal(solved(s, 'q2', { line: 'l1', op: 'is', value: 12 })!.value, 50);
  assert.equal(solved(s, 'q2', { line: 'l1', op: 'most', value: 13 })!.value, 47);
  assert.equal(solved(s, 'q1', { line: 'l1', op: 'is', value: 9 })!.value, 360);
  assert.equal(
    worked({ ...s, quantities: [s.quantities[0]!, { ...s.quantities[1]!, value: 0 }] }).values.has('l1'),
    false,
    'nothing is divided by nothing',
  );
});
test('what moves it most is what moves it most', () => {
  const r = wheel(3);
  for (let i = 0; i < 100; i += 1) {
    const s = made(r);
    const all = levers(s);
    const now = lineAt(s, 'l3')!;
    for (const l of all) {
      const v = quantityOf(s, l.id)!.value!;
      assert.ok(Math.abs(lineAt(s, 'l3', new Map([[l.id, v * 1.1]]))! - now - l.up) < 1e-6);
      assert.ok(l.size <= 1 && l.size > 0);
    }
    assert.equal(all[0]!.size, 1);
    for (let k = 1; k < all.length; k += 1) assert.ok(all[k - 1]!.size >= all[k]!.size);
  }
});
test('the curve goes through where it is now, and turns where nothing is left', () => {
  const r = wheel(5);
  let turns = 0;
  for (let i = 0; i < 60; i += 1) {
    const s = made(r);
    const c = curveOf(s, 'q1')!;
    assert.ok(c.points.length >= 3 && c.points.length <= 41);
    assert.ok(c.points[0]!.x === 0 && c.points.at(-1)!.x >= c.now!.x);
    assert.equal(c.now!.y, lineAt(s, 'l3'));
    if (c.turn === undefined) continue;
    turns += 1;
    assert.ok(Math.abs(lineAt(s, 'l3', new Map([['q1', c.turn.x]]))!) < 0.01);
  }
  assert.ok(turns > 10);
});
test('one third is no 0.33333333333333337', () => {
  assert.equal(clean(1.2 * 3), 3.6);
  assert.equal(clean(0.1 + 0.2), 0.3);
  assert.equal(
    lineAt({ name: '', quantities: [], lines: [{ id: 'l1', name: 'x', kind: 'money', expr: more(100, 20) }], answer: 'l1' }, 'l1'),
    120,
  );
});
