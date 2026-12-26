import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { caseId, lookBack, questionId, remember, stepId, type JudgedCase, type JudgmentStep, type LearnedRule } from '../src/index.js';

const shape: JudgmentStep = { task: 'classify', instruction: 'Which team?', into: ['Team'], labels: ['billing', 'repairs', 'other'] };
const step = stepId(shape);
const c = (run: string, row: number, type: string, team: string, state: JudgedCase['state'] = 'open', right?: string): JudgedCase => ({
  id: caseId(run, step, row),
  step,
  question: questionId(step, { fields: { Type: type } }),
  row,
  fields: { Type: type },
  answer: team === '' ? {} : { Team: team },
  state,
  ...(right !== undefined ? { right: { Team: right } } : {}),
  ...(state !== 'open' ? { settledAt: `2026-12-0${row}T10:00:00.000Z`, settledBy: 'dana' } : {}),
});
const run = (runId: string, at: string, cases: JudgedCase[]) => ({ runId, at, steps: { [step]: shape }, cases });

test('a correction finds the same question answered the other way before, and nothing a person looked at on its own', () => {
  const now = c('run_now', 9, 'Key', 'repairs', 'corrected', 'other');
  const memory = new Map([[step, remember({}, [now])]]);
  const past = [
    run('run_a', '2026-10-01', [
      c('run_a', 1, 'Key', 'repairs'),
      c('run_a', 2, 'Key', 'repairs', 'approved'),
      c('run_a', 3, 'Key', 'repairs', 'checked'),
      c('run_a', 4, 'Key', 'other'),
      c('run_a', 5, 'Key', ''),
      c('run_a', 6, 'Leak', 'other'),
    ]),
    run('run_b', '2026-11-01', [c('run_b', 1, 'key', 'repairs'), c('run_b', 2, ' Key ', 'Other')]),
  ];
  const found = lookBack(past, memory, []);
  assert.deepEqual(
    found.map((f) => [f.runId, f.row, f.then['Team'], f.now['Team'], f.was, f.because.kind]),
    [
      ['run_a', 1, 'repairs', 'other', 'not_looked_at', 'settled'],
      ['run_a', 2, 'repairs', 'other', 'approved_with_run', 'settled'],
    ],
    'case matters to a question, spacing does not, and a label is a label whatever its case',
  );
  assert.deepEqual(lookBack(past, memory, [], new Set([found[0]!.caseId])).length, 1, 'one a person said to leave is not shown again');
});

test('an approved rule is held against the past too, but never against an answer to that very question', () => {
  const rule: LearnedRule = { id: 'jr_1', step, when: { column: 'Type', op: 'is', value: 'leak' }, column: 'Team', then: 'repairs' };
  const settled = remember({}, [c('run_x', 1, 'Leak', 'billing', 'checked')]);
  const past = [
    run('run_a', '2026-10-01', [c('run_a', 1, 'LEAK', 'other'), c('run_a', 2, 'Leak', 'other'), c('run_a', 3, 'Rent', 'other')]),
  ];
  assert.deepEqual(
    lookBack(past, new Map([[step, settled]]), [rule]).map((f) => [f.row, f.now['Team'], f.because.kind]),
    [
      [1, 'repairs', 'rule'],
      [2, 'billing', 'settled'],
    ],
  );
});

test('two runs approved whole that disagree say nothing about which was wrong', () => {
  const memory = new Map([[step, remember({}, [c('run_b', 5, 'Key', 'other', 'approved')])]]);
  const past = [run('run_a', '2026-10-01', [c('run_a', 1, 'Key', 'repairs', 'approved'), c('run_a', 2, 'Key', 'repairs')])];
  assert.deepEqual(
    lookBack(past, memory, []).map((f) => f.row),
    [2],
    'only the one nobody stood behind',
  );
});
