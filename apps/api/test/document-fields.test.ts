// Phase 1.2 (ADR 0069) — reading typed fields out of a workspace's documents, through the product.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider, ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const SCHEMA = {
  id: 'pack.commission_statement',
  version: 1,
  label: 'Commission statement',
  description: 'A statement of commission payable on a list of references, with a total.',
  fields: [
    { name: 'statement_number', type: 'identifier', label: 'Statement number', aliases: ['Statement No'], required: true },
    { name: 'total', type: 'money', label: 'Total', aliases: ['Total payable'], required: true },
  ],
  tables: [
    {
      name: 'lines',
      label: 'Lines',
      minRows: 1,
      columns: [
        { name: 'reference', type: 'identifier', label: 'Reference', aliases: ['Policy No'], required: true },
        { name: 'amount', type: 'money', label: 'Amount', aliases: ['Brokerage'], required: true },
      ],
    },
  ],
  checks: [{ id: 'lines_add_up', kind: 'sum', table: 'lines', column: 'amount', equals: 'total' }],
};

const CSV = 'Statement No,ST-77,\nTotal payable,"1,350.00",\n,,\nPolicy No,Brokerage,\nP-1001,750.00,\nP-1002,600.00,\n';
const LETTER =
  '# Remittance\n\nWe remit commission statement ST-78 for policies P-2001 (brokerage Rs 1,000) and P-2002 (brokerage Rs 800).\n\nTotal remitted: Rs 1,800.\n';

function scripted(id: string, answer: (r: ProviderRequest) => unknown): ModelProvider & { seen: ProviderRequest[] } {
  const seen: ProviderRequest[] = [];
  return {
    id,
    seen,
    describeCapabilities: () => ({
      providerId: id,
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 10_000,
    }),
    complete: async (r) => {
      seen.push(r);
      return { text: JSON.stringify(answer(r)), usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' };
    },
  };
}

interface Reading {
  status: string;
  fields: Record<string, { value: unknown; via: string }>;
  tables: Record<string, Record<string, { value: unknown }>[]>;
  notRead: { field: string; reason: string }[];
  checks: { id: string; outcome: string }[];
  modelCalls: number;
  modelUnavailable?: string;
  sourceDigestSha256: string;
}

test('document schemas and readings: tables without a model, the rest only through the governed model', async () => {
  await withTempDir('xo-docfields-', async (dir) => {
    const ollama = scripted('ollama', () => ({
      statement_number: { value: 'ST-78', quote: 'commission statement ST-78' },
      total: { value: 1800, quote: 'Total remitted: Rs 1,800' },
      lines: [
        { reference: { value: 'P-2001', quote: 'P-2001' }, amount: { value: 1000, quote: 'brokerage Rs 1,000' } },
        { reference: { value: 'P-2002', quote: 'P-2002' }, amount: { value: 800, quote: 'brokerage Rs 800' } },
      ],
    }));
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? ollama : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const add = await server.request('POST', `${base}/document-schemas`, { schema: SCHEMA });
      assert.equal(add.status, 201, add.bodyText);
      assert.equal((await server.request('POST', `${base}/document-schemas`, { schema: SCHEMA })).status, 409, 'versions never change');
      assert.equal(
        (await server.request('POST', `${base}/document-schemas`, { schema: { ...SCHEMA, version: 2, fields: [] } })).status,
        400,
      );
      assert.equal(
        (await server.request('GET', `${base}/document-schemas`)).json<{ schemas: { id: string }[] }>().schemas[0]?.id,
        SCHEMA.id,
      );

      // A spreadsheet: read without any model.
      const csv = (await server.request('POST', `${base}/sources?filename=statement.csv`, Buffer.from(CSV))).json<{ sourceId: string }>();
      const r1 = await server.request('POST', `${base}/sources/${csv.sourceId}/field-readings`, { schemaId: SCHEMA.id });
      assert.equal(r1.status, 201, r1.bodyText);
      const a = r1.json<{ reading: Reading }>().reading;
      assert.equal(a.modelCalls, 0);
      assert.deepEqual(
        a.tables['lines']?.map((l) => [l['reference']?.value, l['amount']?.value]),
        [
          ['P-1001', 750],
          ['P-1002', 600],
        ],
      );
      assert.equal(a.checks[0]?.outcome, 'passed');
      assert.match(a.sourceDigestSha256, /^[0-9a-f]{64}$/);

      // A letter: with model steps off (the default), nothing is sent, and what is left is reported with the reason.
      const letter = (await server.request('POST', `${base}/sources?filename=remittance.md`, Buffer.from(LETTER))).json<{
        sourceId: string;
      }>();
      const off = (await server.request('POST', `${base}/sources/${letter.sourceId}/field-readings`, { schemaId: SCHEMA.id })).json<{
        reading: Reading;
      }>().reading;
      assert.equal(ollama.seen.length, 0);
      assert.equal(off.status, 'needs_review');
      assert.match(off.modelUnavailable ?? '', /model steps are off/);

      // A local model on: the document goes to it as data, and every value it gives back is checked against the document.
      assert.equal(
        (
          await server.request('PUT', `${base}/settings`, {
            model: { primary: { provider: 'ollama', model: 'llama3' } },
            modelSteps: { mode: 'local' },
          })
        ).status,
        200,
      );
      const on = (await server.request('POST', `${base}/sources/${letter.sourceId}/field-readings`, { schemaId: SCHEMA.id })).json<{
        reading: Reading;
      }>().reading;
      assert.equal(on.modelCalls, 1);
      assert.equal(on.status, 'read', JSON.stringify(on.notRead));
      assert.equal(on.fields['total']?.via, 'model');
      assert.equal(ollama.seen.length, 1);
      assert.ok(JSON.stringify(ollama.seen[0]!.messages).includes('P-2001'), 'a local model reads the real document');

      const list = (await server.request('GET', `${base}/sources/${letter.sourceId}/field-readings`)).json<{ readings: Reading[] }>();
      assert.equal(list.readings.length, 1, 'the latest reading per schema');
      assert.equal(list.readings[0]?.modelCalls, 1);

      // O6: the call is metered in tokens and money, for the workspace and by purpose (a local model is priced at nothing)
      const usage = (await server.request('GET', `${base}/model-usage`)).json<{
        currency: string;
        total: { calls: number; inputTokens: number; outputTokens: number; cost: number | null };
        byPurpose: Record<string, { calls: number }>;
        byModel: Record<string, { calls: number }>;
      }>();
      assert.equal(usage.total.calls, 1);
      assert.equal(usage.total.inputTokens, 1);
      assert.equal(usage.total.cost, 0);
      assert.equal(usage.byPurpose['document-reading']?.calls, 1);
      assert.equal(usage.byModel['ollama/m']?.calls, 1);

      // Audit: ids and counts only.
      const audit = await server.request('GET', `${base}/audit/events?limit=200`);
      assert.equal(audit.status, 200, audit.bodyText);
      assert.ok(!audit.bodyText.includes('P-2001') && !audit.bodyText.includes('1,800'), 'no value or quote in audit');
    } finally {
      await server.stop();
    }
  });
});

test('S18: a personal-data canary in a quoted source sentence never reaches a response, while the values read stay exact', async () => {
  await withTempDir('xo-docfields-s18-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/document-schemas`, { schema: SCHEMA })).status, 201);
      const canary = 'canary.s18@clientmail.in';
      const phone = '98765 43210';
      const md = `# Statement\n\nStatement No: ST-77 (queries to ${canary} or ${phone})\n\nTotal payable: 1,350.00\n`;
      const src = (await server.request('POST', `${base}/sources?filename=statement.md`, Buffer.from(md))).json<{ sourceId: string }>();
      const r = await server.request('POST', `${base}/sources/${src.sourceId}/field-readings`, { schemaId: SCHEMA.id });
      assert.equal(r.status, 201, r.bodyText);
      // the API answer is what Studio, the CLI and any integration show: the quote is scrubbed on the wire
      const f = r.json<{ reading: { fields: Record<string, { value: unknown; quote: string }> } }>().reading.fields;
      const q = f['statement_number']!.quote;
      assert.ok(!q.includes(canary) && !q.includes(phone), q);
      assert.equal(q, 'Statement No: ST-77 (queries to [EMAIL] or [PHONE])');
      assert.equal(f['total']!.quote, 'Total payable: 1,350.00', 'a quote with nothing personal is shown as written');
      assert.equal(f['total']!.value, 1350);
    } finally {
      await server.stop();
    }
  });
});
