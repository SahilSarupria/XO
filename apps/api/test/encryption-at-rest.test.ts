// S4 (production-readiness register): hosted data is encrypted at rest by default, and an organization's own key can be rotated and
// revoked: revoked, nothing of it can be read; supplied again, everything can.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isSealed } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { encryptionMode } from '../src/protection/encryption.js';

const DOC = '# Renewals\n\nTarquin Vellodi renews on 3 March for 45,000.\n';
const KEY = randomBytes(32);

async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesUnder(p)));
    else out.push(p);
  }
  return out;
}

test('S4: on by default in production, off in development unless asked, and a bad value fails start-up', () => {
  assert.equal(encryptionMode({ NODE_ENV: 'production' }), 'on');
  assert.equal(encryptionMode({ XO_ENV: 'production' }), 'on');
  assert.equal(encryptionMode({}), 'off');
  assert.equal(encryptionMode({ XO_ENCRYPT_AT_REST: 'on' }), 'on');
  assert.throws(() => encryptionMode({ XO_ENCRYPT_AT_REST: 'yes' }), /XO_ENCRYPT_AT_REST/);
});

test('S4: documents, conversations and settings are sealed on disk, read normally through XO, and exported opened', async () => {
  await withTempDir('xo-s4-seal-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      workspacesDir: join(dir, 'w'),
      env: { XO_ENCRYPT_AT_REST: 'on' },
      credentials: { masterKey: randomBytes(32), clients: {} } as never,
    });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', '/workspaces', { name: 'Ops', orgId: org })).json<{ workspaceId: string }>().workspaceId;
      const up = await server.request('POST', `/workspaces/${ws}/sources?filename=renewals.md`, Buffer.from(DOC));
      assert.equal(up.status, 201, up.bodyText);
      const sourceId = up.json<{ sourceId: string }>().sourceId;
      assert.equal((await server.request('POST', `/workspaces/${ws}/chats`, {})).status, 201);
      assert.equal(
        (await server.request('PUT', `/workspaces/${ws}/settings`, { notifications: { onWorkflowComplete: true } })).status,
        200,
      );

      // on disk: nothing in the sealed areas is readable, and the document's words are nowhere
      let sealed = 0;
      for (const area of ['sources', 'state']) {
        for (const f of await filesUnder(join(dir, 'd', ws, area))) {
          const bytes = await readFile(f);
          assert.ok(isSealed(bytes), `${f} is sealed`);
          assert.ok(!bytes.includes(Buffer.from('Vellodi')), `${f} does not hold the text`);
          sealed++;
        }
      }
      assert.ok(sealed >= 4, `sealed files: ${sealed}`);
      // through XO: everything reads as before
      const content = await server.request('GET', `/workspaces/${ws}/sources/${sourceId}/content`);
      assert.equal(content.status, 200, content.bodyText);
      assert.equal(content.bodyText, DOC);
      const settings = (await server.request('GET', `/workspaces/${ws}/settings`)).json<{
        settings: { notifications: { onWorkflowComplete: boolean } };
      }>();
      assert.equal(settings.settings.notifications.onWorkflowComplete, true);
      // the export carries the opened document (it is restored on another instance under that instance's keys), and no data key
      const ex = (await server.request('POST', `/organizations/${org}/export`, {})).json<{ files: { path: string; base64: string }[] }>();
      const doc = ex.files.find((f) => f.path.startsWith(`workspaces/${ws}/data/sources/`) && f.path.endsWith('/content'));
      assert.equal(Buffer.from(doc!.base64, 'base64').toString('utf8'), DOC);
      assert.ok(!ex.files.some((f) => f.path.includes('/keys/')));
    } finally {
      await server.stop();
    }
  });
});

test('S4: the organization installs its own key, rotates, revokes (locked: 423), and restores by supplying the same key', async () => {
  await withTempDir('xo-s4-keys-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      workspacesDir: join(dir, 'w'),
      env: { XO_ENCRYPT_AT_REST: 'on' },
      credentials: { masterKey: randomBytes(32), clients: {} } as never,
    });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', '/workspaces', { name: 'Ops', orgId: org })).json<{ workspaceId: string }>().workspaceId;
      const sourceId = (await server.request('POST', `/workspaces/${ws}/sources?filename=renewals.md`, Buffer.from(DOC))).json<{
        sourceId: string;
      }>().sourceId;
      const read = () => server.request('GET', `/workspaces/${ws}/sources/${sourceId}/content`);
      const before = (await server.request('GET', `/organizations/${org}/encryption`)).json<{
        atRest: string;
        key: { mode: string };
        workspaces: { wrappedBy: string; readable: boolean }[];
      }>();
      assert.deepEqual([before.atRest, before.key.mode, before.workspaces[0]!.wrappedBy], ['on', 'instance', 'instance']);

      // a weak key is refused; a good one is installed and wraps every data key
      assert.equal(
        (await server.request('PUT', `/organizations/${org}/encryption/key`, { key: Buffer.alloc(32, 7).toString('base64') })).status,
        400,
      );
      const put = await server.request('PUT', `/organizations/${org}/encryption/key`, { key: KEY.toString('base64') });
      assert.equal(put.status, 200, put.bodyText);
      assert.equal(put.json<{ rewrapped: number }>().rewrapped, 1);
      const keyId = put.json<{ keyId: string }>().keyId;
      assert.equal((await read()).bodyText, DOC, 'readable under the organization key');
      // the key is never stored in the clear
      for (const f of await filesUnder(join(dir, 'd'))) assert.ok(!(await readFile(f)).includes(KEY), `${f} holds the raw key`);

      // rotation: a new data key, everything resealed, old keys retired
      const rot = await server.request('POST', `/organizations/${org}/encryption/rotate`, {});
      assert.equal(rot.status, 200, rot.bodyText);
      const r = rot.json<{ resealed: number; retired: number }>();
      assert.ok(r.resealed >= 2 && r.retired === 1, rot.bodyText);
      assert.equal((await read()).bodyText, DOC, 'readable after rotation');

      // revocation: locked
      assert.equal((await server.request('DELETE', `/organizations/${org}/encryption/key`, { confirmName: 'nope' })).status, 400);
      const del = await server.request('DELETE', `/organizations/${org}/encryption/key`, { confirmName: 'Acme' });
      assert.equal(del.status, 200, del.bodyText);
      const locked = await read();
      assert.equal(locked.status, 423, locked.bodyText);
      assert.match(locked.bodyText, /XO_ENCRYPTION_KEY_REVOKED/);
      const write = await server.request('POST', `/workspaces/${ws}/sources?filename=more.md`, Buffer.from('# more'));
      assert.notEqual(write.status, 201, 'nothing new is written under a revoked key');
      // a different key does not restore it
      const wrong = await server.request('PUT', `/organizations/${org}/encryption/key`, { key: randomBytes(32).toString('base64') });
      assert.equal(wrong.status, 423, wrong.bodyText);
      // the same key restores everything
      const back = await server.request('PUT', `/organizations/${org}/encryption/key`, { key: KEY.toString('hex') });
      assert.equal(back.status, 200, back.bodyText);
      assert.deepEqual([back.json<{ keyId: string }>().keyId, back.json<{ restored: boolean }>().restored], [keyId, true]);
      assert.equal((await read()).bodyText, DOC, 'readable again');
      const log = (await server.request('GET', `/organizations/${org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      for (const e of ['organization.key_installed', 'organization.keys_rotated', 'organization.key_revoked'])
        assert.ok(log.includes(e), e);
      assert.ok((await stat(join(dir, 'd', ws, 'keys', 'data-keys.json'))).isFile());
    } finally {
      await server.stop();
    }
  });
});
