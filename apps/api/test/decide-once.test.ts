/**
 * ADR 0084 — decide once, end to end through the real API, on synthetic files: every document placed is a decision in the ledger,
 * a person's answer compiles it into knowledge, the next document of that layout is placed by knowledge with no question, a layout
 * is replayed against the past before it is confirmed, a correction puts the knowledge up for review, and the value report adds it
 * up. The governed model is sent the mapping instruction (not the blueprint one) and what it cost is recorded.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const statement = (rows: (string | number)[][]) =>
  xlsx('Sheet1', [['POLICY_NO', 'AGENT_CODE', 'INSURED', 'PREMIUM', 'BROKERAGE_AMT', 'GST_AMT', 'TOTAL_BRKG'], ...rows]);
const APRIL = statement([
  ['ZZ/2026/00001', 'AG1', 'Person One', 1000, 84.75, 15.25, 100],
  ['ZZ/2026/00002', 'AG1', 'Person Two', 2000, 161.02, 28.98, 190],
]);
const APRIL_B = statement([['ZZ/2026/00011', 'AG4', 'Person Eleven', 500, 42.37, 7.63, 50]]);
const MAY = statement([['ZZ/2026/00021', 'AG2', 'Person Twenty', 800, 67.8, 12.2, 80]]);
const OTHER = (tag: string) =>
  xlsx('Data', [
    ['Policy Number', 'Commission', 'GST', 'Net Payable', 'Client'],
    [`HE-${tag}1`, 50, 9, 59, 'Client X'],
  ]);

type Value = {
  decisions: number;
  byTier: Record<'rule' | 'knowledge' | 'model' | 'person', number>;
  waiting: number;
  compiled: number;
  checked: { confirmed: number; corrected: number };
  model: { calls: number; inputTokens: number; outputTokens: number; costMicros: number; bytesSent: number; unpricedCalls: number };
  knowledge: { knowledge: string; uses: number; corrected: number }[];
  toReview: string[];
  comparison?: { calls: number; bytesSent: number; saved: { bytes: number; calls: number; costMicros?: number }; assumptions: string[] };
};

test('decide once: a person answers once, knowledge decides after, replay before, review after, and the value adds up', async () => {
  await withTempDir('xo-decide-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const comp = (await server.request('POST', `${base}/compositions`, { goal: 'Reconcile April brokerage' })).json<{
        composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] };
      }>().composition;
      const pick = comp.candidates.find((c) => c.blueprint.id === 'insurance_broking.brokerage_reconciliation')!;
      const extId = (
        await server.request('POST', `${base}/compositions/${comp.compositionId}/approve`, { digest: pick.digest, acceptUnscored: true })
      ).json<{ extension: { extensionId: string } }>().extension.extensionId;
      const E = `${base}/extensions/${extId}`;
      const upload = async (name: string, bytes: Uint8Array) =>
        (await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes))).json<{
          sourceId: string;
        }>().sourceId;
      const value = async () => (await server.request('GET', `${E}/value`)).json<{ value: Value }>().value;
      const run = async () => {
        const r = await server.request('POST', `${E}/run`, {});
        assert.equal(r.status, 200, r.bodyText);
      };

      // month one: two statements of one layout, and one of another; XO asks a person about each
      const a1 = await upload('ZZ_APR2026_statement.xlsx', APRIL);
      const a2 = await upload('ZZ_APR2026_statement_part2.xlsx', APRIL_B);
      const h1 = await upload('HE_Apr26.xlsx', OTHER('1'));
      await run();
      let v = await value();
      assert.deepEqual(v.byTier, { rule: 0, knowledge: 0, model: 0, person: 3 });
      assert.equal(v.waiting, 3);

      // the other layout does not belong to this work: a person sets it aside (that is a decision a person stands behind)
      assert.equal((await server.request('POST', `${E}/questions/${h1}`, { decision: 'set_aside' })).status, 200);

      // before confirming: the layout is replayed against the past, and says which waiting documents it would place
      const rp = (await server.request('GET', `${E}/questions/${a1}/replay?schemaId=insurance_broking.brokerage_lines`)).json<{
        replay: { safe: boolean; conflicts: unknown[]; alsoPlaces: string[]; applies: number };
      }>().replay;
      assert.equal(rp.safe, true);
      assert.deepEqual(rp.alsoPlaces, [a2]);

      // a person answers once; the answer is compiled into a layout, and the sibling is placed by it with no question
      const ok = await server.request('POST', `${E}/questions/${a1}`, {
        decision: 'confirm',
        schemaId: 'insurance_broking.brokerage_lines',
      });
      assert.equal(ok.status, 200, ok.bodyText);
      v = await value();
      assert.equal(v.compiled, 1);
      // XO proposed a statement for the set-aside document, so setting it aside corrects XO; taking XO's proposal confirms it
      assert.deepEqual([v.checked.confirmed, v.checked.corrected], [1, 1]);
      assert.equal(v.waiting, 0);
      assert.equal(v.byTier.knowledge, 1, 'the sibling was placed by the compiled layout');
      const claim = v.knowledge[0]!.knowledge;

      // next month: the same layout is placed by knowledge, no question, no model
      const m1 = await upload('ZZ_MAY2026_statement.xlsx', MAY);
      await run();
      const ext = (await server.request('GET', E)).json<{
        extension: { placedAs: Record<string, { how: string }>; questions?: unknown[] };
      }>().extension;
      assert.equal(ext.placedAs[m1]!.how, 'layout');
      assert.equal((ext.questions ?? []).length, 0);
      v = await value();
      assert.equal(v.byTier.knowledge, 2);
      assert.deepEqual(
        v.knowledge.map((k) => [k.knowledge, k.uses, k.corrected]),
        [[claim, 2, 0]],
      );

      // a rerun decides nothing new: no duplicate decisions
      await run();
      assert.equal((await value()).decisions, v.decisions);

      // a person says May was placed wrongly (the amount is the column without tax): the layout's decision is corrected, and the
      // layout is put up for review; nothing is retired silently
      const re = await server.request('POST', `${E}/documents/${m1}/reopen`, {});
      assert.equal(re.status, 200, re.bodyText);
      const fixed = await server.request('POST', `${E}/questions/${m1}`, {
        decision: 'confirm',
        schemaId: 'insurance_broking.brokerage_lines',
        remember: false,
        columnMaps: { lines: { policy_number: 'POLICY_NO', brokerage: 'BROKERAGE_AMT', insured: 'INSURED' } },
      });
      assert.equal(fixed.status, 200, fixed.bodyText);
      v = await value();
      assert.deepEqual(v.toReview, [claim]);
      assert.equal(v.checked.corrected, 3, 'the set-aside, the knowledge decision and the question all said otherwise');

      // replay protects a person's decision: confirming the set-aside layout as a statement would contradict them
      const h2 = await upload('HE_May26.xlsx', OTHER('2'));
      await run();
      const conflict = (await server.request('GET', `${E}/questions/${h2}/replay?schemaId=insurance_broking.brokerage_lines`)).json<{
        replay?: { safe: boolean; conflicts: { subject: string; stands: string }[] };
        why?: string;
      }>();
      if (conflict.replay !== undefined) {
        assert.equal(conflict.replay.safe, false);
        assert.deepEqual(
          conflict.replay.conflicts.map((c) => [c.subject, c.stands]),
          [[h1, 'set_aside']],
        );
      } else assert.match(conflict.why!, /no layout to check/);

      // the estimate of a model reading every document whole is labelled and its assumptions are given
      assert.ok(v.comparison!.assumptions.some((a) => /tokens per byte/.test(a)));
      assert.ok(v.comparison!.saved.bytes > 0);
      assert.equal(v.model.calls, 0);

      // the ledger holds ids, digests and counts: no value, name or header
      const text = await readFile(join(dir, ws, 'learning', 'decisions.jsonl'), 'utf8');
      for (const secret of ['Person One', 'ZZ/2026', 'TOTAL_BRKG', 'POLICY_NO', 'Client X', 'statement.xlsx'])
        assert.equal(text.includes(secret), false, `the ledger holds ${secret}`);

      // the workspace's own report adds up every workflow
      const all = (await server.request('GET', `${base}/value`)).json<{ value: Value }>().value;
      assert.equal(all.decisions, (await value()).decisions);
    } finally {
      await server.stop();
    }
  });
});

test('the governed model is sent the mapping instruction, and what each call cost is recorded at the configured price', async () => {
  const seen: string[] = [];
  const provider = {
    id: 'ollama',
    describeCapabilities: () => ({
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 10_000,
    }),
    complete: async (r: unknown) => {
      seen.push(JSON.stringify(r));
      return {
        text: JSON.stringify({ invoice_number: 'Doc Ref' }),
        usage: { inputTokens: 1000, outputTokens: 200 },
        modelUsed: 'llama3',
        finishReason: 'stop' as const,
      };
    },
  };
  await withTempDir('xo-decide-model-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      env: {
        ...process.env,
        XO_MAPPING_MODEL_CALLS_PER_RUN: '1',
        XO_MODEL_PRICING: JSON.stringify({ ollama: { llama3: { input: 0.1, output: 0.4 } } }),
      },
      chatProviderFactory: (id: string) => (id === 'ollama' ? (provider as never) : undefined),
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request('PUT', `${base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama3' } },
        modelSteps: { mode: 'local' },
      });
      const c = (await server.request('POST', `${base}/compositions`, { goal: 'Reconcile the bank statement against our invoices' })).json<{
        composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] };
      }>().composition;
      const pick = c.candidates.find((x) => x.blueprint.id === 'accounts_receivable.bank_reconciliation')!;
      const extId = (
        await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, { digest: pick.digest, acceptUnscored: true })
      ).json<{ extension: { extensionId: string } }>().extension.extensionId;
      await server.request(
        'POST',
        `${base}/sources?filename=book.xlsx`,
        Buffer.from(
          xlsx('S', [
            ['Doc Ref', 'Bill To', 'Total'],
            ['SO 24001', 'Customer A', 100],
          ]),
        ),
      );
      await server.request('POST', `${base}/extensions/${extId}/run`, {});
      // composing the workflow may ask the model for a design; mapping is its own call, with its own instruction
      const mapping = seen.filter((x) => x.includes('You map the headers of a business document'));
      assert.equal(mapping.length, 1);
      assert.doesNotMatch(mapping[0]!, /You compose a document workflow/);
      const v = (await server.request('GET', `${base}/extensions/${extId}/value`)).json<{ value: Value }>().value;
      assert.equal(v.byTier.model, 1);
      assert.equal(v.model.calls, 1);
      assert.deepEqual([v.model.inputTokens, v.model.outputTokens], [1000, 200]);
      assert.equal(v.model.costMicros, 1000 * 0.1 + 200 * 0.4);
      assert.equal(v.model.unpricedCalls, 0);
      assert.ok(v.model.bytesSent > 0 && v.model.bytesSent < 4000, 'headers and shapes only');
    } finally {
      await server.stop();
    }
  });
});
