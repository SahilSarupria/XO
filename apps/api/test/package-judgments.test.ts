/**
 * ADR 0094 — an installed XO's model-run capability as a judgment: the package's knowledge, guidance and worked example reach the
 * workspace's model (chosen in Settings) through the capability layer, picked for each row; the verdict becomes a column a later
 * step can use; "not sure" is never a verdict; and the model never sees anything but the facts the capability takes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';
import { claimsReviewPackage } from './xo-fixtures.js';

const CLAIMS =
  'Claim Ref,Claimant,Email,Damage Description\n' +
  'C-1,Asha Rao,asha@mail.example,roof tiles blown off; wind 55 knots\n' +
  'C-2,Ben Ortiz,ben@mail.example,kitchen flooded by river\n' +
  'C-3,Chen Wei,chen@mail.example,fence leaning\n';
const JUDGMENT = 'judgments.claims_review__cover_check.judge';

/** A model that judges by the case it is given, and records every request; any other call gets an empty answer. */
class JudgingModel implements ModelProvider {
  readonly id = 'ollama' as const;
  readonly asked: ProviderRequest[] = [];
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
    this.asked.push(request);
    const all = JSON.stringify(request.messages);
    const judging = all.includes('professional expert package');
    // the case alone decides; the worked example in the expertise mentions wind too
    const facts = /damage_description\\+":\\+"([^"\\]*)/.exec(all)?.[1] ?? '';
    const verdict = !judging ? undefined : facts.includes('55 knots') ? 'yes' : facts.includes('flooded') ? 'no' : 'unsure';
    const text = judging
      ? JSON.stringify({
          verdict,
          answer: verdict === 'yes' ? 'Storm damage is covered.' : verdict === 'no' ? 'Flood is excluded.' : 'Not enough to tell.',
          basis: verdict === 'yes' ? '[K-storm] wind over 48 knots' : '[K-flood]',
        })
      : '{}';
    return { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' } as ProviderResponse;
  }
}

test('a model-run capability of an installed XO judges each row with the package’s knowledge, on the workspace’s model', async () => {
  await withTempDir('xo-judgments-', async (dir) => {
    const model = new JudgingModel();
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? model : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=claims.csv`, Buffer.from(CLAIMS))).status, 201);
      const pkg = await server.request('POST', `${base}/registry/packages`, await claimsReviewPackage());
      assert.equal(pkg.status, 201, pkg.bodyText);
      assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id })).status, 201);

      // without a model the judgment cannot run, and says so
      type Caps = { capabilities: { id: string; state: string; means: { why: string }[] }[] };
      const before = (await server.request('GET', `${base}/capabilities`)).json<Caps>().capabilities.find((c) => c.id === JUDGMENT)!;
      assert.equal(before.state, 'available');
      assert.match(before.means[0]!.why, /choose one in Settings/);
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } });
      const xos = (await server.request('GET', `${base}/xos`)).json<{ xos: { name: string; judgments: { judgment: string }[] }[] }>();
      assert.deepEqual(
        xos.xos[0]!.judgments.map((j) => j.judgment),
        [JUDGMENT],
      );

      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'For each claim, judge whether the damage described is covered',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: {
          designId: string;
          digest: string;
          trace: { capabilities?: { uses: { capability: string; inputs: Record<string, unknown> }[] } };
        }[];
      }>().designs[0]!;
      const use = d.trace.capabilities?.uses.find((u) => u.capability === JUDGMENT);
      assert.ok(use !== undefined, JSON.stringify(d.trace));
      assert.deepEqual(use.inputs, { damage_description: { column: 'Damage Description' } });
      const wf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const asked = model.asked.length;
      const run = (await server.request('POST', `${base}/constructed-workflows/${wf}/runs`, {})).json<{
        run: { runId: string; state: string };
      }>().run;
      assert.equal(run.state, 'completed', JSON.stringify(run));

      // the verdicts, the answers and their basis, row by row
      const cdir = join(dir, ws, 'engine', 'constructed', wf, 'capabilities');
      const file = (await readdir(cdir)).find((f) => f.startsWith(run.runId))!;
      const added = (JSON.parse(await readFile(join(cdir, file), 'utf8')) as { added: Record<string, Record<string, string>> }).added;
      assert.equal(added['0']!['Damage covered'], 'yes');
      assert.match(added['0']!['Damage covered basis'] ?? '', /K-storm/);
      assert.equal(added['1']!['Damage covered'], 'no');
      assert.equal(added['2']!['Damage covered'], '', '“not sure” is never a verdict');
      assert.match(added['2']!['Judged by'] ?? '', /^not sure/);
      assert.match(
        added['0']!['Judged by'] ?? '',
        /claims_review 2\.0\.0; ollama\/m; used knowledge_graph, reasoning_traces, prompt_strategies, safety_rules/,
      );

      // what the model was given: the package's guidance, the knowledge picked for the case, and only the fact the capability takes
      const judged = model.asked.slice(asked).filter((r) => JSON.stringify(r.messages).includes('professional expert package'));
      assert.equal(judged.length, 3);
      const first = JSON.stringify(judged[0]!.messages);
      assert.ok(first.includes('careful claims reviewer'), 'the package’s persona');
      assert.ok(first.includes('48 knots'), 'the knowledge picked for a storm case');
      assert.ok(first.includes('storm rule applies'), 'its worked example');
      for (const never of ['Asha Rao', 'asha@mail.example', 'C-1']) assert.ok(!first.includes(never), `the model saw “${never}”`);
    } finally {
      await server.stop();
    }
  });
});
