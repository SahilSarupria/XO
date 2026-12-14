/**
 * O10 — listing a person's (or an organisation's) workspaces reads only theirs: with 10,000 workspaces on the instance, the 95th
 * percentile stays under 300 ms. Membership changes keep the index right; an instance written before the index builds it once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalFsBlobStore } from '@xo/storage';
import { withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;

test('O10: 10,000 workspaces; a person’s list and an organisation’s list stay under 300 ms at the 95th percentile', async () => {
  await withTempDir('xo-o10-', async (dir) => {
    const store = new FsWorkspaceStore(new LocalFsBlobStore(dir));
    const N = 10_000;
    for (let i = 0; i < N; i += 250)
      await Promise.all(Array.from({ length: 250 }, (_, k) => store.create(`person-${(i + k) % 5000}`, { orgId: `org_${(i + k) % 100}` })));
    const mine = await store.create('asha', { orgId: 'org_asha' });
    assert.ok(mine.ok);
    const times: number[] = [];
    for (let n = 0; n < 40; n++) {
      const t0 = performance.now();
      const r = await store.listByIdentity(n % 2 === 0 ? 'asha' : 'person-7');
      times.push(performance.now() - t0);
      assert.ok(r.ok && r.value.length >= 1);
    }
    for (let n = 0; n < 20; n++) {
      const t0 = performance.now();
      const r = await store.listByOrg('org_3');
      times.push(performance.now() - t0);
      assert.ok(r.ok && r.value.length === N / 100);
    }
    assert.ok(p95(times) < 300, `p95 ${p95(times).toFixed(1)} ms`);

    // membership: a person added sees it, one removed does not
    const ws = mine.ok ? mine.value.workspaceId : '';
    await store.update(ws, { members: [{ identityId: 'vikram', role: 'editor', addedAt: new Date().toISOString() } as never] });
    const added = await store.listByIdentity('vikram');
    assert.ok(added.ok);
    assert.deepEqual(
      added.value.map((w) => w.workspaceId),
      [ws],
    );
    await store.update(ws, { members: [] });
    const after = await store.listByIdentity('vikram');
    assert.ok(after.ok && after.value.length === 0);
    await store.remove(ws);
    const gone = await store.listByIdentity('asha');
    assert.ok(gone.ok && gone.value.length === 0);

    // an instance written before the index: built once, then the same answers
    await rm(join(dir, 'workspaces', 'index'), { recursive: true, force: true });
    const fresh = new FsWorkspaceStore(new LocalFsBlobStore(dir));
    const rebuilt = await fresh.listByOrg('org_3');
    assert.ok(rebuilt.ok && rebuilt.value.length === N / 100);
    const t0 = performance.now();
    await fresh.listByIdentity('person-7');
    assert.ok(performance.now() - t0 < 300);
  });
});
