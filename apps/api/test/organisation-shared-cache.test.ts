/**
 * K17 — the organisation model is derived once for every process serving a workspace: kept with the workspace's state under the
 * digest of what it was derived from, read by a process that has not derived it, and derived again only when that digest changes.
 * A second process is a server whose memory has nothing; the model written by the first is what it serves.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { invalidateOrganisation } from '../src/organisation/organisation.js';
import { workspaceStateStore } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';

const FLATS = xlsx('Sheet1', [
  ['Unit Code', 'Occupier Name', 'Contact', 'Lease Ends', 'Monthly Amount'],
  ['U-101', 'Rhea Kapoor', 'rhea@home.example', '2026-09-30', 1800],
  ['U-102', 'Sam Okafor', 'sam@home.example', '2027-01-31', 2100],
  ['U-103', 'Tara Singh', 'tara@home.example', '2026-12-31', 1650],
]);
const CONTRACTORS = xlsx('Contractors', [
  ['Firm', 'Trade Email', 'Rate'],
  ['Brightwire', 'jobs@brightwire.example', 40],
  ['Pipeworks', 'desk@pipeworks.example', 45],
  ['Roofline', 'hello@roofline.example', 50],
]);

type Org = { organisation: { entityTypes: { id: string; name: string }[] } };

test('K17: one process derives the model, another serves it from the workspace, and a change derives it again', async () => {
  await withTempDir('xo-org-shared-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const w = (await server.request('POST', '/workspaces', {})).json<WorkspaceRecord>();
      const base = `/workspaces/${w.workspaceId}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=flats.xlsx`, Buffer.from(FLATS))).status, 201);
      const names = async () =>
        (await server.request('GET', `${base}/organisation`))
          .json<Org>()
          .organisation.entityTypes.map((e) => e.name)
          .sort();
      const first = await names();
      assert.equal(first.length, 1, JSON.stringify(first));

      // what the first process wrote: the model and the digest it was derived under
      const state = workspaceStateStore(w, { dataRootDir: dir });
      const kept = await state.get('organisation/model.json');
      assert.ok(kept.ok, 'the model is kept with the workspace');
      const persisted = JSON.parse(new TextDecoder().decode(kept.value)) as {
        derivation: string;
        key: string;
        model: { entityTypes: { name: string }[] };
      };
      assert.match(persisted.key, /^[0-9a-f]{64}$/);
      assert.deepEqual(persisted.model.entityTypes.map((e) => e.name).sort(), first);

      // another process: nothing in memory. It serves what is kept (marked here so the test can tell it was not derived again)
      persisted.model.entityTypes[0]!.name = 'Served from the shared model';
      const r = await state.replace('organisation/model.json', JSON.stringify(persisted), { contentType: 'application/json' });
      assert.ok(r.ok);
      invalidateOrganisation(w.workspaceId);
      assert.deepEqual(await names(), ['Served from the shared model']);

      // kept by another version of the derivation: never served
      invalidateOrganisation(w.workspaceId);
      await state.replace('organisation/model.json', JSON.stringify({ ...persisted, derivation: 'organisation-model/0' }), {
        contentType: 'application/json',
      });
      assert.deepEqual(await names(), first, 'derived again');

      // the workspace changes: the digest changes, the model is derived again and kept anew
      assert.equal((await server.request('POST', `${base}/sources?filename=contractors.xlsx`, Buffer.from(CONTRACTORS))).status, 201);
      invalidateOrganisation(w.workspaceId);
      const after = await names();
      assert.equal(after.length, 2, JSON.stringify(after));
      const again = await state.get('organisation/model.json');
      assert.ok(again.ok);
      const next = JSON.parse(new TextDecoder().decode(again.value)) as { key: string; model: { entityTypes: unknown[] } };
      assert.notEqual(next.key, persisted.key);
      assert.equal(next.model.entityTypes.length, 2);
    } finally {
      await server.stop();
    }
  });
});
