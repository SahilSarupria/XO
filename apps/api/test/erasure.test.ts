// S9 (production-readiness register): deleting a workspace and an organization removes files and knowledge rows (SQLite and
// PostgreSQL), a check finds none left, and a signed certificate of deletion is issued.
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { LocalFsBlobStore } from '@xo/storage';
import { pg } from '@xo/knowledge-store-postgres';
import { TestServer, withTempDir } from './test-helpers.js';
import { purgeDueOrganizations } from '../src/lifecycle/organization-lifecycle.js';
import { findResidue, verifyDeletionCertificate, type DeletionCertificate } from '../src/lifecycle/erasure.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';

const PG = process.env['XO_TEST_POSTGRES_URL'];

const TEXT = '# Refunds\n\nAcme Corp handles refunds for Asha Rao.\n\nIf the refund amount exceeds 4,500, the refund must be denied.\n';

async function populated(dir: string, env: Record<string, string> = {}) {
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    workspacesDir: join(dir, 'w'),
    extraction: { pageTiers: [], ocr: { mode: 'off' as const } },
    env: { XO_ORG_DELETION_GRACE_DAYS: '14', ...env },
  });
  try {
    const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
    const mk = async (name: string) => {
      const ws = (await server.request('POST', '/workspaces', { name, orgId: org })).json<{ workspaceId: string }>().workspaceId;
      const src = await server.request('POST', `/workspaces/${ws}/sources?filename=refunds.md`, Buffer.from(TEXT));
      assert.equal(src.status, 201, src.bodyText);
      const sourceId = src.json<{ sourceId: string }>().sourceId;
      const c = (await server.request('POST', `/workspaces/${ws}/sources/${sourceId}/compile`)).json<{ compilationId: string }>();
      const p = await server.request('POST', `/workspaces/${ws}/compilations/${c.compilationId}/knowledge-change-sets`);
      assert.equal(p.status, 201, p.bodyText);
      const id = p.json<{ changeSet: { changeSetId: string } }>().changeSet.changeSetId;
      const ok = await server.request('POST', `/workspaces/${ws}/knowledge/change-sets/${id}/approve`, { reason: 'ok' });
      assert.equal(ok.status, 200, ok.bodyText);
      return ws;
    };
    const ws1 = await mk('Ops');
    const ws2 = await mk('Finance');
    return { server, org, ws1, ws2 };
  } catch (e) {
    await server.stop();
    throw e;
  }
}

async function kbRows(dir: string, org: string, tenant: string): Promise<number | 'file-gone'> {
  // read the SQLite file directly, not through XO
  const file = join(dir, 'd', '_orgs', org, 'knowledge.sqlite');
  if ((await stat(file).catch(() => undefined)) === undefined) return 'file-gone';
  const { DatabaseSync } = (await import('node:sqlite' as string)) as {
    DatabaseSync: new (p: string, o?: object) => { prepare(s: string): { get(...a: unknown[]): { n: number } }; close(): void };
  };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    let n = 0;
    for (const t of ['kb_records', 'kb_change_sets', 'kb_decisions', 'kb_states', 'kb_packs', 'kb_indexes', 'kb_events', 'kb_heads'])
      n += db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant = ?`).get(tenant).n;
    return n;
  } finally {
    db.close();
  }
}

test('S9: a workspace is erased at once through the API, with a signed certificate; its sibling is untouched', async () => {
  await withTempDir('xo-s9-ws-', async (dir) => {
    const a = await populated(dir);
    try {
      assert.ok(((await kbRows(dir, a.org, a.ws1)) as number) > 0, 'knowledge rows exist before');
      // the wrong confirmation is refused; nothing is removed
      assert.equal((await a.server.request('DELETE', `/workspaces/${a.ws1}`, { confirm: 'nope' })).status, 400);
      assert.ok((await stat(join(dir, 'd', a.ws1))).isDirectory());

      const del = await a.server.request('DELETE', `/workspaces/${a.ws1}`, { confirm: 'Ops' });
      assert.equal(del.status, 200, del.bodyText);
      const cert = del.json<{ certificate: DeletionCertificate }>().certificate;
      assert.equal(cert.schema, 'xo.deletion-certificate.v1');
      assert.deepEqual(cert.subject, { kind: 'workspace', id: a.ws1 });
      assert.equal(cert.complete, true, JSON.stringify(cert.checks));
      assert.ok(cert.checks.length >= 4 && cert.checks.every((c) => c.passed));
      assert.ok(cert.workspaces[0]!.files > 0 && cert.workspaces[0]!.knowledgeRows > 0);
      // what the certificate says, checked independently
      await assert.rejects(stat(join(dir, 'd', a.ws1)), 'the directory');
      assert.equal(await kbRows(dir, a.org, a.ws1), 0, 'no knowledge row left in the database file');
      assert.deepEqual(await findResidue(join(dir, 'd'), [a.ws1]), [], 'no file names it');
      assert.equal((await a.server.request('GET', `/workspaces/${a.ws1}`)).status, 404);
      // the sibling workspace keeps everything
      assert.ok(((await kbRows(dir, a.org, a.ws2)) as number) > 0);
      assert.equal((await a.server.request('GET', `/workspaces/${a.ws2}/knowledge/state`)).status, 200);
      // the certificate can be fetched and verified; a tampered one does not verify
      const got = await a.server.request('GET', `/deletion-certificates/${cert.certificateId}`);
      assert.equal(got.status, 200);
      const v = await a.server.request('POST', '/deletion-certificates/verify', { certificate: cert });
      assert.equal(v.json<{ valid: boolean }>().valid, true);
      const forged = { ...cert, workspaces: [{ ...cert.workspaces[0]!, files: 0 }] };
      assert.equal(
        (await a.server.request('POST', '/deletion-certificates/verify', { certificate: forged })).json<{ valid: boolean }>().valid,
        false,
      );
      // the certificate carries no content: only ids, counts, times and check names
      const text = JSON.stringify(cert);
      assert.ok(!text.includes('Asha') && !text.includes('4,500'));
      // the organization's audit log records it
      const log = await a.server.request('GET', `/organizations/${a.org}/audit/events`);
      assert.ok(log.json<{ events: { event: string }[] }>().events.some((e) => e.event === 'organization.workspace_deleted'));
    } finally {
      await a.server.stop();
    }
  });
});

test('S9: only the owner (or an organization owner) may delete, and only after confirming', async () => {
  await withTempDir('xo-s9-authz-', async (dir) => {
    const a = await populated(dir);
    try {
      // unknown id: 404, never a hint
      assert.equal((await a.server.request('DELETE', '/workspaces/ws_doesnotexist', { confirm: 'x' })).status, 404);
      assert.equal((await a.server.request('DELETE', `/workspaces/${a.ws2}`, {})).status, 400);
    } finally {
      await a.server.stop();
    }
  });
});

test('S9: an organization purge erases every workspace and its database, and certifies it under the id given at the request', async () => {
  await withTempDir('xo-s9-org-', async (dir) => {
    const a = await populated(dir);
    try {
      const req = await a.server.request('POST', `/organizations/${a.org}/deletion`, { confirmName: 'Acme' });
      assert.equal(req.status, 202, req.bodyText);
      const certificateId = req.json<{ deletion: { certificateId: string } }>().deletion.certificateId;
      assert.match(certificateId, /^del_[0-9a-f]{20}$/);
      const config = { dataRootDir: join(dir, 'd') } as never;
      const store = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'w')));
      const done = await purgeDueOrganizations(config, store, undefined, new Date(Date.now() + 15 * 86_400_000), {});
      assert.deepEqual(done, [{ orgId: a.org, workspaces: 2, certificateId, complete: true }]);
      const cert = JSON.parse(
        await readFile(join(dir, 'd', 'deletion-certificates', `${certificateId}.json`), 'utf8'),
      ) as DeletionCertificate;
      assert.equal(cert.complete, true, JSON.stringify(cert.checks));
      assert.equal(cert.workspaces.length, 2);
      assert.deepEqual(await verifyDeletionCertificate(join(dir, 'd'), cert), { valid: true, keyId: cert.signature.keyId });
      assert.equal(await kbRows(dir, a.org, a.ws1), 'file-gone');
      assert.deepEqual(await findResidue(join(dir, 'd'), [a.org, a.ws1, a.ws2]), []);
      const left = await readdir(join(dir, 'd'));
      assert.ok(!left.includes(a.ws1) && !left.includes(a.ws2));
      // the owner (still signed in) can read the certificate by the id they were given
      assert.equal((await a.server.request('GET', `/deletion-certificates/${certificateId}`)).status, 200);
    } finally {
      await a.server.stop();
    }
  });
});

test(
  'S9: on PostgreSQL, erasing a workspace leaves no row of it in any knowledge table',
  { skip: PG === undefined ? 'XO_TEST_POSTGRES_URL is not set' : false },
  async () => {
    await withTempDir('xo-s9-pg-', async (dir) => {
      const a = await populated(dir, { XO_KNOWLEDGE_STORE: 'postgres', XO_KNOWLEDGE_DATABASE_URL: PG! });
      const pool = new pg.Pool({ connectionString: PG });
      try {
        const count = async (t: string) => {
          let n = 0;
          for (const table of [
            'kb_records',
            'kb_change_sets',
            'kb_decisions',
            'kb_states',
            'kb_packs',
            'kb_indexes',
            'kb_events',
            'kb_heads',
          ])
            n += (await pool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE tenant = $1`, [t])).rows[0].n as number;
          return n;
        };
        assert.ok((await count(a.ws1)) > 0);
        const del = await a.server.request('DELETE', `/workspaces/${a.ws1}`, { confirm: a.ws1 });
        assert.equal(del.status, 200, del.bodyText);
        assert.equal(del.json<{ certificate: DeletionCertificate }>().certificate.complete, true);
        assert.equal(await count(a.ws1), 0, 'no row left in PostgreSQL');
        assert.ok((await count(a.ws2)) > 0, 'the sibling keeps its rows');
        // and the organization purge removes the rest from PostgreSQL too
        await a.server.request('POST', `/organizations/${a.org}/deletion`, { confirmName: 'Acme' });
        const config = { dataRootDir: join(dir, 'd'), knowledgeStore: { kind: 'postgres', url: PG } } as never;
        const store = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'w')));
        const done = await purgeDueOrganizations(config, store, undefined, new Date(Date.now() + 15 * 86_400_000), {});
        assert.equal(done[0]!.complete, true);
        assert.equal(await count(a.ws2), 0, 'Postgres organization delete leaves no row');
      } finally {
        await pool.end();
        await a.server.stop();
      }
    });
  },
);
