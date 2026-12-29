/**
 * ADR 0168 — 92 lists the way assistants, people in a hurry and handbooks write them, with what each step should be answered with written down by hand. Sets "a",
 * "b" and "c" were there while the reader was built. "d" and "e" were each read once before anything was changed for them: 96 of 109 and 54 of 64 steps were right on
 * that first try, and 12 and 13 were wrong without a word. What is held here is what it does now. All were written by the one who built the reader.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { limitsIn, readRoutine, routineIn, type Found, type Step } from '../src/index.js';

interface Case {
  readonly id: string;
  readonly text: string;
  readonly steps: readonly string[];
  readonly when?: string;
}
const cases = (set: string): Case[] =>
  readFileSync(new URL(`./lists/${set}.txt`, import.meta.url), 'utf8')
    .split(/^### (?=[a-z]\d\d\b)/m)
    .filter((x) => x.trim() !== '')
    .map((x) => {
      const [text, want] = x.slice(x.indexOf('\n') + 1).split('\n=====\n');
      const l = want!
        .trim()
        .split('\n')
        .filter((y) => y !== '');
      const when = l.find((y) => y.startsWith('W '))?.slice(2);
      return {
        id: x.slice(0, 3),
        text: text!,
        steps: l.filter((y) => y.startsWith('S ')).map((y) => y.slice(2)),
        ...(when !== undefined ? { when } : {}),
      };
    });
const lim = (x: Step): string => (x.min === undefined && x.max === undefined ? '' : `${x.min ?? ''}..${x.max ?? ''}`);
interface Score {
  steps: number;
  right: number;
  asked: number;
  silent: number;
}
/** A step counts as right with its kind and its limits; what is wrong and not asked about is counted apart, and so is a step nobody wrote. */
function score(l: readonly Case[]): Score {
  const s: Score = { steps: 0, right: 0, asked: 0, silent: 0 };
  for (const c of l) {
    const r: Found = readRoutine(c.text);
    const free = [...r.steps];
    for (const w of c.steps) {
      const [kinds, , limits, words] = w.split('|');
      s.steps++;
      const fit = (x: Step): number => (kinds!.split('/').includes(x.kind) ? 2 : 0) + (lim(x) === limits ? 1 : 0);
      const hit = free
        .filter((x) => `${x.part ?? ''}: ${x.text}`.toLowerCase().includes(words!.toLowerCase()))
        .sort((a, b) => fit(b) - fit(a))[0];
      if (hit !== undefined) free.splice(free.indexOf(hit), 1);
      if (hit !== undefined && fit(hit) === 3) s.right++;
      else if (hit?.ask !== undefined) s.asked++;
      else s.silent++;
    }
    s.silent += free.filter((x) => x.ask === undefined).length;
  }
  return s;
}
const FLOOR: Readonly<Record<string, readonly [right: number, silent: number]>> = {
  a: [103, 0],
  b: [99, 0],
  c: [123, 0],
  d: [106, 3],
  e: [63, 2],
};
for (const [set, [right, silent]] of Object.entries(FLOOR))
  test(`lists, set ${set}: at least ${right} steps right, at most ${silent} wrong without a word`, () => {
    const s = score(cases(set));
    assert.ok(s.right >= right, JSON.stringify(s));
    assert.ok(s.silent <= silent, JSON.stringify(s));
  });

test('every list is seen for what it is, but one that begins like a letter', () => {
  const missed = Object.keys(FLOOR).flatMap((set) =>
    cases(set)
      .filter((c) => routineIn(c.text) === undefined)
      .map((c) => c.id),
  );
  assert.deepEqual(missed, ['e04']);
});

test('what other readers are for is not taken: plans, meetings, sums, rotas, choices, drafts', () => {
  const texts = (x: unknown): string[] =>
    typeof x === 'string'
      ? [x]
      : Array.isArray(x)
        ? x.flatMap(texts)
        : typeof x === 'object' && x !== null
          ? Object.values(x).flatMap(texts)
          : [];
  let [seen, taken] = [0, 0];
  for (const p of ['agreed', 'roads', 'choosing', 'reckoning', 'placing', 'gather', 'whole-job', 'list-work', 'pictures']) {
    const dir = new URL(`../../${p}/test/`, import.meta.url);
    for (const f of readdirSync(dir, { recursive: true })
      .map(String)
      .filter((y) => /\.(?:json|txt)$/.test(y))) {
      const raw = readFileSync(new URL(f, dir), 'utf8');
      const all = f.endsWith('.txt') ? raw.split(/^### .*$/m).map((y) => y.split('\n=====\n')[0]!) : texts(JSON.parse(raw));
      for (const t of new Set(all.filter((y) => y.trim().length > 20))) {
        seen++;
        if (routineIn(t)?.sure === true) taken++;
      }
    }
  }
  assert.ok(seen > 2_000, String(seen));
  assert.equal(taken, 0);
});

test('a limit that is turned round by one word is read the right way round', () => {
  const read = (t: string) => {
    const l = limitsIn(t);
    return l === undefined ? '' : `${l.min ?? ''}..${l.max ?? ''}`;
  };
  for (const [t, want] of [
    ['must not be over 95 °C', '..95'],
    ['pressure should not fall below 3 bar', '3..'],
    ['must not exceed 85 dB', '..85'],
    ['no lower than 5', '5..'],
    ['never let it go under 2 bar', '2..'],
    ['do not go over 30 km/h', '..30'],
    ['do not open the lid, keep below 5 °C', '..5'],
    ['at 4 °C or colder', '..4'],
    ['between 2 and 6', '2..6'],
    ['240 ± 10 V', '230..250'],
    ['clean above the hob', ''],
    ['over the weekend', ''],
  ])
    assert.equal(read(t!), want, t);
});
