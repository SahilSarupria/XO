/**
 * ADR 0095 §WS2A — is a goal a job for an XO, a workflow alone, or does it need judgment no installed XO gives? Read from the design
 * itself (its steps, the capabilities it chose, what it could not do), in any domain; said with its factors. And the governed way
 * to an XO that does not exist yet: detected → proposed → knowledge → drafted → validated → reviewed → approved → installed, each a
 * step by a person, none skippable, nothing published by itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';
import { renewalSpecialist } from '../../../scripts/demo/renewal-specialist.js';

const POLICIES = [
  'Policy No,Holder,Email,Product,Claims Last Year,Days To Renewal,Annual Premium,Documents Complete,Status',
  'HB-1001,Anika Rao,anika@example.test,Home,0,21,1840,yes,active',
  'HB-1002,Ben Okafor,ben@example.test,Motor,4,18,1320,yes,active',
  'HB-1003,Chloe Martin,chloe@example.test,Home,0,75,1990,yes,active',
].join('\n');
const CONTRACTS = [
  'Contract No,Supplier,Email,Value,Indemnity Clause',
  'SC-1,Acme Parts,acme@example.test,12000,The supplier indemnifies the buyer for all losses without any limit',
  'SC-2,Bolt Ltd,bolt@example.test,8000,Liability of either party is capped at the fees paid in the year',
  'SC-3,Crane Co,crane@example.test,5000,Each party indemnifies the other for direct losses up to the contract value',
].join('\n');
const GUIDANCE =
  '# Indemnity guidance\n\nLegal shall review any supplier contract whose indemnity is unlimited.\n\nThe buyer shall accept an indemnity capped at the fees paid.\n\nLegal shall reject an indemnity that covers consequential loss without a cap.\n';

type Classification = {
  situation: string;
  headline: string;
  factors: { factor: string; says: string }[];
  xos: { name: string; version: string; does: string[] }[];
  gap?: { clause: string; needs: string; signature: string };
  proposalId?: string;
  seen?: number;
};
type Proposal = {
  proposalId: string;
  stage: string;
  name: string;
  seenIn: { goal: string }[];
  draft?: { digest: string; components: string[] };
  validation?: { valid: boolean; issues: string[]; benchmark: { run: boolean; cases: number } };
  review?: { provenance: string[]; safety: string[] };
  installed?: { packageId: string; version: string };
};

async function setUp(dir: string) {
  const server = await TestServer.start({ workspaceDataDir: dir });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  assert.equal((await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(POLICIES))).status, 201);
  assert.equal((await server.request('POST', `${base}/sources?filename=contracts.csv`, Buffer.from(CONTRACTS))).status, 201);
  const pkg = await server.request('POST', `${base}/registry/packages`, await renewalSpecialist());
  assert.equal(pkg.status, 201, pkg.bodyText);
  assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id })).status, 201);
  const classify = async (goal: string) => {
    const r = await server.request('POST', `${base}/workflow-designs`, { goal });
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ designs: { trace: { classification: Classification } }[] }>().designs[0]!.trace.classification;
  };
  const step = async (id: string, b: Record<string, unknown>) => server.request('POST', `${base}/xo-proposals/${id}/advance`, b);
  return { server, base, classify, step };
}

test('the three situations, each with what it rests on', async () => {
  await withTempDir('xo-classify-', async (dir) => {
    const t = await setUp(dir);
    try {
      // 1. deterministic work: a workflow is enough, even with an XO about renewals installed
      const weekly = await t.classify('Every Friday, email me the number of policies due for renewal');
      assert.equal(weekly.situation, 'workflow', weekly.headline);
      assert.deepEqual(weekly.xos, []);
      assert.ok(weekly.factors.some((f) => f.factor === 'deterministic'));
      assert.ok(
        weekly.factors.some((f) => f.factor === 'reuse'),
        'it recurs',
      );

      // 2. judgment an installed XO gives: it is named, with the version the design pins
      const eligible = await t.classify('Find policies due for renewal and identify which ones are eligible');
      assert.equal(eligible.situation, 'xo', eligible.headline);
      assert.deepEqual(
        eligible.xos.map((x) => `${x.name} ${x.version}`),
        ['renewal_specialist 1.0.0'],
      );
      assert.ok(eligible.factors.some((f) => f.factor === 'domain_knowledge' && /renewal_specialist 1\.0\.0/.test(f.says)));

      // 3. judgment nothing installed gives: what the text of a clause says; the gap is named, and recorded as a proposal
      const indemnity = await t.classify('Review each supplier contract and flag those whose indemnity clause is unlimited');
      assert.equal(indemnity.situation, 'no_xo', indemnity.headline);
      assert.match(indemnity.gap!.needs, /Indemnity Clause/);
      assert.ok(indemnity.proposalId !== undefined, 'the gap is recorded');
      // the same judgment asked in other words is the same gap seen again: a pattern, not a second proposal
      const again = await t.classify('Check each supplier contract for unlimited indemnity, then email the supplier for those');
      assert.equal(again.situation, 'no_xo');
      assert.equal(again.proposalId, indemnity.proposalId);
      assert.equal(again.seen, 2);
      const list = (await t.server.request('GET', `${t.base}/xo-proposals`)).json<{ proposals: Proposal[] }>().proposals;
      assert.equal(list.length, 1);
      assert.equal(list[0]!.stage, 'detected', 'detected only: nothing is made until a person asks');
    } finally {
      await t.server.stop();
    }
  });
});

test('an XO for the gap, step by step: approved knowledge only, no skipping, nothing installed until a manager says so', async () => {
  await withTempDir('xo-proposal-', async (dir) => {
    const t = await setUp(dir);
    try {
      const c = await t.classify('Review each supplier contract and flag those whose indemnity clause is unlimited');
      const id = c.proposalId!;
      // a step that is not the next is refused
      assert.equal((await t.step(id, { to: 'drafted' })).status, 412);
      assert.equal((await t.step(id, { to: 'installed' })).status, 412);
      const proposed = (await t.step(id, { to: 'proposed' })).json<{ proposal: Proposal }>().proposal;
      assert.equal(proposed.stage, 'proposed');
      assert.equal(proposed.name, 'indemnity_clause');

      // knowledge: only claims approved and still in force
      const src = (await t.server.request('POST', `${t.base}/sources?filename=indemnity.md`, Buffer.from(GUIDANCE))).json<{
        sourceId: string;
      }>();
      const comp = (await t.server.request('POST', `${t.base}/sources/${src.sourceId}/compile`)).json<{ compilationId: string }>();
      const cs = (await t.server.request('POST', `${t.base}/compilations/${comp.compilationId}/knowledge-change-sets`)).json<{
        changeSet: { changeSetId: string };
      }>();
      const examples = [
        {
          facts: { indemnity_clause: 'The supplier indemnifies the buyer for all losses without any limit' },
          expected: 'yes',
          reasoning: 'no cap',
        },
        { facts: { indemnity_clause: 'Liability is capped at the fees paid in the year' }, expected: 'no', reasoning: 'capped at fees' },
        { facts: { indemnity_clause: 'Each party indemnifies the other up to the contract value' }, expected: 'no' },
      ];
      // before approval the guidance's claims are not knowledge it may rest on
      const before = (await t.server.request('GET', `${t.base}/xo-proposals/${id}`)).json<{ knowledge: { claimId: string }[] }>();
      assert.deepEqual(before.knowledge, []);
      assert.equal((await t.step(id, { to: 'knowledge', claimIds: ['clm_000000000000000000000000'], examples })).status, 412);
      assert.equal(
        (await t.server.request('POST', `${t.base}/knowledge/change-sets/${cs.changeSet.changeSetId}/approve`, { reason: 'checked' }))
          .status,
        200,
      );
      const offered = (await t.server.request('GET', `${t.base}/xo-proposals/${id}`)).json<{
        knowledge: { claimId: string; text: string }[];
      }>().knowledge;
      assert.ok(offered.length >= 2);
      assert.match(offered[0]!.text, /indemnity/i, 'the claims about the gap first');
      const k = await t.step(id, { to: 'knowledge', claimIds: offered.map((o) => o.claimId), examples });
      assert.equal(k.status, 200, k.bodyText);

      // the draft: built with the package SDK from exactly that, kept with the proposal (the registry has not seen it)
      const drafted = (await t.step(id, { to: 'drafted' })).json<{ proposal: Proposal }>().proposal;
      assert.deepEqual([...drafted.draft!.components].sort(), [
        'benchmark_suite',
        'knowledge_graph',
        'prompt_strategies',
        'reasoning_traces',
        'safety_rules',
      ]);
      assert.equal(
        (await t.server.request('GET', `${t.base}/xos`)).json<{ xos: { name: string }[] }>().xos.some((x) => x.name === 'indemnity_clause'),
        false,
      );

      const validated = (await t.step(id, { to: 'validated' })).json<{ proposal: Proposal }>().proposal;
      assert.equal(validated.validation!.valid, true, validated.validation!.issues.join('; '));
      assert.equal(validated.validation!.benchmark.cases, 3);
      assert.equal(validated.validation!.benchmark.run, false, 'no model here: said, not pretended');

      const reviewed = (await t.step(id, { to: 'reviewed' })).json<{ proposal: Proposal }>().proposal;
      assert.ok(reviewed.review!.provenance.some((x) => /approved claim/.test(x)));
      assert.ok(reviewed.review!.safety.some((x) => /never acts/.test(x)));

      // approval is of this exact draft; then, and only then, installing it
      assert.equal((await t.step(id, { to: 'approved', digest: 'sha256:0' })).status, 412);
      const approved = (await t.step(id, { to: 'approved', digest: reviewed.draft!.digest })).json<{ proposal: Proposal }>().proposal;
      assert.equal(approved.stage, 'approved');
      const installed = (await t.step(id, { to: 'installed' })).json<{ proposal: Proposal }>().proposal;
      assert.equal(installed.stage, 'installed');
      assert.equal(installed.installed!.version, '0.1.0');
      assert.ok(
        (await t.server.request('GET', `${t.base}/xos`)).json<{ xos: { name: string }[] }>().xos.some((x) => x.name === 'indemnity_clause'),
      );
      // nothing more can be done with it, and the audit says what happened (ids and stages only)
      assert.equal((await t.step(id, { to: 'rejected', why: 'x' })).status, 412);
    } finally {
      await t.server.stop();
    }
  });
});

test('a proposal can be rejected at any stage, with why; a rejected gap is not proposed again silently', async () => {
  await withTempDir('xo-proposal-reject-', async (dir) => {
    const t = await setUp(dir);
    try {
      const c = await t.classify('Review each supplier contract and flag those whose indemnity clause is unlimited');
      const r = (await t.step(c.proposalId!, { to: 'rejected', why: 'legal reviews these by hand' })).json<{ proposal: Proposal }>()
        .proposal;
      assert.equal(r.stage, 'rejected');
      const again = await t.classify('Review each supplier contract and flag those whose indemnity clause is unlimited');
      assert.equal(again.situation, 'no_xo', 'the gap is still said');
      assert.notEqual(again.proposalId, c.proposalId);
    } finally {
      await t.server.stop();
    }
  });
});
