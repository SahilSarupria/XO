/**
 * ADR 0156 — which one comes first, held against a second program that works it out in another way; and everything XO says would change the answer, done and
 * looked at.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COST,
  costOf,
  dayNumber,
  duelOf,
  firstOf,
  LEVEL,
  lookAt,
  settled,
  withLevel,
  type Aspect,
  type Choice,
  type Level,
  type Option,
  type Part,
  type Per,
  type Value,
} from '../src/index.js';

const seeded = (s: number) => () => {
  s = (s * 1664525 + 1013904223) % 4294967296;
  return s / 4294967296;
};
const some = (r: () => number, a: number, b: number) => a + Math.floor(r() * (b - a + 1));
const of = <T>(r: () => number, list: readonly T[]): T => list[some(r, 0, list.length - 1)]!;

function madeUp(r: () => number, o: { gaps?: boolean; musts?: boolean } = {}): Choice {
  const k = some(r, 1, 5);
  const aspects: Aspect[] = [
    { id: COST, name: 'What it costs', kind: 'money', better: 'less', counts: some(r, 0, 3) as Level },
    ...Array.from({ length: k }, (_x, i): Aspect => {
      const kind = of(r, ['number', 'number', 'yes', 'date'] as const);
      return {
        id: `a${i}`,
        name: `Aspect ${String.fromCharCode(90 - i)}`,
        kind,
        better: kind === 'date' ? 'less' : of(r, ['less', 'more'] as const),
        counts: some(r, 0, 3) as Level,
        ...(o.musts === true && r() < 0.15
          ? {
              must:
                kind === 'number'
                  ? { op: of(r, ['least', 'most'] as const), value: some(r, 5, 40) }
                  : kind === 'yes'
                    ? { op: 'is' as const, value: true }
                    : { op: 'most' as const, value: '2027-02-10' },
            }
          : {}),
      };
    }),
  ];
  const options = Array.from({ length: some(r, 2, 6) }, (_x, i): Option => {
    const values: Record<string, Value> = {};
    for (const a of aspects.slice(1)) {
      if (o.gaps === true && r() < 0.15) continue;
      const v =
        a.kind === 'yes'
          ? r() < 0.5
          : a.kind === 'date'
            ? new Date(Date.UTC(2027, 0, 1 + some(r, 0, 60))).toISOString().slice(0, 10)
            : some(r, 1, 50);
      values[a.id] = { v, said: String(v) };
    }
    const parts = Array.from({ length: some(r, 1, 3) }, (_y, j): Part => ({
      id: `p${j}`,
      label: `Part ${j}`,
      amount: some(r, 10, 400),
      per: of<Per>(r, ['once', 'once', 'month', 'head', 'week']),
      tax: of(r, ['in', 'out', 'in'] as const),
      rate: 20,
    }));
    return { id: `o${i}`, name: `Option ${String.fromCharCode(75 - i)}`, values, parts };
  });
  return {
    name: 'Made up',
    options,
    aspects,
    need: { head: some(r, 1, 80), month: some(r, 1, 24), tax: of(r, ['with', 'without'] as const) },
    answers: [],
  };
}
const shuffled = <T>(r: () => number, list: readonly T[]): T[] =>
  list
    .map((x) => [r(), x] as const)
    .sort((a, b) => a[0] - b[0])
    .map(([, x]) => x);

/** The same thing worked out plainly: a table of numbers, put on a scale from 0 to 1, weighed and added. */
function byHand(c: Choice): Map<string, number> {
  const weight = [0, 1, 2, 4];
  const price = (o: Option) =>
    o.parts!.reduce((sum, p) => {
      const n = p.per === 'once' ? 1 : p.per === 'head' ? c.need.head! : p.per === 'month' ? c.need.month! : (c.need.month! * 52) / 12;
      const a = p.amount * n;
      return sum + Math.round((c.need.tax === 'with' ? (p.tax === 'out' ? a * 1.2 : a) : p.tax === 'in' ? a / 1.2 : a) * 100) / 100;
    }, 0);
  const num = (o: Option, a: Aspect): number | undefined => {
    if (a.id === COST) return price(o);
    const v = o.values[a.id]?.v;
    return v === undefined ? undefined : typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : dayNumber(v);
  };
  const live = c.options.filter((o) =>
    c.aspects.every((a) => {
      const x = num(o, a);
      if (a.must === undefined || x === undefined) return true;
      const w = typeof a.must.value === 'boolean' ? 1 : typeof a.must.value === 'string' ? dayNumber(a.must.value) : a.must.value;
      return a.must.op === 'least' ? x >= w : a.must.op === 'most' ? x <= w : x === w;
    }),
  );
  const out = new Map(live.map((o) => [o.id, 0]));
  let all = 0;
  for (const a of c.aspects) {
    const xs = live.map((o) => num(o, a));
    const known = xs.filter((x) => x !== undefined);
    if (a.counts === 0 || known.length === 0) continue;
    all += weight[a.counts]!;
    const [lo, hi] = [Math.min(...known), Math.max(...known)];
    const range = Math.max(hi - lo, a.kind === 'yes' ? 1 : a.kind === 'date' ? 14 : 0.15 * (Math.abs(lo) + Math.abs(hi))) || 1;
    live.forEach((o, i) => {
      const u = (x: number) => (a.better === 'more' ? 1 - (hi - x) / range : 1 - (x - lo) / range);
      const x = xs[i];
      out.set(
        o.id,
        out.get(o.id)! + weight[a.counts]! * (x === undefined ? (a.kind === 'yes' ? (u(0) + u(1)) / 2 : (u(lo) + u(hi)) / 2) : u(x)),
      );
    });
  }
  for (const [k, v] of out) out.set(k, all === 0 ? 0 : v / all);
  return out;
}

test('every option has as much of what counts as a second program finds, and the order they were named in changes nothing', () => {
  const r = seeded(5);
  for (let k = 0; k < 800; k++) {
    const c = madeUp(r, { gaps: true, musts: true });
    const now = lookAt(c);
    const hand = byHand(c);
    for (const o of now.order) {
      assert.equal(o.out === undefined, hand.has(o.id), `${k} ${o.id}`);
      if (o.out === undefined) assert.ok(Math.abs(o.has - hand.get(o.id)!) < 1e-6, `${k} ${o.id} ${o.has} ${hand.get(o.id)}`);
    }
    const again = lookAt({ ...c, options: shuffled(r, c.options), aspects: shuffled(r, c.aspects) });
    assert.deepEqual(
      [again.first, again.order.map((o) => o.id), again.level, again.turns.length],
      [now.first, now.blank === true && c.people === true ? [] : now.order.map((o) => o.id), now.level, now.turns.length],
      String(k),
    );
  }
});

test('what is said to change the answer changes it, and by no more than it takes', () => {
  const r = seeded(9);
  const seen = { counts: 0, price: 0, need: 0, must: 0, room: 0 };
  for (let k = 0; k < 400; k++) {
    const c = madeUp(r, { musts: true });
    const now = lookAt(c);
    const priced = (id: string, by: number): Choice => {
      const total = costOf(
        c,
        c.options.find((o) => o.id === id)!,
      )!.high;
      return {
        ...c,
        options: c.options.map((o) =>
          o.id === id ? { ...o, parts: o.parts!.map((p) => ({ ...p, amount: (p.amount * (total + by)) / total })) } : o,
        ),
      };
    };
    for (const t of now.turns) {
      seen[t.kind]++;
      if (t.kind === 'counts') {
        const from = c.aspects.find((a) => a.id === t.aspect)!.counts;
        assert.equal(firstOf(withLevel(c, t.aspect, t.level)), t.first);
        // no smaller step in the same respect does it plainly
        for (const l of [0, 1, 2, 3] as Level[])
          if (Math.abs(l - from) < Math.abs(t.level - from)) {
            const x = lookAt(withLevel(c, t.aspect, l));
            assert.ok(x.first === now.first || x.first === undefined || x.level.length > 0, `${k} ${l}`);
          }
      } else if (t.kind === 'price') {
        assert.equal(firstOf(priced(t.option, -t.by)), t.option, String(k));
        // with a good part of it knocked off the change, it is not plainly first yet
        const less = lookAt(priced(t.option, -t.by * 0.8));
        assert.ok(less.first !== t.option || less.level.length > 0 || less.order[0]!.has - less.order[1]!.has < 2 * LEVEL, String(k));
      } else if (t.kind === 'need') {
        const at = (n: number) => firstOf({ ...c, need: { ...c.need, [t.need]: n } });
        const n = c.need[t.need]!;
        assert.equal(at(t.at), t.first);
        assert.equal(at(t.at + (t.at > n ? -1 : 1)), now.first);
      } else {
        const bare = { ...c, aspects: c.aspects.map(({ must, ...a }) => (a.id === t.aspect || must === undefined ? a : { ...a, must })) };
        assert.equal(firstOf(bare) ?? t.first, t.first);
      }
    }
    if (now.room !== undefined) {
      seen.room++;
      assert.equal(firstOf(priced(now.first!, now.room)), now.first);
    }
    for (const o of now.order) if (o.beaten !== undefined) assert.notEqual(o.id, now.first);
  }
  for (const n of Object.values(seen)) assert.ok(n > 8, JSON.stringify(seen));
});

test('a gap is said to matter when a value within what is known here puts another one first, and else not', () => {
  const r = seeded(31);
  let [yes, no] = [0, 0];
  for (let k = 0; k < 500; k++) {
    const c = madeUp(r, { gaps: true });
    const now = lookAt(c);
    if (now.first === undefined) continue;
    for (const g of now.gaps) {
      const a = c.aspects.find((x) => x.id === g.aspect)!;
      const known = c.options.flatMap((o) => (o.values[a.id]?.v !== undefined ? [o.values[a.id]!.v!] : []));
      const firsts = known.map((v) => {
        const x = lookAt({
          ...c,
          options: c.options.map((o) => (o.id === g.option ? { ...o, values: { ...o.values, [a.id]: { v, said: '' } } } : o)),
        });
        return x.level.length > 0 ? undefined : x.first;
      });
      if (g.matters) yes++;
      else {
        no++;
        for (const f of firsts) assert.ok(f === undefined || f === now.first || now.level.length > 0, `${k} ${JSON.stringify(g)}`);
      }
    }
  }
  assert.ok(yes > 20 && no > 60, `${yes} ${no}`);
});

test('what is answered holds: what counts is moved until every answer fits, or it is said that something else counts', () => {
  const r = seeded(77);
  let [held, none, kept] = [0, 0, 0];
  for (let k = 0; k < 350; k++) {
    let c = madeUp(r);
    for (let i = 0; i < 4; i++) {
      const d = duelOf(c);
      if (d === undefined) break;
      assert.equal(lookAt(c).first, d.first);
      const yes = r() < 0.5;
      const asked: Choice = { ...c, answers: [...c.answers, yes ? { win: d.first, lose: d.other } : { win: d.other, lose: d.first }] };
      const next = settled(asked);
      if (next === undefined) {
        none++;
        break;
      }
      held++;
      const now = lookAt(next);
      const has = new Map(now.order.map((o) => [o.id, o.has]));
      for (const a of next.answers) assert.ok(has.get(a.win)! > has.get(a.lose)!, String(k));
      if (yes && JSON.stringify(next.aspects) === JSON.stringify(c.aspects)) kept++;
      c = next;
    }
  }
  assert.ok(held > 150 && kept > 50 && none > 2, `${held} ${kept} ${none}`);
});

test('people are never put in an order', () => {
  const c: Choice = { ...madeUp(seeded(3)), people: true };
  const now = lookAt(c);
  assert.equal(now.first, undefined);
  assert.deepEqual(
    now.order.map((o) => o.id),
    c.options.map((o) => o.id),
  );
  assert.equal(duelOf(c), undefined);
});
