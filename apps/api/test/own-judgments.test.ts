/**
 * ADR 0100 end to end, in a domain no pack describes (a housing office sorting tenants' requests):
 *
 *   - what a model answered and a person approved is never asked of a model again; the next run asks only about what is new;
 *   - a person's correction is used from the next run on, and is where the exam starts;
 *   - a rule found in the approved answers is proposed, decides once a person approves it, and stops at the first wrong answer;
 *   - another provider's model, not yet chosen, sits the business's own exam; with the rule on, one that has not passed is refused;
 *   - the report says what each workflow would do if the provider went away, and with every model gone the run still finishes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { resolveResidency, ScriptableTestProvider, type ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const reply = (text: string) => ({ text, usage: { inputTokens: 10, outputTokens: 5 }, modelUsed: 'm', finishReason: 'stop' as const });
const rowsAsked = (r: ProviderRequest) =>
  [
    ...r.messages
      .map((m) => m.content)
      .join('\n')
      .matchAll(/Record "item_(\d+)"[^\n]*:\n(\{[^\n]*\})/g),
  ].map((m) => ({
    key: Number(m[1]),
    values: (JSON.parse(m[2]!) as { values: string }).values,
  }));

/** Sorts by the request's type, except that it takes every "Key" for a repair (a person will correct that). */
class Sorter extends ScriptableTestProvider {
  asked = 0;
  down = false;
  constructor(
    id: string,
    private readonly careless = false,
  ) {
    super(id as never, []);
  }
  override async complete(request: ProviderRequest) {
    if (this.down) throw new Error('unavailable');
    const text = request.messages.map((m) => m.content).join('\n');
    if (!text.includes('You do one task for each item')) return reply('{}');
    const rows = rowsAsked(request);
    this.asked += rows.length;
    return reply(
      JSON.stringify({
        answers: rows.map((r, n) => {
          const right = /Type: Leak/.test(r.values)
            ? 'repairs'
            : /Type: Rent/.test(r.values)
              ? 'billing'
              : /Type: Key/.test(r.values)
                ? 'repairs'
                : 'other';
          return { key: r.key, column: 'Category', value: this.careless && n % 3 === 0 ? 'other' : right };
        }),
      }),
    );
  }
}

type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
};
type Case = {
  id: string;
  row: number;
  fields: Record<string, string>;
  answer: Record<string, string>;
  state: string;
  by: { who: string; how?: string };
};

const TYPES = ['Leak', 'Rent', 'Pest', 'Leak', 'Rent', 'Noise'];
const csv = (n: number, from = 0) =>
  [
    'Request No,Type,Block',
    ...Array.from({ length: n }, (_, i) => `R-${from + i + 1},${TYPES[(from + i) % 6]},Block ${(from + i) % 5}`),
  ].join('\n');

test('approved judgments decide the next run without a model; corrections, learned rules, the exam and a run with no model at all', async () => {
  const got: unknown[] = [];
  const hook = createServer((req: IncomingMessage, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      got.push(JSON.parse(b));
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', () => r()));
  const port = (hook.address() as AddressInfo).port;
  const main = new Sorter('ollama');
  const good = new Sorter('openai');
  const careless = new Sorter('gemini', true);
  try {
    await withTempDir('xo-own-judgments-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/oauth/callback',
        },
        chatProviderFactory: (id) => (id === 'ollama' ? main : id === 'openai' ? good : id === 'gemini' ? careless : undefined),
        residency: resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'openai,gemini' }),
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        const ok = async <T>(method: string, path: string, b?: unknown, status = 200): Promise<T> => {
          const r = await server.request(method as 'GET', `${base}${path}`, b as never);
          assert.equal(r.status, status, `${method} ${path}: ${r.bodyText}`);
          return r.json<T>();
        };
        const upload = (text: string, name = 'requests.csv') =>
          server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(text));
        assert.equal((await upload(csv(30))).status, 201);
        await ok('PUT', '/settings', { model: { primary: { provider: 'ollama', model: 'one' }, fallback: null } });
        await ok('POST', '/destinations', { name: 'Help Desk', kind: 'webhook', url: `http://127.0.0.1:${port}/hook` }, 201);

        // nothing to examine a model on yet
        const none = await server.request('POST', `${base}/model-exams`, { models: [{ provider: 'openai', model: 'two' }] });
        assert.equal(none.status, 412, none.bodyText);

        const made = await ok<{ designs: { designId: string; digest: string; trace: { plan: { stages: { op: string }[] } } }[] }>(
          'POST',
          '/workflow-designs',
          { goal: 'Sort each request into repairs, billing or other, and post each one to the Help Desk' },
          201,
        );
        const d = made.designs[0]!;
        assert.deepEqual(
          d.trace.plan.stages.map((s) => s.op),
          ['records', 'judge'],
        );
        const wf = (
          await ok<{ workflow: { workflowId: string } }>(
            'POST',
            `/workflow-designs/${d.designId}/approve`,
            { digest: d.digest, acknowledgeWarnings: true },
            201,
          )
        ).workflow.workflowId;
        const start = async () => (await ok<{ run: Run }>('POST', `/constructed-workflows/${wf}/runs`, {}, 201)).run;
        const approve = async (r: Run) => {
          const a = r.waitingFor[0]!;
          return (
            await ok<{ run: Run }>('POST', `/constructed-workflows/${wf}/runs/${a.runId}/approvals/${a.approvalId}`, {
              action: 'approve',
              digest: a.digest,
            })
          ).run;
        };
        const cases = async (id: string) => (await ok<{ cases: Case[] }>('GET', `/judgments/runs/${id}`)).cases;
        main.asked = 0;

        // 1. the first run asks about every row; until a person approves it, nothing is learned
        const run1 = await start();
        assert.equal(run1.state, 'waiting', JSON.stringify(run1));
        assert.equal(main.asked, 30);
        assert.ok((await cases(run1.runId)).every((c) => c.state === 'open' && c.by.who === 'model'));
        type Overview = {
          months: { judgments: number; byModel: number; byYou: number; modelShare: number }[];
          steps: { step: string; remembered: number; corrected: number; inExam: number }[];
          rules: { id: string; state: string; inWords: string }[];
          proposed: { id: string; inWords: string; covers: number }[];
        };
        assert.equal((await ok<Overview>('GET', '/judgments')).steps[0]!.remembered, 0);
        await approve(run1);

        // 2. the same questions are the business's own now: the second run asks no model at all
        main.asked = 0;
        const run2 = await start();
        assert.equal(main.asked, 0, 'no row was sent to a model again');
        const again = await cases(run2.runId);
        assert.equal(again.length, 30);
        assert.ok(again.every((c) => c.by.who === 'you' && c.answer['Category'] !== undefined));
        const o2 = await ok<Overview>('GET', '/judgments');
        assert.equal(o2.steps[0]!.remembered, 30);
        assert.deepEqual([o2.months.at(-1)!.judgments, o2.months.at(-1)!.byModel, o2.months.at(-1)!.byYou], [60, 30, 30]);

        // 3. a rule is found in the approved answers, and proposed in plain words; it decides nothing until a person approves it
        const leak = o2.proposed.find((r) => /When Type is “leak”, Category is “repairs”/.test(r.inWords));
        assert.ok(leak !== undefined, JSON.stringify(o2.proposed));
        await ok('POST', `/judgments/rules/${leak.id}`, { action: 'approve' });
        assert.ok(!(await ok<Overview>('GET', '/judgments')).proposed.some((r) => r.id === leak.id), 'not proposed twice');

        // 4. a longer list: only the new rows no rule covers reach the model
        assert.equal((await upload(`${csv(18, 30)}\nR-49,Key,Block 1`, 'requests_2.csv')).status, 201);
        main.asked = 0;
        const run3 = await start();
        const c3 = await cases(run3.runId);
        assert.equal(c3.length, 49, JSON.stringify(c3.length));
        assert.equal(main.asked, 13, '19 new rows, 6 of them leaks the rule decided');
        assert.equal(c3.filter((c) => c.by.how?.startsWith('When Type is “leak”')).length, 6);

        // 5. a person corrects one answer, and it stands from the next run on
        const key = c3.find((c) => c.fields['Type'] === 'Key')!;
        assert.equal(key.answer['Category'], 'repairs');
        const wrong = await server.request('POST', `${base}/judgments/runs/${run3.runId}/cases/${key.id}`, {
          answers: { Category: 'plumbing' },
        });
        assert.equal(wrong.status, 400, 'only one of the labels is an answer');
        await ok('POST', `/judgments/runs/${run3.runId}/cases/${key.id}`, { answers: { Category: 'other' } });
        await approve(run3);
        main.asked = 0;
        const run4 = await start();
        assert.equal(main.asked, 0);
        assert.equal((await cases(run4.runId)).find((c) => c.fields['Type'] === 'Key')!.answer['Category'], 'other');

        // 6. another provider's model, not chosen in Settings, sits the exam made of all this
        type Paper = {
          provider: string;
          status: string;
          score?: { verdict: string; right: number; asked: number; onCorrected: { right: number; of: number } };
          problem?: string;
        };
        const sit = async (models: unknown[]) => {
          const { run } = await ok<{ run: { examRunId: string } }>('POST', '/model-exams', { models }, 202);
          for (let i = 0; i < 200; i++) {
            const r = (await ok<{ run: { status: string; papers: Paper[] } }>('GET', `/model-exams/${run.examRunId}`)).run;
            if (r.status === 'finished') return r;
            await new Promise((x) => setTimeout(x, 25));
          }
          throw new Error('the exam did not finish');
        };
        const exam = await sit([
          { provider: 'openai', model: 'two' },
          { provider: 'gemini', model: 'three' },
        ]);
        const [two, three] = exam.papers;
        assert.equal(two!.score!.asked, 49, JSON.stringify(two));
        assert.equal(two!.score!.verdict, 'passed', JSON.stringify(two!.score));
        assert.deepEqual(two!.score!.onCorrected, { right: 0, of: 1 }, 'it makes the mistake a person corrected');
        assert.equal(three!.score!.verdict, 'failed');

        // 7. the rule: a model that has not passed is not given the work; one that has, is
        await ok('PUT', '/model-exams/policy', { required: true });
        const refused = await server.request('PUT', `${base}/settings`, {
          model: { primary: { provider: 'gemini', model: 'three' }, fallback: null },
        });
        assert.equal(refused.status, 412, refused.bodyText);
        assert.match(refused.bodyText, /has not passed this workspace's own exam \(\d+ of 49 right/);
        await ok('PUT', '/settings', {
          model: { primary: { provider: 'ollama', model: 'one' }, fallback: { provider: 'openai', model: 'two' } },
        });

        // 8. what happens if the provider goes away
        type Report = {
          headline: string;
          keepsRunning: number;
          of: number;
          workflows: { standing: string; say: string }[];
          standIns: { model: string }[];
        };
        const safe = await ok<Report>('GET', '/model-independence');
        assert.equal(safe.workflows[0]!.standing, 'decided_by_you', JSON.stringify(safe));
        assert.equal(safe.headline, 'If ollama stopped tomorrow, your workflow keeps running.');
        assert.deepEqual(safe.standIns, [{ provider: 'openai', model: 'two' }]);
        main.down = true;
        good.down = true;
        const run5 = await start();
        assert.ok(
          (await cases(run5.runId)).every((c) => c.answer['Category'] !== undefined),
          'every row is decided with every model gone',
        );

        // 9. a rule's wrong answer, once corrected, stops the rule at once
        const ruled = c3.find((c) => c.by.how?.startsWith('When Type is “leak”'))!;
        const stop = await ok<{ stoppedRule: string | null }>('POST', `/judgments/runs/${run3.runId}/cases/${ruled.id}`, {
          answers: { Category: 'other' },
        });
        assert.equal(stop.stoppedRule, leak.id);
        assert.equal((await ok<Overview>('GET', '/judgments')).rules.find((r) => r.id === leak.id)!.state, 'stopped');

        // the audit log says what happened, never a value
        const log = (await server.request('GET', `${base}/audit/events?limit=200`)).bodyText;
        assert.match(log, /judgment\.settled/);
        assert.match(log, /model_exam\.started/);
      } finally {
        await server.stop();
      }
    });
  } finally {
    hook.close();
  }
});
