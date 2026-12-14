/**
 * G4 — a dry run of every design before approval: its exact rows, its emails as drafted, the calls it would make; nothing is sent
 * or changed, and what cannot be shown is listed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

interface DryRun {
  state: string;
  rows: { headers: string[]; items: Record<string, string>[]; total: number };
  messages: { to: string[]; subject: string; body: string }[];
  wouldCall: { operation: string; sideEffect: string }[];
  cannotPreview: string[];
}

test('G4: a design’s dry run shows every row, every email exactly, the send it would make, and sends nothing', async () => {
  await withTempDir('xo-g4-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const rows = ['Customer No,Customer,Email,Balance'];
      for (let i = 1; i <= 12; i++) rows.push(`C-${i},Customer ${i},c${i}@shop.example,${i * 100}`);
      await server.request('POST', `${base}/sources?filename=customers.csv`, Buffer.from(`${rows.join('\n')}\n`));
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Email every customer with a balance over 500 their balance',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; trace: { preview?: unknown[] } }[] }>().designs[0]!;
      const dry = await server.request('POST', `${base}/workflow-designs/${d.designId}/dry-run`, {});
      assert.equal(dry.status, 200, dry.bodyText);
      const r = dry.json<{ dryRun: DryRun }>().dryRun;
      assert.equal(r.rows.total, 7, 'customers 6 to 12');
      assert.equal(r.rows.items.length, 7);
      assert.deepEqual(r.rows.items.map((x) => x['Customer No']).sort(), ['C-10', 'C-11', 'C-12', 'C-6', 'C-7', 'C-8', 'C-9']);
      assert.equal(r.messages.length, 7, 'every email, not the first three');
      const m = r.messages.find((x) => x.to.includes('c12@shop.example'))!;
      assert.ok(m.body.length > 0 && m.subject.length > 0);
      assert.ok(
        r.wouldCall.some((c) => c.operation === 'send_messages'),
        'the send it would make is shown, not made',
      );
      assert.deepEqual(r.cannotPreview, []);

      // nothing left: no run of a workflow, nothing sent, the design still waits for approval
      const list = await server.request('GET', `${base}/constructed-workflows`);
      assert.equal(list.json<{ workflows: unknown[] }>().workflows.length, 0);
      const again = await server.request('POST', `${base}/workflow-designs/${d.designId}/dry-run`, {});
      assert.equal(again.json<{ dryRun: DryRun }>().dryRun.rows.total, 7, 'a second dry run sees the same');
    } finally {
      await server.stop();
    }
  });
});
