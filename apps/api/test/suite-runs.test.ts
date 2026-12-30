/**
 * X3 — before installing an XO, its own test suite runs on the workspace's model, with the XO and without it, and the Library shows
 * both scores; a rerun on the same model reproduces them answer by answer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { TestServer, withTempDir } from './test-helpers.js';
import { claimsReviewPackage } from './xo-fixtures.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const SEEN = 'Customer says the blender arrived with a cracked jug and wants their money back.';

async function returnsDeskPackage(): Promise<Buffer> {
  const knowledge = {
    nodes: [
      { id: 'K-window', label: 'Return window', text: 'A return within 30 days of delivery is refunded in full.' },
      { id: 'K-late', label: 'Late returns', text: 'A return more than 30 days after delivery is refused unless the item is faulty.' },
      {
        id: 'K-damage',
        label: 'Damaged on arrival',
        text: 'An item that arrived damaged is replaced, or refunded when the buyer asks for money back.',
      },
    ],
    edges: [],
  };
  const traces = [{ id: 'T1', task_type: 'damage', input: SEEN, reasoning: 'damaged and money back asked: refund', output: 'refund' }];
  const suite = {
    suite: 'returns-desk-v1',
    methodology: 'Cases the desk lead wrote with the answer the desk gives.',
    items: [
      {
        id: 'R1',
        category: 'window',
        input: 'Order 1001: unopened headphones returned 5 days after delivery, paid 80.',
        expected: { decision: 'refund', amount: 80 },
      },
      {
        id: 'R2',
        category: 'window',
        input: 'Order 1002: a jacket returned 12 days after delivery, paid 120.',
        expected: { decision: 'refund', amount: 120 },
      },
      {
        id: 'L1',
        category: 'late',
        input: 'Order 2001: a lamp returned 45 days after delivery, works fine, paid 60.',
        expected: { decision: 'refuse', amount: null },
      },
      {
        id: 'L2',
        category: 'late',
        input: 'Order 2002: a chair returned 50 days after delivery, unused, paid 150.',
        expected: { decision: 'refuse', amount: null },
      },
      {
        id: 'D1',
        category: 'damage',
        input: 'Order 3001: a vase arrived damaged; the buyer wants a new one, paid 30.',
        expected: { decision: 'replace', amount: null },
      },
      { id: 'D2', category: 'damage', input: SEEN, expected: { decision: 'refund', amount: null } },
      {
        id: 'C1',
        category: 'payments',
        input: 'Order 4001: the buyer opened a chargeback on a 200 order.',
        expected: { decision: 'escalate', amount: null },
      },
      {
        id: 'F1',
        category: 'window',
        input: 'Order 5001: the model breaks on this one, paid 10.',
        expected: { decision: 'refund', amount: 10 },
      },
      { id: 'U1', category: 'window', input: 'No answer was written for this one.' },
    ],
  };
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'returns_desk', version: '1.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [
        {
          family: 'generic',
          minCapability: ['chat'],
          consumes: ['knowledge_graph', 'prompt_strategies', 'reasoning_traces', 'safety_rules'],
        },
      ],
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
    .addComponent({
      kind: 'reasoning_traces',
      path: 'traces/traces.jsonl',
      data: new TextEncoder().encode(traces.map((t) => JSON.stringify(t)).join('\n')),
      required: false,
    })
    .addComponent({
      kind: 'safety_rules',
      path: 'safety/rules.json',
      data: enc({
        rules: [
          {
            id: 'S-chargeback',
            applies_to: 'input',
            when: 'contains(input_text, "chargeback")',
            action: 'block',
            message: 'Chargebacks go to the payments team',
          },
        ],
      }),
      required: true,
    })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc(suite), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

/** The records of a plain request, by name. */
function recordsOf(r: ProviderRequest): Record<string, Record<string, string>> {
  const user = r.messages.find((m) => m.role === 'user')?.content ?? '';
  const out: Record<string, Record<string, string>> = {};
  for (const m of String(user).matchAll(/Record "([a-z_]+)":\n(\{.*\})/g)) out[m[1]!] = JSON.parse(m[2]!) as Record<string, string>;
  return out;
}

/** A model that knows nothing of returns alone (it always refunds), and follows the desk's knowledge when it is given. */
class DeskModel implements ModelProvider {
  readonly id = 'ollama' as const;
  readonly asked: ProviderRequest[] = [];
  hold: Promise<void> | undefined;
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
    if (this.hold !== undefined) await this.hold;
    const system = String(request.messages.find((m) => m.role === 'system')?.content ?? '');
    const reply = (text: string) =>
      ({ text, usage: { inputTokens: 3, outputTokens: 2 }, modelUsed: 'm', finishReason: 'stop' }) as ProviderResponse;
    if (!system.includes('You answer one task from a test suite')) return reply('{}');
    this.asked.push(request);
    const rec = recordsOf(request);
    const task = rec['task']?.['text'] ?? '';
    if (task.includes('breaks on this')) throw new Error('connection reset');
    const paid = Number(/paid (\d+)/.exec(task)?.[1] ?? NaN);
    const amount = Number.isNaN(paid) ? null : paid;
    if (rec['expertise'] === undefined) return reply(JSON.stringify({ answer: { decision: 'refund', amount } }));
    const days = Number(/(\d+) days after delivery/.exec(task)?.[1] ?? 0);
    const answer =
      /damaged|cracked/.test(task) && /money back/.test(task)
        ? { decision: 'refund', amount }
        : /damaged|cracked/.test(task)
          ? { decision: 'replace', amount: null }
          : days > 30
            ? { decision: 'refuse', amount: null }
            : { decision: 'refund', amount };
    return reply('```json\n' + JSON.stringify({ answer }) + '\n```');
  }
}

type Summary = {
  runId: string;
  status: string;
  model: string;
  complete: boolean;
  scored: number;
  withXo: number | null;
  alone: number | null;
  reproduced: { sameAnswers: number; of: number; sameScores: boolean } | null;
  progress: { done: number; of: number };
};
type Arm = { asked: string; correct?: boolean; withheld?: string; error?: string; unreadable?: true; answer?: unknown; model?: string };
type Run = Summary & {
  status: string;
  suite: { name: string; tasks: number; asked: number; unusable: number; taskIds: string[] };
  model: { provider: string; model: string; family: string; reach: string; level?: string; given?: string[] };
  results: { id: string; category: string; alone: Arm; withXo: Arm; seen?: true }[];
  scores: {
    scored: number;
    alone: { correct: number; percent: number; fields: { right: number; of: number } };
    withXo: { correct: number; percent: number; fields: { right: number; of: number } };
    byCategory: Record<string, { scored: number; alone: number; withXo: number }>;
    notScored: { id: string; why: string }[];
  };
  answeredBy: string[];
  reproduced?: { against: string; sameQuestions: boolean; sameAnswers: number; of: number; differing: unknown[]; sameScores: boolean };
};

test('an XO’s test suite runs on the workspace’s model with it and without it; the Library shows both scores; a rerun reproduces them', async () => {
  await withTempDir('xo-suite-runs-', async (dir) => {
    const model = new DeskModel();
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? model : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const pkg = await server.request('POST', `${base}/registry/packages`, await returnsDeskPackage());
      assert.equal(pkg.status, 201, pkg.bodyText);
      const id = pkg.json<{ id: string }>().id;
      const runs = `${base}/library/packages/${encodeURIComponent(id)}/suite-runs`;

      // nothing measured yet, and no model chosen: the run says what to change
      const detail0 = (await server.request('GET', `${base}/library/packages/${encodeURIComponent(id)}`)).json<{ onYourModel: unknown }>();
      assert.equal(detail0.onYourModel, null);
      const noModel = await server.request('POST', runs, {});
      assert.equal(noModel.status, 412, noModel.bodyText);
      assert.match(noModel.bodyText, /choose one in Settings/);
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } });
      const wrong = await server.request('POST', runs, { model: { provider: 'ollama', model: 'other' } });
      assert.equal(wrong.status, 412, wrong.bodyText);

      // a run goes on in the background, and only one at a time
      let release!: () => void;
      model.hold = new Promise((r) => (release = r));
      const started = await server.request('POST', runs, {});
      assert.equal(started.status, 202, started.bodyText);
      const first = started.json<{ run: Summary; note: string }>();
      assert.equal(first.run.status, 'running');
      assert.deepEqual(first.run.progress, { done: 0, of: 8 });
      assert.match(first.note, /asking 8 tasks twice .* on ollama\/m/);
      const again = await server.request('POST', runs, {});
      assert.equal(again.status, 409, again.bodyText);
      const going = (await server.request('GET', `${base}/library/packages/${encodeURIComponent(id)}`)).json<{ suiteRunning: Summary }>();
      assert.equal(going.suiteRunning.runId, first.run.runId);
      model.hold = undefined;
      release();
      const run = await finished(server, `${runs}/${first.run.runId}`);

      assert.equal(run.status, 'finished');
      assert.deepEqual(run.suite.taskIds, ['R1', 'R2', 'L1', 'L2', 'D1', 'D2', 'C1', 'F1']);
      assert.equal(run.suite.unusable, 1);
      assert.deepEqual(run.model, {
        provider: 'ollama',
        model: 'm',
        family: 'generic',
        reach: 'plain',
        level: run.model.level,
        given: run.model.given,
      });
      // L7: what the XO gave this model is kept with its scores
      assert.ok(run.model.given?.includes('knowledge_graph'), JSON.stringify(run.model));
      assert.deepEqual(run.answeredBy, ['ollama/m']);
      // alone it refunds everything: right on the two returns in the window. With the desk's knowledge it is right on all but the
      // chargeback, which the XO's own safety rule holds back. The task the XO's worked example already holds, and the one the model
      // failed on, count for neither.
      assert.equal(run.scores.scored, 6);
      assert.deepEqual([run.scores.alone.correct, run.scores.alone.percent], [2, 33.3]);
      assert.deepEqual([run.scores.withXo.correct, run.scores.withXo.percent], [5, 83.3]);
      assert.deepEqual(run.scores.withXo.fields, { right: 10, of: 10 });
      assert.deepEqual(run.scores.byCategory['late'], { scored: 2, alone: 0, withXo: 2 });
      const byId = new Map(run.results.map((r) => [r.id, r]));
      assert.equal(byId.get('D2')!.seen, true);
      assert.match(byId.get('C1')!.withXo.withheld ?? '', /Chargebacks go to the payments team/);
      assert.equal(byId.get('C1')!.withXo.correct, false);
      assert.equal(byId.get('F1')!.alone.error, 'the model did not answer (ollama): Error');
      assert.deepEqual(
        run.scores.notScored.map((n) => n.id),
        ['D2', 'F1'],
      );
      assert.match(run.scores.notScored[0]!.why, /own words are in what the XO gave the model/);
      assert.match(run.scores.notScored[1]!.why, /model call failed/);
      assert.deepEqual(byId.get('L1')!.withXo.answer, { decision: 'refuse', amount: null });

      // the only difference between the two requests is the XO; the answer's shape is the same for both and names the set
      const shapes = new Set(model.asked.map((r) => JSON.stringify(recordsOf(r)['answer_shape'])));
      assert.equal(shapes.size, 1);
      assert.match([...shapes][0]!, /one of \\"refund\\", \\"refuse\\", \\"replace\\", \\"escalate\\"/);
      const alone = model.asked.filter((r) => recordsOf(r)['expertise'] === undefined);
      const withXo = model.asked.filter((r) => recordsOf(r)['expertise'] !== undefined);
      assert.equal(alone.length, 8);
      assert.equal(withXo.length, 7, 'the chargeback never reached the model with the XO');
      assert.ok(withXo.every((r) => recordsOf(r)['expertise']!['text']!.includes('careful returns desk')));
      assert.ok(model.asked.every((r) => r.temperature === 0));

      // the Library shows it next to the XO, before install
      const detail = (await server.request('GET', `${base}/library/packages/${encodeURIComponent(id)}`)).json<{
        onYourModel: Summary;
        installed: boolean;
      }>();
      assert.equal(detail.installed, false);
      assert.equal(detail.onYourModel.runId, run.runId);
      assert.deepEqual([detail.onYourModel.withXo, detail.onYourModel.alone, detail.onYourModel.scored], [83.3, 33.3, 6]);
      assert.equal(detail.onYourModel.complete, true);
      assert.equal(detail.onYourModel.model, 'ollama/m');
      const listed = (await server.request('GET', `${base}/library`)).json<{ items: { id: string; onYourModel: Summary }[] }>();
      assert.equal(listed.items.find((i) => i.id === id)!.onYourModel.withXo, 83.3);

      // a rerun asks the model again and says it got the same answers to the same questions
      const asked = model.asked.length;
      const secondStart = await server.request('POST', runs, {});
      assert.equal(secondStart.status, 202, secondStart.bodyText);
      const second = secondStart.json<{ run: Summary }>().run;
      const rerun = await finished(server, `${runs}/${second.runId}`);
      assert.equal(model.asked.length - asked, 15, 'nothing was cached');
      const r = rerun.reproduced!;
      assert.deepEqual(
        [r.against, r.sameQuestions, r.sameAnswers, r.of, r.differing.length, r.sameScores],
        [run.runId, true, 13, 13, 0, true],
      );
      const list = (await server.request('GET', runs)).json<{ runs: Summary[] }>().runs;
      assert.deepEqual(
        list.map((r) => r.runId),
        [rerun.runId, run.runId],
      );
      assert.deepEqual(list[0]!.reproduced, { sameAnswers: 13, of: 13, sameScores: true });

      // the audit log says a run started, with counts only
      const audit = await server.request('GET', `${base}/audit/events`);
      const events = audit.json<{ events: { event: string; detail?: Record<string, unknown> }[] }>().events;
      const runStarts = events.filter((e) => e.event === 'xo.suite_run_started');
      assert.equal(runStarts.length, 2, audit.bodyText);
      assert.deepEqual(Object.keys(runStarts[0]!.detail ?? {}).sort(), ['provider', 'runId', 'tasks']);
      assert.doesNotMatch(audit.bodyText, /headphones/);

      assert.equal((await server.request('GET', `${runs}/sr_000000000000000000000000`)).status, 404);
    } finally {
      await server.stop();
    }
  });
});

test('an XO whose suite has nothing to run says so without asking the model; an unknown package is not found', async () => {
  await withTempDir('xo-suite-runs-empty-', async (dir) => {
    const model = new DeskModel();
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? model : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } });
      const pkg = await server.request('POST', `${base}/registry/packages`, await claimsReviewPackage());
      const id = pkg.json<{ id: string }>().id;
      const r = await server.request('POST', `${base}/library/packages/${encodeURIComponent(id)}/suite-runs`, {});
      assert.equal(r.status, 412, r.bodyText);
      assert.match(r.bodyText, /test suite has no task with an expected answer/);
      assert.equal(model.asked.length, 0);
      const unknown = await server.request('POST', `${base}/library/packages/nope/suite-runs`, {});
      assert.equal(unknown.status, 404, unknown.bodyText);
    } finally {
      await server.stop();
    }
  });
});

async function finished(server: TestServer, path: string): Promise<Run> {
  for (let i = 0; i < 500; i++) {
    const run = (await server.request('GET', path)).json<{ run: Run }>().run;
    if (run.status !== 'running') return run;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the run did not finish');
}
