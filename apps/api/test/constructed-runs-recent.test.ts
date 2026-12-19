/** G10 — one list of the latest runs of every workflow built from a goal, newest first, for Home and Activity. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

test('G10: the latest runs of every workflow built from a goal, in one list', async () => {
  await withTempDir('xo-g10-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const csv = 'Member,Email,City\nAsha Rao,asha@a.example,Pune\nRavi Shah,ravi@a.example,Mumbai\n';
      assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(csv))).status, 201);
      assert.deepEqual((await server.request('GET', `${base}/constructed-runs/recent`)).json<{ runs: unknown[] }>().runs, []);
      const d = (await server.request('POST', `${base}/workflow-designs`, { goal: 'List the members in Pune' })).json<{
        designs: { designId: string; digest: string }[];
      }>().designs[0]!;
      const wf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const run = await server.request('POST', `${base}/constructed-workflows/${wf}/runs`, {});
      assert.equal(run.status, 201, run.bodyText);
      const recent = (await server.request('GET', `${base}/constructed-runs/recent?limit=5`)).json<{
        runs: { workflowId: string; name: string; runId: string; state: string; trigger: string; waiting: number }[];
      }>().runs;
      assert.equal(recent.length, 1);
      assert.equal(recent[0]!.workflowId, wf);
      assert.ok(recent[0]!.name.length > 0);
      assert.equal(typeof recent[0]!.state, 'string');
    } finally {
      await server.stop();
    }
  });
});
