/**
 * G2b — one message per value of any column: "one email per client listing their policies" drafts one message per client, each
 * listing that client's rows, on a fixture with three rows per client.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

test('G2b: one email per client, each listing that client’s three rows', async () => {
  await withTempDir('xo-g2b-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const rows = ['Client,Email,Policy No,Renewal Date'];
      const clients = [
        ['Corner Cafe', 'cafe@corner.example'],
        ['Hill Deli', 'deli@hill.example'],
        ['Lake Books', 'books@lake.example'],
      ];
      clients.forEach(([c, e], i) => {
        for (let k = 1; k <= 3; k++) rows.push(`${c},${e},PL-${i + 1}0${k},2027-0${k}-15`);
      });
      const up = await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(`${rows.join('\n')}\n`));
      assert.equal(up.status, 201, up.bodyText);
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'One email per client listing their policies' });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: { trace: { plan?: { message?: { groupBy?: string } }; preview?: { to: string[]; subject: string; body: string }[] } }[];
      }>().designs[0]!;
      assert.equal(d.trace.plan?.message?.groupBy, 'Client', JSON.stringify(d.trace.plan?.message));
      const preview = d.trace.preview!;
      assert.equal(preview.length, 3, 'one message per client');
      for (const [i, [client, email]] of clients.entries()) {
        const m = preview.find((x) => x.to.includes(email!))!;
        assert.ok(m, client);
        assert.equal(m.to.length, 1);
        assert.match(m.body, new RegExp(`Hello ${client}`));
        assert.match(m.body, /\(3\)/);
        for (let k = 1; k <= 3; k++) assert.match(m.body, new RegExp(`PL-${i + 1}0${k}`), `${client} lists PL-${i + 1}0${k}`);
        assert.equal(m.body.split('\n').filter((l) => l.startsWith('- ')).length, 3);
      }
    } finally {
      await server.stop();
    }
  });
});
