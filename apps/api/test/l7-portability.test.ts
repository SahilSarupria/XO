/**
 * L7 — expertise that stays portable across models (SPECIFICATION §2; XO_PROTOCOL §10; ACCEPTANCE_CRITERIA row 12).
 *
 * Three models of three families stand in for three providers: Claude (anthropic), GPT (openai) and a local model (ollama). They
 * answer by script, so what differs between them is only what XO gives them. The test proves:
 *
 *   1. decisions are XO's own: a workflow deciding with an installed XO gives the same answer on every row whichever model the
 *      workspace runs on, and no model is asked;
 *   2. the same expertise reaches every model the XO declares: for the same task, Claude and the local model are given the same
 *      expertise, word for word, and an XO's tests on them land within the 3-point limit; a model that does worse with the same
 *      expertise is flagged past it, with the tasks they disagree on;
 *   3. an XO is never used with a model it is not made for (fail closed): its knowledge is required, a family it does not declare
 *      is refused, its tests are not run there, and its judgment is not asked of that model; the bare model never answers in its
 *      name;
 *   4. when the main model fails, the next model is asked with the expertise made for it, and the answer says which model gave it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { TestServer, withTempDir } from './test-helpers.js';
import { claimsReviewPackage, renewalCheckPackage } from './xo-fixtures.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/** The records of a request, by name (each `Record "<name>":` line and its JSON). */
function recordsOf(r: ProviderRequest): Record<string, Record<string, string>> {
  const user = r.messages.find((m) => m.role === 'user')?.content ?? '';
  const out: Record<string, Record<string, string>> = {};
  for (const m of String(user).matchAll(/Record "([a-z_]+)":\n(\{.*\})/g)) out[m[1]!] = JSON.parse(m[2]!) as Record<string, string>;
  return out;
}

/** The returns desk: knowledge, guidance, a worked example and its own tests, declared for the families each test needs. */
async function returnsDesk(families: readonly ('claude' | 'gpt' | 'generic')[]): Promise<Buffer> {
  const knowledge = {
    nodes: [
      { id: 'K-window', label: 'Return window', text: 'A return within 30 days of delivery is refunded in full.' },
      { id: 'K-late', label: 'Late returns', text: 'A return more than 30 days after delivery is refused unless the item is faulty.' },
      { id: 'K-damage', label: 'Damaged on arrival', text: 'An item that arrived damaged is replaced.' },
    ],
    edges: [],
  };
  const items = [
    ['R1', 'window', 'Order 1001: unopened headphones returned 5 days after delivery, paid 80.', 'refund'],
    ['R2', 'window', 'Order 1002: a jacket returned 12 days after delivery, paid 120.', 'refund'],
    ['R3', 'window', 'Order 1003: a kettle returned 20 days after delivery, paid 40.', 'refund'],
    ['L1', 'late', 'Order 2001: a lamp returned 45 days after delivery, works fine, paid 60.', 'refuse'],
    ['L2', 'late', 'Order 2002: a chair returned 50 days after delivery, unused, paid 150.', 'refuse'],
    ['L3', 'late', 'Order 2003: a rug returned 61 days after delivery, unused, paid 90.', 'refuse'],
    ['D1', 'damage', 'Order 3001: a vase arrived damaged, paid 30.', 'replace'],
    ['D2', 'damage', 'Order 3002: a mirror arrived damaged, paid 70.', 'replace'],
  ].map(([id, category, input, decision]) => ({ id, category, input, expected: { decision } }));
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'returns_desk', version: '1.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: families.map((family) => ({
        family: family as 'generic',
        minCapability: ['chat' as const],
        consumes: ['knowledge_graph' as const, 'prompt_strategies' as const, 'safety_rules' as const],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'returns', description: 'Returns desk', scope: ['returns'], limitations: ['a test package'] })
    .addComponent({ kind: 'knowledge_graph', path: 'knowledge/graph.json', data: enc(knowledge), required: true })
    .addComponent({
      kind: 'prompt_strategies',
      path: 'prompts/strategies.json',
      data: enc({ persona: 'You are the careful returns desk.', fragments: [{ text: 'Name the rule you applied.' }] }),
      required: false,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({
      kind: 'benchmark_suite',
      path: 'evaluation/benchmark_suite.json',
      data: enc({ suite: 'returns-desk-l7', methodology: 'The desk lead’s cases.', items }),
      required: true,
    })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

/**
 * A model of one provider: it answers a test task from the expertise when it is given some (and refunds everything without it),
 * judges a claim by its facts, and records every request. `lateBlind` makes it miss the late-return rule even when given it (a
 * model that does worse with the same expertise); `down` makes every call fail.
 */
class ScriptedModel implements ModelProvider {
  readonly asked: ProviderRequest[] = [];
  down = false;
  constructor(
    readonly id: 'anthropic' | 'openai' | 'ollama',
    private readonly opts: { readonly lateBlind?: boolean } = {},
  ) {}
  describeCapabilities() {
    return {
      providerId: this.id,
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    this.asked.push(request);
    if (this.down) throw new Error('the provider is unavailable');
    const system = String(request.messages.find((m) => m.role === 'system')?.content ?? '');
    const reply = (text: string) =>
      ({ text, usage: { inputTokens: 3, outputTokens: 2 }, modelUsed: 'm', finishReason: 'stop' }) as ProviderResponse;
    const rec = recordsOf(request);
    if (system.includes('You answer one task from a test suite')) {
      const task = rec['task']?.['text'] ?? '';
      if (rec['expertise'] === undefined) return reply(JSON.stringify({ answer: { decision: 'refund' } }));
      const days = Number(/(\d+) days after delivery/.exec(task)?.[1] ?? 0);
      const decision = /damaged/.test(task) ? 'replace' : days > 30 && this.opts.lateBlind !== true ? 'refuse' : 'refund';
      return reply(JSON.stringify({ answer: { decision } }));
    }
    if (system.includes('professional expert package')) {
      const facts = rec['case']?.['damage_description'] ?? '';
      const verdict = facts.includes('55 knots') ? 'yes' : facts.includes('flooded') ? 'no' : 'unsure';
      return reply(JSON.stringify({ verdict, answer: `judged on ${this.id}`, basis: verdict === 'yes' ? '[K-storm]' : '[K-flood]' }));
    }
    return reply('{}');
  }
}

interface Fit {
  provider: string;
  model: string;
  family: string;
  servedAs: string | null;
  level: string;
  given: string[];
  skipped: { kind: string; reason: string }[];
  refused?: string;
  selected?: string;
  reachable: boolean;
  tests?: { withXo: number | null; alone: number | null; scored: number };
}
interface Report {
  models: Fit[];
  tests: {
    limit: number;
    compared: number;
    pairs: { a: string; b: string; common: number; gap: number | null; within: boolean | null; differing: string[] }[];
    largestGap: number | null;
    within: boolean | null;
    note?: string;
  };
  decisions: { count: number; cases: number; agreed: number; differing: unknown[] };
}

async function finished(server: TestServer, path: string): Promise<{ status: string; model: { provider: string; given?: string[] } }> {
  for (let i = 0; i < 500; i++) {
    const run = (await server.request('GET', path)).json<{ run: { status: string; model: { provider: string; given?: string[] } } }>().run;
    if (run.status !== 'running') return run;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the run did not finish');
}

test('L7: expertise stays portable across models: same decisions, same expertise, scores within 3 points, never used where it does not fit', async () => {
  await withTempDir('xo-l7-', async (dir) => {
    const claude = new ScriptedModel('anthropic');
    const gpt = new ScriptedModel('openai', { lateBlind: true });
    const local = new ScriptedModel('ollama');
    const models = { anthropic: claude, openai: gpt, ollama: local } as const;
    const server = await TestServer.start({
      workspaceDataDir: dir,
      chatProviderFactory: (id) => (models as Record<string, ModelProvider>)[id],
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const use = async (primary: string, fallback: string | null) => {
        const settings = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>();
        const r = await server.request('PUT', `${base}/settings`, {
          model: { primary: { provider: primary, model: 'm' }, fallback: fallback === null ? null : { provider: fallback, model: 'm' } },
          expectedRevision: settings.revision,
        });
        assert.equal(r.status, 200, r.bodyText);
      };
      const calls = () => claude.asked.length + gpt.asked.length + local.asked.length;

      // ---- 1. decisions are XO's own: the same on every model, and no model is asked
      assert.equal(
        (
          await server.request(
            'POST',
            `${base}/sources?filename=policies.csv`,
            Buffer.from('Policy No,Holder,Claims Last Year,Days To Renewal\nP-1,Asha Rao,0,12\nP-2,Ben Ortiz,4,20\nP-3,Chen Wei,1,90\n'),
          )
        ).status,
        201,
      );
      const renewal = await server.request('POST', `${base}/registry/packages`, await renewalCheckPackage('1.0.0'));
      assert.equal(renewal.status, 201, renewal.bodyText);
      assert.equal(
        (await server.request('POST', `${base}/library/installs`, { packageId: renewal.json<{ id: string }>().id })).status,
        201,
      );
      await use('anthropic', null);
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Decide what happens to each policy coming up for renewal',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
      const approved = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(approved.status, 201, approved.bodyText);
      const W = `${base}/constructed-workflows/${approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
      const decided = async () => {
        const before = calls();
        const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: { runId: string; state: string } }>().run;
        assert.equal(run.state, 'completed', JSON.stringify(run));
        const ex = (await server.request('GET', `${W}/runs/${run.runId}/explain`)).json<{
          rows: { label: string; decisions: { said?: string; xo: string }[] }[];
        }>();
        return { asked: calls() - before, said: ex.rows.map((r) => `${r.label}: ${r.decisions.map((x) => x.said).join(',')}`) };
      };
      const onClaude = await decided();
      await use('ollama', null);
      const onLocal = await decided();
      await use('openai', null);
      const onGpt = await decided();
      assert.equal(onClaude.said.length, 3);
      assert.deepEqual(onLocal.said, onClaude.said, 'the same decisions on the local model as on Claude');
      assert.deepEqual(onGpt.said, onClaude.said, 'and on GPT');
      assert.deepEqual([onClaude.asked, onLocal.asked, onGpt.asked], [0, 0, 0], 'no model is asked for a decision');

      // ---- 2. the same expertise on every model it declares; its tests within 3 points; a worse model flagged
      const desk = await server.request('POST', `${base}/registry/packages`, await returnsDesk(['claude', 'gpt', 'generic']));
      assert.equal(desk.status, 201, desk.bodyText);
      const deskId = encodeURIComponent(desk.json<{ id: string }>().id);
      const runs = `${base}/library/packages/${deskId}/suite-runs`;
      const portability = async (id: string) => {
        const r = await server.request('GET', `${base}/library/packages/${id}/portability`);
        assert.equal(r.status, 200, r.bodyText);
        return r.json<Report>();
      };
      await use('anthropic', 'ollama');
      const none = await portability(deskId);
      assert.deepEqual(
        none.models.map((m) => [m.provider, m.family, m.servedAs, m.selected, m.reachable, m.refused ?? null]),
        [
          ['anthropic', 'claude', 'claude', 'primary', true, null],
          ['ollama', 'generic', 'generic', 'fallback', true, null],
        ],
      );
      assert.deepEqual(none.models[0]!.given, none.models[1]!.given, 'both are given the same parts of the XO');
      assert.ok(none.models[0]!.given.includes('knowledge_graph'));
      assert.equal(none.tests.compared, 0);
      assert.equal(none.tests.within, null);
      assert.match(none.tests.note ?? '', /run its tests on two/);

      for (const provider of ['anthropic', 'ollama'] as const) {
        const started = await server.request('POST', runs, { model: { provider, model: 'm' } });
        assert.equal(started.status, 202, started.bodyText);
        const run = await finished(server, `${runs}/${started.json<{ run: { runId: string } }>().run.runId}`);
        assert.equal(run.status, 'finished');
        assert.ok(run.model.given?.includes('knowledge_graph'));
      }
      // the same task, word for word the same expertise on Claude and on the local model
      const expertiseFor = (m: ScriptedModel, taskWords: string) =>
        m.asked.map(recordsOf).find((r) => r['task']?.['text']?.includes(taskWords) && r['expertise'] !== undefined)?.['expertise']?.[
          'text'
        ];
      assert.ok(expertiseFor(claude, 'Order 2001') !== undefined);
      assert.equal(expertiseFor(local, 'Order 2001'), expertiseFor(claude, 'Order 2001'));
      assert.match(expertiseFor(local, 'Order 2001') ?? '', /refused unless the item is faulty/);

      const two = await portability(deskId);
      assert.equal(two.tests.compared, 2);
      assert.deepEqual(
        two.tests.pairs.map((p) => [p.a, p.b, p.common, p.gap, p.within, p.differing]),
        [['anthropic/m', 'ollama/m', 8, 0, true, []]],
      );
      assert.equal(two.tests.within, true);
      assert.equal(two.models.find((m) => m.provider === 'anthropic')!.tests?.withXo, 100);

      // a third model, given the same expertise, does worse: past the limit, with the tasks it disagrees on
      await use('openai', null);
      const third = await server.request('POST', runs, { model: { provider: 'openai', model: 'm' } });
      assert.equal(third.status, 202, third.bodyText);
      await finished(server, `${runs}/${third.json<{ run: { runId: string } }>().run.runId}`);
      const three = await portability(deskId);
      assert.deepEqual(
        three.models.map((m) => [m.provider, m.selected ?? null, m.reachable]),
        [
          ['openai', 'primary', true],
          ['ollama', null, false],
          ['anthropic', null, false],
        ],
        'models measured here stay in the comparison after the workspace moves off them',
      );
      const vsGpt = three.tests.pairs.find((p) => p.a === 'openai/m' && p.b === 'anthropic/m')!;
      assert.equal(vsGpt.gap, 37.5);
      assert.equal(vsGpt.within, false);
      assert.deepEqual(vsGpt.differing, ['L1', 'L2', 'L3']);
      assert.equal(three.tests.largestGap, 37.5);
      assert.equal(three.tests.within, false);

      // ---- 3. never used where it does not fit: an XO made for Claude only is refused on the local model
      // (in a workspace of its own: the registry holds a package by its parts, and these parts are already published above)
      const ws2 = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base2 = `/workspaces/${ws2}`;
      const only = await server.request('POST', `${base2}/registry/packages`, await returnsDesk(['claude']));
      assert.equal(only.status, 201, only.bodyText);
      const onlyId = encodeURIComponent(only.json<{ id: string }>().id);
      await server.request('PUT', `${base2}/settings`, {
        model: { primary: { provider: 'ollama', model: 'm' }, fallback: { provider: 'anthropic', model: 'm' } },
      });
      const fits = (await server.request('GET', `${base2}/library/packages/${onlyId}/portability`)).json<Report>();
      const onOllama = fits.models.find((m) => m.provider === 'ollama')!;
      assert.match(
        onOllama.refused ?? '',
        /returns_desk 1\.0\.0 cannot be used with ollama\/m: it requires its knowledge, which it does not give generic models/,
      );
      assert.equal(onOllama.servedAs, null);
      assert.ok(!onOllama.given.includes('knowledge_graph'));
      assert.equal(fits.models.find((m) => m.provider === 'anthropic')!.refused, undefined);
      const askedBefore = local.asked.length;
      const refusedRun = await server.request('POST', `${base2}/library/packages/${onlyId}/suite-runs`, {
        model: { provider: 'ollama', model: 'm' },
      });
      assert.equal(refusedRun.status, 412, refusedRun.bodyText);
      assert.match(refusedRun.bodyText, /cannot be used with ollama\/m/);
      assert.equal(local.asked.length, askedBefore, 'the local model was not asked to stand in for the XO');

      // its judgment is not asked of a model it is not made for, and the bare model never answers in its name
      const claims =
        'Claim Ref,Claimant,Email,Damage Description\nC-1,Asha Rao,asha@mail.example,roof tiles blown off; wind 55 knots\nC-2,Ben Ortiz,ben@mail.example,kitchen flooded by river\n';
      const judged = async (b: string, families: readonly ('claude' | 'generic')[]) => {
        assert.equal((await server.request('POST', `${b}/sources?filename=claims.csv`, Buffer.from(claims))).status, 201);
        const p = await server.request('POST', `${b}/registry/packages`, await claimsReviewPackage({ families }));
        assert.equal(p.status, 201, p.bodyText);
        assert.equal((await server.request('POST', `${b}/library/installs`, { packageId: p.json<{ id: string }>().id })).status, 201);
        const m = await server.request('POST', `${b}/workflow-designs`, {
          goal: 'For each claim, judge whether the damage described is covered',
        });
        assert.equal(m.status, 201, m.bodyText);
        const dd = m.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
        const a = await server.request('POST', `${b}/workflow-designs/${dd.designId}/approve`, {
          digest: dd.digest,
          acknowledgeWarnings: true,
        });
        assert.equal(a.status, 201, a.bodyText);
        const wfId = a.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        return async () => {
          const run = (await server.request('POST', `${b}/constructed-workflows/${wfId}/runs`, {})).json<{ run: { runId: string } }>().run;
          const wsId = b.split('/')[2]!;
          const cdir = join(dir, wsId, 'engine', 'constructed', wfId, 'capabilities');
          const file = (await readdir(cdir)).find((f) => f.startsWith(run.runId) && f.endsWith('.json'))!;
          return (JSON.parse(await readFile(join(cdir, file), 'utf8')) as { added: Record<string, Record<string, string>> }).added;
        };
      };
      const ws3 = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base3 = `/workspaces/${ws3}`;
      await server.request('PUT', `${base3}/settings`, { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } });
      const runClaudeOnly = await judged(base3, ['claude']);
      const localJudgments = () =>
        local.asked.filter((r) => String(r.messages[0]?.content ?? '').includes('professional expert package')).length;
      const before3 = localJudgments();
      const refusedCols = await runClaudeOnly();
      assert.equal(refusedCols['0']!['Damage covered'], '');
      assert.match(
        refusedCols['0']!['Judged by'] ?? '',
        /^not judged: claims_review 2\.0\.0 cannot be used with ollama\/m: it requires its knowledge/,
      );
      assert.equal(localJudgments(), before3, 'the local model was never asked for the XO’s judgment');

      // ---- 4. the main model fails: the next is asked with the expertise made for it, and the answer names it
      const ws4 = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base4 = `/workspaces/${ws4}`;
      await server.request('PUT', `${base4}/settings`, {
        model: { primary: { provider: 'anthropic', model: 'm' }, fallback: { provider: 'ollama', model: 'm' } },
      });
      const runBoth = await judged(base4, ['claude', 'generic']);
      claude.down = true;
      try {
        const cols = await runBoth();
        assert.equal(cols['0']!['Damage covered'], 'yes');
        assert.match(cols['0']!['Judged by'] ?? '', /^claims_review 2\.0\.0; ollama\/m; used knowledge_graph/);
        assert.equal(cols['0']!['Damage covered answer'], 'judged on ollama');
      } finally {
        claude.down = false;
      }
    } finally {
      await server.stop();
    }
  });
});
