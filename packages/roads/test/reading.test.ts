/**
 * ADR 0153, 0154 — 60 plans written the way assistants and people write them, 54 requests and 80 things said about a plan. The sets "u1" to "u5",
 * the requests and the second and third list of things said were written before XO was tried on them. On that first try 14 of the 50 plans came
 * out right in everything and 284 of 380 steps did; what is held here is what it does since. Of 55 messages that say
 * several things at once (30 written before any of that was built, 25 before it was tried on them), 38 were read right on their first try.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readRoad, readRoadChange, readRoadChanges, roadIn, stepsOf, type Road } from '../src/index.js';

const data = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8')) as T;
interface Kept {
  readonly set: string;
  readonly no: string;
  readonly us?: boolean;
  readonly text: string;
  readonly name: string;
  readonly day?: string;
  readonly steps: readonly (readonly [string, string, number, string, string])[];
}
const today = '2026-12-28';

test('plans from anywhere: every step with who, how long, when and what it waits for', () => {
  for (const p of data<Kept[]>('plans')) {
    const at = `${p.set}/${p.no}`;
    const o = { today, ...(p.us === true ? { monthFirst: true } : {}) };
    const r = readRoad(p.text, o);
    assert.ok(r !== undefined, at);
    const no = (id: string) => r.steps.findIndex((s) => s.id === id) + 1;
    assert.equal(r.name, p.name, at);
    assert.equal(r.day, p.day, at);
    assert.deepEqual(
      r.steps.map((s) => [
        s.title,
        s.who.join('+'),
        s.days ?? 0,
        `${s.from ?? ''}..${s.to ?? ''}`,
        s.after
          .filter((l) => l.guess !== true)
          .map((l) => no(l.on))
          .join(','),
      ]),
      p.steps,
      at,
    );
    assert.ok((roadIn(p.text, o)?.read.steps.length ?? 0) > 1, `${at} is taken for a plan when it is pasted`);
  }
});
test('a plan is asked for, or something else is', () => {
  for (const a of data<{ text: string; plan: boolean }[]>('asked')) assert.equal(roadIn(a.text, { today }) !== undefined, a.plan, a.text);
});
test('what is said of a plan that is under way', () => {
  const { plan, said } = data<{ plan: string; said: { text: string; change: unknown }[] }>('changes');
  const people = ['Asha Ward', 'Ben Rao', 'Cleo Dahl'];
  const r = readRoad(plan, { today, people })!;
  const road: Road = { name: r.name, day: r.day!, before: true, start: today, work: [1, 2, 3, 4, 5], closed: [], steps: r.steps };
  for (const s of said) assert.deepEqual(readRoadChange(s.text, road, { today: '2027-01-20', people }) ?? null, s.change, s.text);
});
test('several things said in one message, each done for itself', () => {
  const { plans, said } = data<{ plans: Record<string, string[]>; said: [string, string, string][] }>('many');
  const people = ['Ben', 'Maya', 'Tom', 'Lena', 'Omar'];
  for (const [plan, text, want] of said) {
    const steps = plans[plan]!.map((title, i) => ({
      id: `s${i + 1}`,
      title,
      who: [people[i % 5]!],
      days: 2,
      ...(title.startsWith('Open') ? { event: true as const } : {}),
      after: i > 0 ? [{ on: `s${i}` }] : [],
    }));
    const road: Road = { name: plan, day: '2027-02-26', start: '2026-12-28', work: [1, 2, 3, 4, 5], closed: [], steps };
    const got = readRoadChanges(text, road, { today: '2026-12-28', people }).changes.flatMap((x) =>
      stepsOf(x).map((s) =>
        [
          x.kind,
          s,
          ...(x.kind === 'who' ? [x.who.join(',')] : []),
          ...(x.kind === 'later' ? [x.by ?? x.until] : []),
          ...(x.kind === 'long' ? [x.days] : []),
          ...(x.kind === 'when' ? [x.from ?? x.to] : []),
        ].join(' '),
      ),
    );
    assert.deepEqual(got.sort(), want.split('; ').sort(), text);
  }
});
test('a feast is a day like any other', () => {
  const day = (t: string) => roadIn(t, { today })?.read.day;
  assert.equal(day('We need to replace the kitchen floor before Easter, make a plan'), '2027-03-27');
  assert.equal(day('Make a plan for the shop window by Christmas'), '2027-12-24');
  assert.equal(day('Give me a plan to get the shop live in six weeks'), '2027-02-08');
});
