/**
 * V2 — approvals for real teams on workflows built from goals: a 2-of-3 quorum on what each person was shown, never the person
 * who started the run, an approval handed to someone (who alone decides it then), and escalation after a due time. In a sandbox
 * (D7), so sending needs no mail connection and nothing leaves.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { escalateDue, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';

type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };

test('V2: a quorum of two, not the starter, reassignment, and escalation after the due time', async () => {
  await withTempDir('xo-v2-', async (dir) => {
    const opts = { workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w') };
    const server = await TestServer.start(opts);
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Firm' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
        .workspace.workspaceId;
      const base = `/workspaces/${ws}`;
      const key: Record<string, string> = {};
      for (const id of ['rev-a', 'rev-b', 'rev-c']) {
        await server.request('POST', `/organizations/${org}/members`, { identityId: id, role: 'member' });
        const m = await server.request('POST', `${base}/members`, { identityId: id, role: 'reviewer' });
        assert.equal(m.status, 201, m.bodyText);
        key[id] = TestServer.authHeader((await server.issueAdditionalIdentity(id)).apiKey);
      }
      await server.request(
        'POST',
        `${base}/sources?filename=clients.csv`,
        Buffer.from('Client,Email\nAsha Rao,asha@a.example\nRavi Shah,ravi@a.example\n'),
      );
      const d = (await server.request('POST', `${base}/workflow-designs`, { goal: 'Email every client a reminder' })).json<{
        designs: { designId: string; digest: string }[];
      }>().designs[0]!;
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;

      assert.equal(
        (await server.request('PUT', `${W}/approval-policy`, { quorum: 2, approvers: ['rev-a', 'nobody'] })).status,
        400,
        'members only',
      );
      assert.equal((await server.request('PUT', `${W}/approval-policy`, { quorum: 3, approvers: ['rev-a', 'rev-b'] })).status, 400);
      const set = await server.request('PUT', `${W}/approval-policy`, {
        quorum: 2,
        approvers: ['rev-a', 'rev-b', 'rev-c'],
        notStarter: true,
        dueHours: 4,
        escalateTo: 'rev-c',
      });
      assert.equal(set.status, 200, set.bodyText);

      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const a = run.waitingFor[0]!;
      const decideAs = (who: string | undefined, x = a) =>
        server.request(
          'POST',
          `${W}/runs/${x.runId}/approvals/${x.approvalId}`,
          { action: 'approve', digest: x.digest },
          who === undefined ? undefined : key[who],
        );
      const mine = await decideAs(undefined);
      assert.equal(mine.status, 403, 'the owner is not an approver (and started the run)');
      const first = await decideAs('rev-a');
      assert.equal(first.status, 202, first.bodyText);
      assert.deepEqual(first.json<{ votes: { have: number; need: number } }>().votes.have, 1);
      assert.equal(
        (await server.request('GET', `${base}/sandbox`)).json<{ total: number }>().total,
        0,
        'one approval of two sends nothing',
      );
      assert.equal((await decideAs('rev-a')).status, 412, 'the same person twice is not two');
      const second = await decideAs('rev-b');
      assert.equal(second.status, 200, second.bodyText);
      assert.equal(second.json<{ run: Run }>().run.state, 'completed');
      assert.equal((await server.request('GET', `${base}/sandbox`)).json<{ total: number }>().total, 2);

      // escalation: a run waiting past four hours is handed to rev-c, who is told
      await server.request('PUT', `${W}/approval-policy`, {
        quorum: 1,
        approvers: ['rev-a', 'rev-b', 'rev-c'],
        dueHours: 4,
        escalateTo: 'rev-c',
      });
      await server.request('POST', `${base}/sources?filename=clients2.csv`, Buffer.from('Client,Email\nMeera Iyer,meera@a.example\n'));
      const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const b = run2.waitingFor[0]!;
      const deps = schedulerDepsFrom(opts.workspacesDir, opts.workspaceDataDir, {
        permissionManager: undefined as never,
        audit: { tryRecord: async () => true } as never,
        packageTrustPolicy: undefined as never,
      });
      assert.equal(await escalateDue(deps, new Date(Date.now() + 60_000), true), 0, 'not yet due');
      // V9: the task is in each approver's list with its due time; not in the list of someone who may not decide it
      type Task = { runId: string; approvalId: string; dueAt?: string; overdue?: boolean; mine: boolean; assignedTo?: string };
      const tasksOf = async (who: string | undefined) =>
        (await server.request('GET', `${base}/tasks`, undefined, who === undefined ? undefined : key[who])).json<{ tasks: Task[] }>().tasks;
      const ta = (await tasksOf('rev-a')).find((t) => t.approvalId === b.approvalId);
      assert.ok(ta !== undefined && ta.dueAt !== undefined && ta.overdue === false && ta.mine === false, JSON.stringify(ta));
      assert.equal((await tasksOf(undefined)).length, 0, 'the owner is not an approver');
      // V9: three quarters of the way to the due time, each approver is reminded, once
      await escalateDue(deps, new Date(Date.now() + 3.5 * 3_600_000), true);
      await escalateDue(deps, new Date(Date.now() + 3.6 * 3_600_000), true);
      const reminded = (await server.request('GET', `${base}/audit/events?event=approval.reminded`)).json<{
        entries: { detail?: { to?: string } }[];
      }>();
      const toWhom = reminded.events.map((e) => e.detail?.to).sort();
      assert.deepEqual(toWhom, ['rev-a', 'rev-b', 'rev-c']);
      const remindedA = (await server.request('GET', `${base}/notifications`, undefined, key['rev-a'])).json<{
        notifications: { kind: string }[];
      }>();
      assert.ok(remindedA.notifications.some((n) => n.kind === 'assigned_to_you'));
      assert.equal(await escalateDue(deps, new Date(Date.now() + 5 * 3_600_000), true), 1);
      assert.equal(await escalateDue(deps, new Date(Date.now() + 6 * 3_600_000), true), 0, 'once');
      const theirs = (await server.request('GET', `${base}/notifications`, undefined, key['rev-c'])).json<{
        notifications: { kind: string }[];
      }>();
      assert.ok(theirs.notifications.some((n) => n.kind === 'assigned_to_you'));
      const other = await decideAs('rev-a', b);
      assert.equal(other.status, 403, 'assigned to rev-c now');
      assert.match(other.bodyText, /assigned to someone else/);
      // V9: once escalated, it is rev-c's task first, and gone from rev-a's list
      const tc = (await tasksOf('rev-c'))[0]!;
      assert.deepEqual([tc.approvalId, tc.mine, tc.assignedTo], [b.approvalId, true, 'rev-c']);
      assert.equal((await tasksOf('rev-a')).length, 0);

      // rev-c hands it on to rev-b, who decides it
      const handed = await server.request('POST', `${W}/runs/${b.runId}/approvals/${b.approvalId}/assign`, { to: 'rev-b' }, key['rev-c']);
      assert.equal(handed.status, 200, handed.bodyText);
      const done = await decideAs('rev-b', b);
      assert.equal(done.status, 200, done.bodyText);
      assert.equal(done.json<{ run: Run }>().run.state, 'completed');
    } finally {
      await server.stop();
    }
  });
});
