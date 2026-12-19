/** V7 — every item a run set aside, across the workspace's workflows built from a goal, grouped by why. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

test('V7: rows a run did not write to are set aside, grouped by why, with the run they came from', async () => {
  await withTempDir('xo-v7-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const csv = 'Member,Email,City\nAsha Rao,asha@a.example,Pune\nRavi Shah,,Pune\nChen Wei,,Pune\nDina Shah,dina@a.example,Pune\n';
      assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(csv))).status, 201);
      const empty = (await server.request('GET', `${base}/exceptions`)).json<{ total: number; groups: unknown[] }>();
      assert.equal(empty.total, 0);
      const d = (await server.request('POST', `${base}/workflow-designs`, { goal: 'Email each member about the new timetable' })).json<{
        designs: { designId: string; digest: string }[];
      }>().designs[0]!;
      const wf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      assert.equal((await server.request('POST', `${base}/constructed-workflows/${wf}/runs`, {})).status, 201);
      const got = (await server.request('GET', `${base}/exceptions?days=7`)).json<{
        days: number;
        total: number;
        groups: { reason: string; kind: string; count: number; items: { workflowId: string; label: string; runId: string }[] }[];
      }>();
      assert.equal(got.days, 7);
      assert.equal(got.total, 2);
      assert.equal(got.groups.length, 1);
      assert.match(got.groups[0]!.reason, /no address in “Email”/);
      assert.equal(got.groups[0]!.kind, 'row');
      assert.deepEqual(got.groups[0]!.items.map((i) => i.label).sort(), ['Chen Wei', 'Ravi Shah']);
      assert.ok(got.groups[0]!.items.every((i) => i.workflowId === wf));
    } finally {
      await server.stop();
    }
  });
});
