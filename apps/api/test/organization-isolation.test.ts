/**
 * P-1 (ADR 0061) — organizations as tenants. The isolation test is generated from the OpenAPI document: every route that names a
 * workspace or an organization is called, with every method it declares, by a member of ANOTHER organization and by the instance
 * operator, aimed at organization A's workspace and organization. None may succeed, and no answer may carry A's names or content.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

const SECRET_NAME = 'Alpha-Confidential-Workspace';
const SECRET_TEXT = 'ALPHA-SOURCE-CONTENT-7731';
const SECRET_ORG = 'Alpha Holdings Org';

async function world(dir: string) {
  const server = await TestServer.start({ workspaceDataDir: dir, env: { XO_INSTANCE_OPERATORS: 'operator-1' } });
  const a = { headers: {} as Record<string, string> };
  const org = await server.request('POST', '/organizations', { name: SECRET_ORG });
  assert.equal(org.status, 201, org.bodyText);
  const orgA = org.json<{ orgId: string }>().orgId;
  const ws = await server.request('POST', '/workspaces', { name: SECRET_NAME, orgId: orgA });
  assert.equal(ws.status, 201, ws.bodyText);
  const wsA = ws.json<{ workspaceId: string; orgId: string }>();
  assert.equal(wsA.orgId, orgA);
  const src = await server.request(
    'POST',
    `/workspaces/${wsA.workspaceId}/sources?filename=notes.md`,
    Buffer.from(`# Notes\n\n${SECRET_TEXT}\n`),
  );
  assert.equal(src.status, 201, src.bodyText);
  const sourceA = src.json<{ sourceId: string }>().sourceId;
  // B: the owner of another organization, with its own workspace
  const b = TestServer.authHeader((await server.issueAdditionalIdentity('owner-b')).apiKey);
  const orgB = (await server.request('POST', '/organizations', { name: 'Bravo' }, b)).json<{ orgId: string }>().orgId;
  assert.equal((await server.request('POST', '/workspaces', { name: 'Bravo ws', orgId: orgB }, b)).status, 201);
  const op = TestServer.authHeader((await server.issueAdditionalIdentity('operator-1')).apiKey);
  void a;
  return { server, orgA, wsA: wsA.workspaceId, sourceA, b, op, orgB };
}

const leaks = (text: string): boolean => text.includes(SECRET_NAME) || text.includes(SECRET_TEXT) || text.includes(SECRET_ORG);

test("P-1: every route naming a workspace or an organization refuses another organization's owner and the instance operator", async () => {
  await withTempDir('xo-p1-iso-', async (dir) => {
    const w = await world(dir);
    try {
      const doc = (await w.server.request('GET', '/openapi.json')).json<{ paths: Record<string, Record<string, unknown>> }>();
      const params: Record<string, string> = { workspaceId: w.wsA, orgId: w.orgA, sourceId: w.sourceA };
      let probed = 0;
      const statuses = new Map<number, number>();
      for (const [path, ops] of Object.entries(doc.paths)) {
        if (!path.includes('{workspaceId}') && !path.includes('{orgId}')) continue;
        const url = path.replace(/\{(\w+)\}/g, (_, k: string) => params[k] ?? 'zz_probe_1');
        for (const method of Object.keys(ops)) {
          const m = method.toUpperCase();
          if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(m)) continue;
          for (const who of [w.b, w.op]) {
            const r = await w.server.request(m, url, m === 'GET' || m === 'DELETE' ? undefined : {}, who);
            probed++;
            statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
            assert.ok(r.status >= 400, `${m} ${path} answered ${r.status} to another organization: ${r.bodyText.slice(0, 200)}`);
            assert.ok(!leaks(r.bodyText), `${m} ${path} leaked A's names or content`);
            assert.notEqual(r.status, 403, `${m} ${path}: 403 says the workspace exists; it must be 404`);
          }
        }
      }
      assert.ok(probed > 300, `probed ${probed} route/method/caller combinations`);
      console.log(`P-1 isolation: ${probed} probes; statuses ${JSON.stringify(Object.fromEntries(statuses))}`);
      // and A's data is still there for A
      assert.equal((await w.server.request('GET', `/workspaces/${w.wsA}`)).status, 200);
    } finally {
      await w.server.stop();
    }
  });
});

test("P-1: another organization's owner lists nothing of A; the operator sees ids and counts only", async () => {
  await withTempDir('xo-p1-list-', async (dir) => {
    const w = await world(dir);
    try {
      const bw = await w.server.request('GET', '/workspaces', undefined, w.b);
      assert.ok(!leaks(bw.bodyText) && !bw.bodyText.includes(w.wsA));
      const bo = await w.server.request('GET', '/organizations', undefined, w.b);
      assert.ok(!bo.bodyText.includes(w.orgA));
      assert.equal((await w.server.request('GET', `/organizations/${w.orgA}`, undefined, w.b)).status, 404);
      assert.equal((await w.server.request('GET', '/instance/organizations', undefined, w.b)).status, 404, 'not an operator');
      const inst = await w.server.request('GET', '/instance/organizations', undefined, w.op);
      assert.equal(inst.status, 200);
      assert.ok(!leaks(inst.bodyText) && !inst.bodyText.includes('Bravo'), 'no names, only ids and counts');
      const a = inst
        .json<{ organizations: { orgId: string; members: number; workspaces: number }[] }>()
        .organizations.find((o) => o.orgId === w.orgA)!;
      assert.deepEqual([a.members, a.workspaces], [1, 1]);
      assert.equal((await w.server.request('GET', '/workspaces', undefined, w.op)).json<{ workspaces: unknown[] }>().workspaces.length, 0);
    } finally {
      await w.server.stop();
    }
  });
});

test('P-1: roles: an admin adds members but no owner; the last owner stays; removal from the organization ends workspace access', async () => {
  await withTempDir('xo-p1-roles-', async (dir) => {
    const w = await world(dir);
    try {
      const s = w.server;
      const admin = TestServer.authHeader((await s.issueAdditionalIdentity('admin-a')).apiKey);
      const member = TestServer.authHeader((await s.issueAdditionalIdentity('member-a')).apiKey);
      assert.equal((await s.request('POST', `/organizations/${w.orgA}/members`, { identityId: 'admin-a', role: 'admin' })).status, 201);
      assert.equal((await s.request('POST', `/organizations/${w.orgA}/members`, { identityId: 'x-1', role: 'owner' }, admin)).status, 403);
      assert.equal(
        (await s.request('POST', `/organizations/${w.orgA}/members`, { identityId: 'member-a', role: 'member' }, admin)).status,
        201,
      );
      assert.equal(
        (await s.request('POST', `/organizations/${w.orgA}/members`, { identityId: 'y-1', role: 'member' }, member)).status,
        403,
      );
      assert.equal(
        (await s.request('PATCH', `/organizations/${w.orgA}/members/test-identity`, { role: 'admin' })).status,
        412,
        'last owner',
      );
      // an organization role never opens a workspace by itself
      assert.equal((await s.request('GET', `/workspaces/${w.wsA}`, undefined, admin)).status, 404);
      // added to the workspace, the member reaches it; removed from the organization, they do not, and are out of the workspace
      assert.equal((await s.request('POST', `/workspaces/${w.wsA}/members`, { identityId: 'member-a', role: 'viewer' })).status, 201);
      assert.equal((await s.request('GET', `/workspaces/${w.wsA}`, undefined, member)).status, 200);
      const rm = await s.request('DELETE', `/organizations/${w.orgA}/members/member-a`, undefined, admin);
      assert.equal(rm.status, 200, rm.bodyText);
      assert.equal(rm.json<{ fromWorkspaces: number }>().fromWorkspaces, 1);
      assert.equal((await s.request('GET', `/workspaces/${w.wsA}`, undefined, member)).status, 404);
      // a person added to a workspace joins its organization as a member, recorded in the organization's audit log
      assert.equal((await s.request('POST', `/workspaces/${w.wsA}/members`, { identityId: 'z-9', role: 'viewer' })).status, 201);
      const org = (await s.request('GET', `/organizations/${w.orgA}`)).json<{ members: { identityId: string; role: string }[] }>();
      assert.deepEqual(org.members.find((m) => m.identityId === 'z-9')?.role, 'member');
      const audit = (await s.request('GET', `/organizations/${w.orgA}/audit/events`, undefined, admin)).json<{
        events: { event: string }[];
      }>().events;
      assert.deepEqual([...new Set(audit.map((e) => e.event))].sort(), [
        'organization.created',
        'organization.member_added',
        'organization.member_removed',
      ]);
      assert.equal((await s.request('GET', `/organizations/${w.orgA}/audit/events`, undefined, member)).status, 404, 'no longer a member');
    } finally {
      await w.server.stop();
    }
  });
});

test("P-1: one database per organization; a workspace without a named organization goes to its owner's personal one", async () => {
  await withTempDir('xo-p1-db-', async (dir) => {
    const w = await world(dir);
    try {
      const { stat } = await import('node:fs/promises');
      const { join } = await import('node:path');
      // a knowledge read opens the organization's own database
      assert.equal((await w.server.request('GET', `/workspaces/${w.wsA}/knowledge/state`)).status, 200);
      assert.ok((await stat(join(dir, '_orgs', w.orgA, 'knowledge.sqlite'))).isFile());
      await assert.rejects(stat(join(dir, 'knowledge.sqlite')), 'no instance-wide knowledge database for organization workspaces');
      const p = (await w.server.request('POST', '/workspaces', {})).json<{ orgId: string }>();
      const mine = (await w.server.request('GET', '/organizations')).json<{ organizations: { orgId: string; personal: boolean }[] }>()
        .organizations;
      assert.ok(mine.some((o) => o.orgId === p.orgId && o.personal));
      assert.equal((await w.server.request('POST', '/workspaces', { orgId: w.orgB })).status, 404, 'not a member of B');
    } finally {
      await w.server.stop();
    }
  });
});
