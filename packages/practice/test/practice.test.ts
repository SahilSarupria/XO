import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ruleId, stepId, type JudgedCase, type JudgmentStep } from '@xo/judgments';
import { carries, textsOf, trialInWords, tryLesson, waiting, type Lesson } from '../src/index.js';

const step: JudgmentStep = {
  task: 'classify',
  instruction: 'Which head does each bill go to?',
  into: ['Head'],
  labels: ['Travel', 'Office'],
};
const sid = stepId(step);
const lesson = (value: string, column = 'Description', then = 'Travel'): Lesson => {
  const r = { step: sid, when: { column, op: 'says' as const, value }, column: 'Head', then };
  return { step, rule: { id: ruleId(r), ...r } };
};
const row = (n: number, text: string, head: string): JudgedCase => ({
  id: `c${n}`,
  step: sid,
  question: `q${n}`,
  row: n,
  fields: { Description: text },
  answer: { Head: head },
  state: 'checked',
  settledAt: `2026-11-${String(n).padStart(2, '0')}T00:00:00.000Z`,
  settledBy: 'x',
});

test('a lesson leaves with nothing of the client: a number, an address or a name of theirs keeps it at home', () => {
  const names = (t: string) => (t.toLowerCase().includes('kettle') ? ['kettle'] : []);
  assert.deepEqual(carries(lesson('airfare'), names), []);
  assert.deepEqual(carries(lesson('kettle'), names), [{ what: 'kettle', why: 'name' }]);
  assert.deepEqual(carries(lesson('ac-20417'), names), [{ what: 'ac-20417', why: 'number' }]);
  assert.deepEqual(carries(lesson('pay@alder.example'), names), [{ what: 'pay@alder.example', why: 'address' }]);
  assert.deepEqual(carries(lesson('form 16'), names), [], 'a short number says nothing about anybody');
  // the words the step is asked in leave too, so they are looked at as well
  const asked: Lesson = { ...lesson('airfare'), step: { ...step, instruction: 'Which head does each Kettle bill go to?' } };
  assert.deepEqual(carries(asked, names), [{ what: 'kettle', why: 'name' }]);
  assert.deepEqual(textsOf(lesson('airfare')), [
    'Which head does each bill go to?',
    'Head',
    'Travel',
    'Office',
    'Description',
    'airfare',
    'Travel',
  ]);
});

test('it is tried on what people at the new client settled, and one answer against it is enough', () => {
  const cases = [row(1, 'Airfare to Pune', 'Travel'), row(2, 'Airfare, return', 'travel'), row(3, 'Paper and pens', 'Office')];
  const t = tryLesson(lesson('airfare'), cases);
  assert.deepEqual([t.settled, t.speaksOf, t.right, t.wrong, t.verdict], [3, 2, 2, 0, 'holds']);
  assert.equal(trialInWords(t), 'right on all 2 settled here that it speaks about');
  const against = tryLesson(lesson('airfare'), [...cases, row(4, 'Airfare for a client, billed on', 'Office')]);
  assert.deepEqual([against.verdict, trialInWords(against)], ['does_not_hold', 'wrong on 1 of the 3 settled here that it speaks about']);
  assert.equal(tryLesson(lesson('hotel'), cases).verdict, 'not_tried');
  assert.match(trialInWords(tryLesson(lesson('hotel'), [])), /nobody here has settled/);
});

test('a client is asked about what is new and about what it took that changed, and never again about what it left', () => {
  const method = [
    { itemId: 'a', rev: 1 },
    { itemId: 'b', rev: 3 },
    { itemId: 'c', rev: 2 },
    { itemId: 'd', rev: 9 },
  ];
  const got = waiting(method, { b: { rev: 2, said: 'taken' }, c: { rev: 2, said: 'taken' }, d: { rev: 1, said: 'left' } });
  assert.deepEqual(
    got.map((x) => x.itemId),
    ['a', 'b'],
  );
});
