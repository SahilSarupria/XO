/**
 * X8 — the proposal itself: where it changes a decision, where it refuses to, and how it scores the change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerOf,
  answerOfColumns,
  answersOf,
  answersWithOutcome,
  correctionsKnowledgeId,
  nextVersion,
  proposeNextVersion,
} from '../src/authoring/next-version.js';
import type { InstalledContent } from '../src/capabilities/packages.js';
import type { XoCorrection } from '../src/learning/xo-corrections.js';

const tree = {
  id: 'renewal',
  description: 'what happens to a policy',
  inputs: [
    { name: 'days_to_renewal', type: 'number', description: 'days until it lapses' },
    { name: 'claims_last_year', type: 'number', description: 'claims last year' },
    { name: 'region', type: 'string', description: 'where it is held', enum: ['north', 'south'] },
  ],
  start: 'window',
  nodes: {
    window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1' },
    claims: { type: 'branch', test: 'claims_last_year <= 2', then: 'renew', else: 'refer', rule: 'R2' },
    renew: { type: 'leaf', output: { outcome: 'renew' } },
    refer: { type: 'leaf', output: { outcome: 'refer' } },
    not_due: { type: 'leaf', output: { outcome: 'not due' } },
  },
};

const content = (items: { input: Record<string, unknown>; expected: string }[], t: unknown = tree): InstalledContent => ({
  name: 'renewal_check',
  version: '1.2.0',
  creatorDid: 'did:xo:a',
  metadata: { description: 'Renewal check: what happens' },
  trees: { trees: [t] },
  safety: { rules: [{ id: 'S1', applies_to: 'output', when: "outcome == 'renew' && days_to_renewal < 0", action: 'block' }] },
  benchmark: { items: items.map((x, k) => ({ id: `T${k + 1}`, category: x.expected, ...x })) },
});

let n = 0;
const correction = (facts: Record<string, string>, was: string, shouldBe: string): XoCorrection => ({
  correctionId: `cor_${++n}`,
  package: 'renewal_check',
  version: '1.2.0',
  treeId: 'renewal',
  workflowId: 'wf',
  runId: 'run_00000000',
  row: n,
  facts,
  was,
  shouldBe,
  by: 'id',
  at: '2026-12-01T00:00:00.000Z',
});

test('the next version is the next minor version', () => {
  assert.equal(nextVersion('1.2.0'), '1.3.0');
  assert.equal(nextVersion('0.9.7'), '0.10.0');
  assert.equal(correctionsKnowledgeId('1.3.0'), 'CORRECTIONS_1_3_0');
});

test('a decision that answers in fields of its own: its answers are its fields in words', () => {
  const own = {
    ...tree,
    nodes: {
      ...tree.nodes,
      renew: { type: 'leaf', output: { eligible: true, reason: 'due' } },
      refer: { type: 'leaf', output: { eligible: false, reason: 'too many claims' } },
      not_due: { type: 'leaf', output: { eligible: false, reason: 'not due' } },
    },
  } as never;
  assert.deepEqual(answersOf(own), ['yes · due', 'no · too many claims', 'no · not due']);
  assert.equal(answerOfColumns(own, { Eligible: 'no', Reason: 'too many claims' }), 'no · too many claims');
  assert.equal(answersWithOutcome(own), false);
  assert.equal(answersWithOutcome(tree as never), true);
  assert.equal(answerOf({ outcome: 'renew', note: 'x' }), 'renew');
});

test('agreeing corrections at one end become a check there; the rest of the decision is as its author wrote it', () => {
  const c = content([
    { input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' },
    { input: { days_to_renewal: 25, claims_last_year: 1 }, expected: 'renew' },
    { input: { days_to_renewal: 10, claims_last_year: 3 }, expected: 'refer' },
    { input: { days_to_renewal: 60, claims_last_year: 0 }, expected: 'not due' },
  ]);
  const p = proposeNextVersion(c, 'renewal', [
    correction({ days_to_renewal: '20', claims_last_year: '2' }, 'renew', 'refer'),
    correction({ days_to_renewal: '14', claims_last_year: '2' }, 'renew', 'refer'),
    // already right: counted, and changes nothing
    correction({ days_to_renewal: '9', claims_last_year: '4' }, 'renew', 'refer'),
  ]);
  assert.ok(p.tree !== undefined);
  assert.deepEqual(p.corrections, { total: 3, used: 2, alreadyRight: 1 });
  assert.equal(p.changes.length, 1);
  assert.equal(p.changes[0]!.at, 'renew');
  assert.deepEqual(p.tests, { before: { passed: 4, total: 4 }, after: { passed: 4, total: 4 } });
  assert.deepEqual(p.correctionsRight, { before: { passed: 1, total: 3 }, after: { passed: 3, total: 3 } });
  // the author's checks are untouched; the new check names what it rests on
  assert.deepEqual(p.tree.nodes['window'], tree.nodes.window);
  assert.deepEqual(p.tree.nodes['claims'], tree.nodes.claims);
  const added = p.tree.nodes['renew'];
  assert.equal(added?.type, 'branch');
  assert.match((added as { rule: string }).rule, /^CORRECTIONS_1_3_0 from 2 corrections$/);
  assert.match((added as { test: string }).test, /claims_last_year/);
});

test('corrections that go against the XO’s own tests are not proposed: a person decides', () => {
  const c = content([
    { input: { days_to_renewal: 20, claims_last_year: 2 }, expected: 'renew' },
    { input: { days_to_renewal: 14, claims_last_year: 2 }, expected: 'renew' },
    { input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' },
  ]);
  const p = proposeNextVersion(c, 'renewal', [
    correction({ days_to_renewal: '20', claims_last_year: '2' }, 'renew', 'refer'),
    correction({ days_to_renewal: '14', claims_last_year: '2' }, 'renew', 'refer'),
  ]);
  assert.equal(p.tree, undefined);
  assert.match(p.changes[0]!.unresolved ?? '', /cannot both be right/);
  assert.deepEqual(p.tests.after, p.tests.before);
});

test('an end with no test cases of its own takes the corrections’ answer when they all agree', () => {
  const c = content([{ input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' }]);
  const p = proposeNextVersion(c, 'renewal', [
    correction({ days_to_renewal: '90', claims_last_year: '0' }, 'not due', 'renew'),
    correction({ days_to_renewal: '45', claims_last_year: '1' }, 'not due', 'renew'),
  ]);
  assert.ok(p.tree !== undefined);
  assert.equal(p.changes[0]!.at, 'not_due');
  assert.deepEqual(p.tree.nodes['not_due'], tree.nodes.renew, 'the end gives the decision’s own answer, as it writes it');
  assert.deepEqual(p.correctionsRight.after, { passed: 2, total: 2 });
});

test('a safety rule is never corrected away: a blocked case stays blocked in the proposal', () => {
  const c = content([{ input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' }]);
  const p = proposeNextVersion(c, 'renewal', [
    correction({ days_to_renewal: '-3', claims_last_year: '0' }, 'not decided', 'renew'),
    correction({ days_to_renewal: '-5', claims_last_year: '0' }, 'not decided', 'renew'),
  ]);
  assert.deepEqual(p.correctionsRight.after, { passed: 0, total: 2 }, 'the XO’s safety rule still withholds them');
});
