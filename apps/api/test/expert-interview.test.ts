/**
 * K11 — an expert interview becomes a decision. A simulated expert (a hidden rule) answers XO's questions through the API; XO builds
 * the tree, checks it on 50 fresh cases the expert answers without seeing XO's answer, and puts it into the draft, where it passes
 * the same checks as any XO.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';
import { caseSpace, learnTree, levels, parseSetup, predict, treeWords, type CaseFacts } from '../src/authoring/interview.js';

/** The expert's own rule, which XO never sees. */
const refundExpert = (c: CaseFacts): string =>
  (c['days'] as number) > 30
    ? 'refused'
    : c['receipt'] !== true
      ? 'needs a person'
      : (c['amount'] as number) > 5000
        ? 'needs a person'
        : 'pay now';
const SETUP = {
  question: 'Is this refund paid now, looked at by a person, or refused?',
  outcomes: ['pay now', 'needs a person', 'refused'],
  facts: [
    { name: 'days', label: 'days since the purchase', kind: 'number', points: [30] },
    { name: 'amount', label: 'the refund asked for', kind: 'number', points: [5000] },
    { name: 'receipt', label: 'there is a receipt', kind: 'boolean' },
  ],
};

test('K11: the questions cover the space, the tree is the simplest that agrees, and it reads in words', () => {
  const s = parseSetup(SETUP);
  assert.deepEqual(levels(s.facts[0]!), [15, 30, 60], 'one value in each stretch, and the point itself');
  assert.deepEqual(levels({ name: 'x', label: 'x', kind: 'number', points: [0, 45] }), [-22.5, 0, 22.5, 45, 67.5]);
  assert.equal(caseSpace(s.facts, 'seed').length, 18);
  const cases = caseSpace(s.facts, 'seed').map((c) => ({ facts: c, answer: refundExpert(c) }));
  const t = learnTree(s.facts, s.outcomes, cases);
  assert.deepEqual(
    treeWords(t, s.facts).map((l) => `${'  '.repeat(l.depth)}${l.text}`),
    [
      'If days since the purchase is more than 30:',
      '  refused',
      'Otherwise:',
      '  If there is a receipt:',
      '    If the refund asked for is more than 5,000:',
      '      needs a person',
      '    Otherwise:',
      '      pay now',
      '  Otherwise:',
      '    needs a person',
    ],
  );
  assert.equal(
    predict(t, { days: 30, amount: 5000, receipt: true }).outcome,
    'pay now',
    'learnt that 30 days and 5,000 themselves are inside',
  );
  // answers that contradict each other keep the most common, and say how many disagree
  const noisy = learnTree(s.facts, s.outcomes, [
    ...cases,
    { facts: cases[0]!.facts, answer: 'refused' },
    { facts: cases[0]!.facts, answer: cases[0]!.answer },
  ]);
  assert.match(
    treeWords(noisy, s.facts)
      .map((l) => l.text)
      .join(' | '),
    /1 of your \d+ answers here said otherwise/,
  );
  for (const bad of [
    { ...SETUP, outcomes: ['one'] },
    { ...SETUP, facts: [{ name: 'days', label: 'd', kind: 'number', points: [] }] },
    { ...SETUP, facts: [{ name: 'Days', label: 'd', kind: 'boolean' }] },
  ])
    assert.throws(() => parseSetup(bad), /outcomes|values that make a difference|lower case/);
});

test('K11: an interview through the API: about 30 cases, a check on 50 fresh ones, then the decision in the draft', async () => {
  await withTempDir('xo-interview-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const draft = (await server.request('POST', `${base}/xo-drafts`, { title: 'Refund desk' })).json<{
        draft: { draftId: string; revision: number };
      }>().draft;
      const iv = `${base}/xo-drafts/${draft.draftId}/interview`;
      assert.deepEqual((await server.request('GET', iv)).json(), { started: false });

      type View = {
        next?: { caseId: string; facts: CaseFacts; words: string; phase: string };
        progress: { asked: number; answered: number };
        tree?: { words: { text: string }[]; checks: number };
        check?: { answered: number; agreed: number; agreement: number | null };
        state: { revision: number; cases: { predicted?: string; answer?: string }[] };
      };
      let v = (await server.request('PUT', iv, SETUP)).json<View>();
      assert.match(v.next!.words, /^days since the purchase: 15; the refund asked for: [\d,]+; there is a receipt: no$/);
      // the expert answers until XO has asked about every combination
      while (v.next !== undefined && v.next.phase === 'learning') {
        const r = await server.request('POST', `${iv}/answers`, { caseId: v.next.caseId, answer: refundExpert(v.next.facts) });
        assert.equal(r.status, 200, r.bodyText);
        v = r.json<View>();
      }
      assert.equal(v.progress.answered, 18);
      assert.equal(v.tree!.checks, 3);
      assert.equal((await server.request('POST', `${iv}/answers`, { caseId: 'q1', answer: 'pay now' })).status, 412, 'answered once');
      assert.equal((await server.request('POST', `${iv}/answers`, { caseId: 'q99', answer: 'maybe' })).status, 404);

      // a check on 50 fresh cases: XO's own answer is not shown until the expert answers
      v = (await server.request('POST', `${iv}/check`, { count: 50 })).json<View>();
      assert.equal(v.next!.phase, 'check');
      assert.ok(
        v.state.cases.filter((c) => c.answer === undefined).every((c) => c.predicted === undefined),
        'nothing to copy',
      );
      while (v.next !== undefined)
        v = (await server.request('POST', `${iv}/answers`, { caseId: v.next.caseId, answer: refundExpert(v.next.facts) })).json<View>();
      assert.equal(v.check!.answered, 50);
      assert.ok(v.check!.agreement! >= 0.9, `agreed on ${v.check!.agreed} of 50`);

      // changing what the expert looks at, once answered, needs a restart
      assert.equal((await server.request('PUT', iv, { ...SETUP, outcomes: ['yes', 'no'] })).status, 412);

      const applied = await server.request('POST', `${iv}/apply`, { expectedRevision: draft.revision });
      assert.equal(applied.status, 200, applied.bodyText);
      const d = applied.json<{
        draft: { tree: { inputs: { name: string }[] }; examples: unknown[]; knowledge: { id: string }[] };
        check: { examples: { passed: boolean }[]; problems: { message: string }[] };
      }>();
      assert.deepEqual(
        d.draft.tree.inputs.map((i) => i.name),
        ['days', 'amount', 'receipt'],
      );
      assert.equal(d.draft.examples.length, 68, 'every answer is an example');
      assert.ok(d.draft.knowledge.some((k) => k.id === 'INTERVIEW'));
      assert.ok(
        d.check.examples.every((e) => e.passed) === (v.check!.agreement === 1),
        'the check cases it got wrong would fail as examples',
      );
      const audit = (await server.request('GET', `${base}/audit/events`)).bodyText;
      assert.ok(audit.includes('xo_interview.started') && audit.includes('xo_interview.applied'));

      // restart starts over
      const again = (await server.request('PUT', iv, { ...SETUP, restart: true, outcomes: ['yes', 'no'] })).json<View>();
      assert.equal(again.progress.answered, 0);

      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'viewer-1', role: 'viewer' })).status, 201);
      const viewer = TestServer.authHeader((await server.issueAdditionalIdentity('viewer-1')).apiKey);
      assert.equal((await server.request('GET', iv, undefined, viewer)).status, 200);
      assert.equal((await server.request('POST', `${iv}/answers`, { caseId: 'q1', answer: 'yes' }, viewer)).status, 403);
    } finally {
      await server.stop();
    }
  });
});
