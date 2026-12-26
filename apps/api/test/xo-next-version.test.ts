/**
 * X8 — a month of corrections proposes version n+1 with a diff and a benchmark delta; nothing ships without approval.
 *
 * An installed XO decides renewals over a policy list. Reviewers correct two of its decisions (they say a policy with two claims is
 * referred, not renewed), with a note. XO proposes the next version: one change, at the end the corrections went against, in
 * words, with the XO's own tests and the corrections scored before and after. The proposal becomes a draft (1.3.0) that holds the
 * proposed decision and the corrections as examples; the installed version is unchanged, and the workflow still decides with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { TestServer, withTempDir } from './test-helpers.js';

const POLICIES =
  'Policy No,Holder,Claims Last Year,Days To Renewal\n' +
  'P-1,Asha Rao,0,12\n' +
  'P-2,Ben Ortiz,2,20\n' +
  'P-3,Chen Wei,2,14\n' +
  'P-4,Dina Shah,5,10\n' +
  'P-5,Eli Park,1,90\n' +
  'P-6,Farah Khan,1,8\n';

async function renewalCheck(version: string): Promise<Buffer> {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const tree = {
    id: 'renewal',
    description: 'Decide what happens to a policy coming up for renewal',
    inputs: [
      { name: 'days_to_renewal', type: 'number', description: 'days until the policy lapses' },
      { name: 'claims_last_year', type: 'number', description: 'claims made in the last year' },
    ],
    start: 'window',
    nodes: {
      window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1 renewal window' },
      claims: { type: 'branch', test: 'claims_last_year <= 2', then: 'renew', else: 'refer', rule: 'R2 claims limit' },
      renew: { type: 'leaf', output: { outcome: 'renew' } },
      refer: { type: 'leaf', output: { outcome: 'refer to a person' } },
      not_due: { type: 'leaf', output: { outcome: 'not due' } },
    },
  };
  const items = [
    { id: 'T1', category: 'renew', input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' },
    { id: 'T2', category: 'renew', input: { days_to_renewal: 25, claims_last_year: 1 }, expected: 'renew' },
    { id: 'T3', category: 'renew', input: { days_to_renewal: 28, claims_last_year: 0 }, expected: 'renew' },
    { id: 'T4', category: 'refer', input: { days_to_renewal: 10, claims_last_year: 3 }, expected: 'refer to a person' },
    { id: 'T5', category: 'not due', input: { days_to_renewal: 60, claims_last_year: 0 }, expected: 'not due' },
  ];
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'renewal_check', version, creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: 'renewals',
      description: 'Renewal check: what happens to a policy coming up for renewal',
      scope: ['renewals'],
      limitations: ['a test package'],
    })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({
        nodes: [
          { id: 'R1', label: 'Renewal window', text: 'Policies are renewed in the 30 days before they lapse.', source: 'the desk’s rules' },
          {
            id: 'R2',
            label: 'Claims limit',
            text: 'A policy with more than two claims in a year goes to a person.',
            source: 'the desk’s rules',
          },
        ],
      }),
      required: true,
    })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc({ trees: [tree] }), required: true })
    .addComponent({
      kind: 'safety_rules',
      path: 'safety/rules.json',
      data: enc({
        rules: [
          {
            id: 'S1',
            applies_to: 'output',
            when: "outcome == 'renew' && days_to_renewal < 0",
            action: 'block',
            message: 'a lapsed policy is never renewed automatically',
          },
        ],
      }),
      required: true,
    })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ items }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

interface Decision {
  use: string;
  decided: boolean;
  said?: string;
  facts: Record<string, string>;
}
interface Explained {
  rows: { row: number; label: string; decisions: Decision[] }[];
  answers: Record<string, string[]>;
}
interface Proposal {
  package: string;
  fromVersion: string;
  toVersion: string;
  treeId: string;
  proposes: boolean;
  corrections: { total: number; used: number; alreadyRight: number };
  changes: {
    at: string;
    when: string;
    answered: string;
    corrections: number;
    saidInstead: Record<string, number>;
    proposal?: { text: string }[];
    unresolved?: string;
  }[];
  tests: { before: { passed: number; total: number }; after: { passed: number; total: number } };
  correctionsRight: { before: { passed: number; total: number }; after: { passed: number; total: number } };
}

test('X8: corrections to an installed XO propose its next version with a diff and the score before and after; the draft ships nothing', async () => {
  await withTempDir('xo-next-version-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(POLICIES))).status, 201);
      const pkg = await server.request('POST', `${base}/registry/packages`, await renewalCheck('1.2.0'));
      assert.equal(pkg.status, 201, pkg.bodyText);
      assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id })).status, 201);

      // nothing to propose before anyone corrects it
      const none = await server.request('GET', `${base}/xo-quality/renewal_check/next-version`);
      assert.equal(none.status, 200, none.bodyText);
      const p0 = none.json<{ version: string; proposals: Proposal[] }>();
      assert.equal(p0.version, '1.2.0');
      assert.equal(p0.proposals[0]!.proposes, false);
      assert.equal(p0.proposals[0]!.corrections.total, 0);
      assert.deepEqual(p0.proposals[0]!.tests.before, { passed: 5, total: 5 });
      const early = await server.request('POST', `${base}/xo-quality/renewal_check/next-version/draft`, {});
      assert.equal(early.status, 412, early.bodyText);
      assert.match(early.bodyText, /no one has corrected/);

      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Decide what happens to each policy coming up for renewal',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: { designId: string; digest: string; trace: { capabilities?: { uses: { id: string; capability: string }[] } } }[];
      }>().designs[0]!;
      const decideUse = d.trace.capabilities?.uses.find((u) => u.capability === 'decisions.renewal_check__renewal.decide');
      assert.ok(decideUse !== undefined, JSON.stringify(d.trace.capabilities));
      const approved = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(approved.status, 201, approved.bodyText);
      const W = `${base}/constructed-workflows/${approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: { runId: string; state: string } }>().run;
      assert.equal(run.state, 'completed', JSON.stringify(run));

      // the explanation says each row's answer in words, and the answers a correction may give instead
      const ex = (await server.request('GET', `${W}/runs/${run.runId}/explain`)).json<Explained>();
      assert.deepEqual(ex.answers[decideUse.id], ['renew', 'refer to a person', 'not due']);
      const rowOf = (holder: string) => ex.rows.find((r) => r.label.includes(holder))!;
      assert.equal(rowOf('Ben Ortiz').decisions[0]!.said, 'renew');

      const override = (holder: string, body: Record<string, unknown>) =>
        server.request('POST', `${W}/runs/${run.runId}/rows/${rowOf(holder).row}/override`, body);
      // a correction names one of the decision's own answers, and something other than what it said
      const notAnAnswer = await override('Ben Ortiz', { outcome: 'cancel' });
      assert.equal(notAnAnswer.status, 400);
      assert.match(notAnAnswer.bodyText, /not an answer this decision gives.*“renew”, “refer to a person”, “not due”/);
      const same = await override('Ben Ortiz', { outcome: 'renew' });
      assert.equal(same.status, 400);
      assert.match(same.bodyText, /nothing to correct/);
      // a viewer may not correct
      const viewer = await server.issueAdditionalIdentity('viewer-1');
      assert.equal((await server.request('POST', `${base}/members`, { identityId: viewer.identityId, role: 'viewer' })).status, 201);
      const refused = await server.request(
        'POST',
        `${W}/runs/${run.runId}/rows/${rowOf('Ben Ortiz').row}/override`,
        { outcome: 'refer to a person' },
        TestServer.authHeader(viewer.apiKey),
      );
      assert.equal(refused.status, 403);

      const c1 = await override('Ben Ortiz', { outcome: 'refer to a person', note: 'two claims in a year go to an underwriter' });
      assert.equal(c1.status, 200, c1.bodyText);
      const c1b = c1.json<{ overridden: number; correction: { xo: string; was: string; shouldBe: string } }>();
      assert.equal(c1b.overridden, 1);
      assert.deepEqual(
        [c1b.correction.xo, c1b.correction.was, c1b.correction.shouldBe],
        ['renewal_check@1.2.0', 'renew', 'refer to a person'],
      );

      // one correction is not yet a proposal
      const one = (await server.request('GET', `${base}/xo-quality/renewal_check/next-version`)).json<{ proposals: Proposal[] }>()
        .proposals[0]!;
      assert.equal(one.proposes, false);
      assert.equal(one.changes.length, 1);
      assert.match(one.changes[0]!.unresolved ?? '', /once 2 agree/);

      assert.equal((await override('Chen Wei', { outcome: 'refer to a person' })).status, 200);
      const corrections = (await server.request('GET', `${base}/xo-quality/renewal_check/corrections`)).json<{
        corrections: { facts: Record<string, string>; was: string; shouldBe: string; note?: string }[];
      }>().corrections;
      assert.equal(corrections.length, 2);
      assert.deepEqual(corrections[0]!.facts, { days_to_renewal: '20', claims_last_year: '2' });
      assert.equal(corrections[0]!.note, 'two claims in a year go to an underwriter');

      // the proposal: one change in words, at the end the corrections went against, and the scores before and after
      const got = await server.request('GET', `${base}/xo-quality/renewal_check/next-version?days=30`);
      assert.equal(got.status, 200, got.bodyText);
      const p = got.json<{ proposals: Proposal[] }>().proposals[0]!;
      assert.equal(p.proposes, true, JSON.stringify(p));
      assert.equal(p.toVersion, '1.3.0');
      assert.equal(p.changes.length, 1);
      const ch = p.changes[0]!;
      assert.equal(ch.at, 'renew');
      assert.equal(ch.answered, 'renew');
      assert.deepEqual(ch.saidInstead, { 'refer to a person': 2 });
      assert.match(ch.when, /days to renewal/i);
      const words = (ch.proposal ?? []).map((l) => l.text).join(' | ');
      assert.match(words, /claims/i, words);
      assert.match(words, /refer to a person/, words);
      assert.deepEqual(p.tests, { before: { passed: 5, total: 5 }, after: { passed: 5, total: 5 } }, 'the XO’s own tests still pass');
      assert.deepEqual(p.correctionsRight, { before: { passed: 0, total: 2 }, after: { passed: 2, total: 2 } });

      // a draft of 1.3.0: the proposed decision, its own tests and the corrections as examples; nothing installed changes
      const installedBefore = (await server.request('GET', `${base}/library/installs`)).bodyText;
      const drafted = await server.request('POST', `${base}/xo-quality/renewal_check/next-version/draft`, {});
      assert.equal(drafted.status, 201, drafted.bodyText);
      const draft = drafted.json<{ draftId: string; name: string; version: string }>();
      assert.deepEqual([draft.name, draft.version], ['renewal_check', '1.3.0']);
      const { draft: detail, check } = (await server.request('GET', `${base}/xo-drafts/${draft.draftId}`)).json<{
        draft: { identity: { title: string; description: string }; examples: { id: string; expected: string; explanation?: string }[] };
        check: { ready: boolean; examples: { id: string; passed: boolean }[]; problems: { message: string }[] };
      }>();
      assert.equal(detail.identity.title, 'Renewal check');
      assert.equal(detail.identity.description, 'what happens to a policy coming up for renewal');
      assert.deepEqual(
        detail.examples.map((x) => x.id),
        ['T1', 'T2', 'T3', 'T4', 'T5', 'correction_1', 'correction_2'],
      );
      assert.match(detail.examples[5]!.explanation ?? '', /the XO said “renew”.*two claims in a year/);
      assert.ok(
        check.examples.every((x) => x.passed),
        JSON.stringify(check),
      );
      assert.equal(check.ready, true, JSON.stringify(check.problems));
      assert.equal((await server.request('GET', `${base}/library/installs`)).bodyText, installedBefore, 'the installed XO is unchanged');
      const again = (await server.request('POST', `${W}/runs`, {})).json<{ run: { runId: string } }>().run;
      const ex2 = (await server.request('GET', `${W}/runs/${again.runId}/explain`)).json<Explained>();
      assert.equal(
        ex2.rows.find((r) => r.label.includes('Ben Ortiz'))!.decisions[0]!.said,
        'renew',
        'the workflow still decides with 1.2.0',
      );

      // every correction and the draft are in the audit trail
      const audit = (await server.request('GET', `${base}/audit/events?limit=200`)).json<{
        events: { event: string; detail?: Record<string, unknown> }[];
      }>();
      assert.equal(audit.events.filter((e) => e.event === 'xo.decision_overridden' && e.detail?.['correction'] !== undefined).length, 2);
      assert.ok(audit.events.some((e) => e.event === 'xo_draft.created' && e.detail?.['nextVersion'] === '1.3.0'));
    } finally {
      await server.stop();
    }
  });
});
