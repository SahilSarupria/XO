/**
 * G5 — before approval each design says what one run will cost and save (rows, emails, calls to other systems, the model's
 * calls, tokens and money, people's minutes saved and spent reviewing), and per month when it runs on a schedule; after a run the
 * estimate is set against what was measured, within 30%.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScriptableTestProvider, type ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';
import { estimatePlan } from '../src/goals/estimate.js';

/** Answers judgments, and reports tokens as a real model would: about four characters a token. */
class Sorter extends ScriptableTestProvider {
  override async complete(request: ProviderRequest) {
    this.callLog.push(request);
    const prompt = request.messages.map((m) => m.content).join('\n');
    let text = '{}';
    if (prompt.includes('You do one task for each item')) {
      const answers = [...prompt.matchAll(/Record "item_(\d+)"[^\n]*:\n(\{[^\n]*\})/g)].map((m) => {
        const d = ((JSON.parse(m[2]!) as { documents?: string }).documents ?? '').toLowerCase();
        return { key: Number(m[1]), column: 'Category', value: d.includes('price') ? 'sales' : d.includes('broken') ? 'support' : 'spam' };
      });
      text = JSON.stringify({ answers });
    }
    return {
      text,
      usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(text.length / 4) },
      modelUsed: 'l',
      finishReason: 'stop' as const,
    };
  }
}

type Estimate = {
  perRun: {
    rows: number;
    emails: number;
    externalCalls: { reads: number; changes: number; destinationRows: number };
    model: { calls: number; inputTokens: number; outputTokens: number; spend?: { amount: number; currency: string; model: string } };
    personMinutes: { saved: number; reviewing: number };
  };
  runsPerMonth?: number;
  perMonth?: { modelSpend?: number; personMinutesSaved: number };
  assumptions: string[];
};

test('G5: a design with model judgments estimates its tokens and money, and a run lands within 30%', async () => {
  const model = new Sorter('ollama', []);
  await withTempDir('xo-g5-', async (dir) => {
    const prices = join(dir, 'prices.json');
    await writeFile(prices, JSON.stringify({ currency: 'USD', prices: { 'ollama/l': { inputPerMillion: 3, outputPerMillion: 15 } } }));
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      chatProviderFactory: (id) => (id === 'ollama' ? model : undefined),
      env: { XO_MODEL_PRICES_FILE: prices },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const texts = [
        'Hello, what is the price of 50 sourdough loaves a week for our three cafes in the city centre?',
        'Our order arrived broken this morning; two trays of croissants were crushed in the van.',
        'You win money, click here now to claim the prize that is waiting for you today.',
        'Could you send me the price list for wedding cakes and the delivery charges to the suburbs?',
        'The bread we got on Tuesday was stale and the box was broken when it came.',
        'Congratulations, you have been selected for a free cruise, reply with your bank details.',
      ];
      for (const [k, t] of texts.entries())
        assert.equal(
          (await server.request('POST', `${base}/sources?filename=enquiry_${k + 1}.txt`, Buffer.from(`Customer enquiry. ${t}`))).status,
          201,
        );
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Every Monday at 9am, sort each incoming enquiry into sales, support or spam and tell me the result',
        timezone: 'UTC',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; digest: string; trace: { estimate?: Estimate } }[] }>().designs[0]!;
      const e = d.trace.estimate!;
      assert.ok(e !== undefined, 'each design carries its estimate');
      assert.equal(e.perRun.rows, 6);
      assert.equal(e.perRun.model.calls, 1, 'six rows, eight to a call');
      assert.ok(e.perRun.model.inputTokens > 200 && e.perRun.model.outputTokens > 50, JSON.stringify(e.perRun.model));
      assert.equal(e.perRun.model.spend?.currency, 'USD');
      assert.equal(e.perRun.model.spend?.model, 'ollama/l');
      assert.ok(e.perRun.model.spend!.amount > 0);
      assert.equal(e.runsPerMonth, 4.3, 'every week');
      assert.ok(e.perMonth!.modelSpend! >= 0 && e.perMonth!.personMinutesSaved > 0);
      assert.ok(e.perRun.personMinutes.saved >= 6, 'a minute a classification at least');
      assert.ok(e.assumptions.some((a) => /by hand/.test(a)));

      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const W = `${base}/constructed-workflows/${ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{
        run: { runId: string; state: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };
      }>().run;
      if (run.waitingFor[0] !== undefined) {
        const a = run.waitingFor[0];
        await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
      }
      const o = (await server.request('GET', `${W}/runs/${run.runId}`)).json<{
        run: {
          outcome?: {
            estimate?: {
              estimated: Record<string, number>;
              measured: Record<string, number>;
              divergence: number;
              within30Percent: boolean;
            };
          };
        };
      }>().run.outcome!;
      const cmp = o.estimate!;
      assert.equal(cmp.measured['modelCalls'], 1, JSON.stringify(cmp));
      assert.ok(
        cmp.within30Percent,
        `estimate ${JSON.stringify(cmp.estimated)} vs measured ${JSON.stringify(cmp.measured)}: ${cmp.divergence}`,
      );
    } finally {
      await server.stop();
    }
  });
});

test('G5: emails, changes and the minutes they save, without a model', () => {
  const batch = {
    read: 40,
    headers: ['Name', 'Email'],
    items: Array.from({ length: 40 }, (_, k) => ({ values: { Name: `N${k}`, Email: `n${k}@x.example` }, files: [] })),
    counts: [{ step: 'records', rows: 40 }],
    lookupMissed: 0,
    messages: Array.from({ length: 38 }, () => ({
      records: [0],
      label: 'x',
      to: ['a@x.example'],
      subject: 's',
      body: 'b',
      attachments: [],
    })),
    notDrafted: [],
    sharedAddresses: 0,
    calls: [],
    filings: [],
    documentsSeen: [],
  } as never;
  const plan = {
    version: 'xo.goal-plan.v2',
    name: 'p',
    stages: [{ op: 'records', label: 'members.csv', layout: [] }],
    message: { to: 'Email', subject: 's', body: 'b', attach: false, send: true },
  } as never;
  const uses = [{ kind: 'effect', id: 'u1' }] as never;
  const e = estimatePlan({ plan, batch, uses });
  assert.equal(e.perRun.emails, 38);
  assert.equal(e.perRun.externalCalls.changes, 40);
  assert.equal(e.perRun.model.calls, 0);
  assert.equal(e.perRun.personMinutes.saved, 38 * 3 + 40 * 2);
  assert.equal(e.perRun.personMinutes.reviewing, Math.round((1 + 78 / 6) * 10) / 10);
  assert.equal(e.runsPerMonth, undefined);
});
