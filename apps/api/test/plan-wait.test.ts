/**
 * G2e — a plan that waits between steps: "wait 3 working days, then send" waits after the approval until the right day, keeps
 * that moment across a restart, and sends once it has come.
 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { recoverConstructedRuns, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';

type Run = { runId: string; state: string; waitingUntil?: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };

test('G2e: wait 3 working days after approval, across a restart, then go on', async () => {
  await withTempDir('xo-g2e-', async (dir) => {
    const dataDir = join(dir, 'data');
    const opts = { workspaceDataDir: dataDir, workspacesDir: join(dir, 'ws') };
    let server = await TestServer.start(opts);
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=customers.csv`,
        Buffer.from('Customer No,Customer,Email,Balance\nC-1,Corner Cafe,cafe@corner.example,1200\n'),
      );
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Email every customer their balance, wait 3 working days, then send it',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; digest: string; trace: { steps: string[]; plan?: { wait?: unknown } } }[] }>()
        .designs[0]!;
      assert.deepEqual(d.trace.plan?.wait, { workingDays: 3, at: '09:00', timezone: 'UTC' });
      assert.ok(
        d.trace.steps.some((s) => s === 'Then wait 3 working days (to 09:00, UTC) before sending'),
        d.trace.steps.join(' | '),
      );
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const a = run.waitingFor[0]!;
      const decidedAt = Date.now();
      const dec = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
      assert.equal(dec.status, 200, dec.bodyText);
      const after = dec.json<{ run: Run }>().run;
      assert.equal(after.state, 'waiting', 'approved, and now waiting for the day');
      const until = Date.parse(after.waitingUntil!);
      const day = new Date(until);
      assert.equal(day.toISOString().slice(11, 16), '09:00');
      assert.ok(day.getUTCDay() >= 1 && day.getUTCDay() <= 5, 'a working day');
      assert.ok(until - decidedAt > 2 * 86_400_000 && until - decidedAt < 6 * 86_400_000);

      // a restart: the same moment, still waiting
      await server.stop();
      server = await TestServer.start(opts);
      const again = (await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: Run }>().run;
      assert.equal(again.state, 'waiting');
      assert.equal(again.waitingUntil, after.waitingUntil);

      const deps = schedulerDepsFrom(opts.workspacesDir, dataDir, {
        permissionManager: undefined as never,
        audit: { tryRecord: async () => true } as never,
        packageTrustPolicy: undefined as never,
      });
      // before the day: the sweep leaves it waiting
      assert.equal((await recoverConstructedRuns(deps)).find((p) => p.runId === run.runId)?.state ?? 'waiting', 'waiting');
      // the day comes: the sweep that picks up due runs carries it on
      mock.timers.enable({ apis: ['Date'], now: until + 60_000 });
      try {
        const picked = await recoverConstructedRuns(deps);
        assert.equal(picked.find((p) => p.runId === run.runId)?.state, 'completed', JSON.stringify(picked));
      } finally {
        mock.timers.reset();
      }
      assert.equal((await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: Run }>().run.state, 'completed');
    } finally {
      await server.stop();
    }
  });
});
