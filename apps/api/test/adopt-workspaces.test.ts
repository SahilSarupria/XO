/**
 * O13 — workspaces from before organizations are moved into one by an operator, and metered from then on: by default each into
 * its owner's personal organization, or all into one named; their people keep access; a dry run changes nothing; a workspace
 * that already has an organization is never moved.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { adoptLegacyWorkspaces } from '../src/organizations/adopt.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { organizationStoreFor } from '../src/organizations/organization.js';

test('O13: legacy workspaces move into their owners’ organizations, keep their people, and are metered', async () => {
  await withTempDir('xo-o13-', async (dir) => {
    const dataRootDir = join(dir, 'd');
    const workspacesDir = join(dir, 'w');
    const server = await TestServer.start({ workspaceDataDir: dataRootDir, workspacesDir }, 'owner-1');
    try {
      const store = new FsWorkspaceStore(new LocalFsBlobStore(workspacesDir));
      // two workspaces from before organizations: one with a member, and 3 MB of data in it
      const a = await store.create('owner-1', { name: 'Old desk' });
      assert.ok(a.ok);
      const legacy = a.value;
      await store.update(legacy.workspaceId, {
        members: [{ identityId: 'member-1', role: 'author', addedAt: new Date().toISOString() } as never],
      });
      await mkdir(join(dataRootDir, legacy.workspaceId, 'sources'), { recursive: true });
      await writeFile(join(dataRootDir, legacy.workspaceId, 'sources', 'blob'), Buffer.alloc(3 * 1_048_576));
      const b = await store.create('owner-2', { name: 'Other old desk' });
      assert.ok(b.ok);
      // and one made today, already in an organization
      const today = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string; orgId?: string }>();
      assert.ok(today.orgId !== undefined);

      const deps = { dataConfig: { dataRootDir } as never, workspaceStore: store };
      const dry = await adoptLegacyWorkspaces(deps, { dryRun: true });
      assert.deepEqual(
        dry.map((x) => [x.workspaceId, x.moved]).sort(),
        [
          [legacy.workspaceId, false],
          [b.value.workspaceId, false],
        ].sort(),
      );
      assert.equal(dry.find((x) => x.workspaceId === legacy.workspaceId)!.storageBytes >= 3 * 1_048_576, true);
      assert.equal(
        (await store.get(legacy.workspaceId)).ok && ((await store.get(legacy.workspaceId)) as { value: { orgId?: string } }).value.orgId,
        undefined,
        'a dry run changes nothing',
      );

      const moved = await adoptLegacyWorkspaces(deps, { by: 'operator:test' });
      assert.equal(moved.length, 2);
      assert.ok(moved.every((m) => m.moved));
      const m1 = moved.find((m) => m.workspaceId === legacy.workspaceId)!;
      // the owner's personal organization: the one their new workspace went into
      assert.equal(m1.orgId, today.orgId);
      assert.deepEqual(m1.membersAdded, ['member-1']);
      const org = (await organizationStoreFor(dataRootDir).get(m1.orgId))!;
      assert.ok(
        org.members.some((x) => x.identityId === 'member-1'),
        'its member is a member of the organization, so keeps access',
      );
      // metered: the organization's storage now counts the old workspace
      const usage = (await server.request('GET', `/organizations/${m1.orgId}/usage`)).json<{ meters: { limit: string; used: number }[] }>();
      const storage = usage.meters.find((x) => x.limit === 'storageBytes')!.used;
      assert.ok(storage >= 3 * 1_048_576, JSON.stringify(usage));
      // listed with the organization, and nothing is left to move; a second pass moves nothing
      const listed = (await server.request('GET', `/organizations/${m1.orgId}/workspaces`)).bodyText;
      assert.match(listed, new RegExp(legacy.workspaceId));
      assert.deepEqual(await adoptLegacyWorkspaces(deps), []);
      // never moved out of an organization
      const again = await store.adoptIntoOrganization!(legacy.workspaceId, 'org_' + '0'.repeat(24));
      assert.equal(again.ok, false);
    } finally {
      await server.stop();
    }
  });
});

test('O13: --into puts every legacy workspace into one named organization; an unknown one is refused', async () => {
  await withTempDir('xo-o13b-', async (dir) => {
    const dataRootDir = join(dir, 'd');
    const store = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'w')));
    const x = await store.create('p-1', {});
    const y = await store.create('p-2', {});
    assert.ok(x.ok && y.ok);
    const org = await organizationStoreFor(dataRootDir).create({ name: 'Firm', createdBy: 'p-1' });
    const deps = { dataConfig: { dataRootDir } as never, workspaceStore: store };
    await assert.rejects(adoptLegacyWorkspaces(deps, { into: 'org_' + 'f'.repeat(24) }), /no organization/);
    const moved = await adoptLegacyWorkspaces(deps, { into: org.orgId });
    assert.ok(moved.every((m) => m.orgId === org.orgId && m.moved));
    const after = (await organizationStoreFor(dataRootDir).get(org.orgId))!;
    assert.ok(after.members.some((m) => m.identityId === 'p-2'));
  });
});
