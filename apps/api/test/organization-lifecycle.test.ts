/**
 * P-2 — sign-up and an organization's lifecycle: self-serve email sign-up with a verified code, the first organization, invites,
 * a complete export that round-trips into another instance, and deletion with a grace period that removes the data (read from
 * the store, not from the API).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { FakeMailSink } from '../src/lifecycle/system-mail.js';
import { importOrganization, purgeDueOrganizations, type OrganizationArchive } from '../src/lifecycle/organization-lifecycle.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';

const passwordEnv = (dir: string) => ({
  XO_API_PASSWORD_AUTH: '1',
  XO_API_ACCOUNTS_DIR: join(dir, 'accounts'),
  XO_API_PASSWORD_SESSIONS_DIR: join(dir, 'sessions'),
  XO_API_PASSWORD_BINDINGS_DIR: join(dir, 'bindings'),
  XO_API_PASSWORD_ARGON2_MEMORY_KIB: '19456',
  XO_API_PASSWORD_ARGON2_TIME_COST: '2',
  XO_API_SELF_SIGNUP: '1',
});

const PASSWORD = 'a long and fine passphrase 42';

test('P-2: sign up by email: a code arrives, is checked once, and gives a session and a first organization', async () => {
  await withTempDir('xo-p2-signup-', async (dir) => {
    const mail = new FakeMailSink();
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), env: passwordEnv(dir), systemMail: mail });
    try {
      const noAuth = { authorization: '' };
      const start = await server.request('POST', '/signup/email', { email: 'Ana@Example.com' }, noAuth);
      assert.equal(start.status, 202, start.bodyText);
      const code = /code is (\d{6})/.exec(mail.lastTo('ana@example.com')!.text)![1]!;
      // a wrong code is refused and counted; the right one works once
      assert.equal(
        (await server.request('POST', '/signup/email/verify', { email: 'ana@example.com', code: '000000', password: PASSWORD }, noAuth))
          .status,
        401,
      );
      const ok = await server.request(
        'POST',
        '/signup/email/verify',
        { email: 'ana@example.com', code, password: PASSWORD, organizationName: 'Ana Studio' },
        noAuth,
      );
      assert.equal(ok.status, 201, ok.bodyText);
      const s = ok.json<{ accessCredential: string; identityId: string; orgId: string }>();
      assert.match(s.identityId, /^usr_/);
      assert.equal(
        (await server.request('POST', '/signup/email/verify', { email: 'ana@example.com', code, password: PASSWORD }, noAuth)).status,
        401,
        'used',
      );
      const me = { authorization: `Bearer ${s.accessCredential}` };
      const orgs = (await server.request('GET', '/organizations', undefined, me)).json<{
        organizations: { orgId: string; role: string; name: string }[];
      }>().organizations;
      assert.deepEqual(
        orgs.map((o) => [o.orgId, o.role, o.name]),
        [[s.orgId, 'owner', 'Ana Studio']],
      );
      assert.equal((await server.request('POST', '/workspaces', { name: 'First', orgId: s.orgId }, me)).status, 201);
      // the same answer for an address that already has an account; finishing it says to sign in
      assert.equal((await server.request('POST', '/signup/email', { email: 'ana@example.com' }, noAuth)).status, 202);
      const again = /code is (\d{6})/.exec(mail.lastTo('ana@example.com')!.text)![1]!;
      assert.equal(
        (await server.request('POST', '/signup/email/verify', { email: 'ana@example.com', code: again, password: PASSWORD }, noAuth))
          .status,
        409,
      );
    } finally {
      await server.stop();
    }
  });
});

test('P-2: without a mail service, email sign-up says it is not available', async () => {
  await withTempDir('xo-p2-nomail-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), env: passwordEnv(dir) });
    try {
      const r = await server.request('POST', '/signup/email', { email: 'x@example.com' }, { authorization: '' });
      assert.equal(r.status, 412);
      assert.match(r.bodyText, /no mail service/);
    } finally {
      await server.stop();
    }
  });
});

test('P-2: an invite code joins once with its role; it is never listed', async () => {
  await withTempDir('xo-p2-invite-', async (dir) => {
    const mail = new FakeMailSink();
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), systemMail: mail });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const inv = await server.request('POST', `/organizations/${org}/invites`, { role: 'admin', email: 'bo@example.com' });
      assert.equal(inv.status, 201, inv.bodyText);
      const { code, mailed } = inv.json<{ code: string; mailed: boolean }>();
      assert.equal(mailed, true);
      assert.ok(mail.lastTo('bo@example.com')!.text.includes(code));
      assert.ok(!(await server.request('GET', `/organizations/${org}/invites`)).bodyText.includes(code), 'codes are never listed');
      const bo = TestServer.authHeader((await server.issueAdditionalIdentity('bo')).apiKey);
      // S14: an invite made for an address is accepted only by a person who proved that address
      const eve = TestServer.authHeader((await server.issueAdditionalIdentity('eve')).apiKey);
      const { peopleStoreFor } = await import('../src/people/people-store.js');
      await peopleStoreFor(join(dir, 'd')).setVerifiedEmail('eve', 'eve@example.com');
      assert.equal((await server.request('POST', '/invites/accept', { code }, eve)).status, 403, 'another address is refused');
      assert.equal((await server.request('POST', '/invites/accept', { code }, bo)).status, 403, 'no proved address is refused');
      await peopleStoreFor(join(dir, 'd')).setVerifiedEmail('bo', 'Bo@Example.com');
      // S14: single use across processes: two servers on the same data race for it; exactly one wins
      const second = await TestServer.start({ workspaceDataDir: join(dir, 'd') }, 'bo');
      try {
        const [a, b] = await Promise.all([
          server.request('POST', '/invites/accept', { code }, bo),
          second.request('POST', '/invites/accept', { code }),
        ]);
        assert.deepEqual([a.status, b.status].sort(), [201, 401], `${a.bodyText} / ${b.bodyText}`);
        const acc = a.status === 201 ? a : b;
        assert.equal(acc.json<{ role: string }>().role, 'admin');
      } finally {
        await second.stop();
      }
      assert.equal((await server.request('POST', '/invites/accept', { code }, bo)).status, 401, 'single use');
    } finally {
      await server.stop();
    }
  });
});

async function populated(dir: string) {
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    workspacesDir: join(dir, 'w'),
    env: { XO_ORG_DELETION_GRACE_DAYS: '14' },
  });
  const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
  const ws = (await server.request('POST', '/workspaces', { name: 'Ops', orgId: org })).json<{ workspaceId: string }>().workspaceId;
  assert.equal(
    (await server.request('POST', `/workspaces/${ws}/sources?filename=notes.md`, Buffer.from('# Notes\n\nthe text\n'))).status,
    201,
  );
  // some knowledge, so the export carries the knowledge base too
  const cs = await server.request('POST', `/workspaces/${ws}/knowledge/change-sets`, {
    operations: [
      {
        op: 'add',
        record: {
          kind: 'entity',
          id: 'ent_p2_1',
          tenantId: ws,
          type: 'xo:Thing',
          names: [{ value: 'Thing', kind: 'canonical' }],
          evidence: [],
          derivation: 'human',
          confidence: 1,
          recordedAt: new Date().toISOString(),
        },
      },
    ],
  });
  return { server, org, ws, knowledge: cs.status };
}

test('P-2: export is complete: it round-trips into another instance, file for file and knowledge event for event', async () => {
  await withTempDir('xo-p2-export-', async (dir) => {
    const a = await populated(dir);
    try {
      const ex = await a.server.request('POST', `/organizations/${a.org}/export`, {});
      assert.equal(ex.status, 200, ex.bodyText.slice(0, 300));
      const archive = ex.json<OrganizationArchive>();
      assert.deepEqual(archive.workspaces, [a.ws]);
      assert.ok(archive.files.some((f) => f.path === `workspaces/${a.ws}/record.json`));
      assert.ok(
        archive.files.some((f) => f.path.startsWith(`workspaces/${a.ws}/data/sources/`)),
        'the uploaded source',
      );
      assert.ok(
        archive.files.some((f) => f.path.startsWith('org/audit/')),
        "the organization's audit log",
      );
      // import into a fresh instance, then export again there: the same files
      await withTempDir('xo-p2-import-', async (dir2) => {
        const config = { dataRootDir: join(dir2, 'd') } as never;
        const store = new FsWorkspaceStore(new LocalFsBlobStore(join(dir2, 'w')));
        const r = await importOrganization(config, store, archive);
        assert.deepEqual([r.orgId, r.workspaces], [a.org, 1]);
        await assert.rejects(importOrganization(config, store, archive), /already exists/);
        const b = await TestServer.start({ workspaceDataDir: join(dir2, 'd'), workspacesDir: join(dir2, 'w') });
        try {
          const again = (await b.request('POST', `/organizations/${a.org}/export`, {})).json<OrganizationArchive>();
          const strip = (x: OrganizationArchive) =>
            x.files.map((f) => `${f.path} ${f.sha256}`).filter((l) => !l.startsWith('org/audit/') && !l.includes('/data/audit/'));
          assert.deepEqual(strip(again), strip(archive));
          const ws = await b.request('GET', `/workspaces/${a.ws}`);
          assert.equal(ws.status, 200, 'the owner reaches the restored workspace');
        } finally {
          await b.stop();
        }
      });
    } finally {
      await a.server.stop();
    }
  });
});

test('P-2: deletion: closed during the grace period, cancellable, then removed from the store', async () => {
  await withTempDir('xo-p2-delete-', async (dir) => {
    const a = await populated(dir);
    try {
      assert.equal((await a.server.request('POST', `/organizations/${a.org}/deletion`, { confirmName: 'nope' })).status, 400);
      const del = await a.server.request('POST', `/organizations/${a.org}/deletion`, { confirmName: 'Acme' });
      assert.equal(del.status, 202, del.bodyText);
      // the organization says it is going, and when (Studio shows it with a way to cancel)
      const shown = (await a.server.request('GET', `/organizations/${a.org}`)).json<{
        deletion?: { purgeAfter: string; certificateId?: string };
      }>();
      assert.equal(shown.deletion?.purgeAfter, del.json<{ deletion: { purgeAfter: string } }>().deletion.purgeAfter);
      assert.match(shown.deletion?.certificateId ?? '', /^del_[0-9a-f]{20}$/);
      // closed: every workspace is gone from view, but nothing is removed and an owner can still export or cancel
      assert.equal((await a.server.request('GET', `/workspaces/${a.ws}`)).status, 404);
      assert.equal((await a.server.request('POST', `/organizations/${a.org}/export`, {})).status, 200);
      assert.equal((await a.server.request('DELETE', `/organizations/${a.org}/deletion`)).status, 200);
      assert.equal((await a.server.request('GET', `/workspaces/${a.ws}`)).status, 200, 'cancelled: open again');
      assert.equal((await a.server.request('POST', `/organizations/${a.org}/deletion`, { confirmName: 'Acme' })).status, 202);
      const config = { dataRootDir: join(dir, 'd') } as never;
      const store = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'w')));
      // not before the grace period ends
      assert.deepEqual(await purgeDueOrganizations(config, store, undefined, new Date()), []);
      assert.ok((await stat(join(dir, 'd', a.ws))).isDirectory());
      const later = new Date(Date.now() + 15 * 86_400_000);
      // S9: the purge now erases completely and certifies it under the id given when the deletion was asked for
      const done = await purgeDueOrganizations(config, store, undefined, later, {});
      assert.deepEqual(
        done.map((d) => [d.orgId, d.workspaces, d.complete]),
        [[a.org, 1, true]],
      );
      assert.match(done[0]!.certificateId, /^del_[0-9a-f]{20}$/);
      // read the store: nothing of the organization remains
      await assert.rejects(stat(join(dir, 'd', a.ws)), 'the workspace files');
      await assert.rejects(stat(join(dir, 'd', '_orgs', a.org)), 'the organization: record, audit log and database');
      assert.equal((await store.get(a.ws)).ok, false, 'the workspace record');
      const left = await readdir(join(dir, 'd'));
      assert.ok(!left.includes(a.ws));
      assert.equal((await a.server.request('GET', `/organizations/${a.org}`)).status, 404);
    } finally {
      await a.server.stop();
    }
  });
});
