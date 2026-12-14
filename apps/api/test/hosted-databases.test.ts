/**
 * The owner's database creator (8 Dec 2026: XO-hosted databases primarily), wired into the API: plan from the workspace's lists,
 * create only what was reviewed (by the plan's digest), every cell read back, rows readable, the file downloadable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

test('XO-hosted databases: plan, create what was reviewed, every cell checked, rows and file readable', async () => {
  await withTempDir('xo-db-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/databases/plan`, {})).status, 412, 'no lists yet');
      await server.request(
        'POST',
        `${base}/sources?filename=customers.csv`,
        Buffer.from(
          'Customer No,Customer,Balance,Joined\nC-1,Corner Cafe,1200.50,2025-01-10\nC-2,Hill Deli,800,2025-03-02\nC-3,"Rao & Sons",0,2026-02-14\n',
        ),
      );
      const planned = await server.request('POST', `${base}/databases/plan`, {});
      assert.equal(planned.status, 200, planned.bodyText);
      const p = planned.json<{
        plan: { tables: { name: string; rowCount: number; columns: { name: string; type: string }[] }[] };
        digest: string;
      }>();
      assert.equal(p.plan.tables.length, 1);
      assert.equal(p.plan.tables[0]!.rowCount, 3);
      assert.equal(
        (await server.request('POST', `${base}/databases`, { name: 'Customers', digest: 'sha256:0' })).status,
        412,
        'not what was reviewed',
      );
      const made = await server.request('POST', `${base}/databases`, { name: 'Customers', digest: p.digest });
      assert.equal(made.status, 201, made.bodyText);
      const db = made.json<{ database: { databaseId: string; check: { ok: boolean } } }>().database;
      assert.equal(db.check.ok, true, 'every cell read back as it was read');
      const list = (await server.request('GET', `${base}/databases`)).json<{ databases: { databaseId: string; verified: boolean }[] }>()
        .databases;
      assert.deepEqual(
        list.map((d) => [d.databaseId, d.verified]),
        [[db.databaseId, true]],
      );
      const t = p.plan.tables[0]!.name;
      const rows = await server.request('GET', `${base}/databases/${db.databaseId}/tables/${encodeURIComponent(t)}?limit=2`);
      assert.equal(rows.status, 200, rows.bodyText);
      const r = rows.json<{ rows: Record<string, unknown>[]; total: number }>();
      assert.equal(r.rows.length, 2);
      assert.equal(r.total, 3);
      assert.ok(JSON.stringify(r.rows).includes('Corner Cafe'));
      assert.equal((await server.request('GET', `${base}/databases/${db.databaseId}/tables/nope`)).status, 404);
      const file = await server.request('GET', `${base}/databases/${db.databaseId}/file`);
      assert.equal(file.status, 200);
      assert.ok(file.bodyText.startsWith('SQLite format 3'));
      // the lists change: the old plan no longer creates anything
      await server.request('POST', `${base}/sources?filename=suppliers.csv`, Buffer.from('Supplier,Email\nMill Co,mill@co.example\n'));
      assert.equal((await server.request('POST', `${base}/databases`, { name: 'Again', digest: p.digest })).status, 412);
      const audit = (await server.request('GET', `${base}/audit/events?limit=50`)).bodyText;
      assert.match(audit, /database\.created/);
      assert.ok(!audit.includes('Corner Cafe'), 'ids and counts only');
    } finally {
      await server.stop();
    }
  });
});
