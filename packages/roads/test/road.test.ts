/** ADR 0152 — the engine held against another program that knows nothing of it, on plans made up by chance. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calendar, dayNo, isoOf, lookAt, turned, waysTo, weekday, type Link, type Road, type Step, type Turn } from '../src/index.js';

const TODAY = '2026-12-28';
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const some = (r: () => number, a: number, b: number) => a + Math.floor(r() * (b - a + 1));
function madeUp(r: () => number): Road {
  const n = some(r, 2, 9);
  const work = r() < 0.7 ? [1, 2, 3, 4, 5] : r() < 0.5 ? [1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6];
  const steps = Array.from({ length: n }, (_x, i): Step => {
    const after: Link[] = [];
    for (let j = 0; j < i; j++) if (r() < 0.35) after.push({ on: `s${j}` });
    const from = r() < 0.2 ? isoOf(dayNo(TODAY) + some(r, 0, 30)) : undefined;
    return {
      id: `s${i}`,
      title: `Step ${i}`,
      who: [],
      days: some(r, 1, 12),
      after,
      ...(from !== undefined ? { from } : {}),
      ...(r() < 0.12 ? { done: isoOf(dayNo(TODAY) - some(r, 1, 6)) } : {}),
    };
  });
  return {
    name: 'x',
    start: TODAY,
    work,
    closed: Array.from({ length: some(r, 0, 3) }, () => isoOf(dayNo(TODAY) + some(r, 1, 40))),
    day: isoOf(dayNo(TODAY) + some(r, 10, 70)),
    ...(r() < 0.5 ? { before: true as const } : {}),
    steps,
  };
}
/** Day by day, with nothing but a set of days: what is done when. */
function dayByDay(r: Road): Map<string, number> {
  const works = (n: number) => r.work.includes(weekday(isoOf(n))) && !r.closed.includes(isoOf(n));
  const end = new Map<string, number>();
  const left = new Map(r.steps.filter((s) => s.off !== true && s.done === undefined).map((s) => [s.id, s.days!]));
  for (const s of r.steps) if (s.done !== undefined && s.off !== true) end.set(s.id, dayNo(s.done));
  for (let n = dayNo(r.start); left.size > 0 && n < dayNo(r.start) + 900; n++) {
    const own = (s: Step) => s.from !== undefined && dayNo(s.from) === n;
    const did: string[] = [];
    for (const s of r.steps) {
      if (!left.has(s.id)) continue;
      const free = s.after.every((l) => r.steps.find((x) => x.id === l.on)?.off === true || (end.has(l.on) && end.get(l.on)! < n));
      const began = left.get(s.id)! < s.days!;
      // it begins on a day that is worked, or on the very day it was given
      if (!free || (s.from !== undefined && n < dayNo(s.from)) || (!works(n) && !(own(s) && !began))) continue;
      left.set(s.id, left.get(s.id)! - 1);
      if (left.get(s.id) === 0) did.push(s.id);
    }
    for (const id of did) {
      left.delete(id);
      end.set(id, n);
    }
  }
  return end;
}
const workedOn = (r: Road) => ({
  ...r,
  steps: r.steps.map((s) => (s.from === undefined ? s : { ...s, from: new Calendar(r).next(s.from) })),
});

test('every step is done on the day another program finds, counting day by day', () => {
  const r = seeded(7);
  for (let k = 0; k < 1500; k++) {
    const road = workedOn(madeUp(r));
    const now = lookAt(road, TODAY);
    const by = dayByDay(road);
    for (const [id, x] of now.steps) assert.equal(x.to, isoOf(by.get(id)!), `${k} ${id} ${JSON.stringify(road)}`);
  }
});
test('a step may slip by exactly what it has to spare, and not by a day more', () => {
  const r = seeded(11);
  let tried = 0;
  for (let k = 0; k < 500; k++) {
    const road = workedOn(madeUp(r));
    const c = new Calendar(road);
    const now = lookAt(road, TODAY);
    if (now.spare < 0) continue;
    for (const s of road.steps) {
      if (s.done !== undefined) continue;
      const x = now.steps.get(s.id)!;
      const late = (n: number) => {
        let to = x.to;
        for (let i = 0; i < n; i++) to = c.after(to);
        const next = { ...road, steps: road.steps.map((y) => (y.id === s.id ? { ...y, until: to } : y)) };
        const by = lookAt(next, TODAY);
        return by.spare;
      };
      assert.ok(late(x.spare) >= 0, `${k} ${s.id}`);
      assert.ok(late(x.spare + 1) < 0, `${k} ${s.id} more`);
      tried++;
    }
  }
  assert.ok(tried > 1000, String(tried));
});
test('each way that is shown makes the day, and none that a person could find alone is missing', () => {
  const r = seeded(23);
  let late = 0;
  for (let k = 0; k < 900; k++) {
    const road = workedOn(madeUp(r));
    const now = lookAt(road, TODAY);
    const ways = waysTo(road, TODAY, now);
    if (now.spare >= 0) {
      assert.equal(ways.length, 0);
      continue;
    }
    late++;
    for (const w of ways)
      assert.ok(
        lookAt(
          w.turns.reduce((x, t) => turned(x, t, TODAY), road),
          TODAY,
        ).spare >= 0,
        `${k} ${JSON.stringify(w)}`,
      );
    // the day itself can always be moved; to leave out what it hangs on comes after that
    const kinds = ways.filter((w) => w.turns.length === 1).map((w) => w.turns[0]!.kind);
    assert.ok(kinds.includes('day') && kinds.slice(kinds.indexOf('day') + 1).every((k) => k === 'drop'), kinds.join());
    // everything one could try with one step, whether it is on the string or not
    const has = (kind: Turn['kind'], step: string) =>
      ways.some((w) => w.turns.length === 1 && w.turns[0]!.kind === kind && (w.turns[0] as { step?: string }).step === step);
    for (const s of road.steps) {
      if (s.done !== undefined) continue;
      const works = (t: Turn) => lookAt(turned(road, t, TODAY), TODAY).spare >= 0;
      if (s.days! > 1 && works({ kind: 'shorten', step: s.id, days: 1 })) assert.ok(has('shorten', s.id), `${k} shorten ${s.id}`);
      if (works({ kind: 'drop', step: s.id })) assert.ok(has('drop', s.id), `${k} drop ${s.id}`);
      for (const l of s.after)
        if (works({ kind: 'overlap', step: s.id, on: l.on })) assert.ok(has('overlap', s.id), `${k} overlap ${s.id}`);
    }
  }
  assert.ok(late > 150, String(late));
});
