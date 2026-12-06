// Phase 2.2 / 2.3 (ADR 0074, 0073) — a ledger's generated dashboard, changed by asking; its suggestions route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider, ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const SCHEMA = {
  id: 'test.register',
  version: 1,
  label: 'Register',
  description: 'Amounts each customer owes.',
  fields: [],
  tables: [
    {
      name: 'items',
      label: 'Items',
      columns: [
        { name: 'reference', type: 'identifier', label: 'Reference', required: true },
        { name: 'customer', type: 'text', label: 'Customer', required: true },
        { name: 'amount', type: 'money', label: 'Amount', required: true },
        { name: 'due', type: 'date', label: 'Due' },
      ],
    },
  ],
  checks: [],
};
const CSV = 'Reference,Customer,Amount,Due\nR-1,North,100,01/10/2026\nR-2,North,50,01/12/2099\nR-3,South,70,01/09/2026\n';

function scripted(answer: (r: ProviderRequest) => unknown): ModelProvider & { seen: ProviderRequest[] } {
  const seen: ProviderRequest[] = [];
  return {
    id: 'ollama',
    seen,
    describeCapabilities: () => ({
      providerId: 'ollama',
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

test('a ledger’s dashboard: generated from the ledger in its own words, every number traceable, changed by asking', async () => {
  await withTempDir('xo-ldash-', async (dir) => {
    let wanted: unknown;
    const ollama = scripted(() => wanted);
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? ollama : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request('POST', `${base}/document-schemas`, { schema: SCHEMA });
      const ledgerId = (
        await server.request('POST', `${base}/ledgers`, {
          name: 'Customer receivables',
          policy: { currency: 'INR' },
          intake: {
            'test.register': {
              as: 'expected',
              table: 'items',
              reference: { column: 'reference' },
              amount: { column: 'amount' },
              party: { column: 'customer' },
              dueDate: { column: 'due' },
            },
          },
        })
      ).json<{ ledger: { ledgerId: string } }>().ledger.ledgerId;
      const L = `${base}/ledgers/${ledgerId}`;
      const s = (await server.request('POST', `${base}/sources?filename=reg.csv`, Buffer.from(CSV))).json<{ sourceId: string }>();
      await server.request('POST', `${base}/sources/${s.sourceId}/field-readings`, { schemaId: 'test.register' });
      await server.request('POST', `${L}/intake?asOf=2026-11-30`, { sourceId: s.sourceId, schemaId: 'test.register' });

      const dash = await server.request('GET', `${L}/dashboard?role=owner&asOf=2026-11-30`);
      assert.equal(dash.status, 200, dash.bodyText);
      const d = dash.json<{
        version: number;
        roles: { role: string }[];
        view: {
          role: string;
          tiles: { kind: string; title: string; value?: number; itemIds?: string[]; bars?: { label: string; value: number }[] }[];
        };
      }>();
      assert.equal(d.version, 1);
      assert.deepEqual(
        d.roles.map((r) => r.role),
        ['accounts', 'owner'],
      );
      const overdue = d.view.tiles.find((t) => t.title === 'Overdue')!;
      assert.deepEqual([overdue.value, overdue.itemIds?.length], [170, 2]);
      assert.ok(
        d.view.tiles.some((t) => t.title === 'Outstanding by customer'),
        'the party is called what the register calls it',
      );

      assert.equal(
        (
          await server.request('PUT', `${L}/dashboard`, {
            spec: { title: 'x', views: [{ role: 'a', title: 'A', tiles: [{ kind: 'metric', title: 'x', dataset: 'bank', op: 'count' }] }] },
          })
        ).status,
        400,
      );
      const noModel = await server.request('POST', `${L}/dashboard/ask`, { request: 'add a count of paid items' });
      assert.equal(noModel.status, 412, noModel.bodyText);

      await server.request('PUT', `${base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama3' } },
        modelSteps: { mode: 'local' },
      });
      const current = (await server.request('GET', `${L}/dashboard/versions`)).json<{
        versions: { views: { role: string; title: string; tiles: unknown[] }[]; title: string }[];
      }>().versions[0]!;
      wanted = {
        title: current.title,
        views: current.views.map((v) =>
          v.role === 'owner' ? { ...v, tiles: [...v.tiles, { kind: 'metric', title: 'Customers', dataset: 'items', op: 'count' }] } : v,
        ),
      };
      const asked = await server.request('POST', `${L}/dashboard/ask`, { request: 'also count the items' });
      assert.equal(asked.status, 200, asked.bodyText);
      assert.equal(asked.json<{ version: number }>().version, 2);
      assert.ok(
        !JSON.stringify(ollama.seen[0]!.messages).includes('North'),
        'the model sees the catalogue and the request, never the data',
      );
      const restored = await server.request('POST', `${L}/dashboard/restore`, { version: 1 });
      assert.equal(restored.json<{ version: number }>().version, 3);

      const sug = await server.request('GET', `${L}/suggestions?asOf=2026-11-30`);
      assert.equal(sug.status, 200, sug.bodyText);
      assert.deepEqual(sug.json<{ suggestions: unknown[] }>().suggestions, [], 'no evidence, no suggestion');
    } finally {
      await server.stop();
    }
  });
});
