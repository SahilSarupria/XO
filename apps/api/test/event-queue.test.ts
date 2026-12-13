/**
 * RT10 — events that arrive while a plan's previous run waits for a person are queued, not skipped: up to the limit, started in
 * order once the run before them has finished; one past the limit is refused with the reason.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDuePlans, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';
import { TestServer, withTempDir } from './test-helpers.js';

type Run = { runId: string; state: string; trigger?: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };

test('RT10: a scheduled plan queues each slot behind the run that still waits, runs them in order, and refuses one past the limit', async () => {
  await withTempDir('xo-rt10-', async (dataDir) => {
    await withTempDir('xo-rt10-ws-', async (workspacesDir) => {
      const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir }, 'desk@club.example');
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        await server.request(
          'POST',
          `${base}/sources?filename=members.csv`,
          Buffer.from('Member No,Member,Email\nM-1,Asha Rao,asha@club.example\nM-2,Ben Ortiz,ben@club.example\n'),
        );
        const made = await server.request('POST', `${base}/workflow-designs`, {
          goal: 'Every day at 7am, email every member a reminder',
          timezone: 'UTC',
        });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{ designs: { designId: string; digest: string; trace: { steps: string[] } }[] }>().designs[0]!;
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        process.env['XO_EVENT_QUEUE_MAX'] = '2';
        const deps = schedulerDepsFrom(workspacesDir, dataDir, {
          permissionManager: undefined as never,
          audit: { tryRecord: async () => true } as never,
          packageTrustPolicy: undefined as never,
        });
        const at = (iso: string) => new Date(iso);
        const runs = async () => (await server.request('GET', `${W}/runs`)).json<{ runs: Run[] }>().runs;
        const outcome = async () =>
          (await server.request('GET', `${W}/triggers`)).json<{ triggers: { lastOutcome?: string } }>().triggers.lastOutcome ?? '';

        await runDuePlans(deps, at('2026-07-01T06:00:00Z')); // the first look records where things stand
        assert.equal(await runDuePlans(deps, at('2026-07-01T07:01:00Z')), 1);
        const first = (await runs())[0]!;
        assert.equal(first.state, 'waiting', JSON.stringify(first));

        // two more slots while it waits: queued, not skipped
        assert.equal(await runDuePlans(deps, at('2026-07-02T07:01:00Z')), 0);
        assert.match(await outcome(), /^queued \(1 waiting\)/);
        assert.equal(await runDuePlans(deps, at('2026-07-03T07:01:00Z')), 0);
        assert.match(await outcome(), /^queued \(2 waiting\)/);
        // one past the limit: refused, with the reason
        assert.equal(await runDuePlans(deps, at('2026-07-04T07:01:00Z')), 0);
        assert.match(await outcome(), /^refused: 2 events are already waiting .* \(the limit is 2\)/);
        assert.equal((await runs()).length, 1);

        // the person decides; at the next tick the oldest queued slot starts, and only one at a time
        const a = (await server.request('GET', `${W}/runs/${first.runId}`)).json<{ run: Run }>().run.waitingFor[0]!;
        const dec = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
        assert.equal(dec.status, 200, dec.bodyText);
        assert.equal(await runDuePlans(deps, at('2026-07-04T08:00:00Z')), 1);
        assert.equal(await runDuePlans(deps, at('2026-07-04T08:01:00Z')), 0, 'the second waits for the first queued run');
        const after = await runs();
        assert.equal(after.length, 2);
        assert.ok(after.every((r) => r.trigger === 'schedule'));
      } finally {
        delete process.env['XO_EVENT_QUEUE_MAX'];
        await server.stop();
      }
    });
  });
});
