import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  atLeast,
  decideByRules,
  DEFAULT_EXAM_POLICY,
  examOf,
  independenceOf,
  mark,
  proposeRules,
  questionId,
  remember,
  ruleInWords,
  sameAnswer,
  scoreExam,
  stepId,
  truthOf,
  type JudgedCase,
  type JudgmentStep,
} from '../src/index.js';

const STEP: JudgmentStep = {
  task: 'classify',
  instruction: 'Sort each request',
  into: ['Queue'],
  labels: ['repairs', 'billing', 'other'],
};
const S = stepId(STEP);
const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toISOString();

function settled(n: number, fields: Record<string, string>, queue: string, extra: Partial<JudgedCase> = {}): JudgedCase {
  return {
    id: `jc_${n}`,
    step: S,
    question: questionId(S, { fields }),
    row: n,
    fields,
    answer: { Queue: queue },
    state: 'approved',
    settledAt: at(n),
    settledBy: 'p1',
    ...extra,
  };
}

test('the same question is the same whatever the spacing and the order of columns, and different when a value or the document differs', () => {
  assert.equal(stepId(STEP), stepId({ ...STEP, instruction: ' Sort  each request ' }));
  assert.notEqual(stepId(STEP), stepId({ ...STEP, labels: ['repairs', 'billing'] }));
  const q = questionId(S, { fields: { Type: 'Leak', Room: '4' } });
  assert.equal(q, questionId(S, { fields: { Room: ' 4', Type: 'Leak ', Note: '' } }));
  assert.notEqual(q, questionId(S, { fields: { Room: '5', Type: 'Leak' } }));
  assert.notEqual(q, questionId(S, { fields: { Room: '4', Type: 'Leak' }, text: 'water' }));
});

test('memory: a person’s correction stands over a later approval of a whole run; between two corrections the later stands; open answers teach nothing', () => {
  const f = { Type: 'Leak' };
  const q = questionId(S, { fields: f });
  let m = remember({}, [settled(1, f, 'billing')]);
  assert.equal(m[q]!.answer['Queue'], 'billing');
  m = remember(m, [settled(2, f, 'billing', { state: 'corrected', right: { Queue: 'repairs' } })]);
  assert.equal(m[q]!.answer['Queue'], 'repairs');
  m = remember(m, [settled(3, f, 'billing')]);
  assert.equal(m[q]!.answer['Queue'], 'repairs', 'an approval of the whole run does not undo a correction');
  m = remember(m, [settled(4, f, 'repairs', { state: 'corrected', right: { Queue: 'other' } })]);
  assert.equal(m[q]!.answer['Queue'], 'other', 'the business may change its mind');
  assert.deepEqual(remember({}, [{ ...settled(5, f, 'billing'), state: 'open' }]), {});
  assert.equal(truthOf({ ...settled(6, f, 'x'), answer: {} }), undefined, 'an unanswered row teaches nothing');
});

test('a rule is proposed from answers that agree, held on newer ones, and decides new rows; a label everything has teaches no rule', () => {
  const cases: JudgedCase[] = [];
  for (let i = 0; i < 60; i++) {
    const kind = i % 3;
    cases.push(
      settled(
        i,
        { Ticket: `T-${i}`, Type: kind === 0 ? 'Leak' : kind === 1 ? 'Invoice query' : `Sundry ${i}`, Site: `Block ${i % 7}` },
        kind === 0 ? 'repairs' : kind === 1 ? 'billing' : 'other',
      ),
    );
  }
  const rules = proposeRules(S, STEP.into, STEP.labels!, cases);
  const words = rules.map(ruleInWords);
  assert.ok(words.includes('When Type is “leak”, Queue is “repairs”'), words.join(' | '));
  assert.ok(words.includes('When Type is “invoice query”, Queue is “billing”'), words.join(' | '));
  assert.ok(
    rules.every((r) => r.when.column === 'Type'),
    'nothing is read into the ticket number or the block',
  );
  assert.ok(rules.every((r) => r.checkedOn >= 3 && r.byLuck <= 0.01));
  assert.deepEqual(decideByRules(rules, STEP.into, { fields: { Ticket: 'T-900', Type: 'LEAK', Site: 'Block 9' } })?.answer, {
    Queue: 'repairs',
  });
  assert.equal(decideByRules(rules, STEP.into, { fields: { Type: 'Fire' } }), undefined, 'a row no rule covers goes to the model');
  // one exception anywhere and it is not proposed
  const broken = [...cases, settled(61, { Ticket: 'T-61', Type: 'Leak', Site: 'Block 1' }, 'billing')];
  assert.ok(!proposeRules(S, STEP.into, STEP.labels!, broken).some((r) => r.when.value === 'leak'));
  // already decided about: not proposed again
  assert.ok(!proposeRules(S, STEP.into, STEP.labels!, cases, new Set([rules[0]!.id])).some((r) => r.id === rules[0]!.id));
  // every row has the same answer: nothing explains it better than nothing
  assert.deepEqual(
    proposeRules(
      S,
      STEP.into,
      STEP.labels!,
      cases.map((c) => ({ ...c, answer: { Queue: 'other' } })),
    ),
    [],
  );
});

test('luck is not a rule: labels given at random teach none, over 200 tries', () => {
  let x = 12345;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  let proposed = 0;
  const vocabulary = Array.from(
    { length: 300 },
    (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`,
  );
  for (let t = 0; t < 200; t++) {
    const cases = Array.from({ length: 60 }, (_, i) =>
      settled(
        i,
        {
          Ticket: `T-${t}-${i}`,
          Note: Array.from({ length: 12 }, () => vocabulary[Math.floor(rnd() * 300)]).join(' '),
          Site: `Block ${Math.floor(rnd() * 5)}`,
        },
        STEP.labels![Math.floor(rnd() * 3)]!,
      ),
    );
    proposed += proposeRules(S, STEP.into, STEP.labels!, cases).length;
  }
  assert.ok(proposed <= 2, `${proposed} rules from noise in 200 histories`);
});

test('two rules that disagree decide nothing', () => {
  const r = (value: string, then: string) => ({
    id: value,
    step: S,
    when: { column: 'Type', op: 'says' as const, value },
    column: 'Queue',
    then,
  });
  assert.equal(
    decideByRules([r('water', 'repairs'), r('invoice', 'billing')], ['Queue'], { fields: { Type: 'water invoice' } }),
    undefined,
  );
});

test('the exam: corrected answers first, rare answers not crowded out, no summaries; the same history gives the same exam', () => {
  const draft: JudgmentStep = { task: 'draft', instruction: 'Reply', into: ['Reply'] };
  const steps = new Map([
    [S, STEP],
    [stepId(draft), draft],
  ]);
  const cases = [
    ...Array.from({ length: 80 }, (_, i) => settled(i, { Ticket: `A${i}` }, 'other')),
    ...Array.from({ length: 4 }, (_, i) => settled(100 + i, { Ticket: `B${i}` }, 'repairs')),
    settled(200, { Ticket: 'C' }, 'other', { state: 'corrected', right: { Queue: 'billing' } }),
    settled(201, { Ticket: 'D' }, 'other', { textLeftOut: true }),
    { ...settled(202, { Ticket: 'E' }, ''), step: stepId(draft), answer: { Reply: 'Thank you' } },
  ];
  const exam = examOf(steps, cases, 20);
  assert.equal(exam.questions.length, 20);
  assert.equal(exam.questions[0]!.fields['Ticket'], 'C');
  assert.equal(exam.questions.filter((c) => c.answer['Queue'] === 'repairs').length, 4, 'every rare answer is asked');
  assert.deepEqual(exam.leftOut, { noSingleAnswer: 1, documentTooLong: 1, overTheLimit: 65 });
  assert.equal(examOf(steps, [...cases].reverse(), 20).id, exam.id);
});

test('marking: numbers however written, words whatever the case; a value where there is none is made up; a model that did not finish has not passed', () => {
  assert.ok(sameAnswer('₹1,20,000.00', '120000'));
  assert.ok(sameAnswer('Repairs ', 'repairs'));
  assert.ok(!sameAnswer('12', '120'));
  assert.ok(!sameAnswer('INV-12', 'INV-13'));
  assert.ok(!sameAnswer('INV-12', 'PO-12'));
  assert.ok(!sameAnswer('INR 120', 'USD 120'));
  assert.ok(sameAnswer('Rs. 120', '₹120'));
  assert.ok(!sameAnswer('5%', '5'));
  const c = settled(1, { a: 'b' }, 'x', { answer: { Total: '1,200', PO: '' } });
  assert.deepEqual(mark(c, ['Total', 'PO'], { Total: '1200' }), {
    caseId: 'jc_1',
    right: true,
    madeUp: false,
    answered: true,
    corrected: false,
  });
  assert.equal(mark(c, ['Total', 'PO'], { Total: '1200', PO: '77' }).madeUp, true);
  const r = (right: boolean) => ({ caseId: 'x', right, madeUp: false, answered: true, corrected: false });
  const forty = [...Array.from({ length: 39 }, () => r(true)), r(false)];
  assert.equal(scoreExam(forty, 40, DEFAULT_EXAM_POLICY).verdict, 'passed');
  assert.equal(scoreExam(forty.slice(1), 40, DEFAULT_EXAM_POLICY).verdict, 'did_not_finish');
  assert.equal(scoreExam(forty.slice(0, 10), 10, DEFAULT_EXAM_POLICY).verdict, 'too_few_questions');
  assert.equal(scoreExam([...forty, r(false), r(false)], 42, DEFAULT_EXAM_POLICY).verdict, 'failed');
  assert.ok(Math.abs(atLeast(57, 60) - 0.863) < 0.002, String(atLeast(57, 60)));
});

test('independence says what would happen to each workflow, and counts only another provider’s model as a way out', () => {
  const workflows = [
    { workflowId: 'a', name: 'Send reports', questions: 0, withoutModel: 0 },
    { workflowId: 'b', name: 'Sort requests', questions: 40, withoutModel: 40 },
    { workflowId: 'c', name: 'Read invoices', questions: 20, withoutModel: 12 },
  ];
  const inUse = { provider: 'anthropic', model: 'one' };
  const alone = independenceOf({ workflows, inUse, passed: [inUse, { provider: 'anthropic', model: 'two' }] });
  assert.deepEqual(
    alone.workflows.map((w) => w.standing),
    ['no_model', 'decided_by_you', 'would_wait'],
  );
  assert.equal(alone.headline, 'If anthropic stopped tomorrow, 2 of your 3 workflows keep running.');
  const covered = independenceOf({ workflows, inUse, passed: [{ provider: 'ollama', model: 'local' }] });
  assert.equal(covered.workflows[2]!.standing, 'can_move');
  assert.equal(covered.headline, 'If anthropic stopped tomorrow, all 3 of your workflows keep running.');
});
