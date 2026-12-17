/**
 * X3 — an XO's test suite read and scored without a model: both suite shapes, the same sample every time, what counts as the same
 * answer, the answer's shape (never one task's own answer), a reply read for its answer, and a task the XO already showed the model.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOf, answerShape, pickTasks, readSuite, sameValue, scoreAnswer, taskSeenIn, type SuiteTask } from '../src/library/suite.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

test('a flat suite and a compiler suite are read the same way; a task that cannot be run is kept with the reason', () => {
  const flat = readSuite(
    enc({
      suite: 'desk-v1',
      methodology: 'Written by the desk lead.',
      items: [
        { id: 'A', category: 'refunds', input: 'Order 7 arrived broken', expected: { decision: 'refund', amount: 40 } },
        { id: 'B', input: { item: 'lamp', days_since_delivery: 45 }, expected: 'refuse' },
        { id: 'C', input: 'no answer here' },
        { id: 'A', input: 'again', expected: 'x' },
        { id: 'D', input: '', expected: 'x' },
        { id: 'E', input: 'x'.repeat(8001), expected: 'x' },
        'not an object',
      ],
    }),
  );
  assert.equal(flat.name, 'desk-v1');
  assert.equal(flat.methodology, 'Written by the desk lead.');
  assert.deepEqual(
    flat.tasks.map((t) => [t.id, t.category, t.input]),
    [
      ['A', 'refunds', 'Order 7 arrived broken'],
      ['B', 'general', 'item: lamp\ndays_since_delivery: 45'],
    ],
  );
  assert.deepEqual(
    flat.unusable.map((u) => u.id),
    ['C', 'A', 'D', 'E', '#7'],
  );
  assert.match(flat.unusable[0]!.why, /no expected answer/);
  assert.match(flat.unusable[1]!.why, /same id/);
  assert.match(flat.unusable[3]!.why, /longer than 8000/);

  const compiled = readSuite(
    enc({
      categories: [
        {
          name: 'returns',
          items: [{ id: 'n1', kind: 'evaluation_artifact', properties: { input: 'Return a coat', expected: 'replace' } }],
        },
      ],
      totalItems: 1,
    }),
  );
  assert.deepEqual(compiled.tasks, [{ id: 'n1', category: 'returns', input: 'Return a coat', expected: 'replace' }]);

  const empty = readSuite(enc({ categories: [], totalItems: 0, note: 'No evaluation_artifact nodes present.' }));
  assert.equal(empty.tasks.length, 0);
  assert.equal(empty.note, 'No evaluation_artifact nodes present.');
  assert.match(readSuite(new TextEncoder().encode('{not json')).note ?? '', /not a JSON file/);
  assert.match(readSuite(undefined).note ?? '', /no test suite/);

  // the digest follows the tasks, not how the file is written
  const again = readSuite(
    new TextEncoder().encode(
      JSON.stringify(
        JSON.parse(
          new TextDecoder().decode(enc({ items: [{ id: 'n1', category: 'returns', input: 'Return a coat', expected: 'replace' }] })),
        ),
        null,
        4,
      ),
    ),
  );
  assert.equal(again.digest, compiled.digest);
});

test('a short run asks a task from every category in turn, the same tasks every time, in suite order', () => {
  const tasks: SuiteTask[] = [
    ...['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => ({ id, category: 'a', input: id, expected: 'x' })),
    { id: 'b1', category: 'b', input: 'b1', expected: 'x' },
    { id: 'c1', category: 'c', input: 'c1', expected: 'x' },
    { id: 'c2', category: 'c', input: 'c2', expected: 'x' },
  ];
  assert.deepEqual(
    pickTasks(tasks, 5).map((t) => t.id),
    ['a1', 'a2', 'b1', 'c1', 'c2'],
  );
  assert.deepEqual(pickTasks(tasks, 5), pickTasks(tasks, 5));
  assert.equal(pickTasks(tasks, 50).length, 8);
});

test('the answer’s shape comes from every task’s answer, names the set when the suite uses a short one, and never one task’s value', () => {
  const tasks: SuiteTask[] = [
    { id: '1', category: 'x', input: 'i', expected: { decision: 'refund', amount: 40, note: null } },
    { id: '2', category: 'x', input: 'i', expected: { decision: 'refuse', amount: null } },
  ];
  const shape = answerShape(tasks);
  assert.match(shape.form, /one JSON object/);
  assert.equal(shape.fields, '"decision": one of "refund", "refuse"\n"amount": a number, or null when it does not apply\n"note": null');
  assert.doesNotMatch(shape.fields, /40/);
  assert.deepEqual(answerShape([{ id: '1', category: 'x', input: 'i', expected: true }]), { form: 'one value: true or false', fields: '' });
});

test('what counts as the same answer', () => {
  assert.ok(sameValue('Refund', ' refund. '));
  assert.ok(sameValue('needs_review', 'needs review'));
  assert.ok(!sameValue('refund', 'refunded'));
  assert.ok(sameValue(1250, '$1,250.00'));
  assert.ok(sameValue(1250, '1250'));
  assert.ok(sameValue('1250.50', 1250.5));
  assert.ok(!sameValue(1250, 1251));
  assert.ok(sameValue(12, '12%'));
  assert.ok(sameValue(true, 'Yes'));
  assert.ok(sameValue(false, 'no'));
  assert.ok(!sameValue(true, 'maybe'));
  assert.ok(sameValue(null, undefined));
  assert.ok(sameValue(null, 'N/A'));
  assert.ok(!sameValue(null, 0));
  assert.ok(sameValue(['a', 'b'], ['B', 'a']));
  assert.ok(!sameValue(['a', 'b'], ['a', 'a']));
  assert.ok(sameValue({ decision: 'refund', amount: 40 }, { Decision: 'Refund', amount: '40', reason: 'extra fields do not count' }));
  assert.ok(sameValue({ payout_usd: 10 }, { 'Payout USD': 10 }));
  assert.ok(!sameValue({ decision: 'refund' }, 'refund'));
  assert.ok(!sameValue('refund', { decision: 'refund' }));

  assert.deepEqual(scoreAnswer({ decision: 'refund', amount: 40 }, { decision: 'refund', amount: 45 }), {
    correct: false,
    fields: { right: 1, of: 2 },
  });
  assert.deepEqual(scoreAnswer({ decision: 'refund', amount: 40 }, 'refund'), { correct: false, fields: { right: 0, of: 2 } });
  assert.deepEqual(scoreAnswer('refund', 'REFUND'), { correct: true });
});

test('a reply is read for the answer in its first JSON object, and a reply without one is not a guess', () => {
  assert.deepEqual(answerOf('{"answer": "refund"}'), { found: true, answer: 'refund' });
  assert.deepEqual(answerOf('```json\n{"answer": {"decision": "refund", "note": "a {brace} in text"}}\n```'), {
    found: true,
    answer: { decision: 'refund', note: 'a {brace} in text' },
  });
  assert.deepEqual(answerOf('Here it is: {"thinking": "x"} then {"answer": null}'), { found: true, answer: null });
  assert.deepEqual(answerOf('refund'), { found: false });
  assert.deepEqual(answerOf('{"decision": "refund"}'), { found: false });
  assert.deepEqual(answerOf('{"answer": '), { found: false });
});

test('a task whose own words the XO showed the model is noticed', () => {
  const given = 'Worked examples:\nCustomer says the blender arrived with a cracked jug and wants their money back. -> refund';
  assert.ok(taskSeenIn('Customer says the blender arrived with a cracked jug and wants their money back.', given));
  assert.ok(taskSeenIn('Ticket 4. customer says the blender arrived with a cracked jug and wants their money back today please', given));
  assert.ok(!taskSeenIn('Customer says the kettle arrived late.', given));
  assert.ok(!taskSeenIn('refund', given), 'a few words in common are not the task');
});
