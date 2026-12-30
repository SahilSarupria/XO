/**
 * X9 — a package capability that combines a model with a person: the model drafts, a person confirms, the decision is recorded.
 *
 * The XO declares its judgment `human_in_the_loop`. A run drafts each row's answer on the workspace's model and waits for a person;
 * until they confirm, no column says an answer, so nothing after the step can act on one. The person changes one draft (with a
 * reason); a confirmation made on what they saw before the change is refused; they confirm what is there now. Each row's columns
 * then say the confirmed answer, what the model drafted and who confirmed it; the explanation keeps both; the changed draft counts
 * against the XO's quality and the others with it. A run whose drafts are not confirmed leaves every answer blank, and says why.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { RunStore } from '@xo/workflow-runtime';
import { confirmedStill } from '../src/constructed/approval-binding.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { claimsReviewPackage } from './xo-fixtures.js';

const CLAIMS =
  'Claim Ref,Claimant,Email,Damage Description\n' +
  'C-1,Asha Rao,asha@mail.example,roof tiles blown off; wind 55 knots\n' +
  'C-2,Ben Ortiz,ben@mail.example,kitchen flooded by river\n' +
  'C-3,Chen Wei,chen@mail.example,fence leaning\n';
const JUDGMENT = 'judgments.claims_review__cover_check.judge';

class JudgingModel implements ModelProvider {
  readonly id = 'ollama' as const;
  describeCapabilities() {
    return {
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const all = JSON.stringify(request.messages);
    const judging = all.includes('professional expert package');
    const facts = /damage_description\\+":\\+"([^"\\]*)/.exec(all)?.[1] ?? '';
    const verdict = !judging ? undefined : facts.includes('55 knots') ? 'yes' : facts.includes('flooded') ? 'no' : 'unsure';
    const text = judging
      ? JSON.stringify({
          verdict,
          answer: verdict === 'yes' ? 'Storm damage is covered.' : verdict === 'no' ? 'Flood is excluded.' : 'Not enough to tell.',
          basis:
            verdict === 'yes' ? '[K-storm] wind over 48 knots' : verdict === 'no' ? '[K-flood]' : 'nothing in the expertise settles it',
        })
      : '{}';
    return { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' } as ProviderResponse;
  }
}

interface Run {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; step: string; summary: string; digest: string }[];
}
interface Drafts {
  drafts: {
    use: string;
    xo: string;
    waiting: boolean;
    settled?: { outcome: string; by?: string };
    rows: {
      row: number;
      label: string;
      draft: { verdict: string; answer: string; basis: string };
      change?: { verdict: string; note?: string };
    }[];
  }[];
}

test('X9: the model drafts each answer, a person confirms or changes it, and the record keeps both', async () => {
  await withTempDir('xo-confirmed-judgments-', async (dir) => {
    const model = new JudgingModel();
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? model : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=claims.csv`, Buffer.from(CLAIMS))).status, 201);
      const pkg = await server.request('POST', `${base}/registry/packages`, await claimsReviewPackage({ confirmed: true }));
      assert.equal(pkg.status, 201, pkg.bodyText);
      assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id })).status, 201);
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } });

      // the contract asks for a person every run, and says who confirmed each answer
      const caps = (await server.request('GET', `${base}/capabilities`)).json<{
        capabilities: { id: string; approval: string; outputs: { name: string }[]; evidence: string[] }[];
      }>().capabilities;
      const contract = caps.find((x) => x.id === JUDGMENT)!;
      assert.equal(contract.approval, 'per_run');
      assert.ok(contract.outputs.some((o) => o.name === 'Confirmed by'));
      assert.ok(contract.evidence.includes('who confirmed it, and what they changed'));

      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'For each claim, judge whether the damage described is covered',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: {
          designId: string;
          digest: string;
          trace: { capabilities?: { uses: { id: string; capability: string; approval: string }[] } };
        }[];
      }>().designs[0]!;
      const use = d.trace.capabilities?.uses.find((u) => u.capability === JUDGMENT);
      assert.ok(use !== undefined, JSON.stringify(d.trace));
      assert.equal(use.approval, 'per_run');
      const approved = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(approved.status, 201, approved.bodyText);
      const wf = approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;

      // ---- the model drafts; the run waits for a person, and no column says an answer yet
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      assert.equal(run.state, 'waiting', JSON.stringify(run));
      const wait = run.waitingFor[0]!;
      assert.equal(wait.step, `confirm_${use.id}`);
      assert.match(wait.summary, /Confirm these answers\? .*3 answers drafted by the model for a person to confirm/);
      const columns = async (runId: string) => {
        const cdir = join(dir, ws, 'engine', 'constructed', wf, 'capabilities');
        const file = (await readdir(cdir)).find((f) => f.startsWith(runId) && f.endsWith('.json'))!;
        return (JSON.parse(await readFile(join(cdir, file), 'utf8')) as { added: Record<string, Record<string, string>> }).added;
      };
      const before = await columns(run.runId);
      for (const k of ['0', '1', '2']) {
        assert.equal(before[k]!['Damage covered'], '', 'no answer until a person confirms it');
        assert.match(before[k]!['Judged by'] ?? '', /^waiting for a person: drafted by claims_review 2\.0\.0; ollama\/m/);
      }

      const drafts = (await server.request('GET', `${W}/runs/${run.runId}/drafts`)).json<Drafts>().drafts;
      assert.equal(drafts.length, 1);
      assert.equal(drafts[0]!.waiting, true);
      assert.deepEqual(
        drafts[0]!.rows.map((r) => [r.label.includes('Asha') ? 'Asha' : r.label.includes('Ben') ? 'Ben' : 'Chen', r.draft.verdict]),
        [
          ['Asha', 'yes'],
          ['Ben', 'no'],
          ['Chen', 'unsure'],
        ],
      );
      assert.match(drafts[0]!.rows[0]!.draft.basis, /K-storm/);

      // ---- a person changes a draft; a viewer may not; a confirmation of what they saw before is refused
      const change = (row: number, b: Record<string, unknown>, headers?: Record<string, string>) =>
        server.request('PUT', `${W}/runs/${run.runId}/drafts/${use.id}/rows/${row}`, b, headers);
      const viewer = await server.issueAdditionalIdentity('viewer-1');
      assert.equal((await server.request('POST', `${base}/members`, { identityId: viewer.identityId, role: 'viewer' })).status, 201);
      assert.equal((await change(2, { verdict: 'no' }, TestServer.authHeader(viewer.apiKey))).status, 403);
      assert.equal((await change(2, { verdict: 'maybe' })).status, 400);
      assert.equal((await change(9, { verdict: 'no' })).status, 404);
      const changed = await change(2, { verdict: 'no', note: 'a leaning fence is wear, not storm damage' });
      assert.equal(changed.status, 200, changed.bodyText);
      assert.equal((await change(1, { verdict: 'yes', note: 'this policy has the flood extension' })).status, 200);
      // the draft as it was is no change
      assert.equal((await change(0, { verdict: 'yes' })).status, 200);
      const now = (await server.request('GET', `${W}/runs/${run.runId}/drafts`)).json<Drafts>().drafts[0]!;
      assert.deepEqual(
        now.rows.map((r) => r.change?.verdict ?? null),
        [null, 'yes', 'no'],
      );
      const stale = await server.request('POST', `${W}/runs/${run.runId}/approvals/${wait.approvalId}`, {
        action: 'approve',
        digest: wait.digest,
      });
      assert.equal(stale.status, 412, stale.bodyText);
      assert.match(stale.bodyText, /changed since you looked/);

      const fresh = (await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: Run }>().run.waitingFor[0]!;
      assert.notEqual(fresh.digest, wait.digest);
      const done = await server.request('POST', `${W}/runs/${run.runId}/approvals/${fresh.approvalId}`, {
        action: 'approve',
        digest: fresh.digest,
      });
      assert.equal(done.status, 200, done.bodyText);
      assert.equal(done.json<{ run: Run }>().run.state, 'completed');

      // ---- the confirmed answers, what the model drafted, and who confirmed each
      const after = await columns(run.runId);
      assert.equal(after['0']!['Damage covered'], 'yes');
      assert.equal(after['1']!['Damage covered'], 'yes', 'the person’s answer');
      assert.match(after['1']!['Confirmed by'] ?? '', /changed the draft from “no” to “yes”: this policy has the flood extension/);
      assert.equal(after['2']!['Damage covered'], 'no', 'the person’s answer');
      assert.match(after['0']!['Judged by'] ?? '', /^drafted by claims_review 2\.0\.0; ollama\/m/);
      assert.match(after['0']!['Confirmed by'] ?? '', /^test-identity on \d{4}-\d{2}-\d{2}$/);
      assert.match(after['2']!['Confirmed by'] ?? '', /changed the draft from “unsure” to “no”: a leaning fence is wear/);
      assert.equal(after['2']!['Damage covered answer'], 'a leaning fence is wear, not storm damage');
      assert.match(after['2']!['Damage covered basis'] ?? '', /nothing in the expertise/, 'what the draft rested on stays with it');

      const ex = (await server.request('GET', `${W}/runs/${run.runId}/explain`)).json<{
        rows: {
          label: string;
          decisions: { drafted?: { verdict: string }; confirmed?: { by: string; changed: boolean; note?: string } }[];
        }[];
      }>();
      const chen = ex.rows.find((r) => r.label.includes('Chen'))!.decisions[0]!;
      assert.equal(chen.drafted?.verdict, 'unsure');
      assert.deepEqual(
        [chen.confirmed?.by, chen.confirmed?.changed, chen.confirmed?.note],
        ['test-identity', true, 'a leaning fence is wear, not storm damage'],
      );
      // settling was checked against the signed confirmation: the run's record carries what was confirmed, so any other drafts
      // would have been refused (and the run's answers above show these were not)
      const journal = await new RunStore(join(dir, ws, 'engine', 'constructed', wf, 'runs')).read(run.runId);
      assert.match(confirmedStill(journal, use.id, 'drafts that were never shown') ?? '', /differ from what was confirmed/);
      const settledDrafts = (await server.request('GET', `${W}/runs/${run.runId}/drafts`)).json<Drafts>().drafts[0]!;
      assert.equal(settledDrafts.waiting, false);
      assert.deepEqual([settledDrafts.settled?.outcome, settledDrafts.settled?.by], ['confirmed', 'test-identity']);
      assert.equal((await change(0, { verdict: 'no' })).status, 412, 'a confirmed draft is not changed afterwards');

      // a changed draft counts against the XO's quality, one confirmed as drafted agrees with it, and the one it was not sure of is
      // its abstention (the person answering it is not overriding the XO)
      const q = (await server.request('GET', `${base}/xo-quality`)).json<{
        xos: { xo: string; last: { agreed: number; overridden: number; abstained: number } }[];
      }>();
      const cr = q.xos.find((x) => x.xo === 'xo:claims_review')!.last;
      assert.deepEqual([cr.agreed, cr.overridden, cr.abstained], [1, 1, 1]);

      // ---- drafts not confirmed: every answer stays blank and says why
      const second = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const w2 = second.waitingFor[0]!;
      const rejected = await server.request('POST', `${W}/runs/${second.runId}/approvals/${w2.approvalId}`, {
        action: 'reject',
        digest: w2.digest,
      });
      assert.equal(rejected.status, 200, rejected.bodyText);
      const blank = await columns(second.runId);
      for (const k of ['0', '1', '2']) {
        assert.equal(blank[k]!['Damage covered'], '');
        assert.match(blank[k]!['Judged by'] ?? '', /^not confirmed: test-identity did not confirm the drafted answers/);
      }

      const audit = (await server.request('GET', `${base}/audit/events?limit=200`)).json<{ events: { event: string }[] }>().events;
      assert.equal(audit.filter((e) => e.event === 'constructed_workflow.draft_changed').length, 3);
    } finally {
      await server.stop();
    }
  });
});
