/**
 * K15 — a large folder syncs in full (past the old limits of 2,000 files and 8 folders deep); a second sync with 10 changed files
 * reads only those; two processes never sync one connection at once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { syncLease, SYNC_LEASE_MS } from '../src/source-connections/sync.js';
import { localFolderReader, DEFAULT_FOLDER_LIMITS } from '@xo/connect';

const FILES = Number(process.env['XO_TEST_SYNC_FILES'] ?? 2500);

test(`K15: ${FILES} files, 10 deep, sync in full; then 10 changed files are all a second sync reads`, async () => {
  await withTempDir('xo-k15-', async (dir) => {
    const allowed = join(dir, 'allowed');
    const folder = join(allowed, 'Drive');
    // ten folders deep, then files spread over 50 folders
    let deep = folder;
    for (let d = 0; d < 10; d++) deep = join(deep, `level${d}`);
    await mkdir(deep, { recursive: true });
    for (let i = 0; i < 50; i++) await mkdir(join(folder, `box${i}`), { recursive: true });
    await writeFile(join(deep, 'deepest.txt'), 'found at depth 10');
    for (let i = 0; i < FILES - 1; i++) await writeFile(join(folder, `box${i % 50}`, `note-${i}.txt`), `note ${i}`);

    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'data'),
      workspacesDir: join(dir, 'ws'),
      env: { XO_SOURCE_FOLDER_ROOTS: allowed },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const made = await server.request('POST', `${base}/source-connections`, { kind: 'local_folder', root: folder });
      assert.equal(made.status, 201, made.bodyText.slice(0, 500));
      type Detail = {
        connectionId: string;
        lastSync?: { outcome: string; added: number; changed: number; unchanged: number; truncated?: string };
      };
      const c = made.json<{ connection: Detail }>().connection;
      assert.equal(c.lastSync?.outcome, 'complete', JSON.stringify(c.lastSync));
      assert.equal(c.lastSync?.added, FILES);

      // ten files change (new bytes, a later time); the rest are untouched
      const later = new Date(Date.now() + 60_000);
      for (let i = 0; i < 10; i++) {
        const p = join(folder, `box${i % 50}`, `note-${i}.txt`);
        await writeFile(p, `note ${i}, edited`);
        await utimes(p, later, later);
      }
      const again = await server.request('POST', `${base}/source-connections/${c.connectionId}/sync`, {});
      assert.equal(again.status, 200, again.bodyText.slice(0, 500));
      const s = again.json<{ connection: Detail }>().connection.lastSync!;
      assert.equal(s.changed, 10);
      assert.equal(s.unchanged, FILES - 10);
      assert.equal(s.added, 0);
    } finally {
      await server.stop();
    }

    // what is read: a listing compares by size and time, and only the changed files are opened
    const reader = localFolderReader(folder, [allowed], new Set(['.txt']));
    const listing = await reader.list();
    assert.equal(listing.truncated, undefined);
    assert.equal(listing.items.length, FILES);
    assert.ok(
      listing.items.some((i) => i.key.endsWith('level9/deepest.txt')),
      'ten folders deep is listed',
    );
    assert.ok(DEFAULT_FOLDER_LIMITS.maxFiles >= 20_000 && DEFAULT_FOLDER_LIMITS.maxDepth >= 10);
    assert.equal(await readFile(join(deep, 'deepest.txt'), 'utf8'), 'found at depth 10');
  });
});

test('K15: one sync of a connection at a time across processes: a live lease is refused, a stale one is taken over', async () => {
  await withTempDir('xo-k15l-', async (dir) => {
    const deps = { workspace: { workspaceId: 'ws_lease' } as never, dataConfig: { dataRootDir: dir } as never };
    const first = await syncLease(deps, 'scn_1');
    assert.ok(first);
    assert.equal(await syncLease(deps, 'scn_1'), undefined, 'held: another process may not sync it');
    assert.ok(await syncLease(deps, 'scn_2'), 'another connection is free');
    await first();
    const again = await syncLease(deps, 'scn_1');
    assert.ok(again, 'released: free again');
    // a process that died holding it: its lease goes stale and is taken over
    const file = join(dir, 'ws_lease', 'state', 'source-connection-leases', 'scn_1.lease');
    const old = new Date(Date.now() - SYNC_LEASE_MS - 1000);
    await utimes(file, old, old);
    const taken = await syncLease(deps, 'scn_1');
    assert.ok(taken, 'a stale lease is taken over');
    await again(); // the old holder's release does not remove the new holder's lease
    assert.equal(await syncLease(deps, 'scn_1'), undefined);
    await taken();
  });
});
