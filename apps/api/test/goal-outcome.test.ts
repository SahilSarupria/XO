/**
 * G13 — after a run, its outcome against the goal: "3 of 5 members had their email; 1 bounced; 1 no address", with what to do next.
 * Run in a sandbox (D7), so sending needs no mail connection and nothing leaves.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { recordMessageBounce } from '../src/goals/operations.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { nounOf } from '../src/goals/outcome.js';

type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };
type Outcome = {
  goal: string;
  headline: string;
  measure: { kind: string; target: number; reached: number; noun: string };
  gaps: { reason: string; count: number; labels: string[] }[];
  complete: boolean;
  next: { action: string; say: string }[];
};

const MEMBERS =
  'Member,Email,Plan\nNoor Achebe,noor@climb.example,Gold\nOtto Lind,otto@climb.example,Silver\nPia Ray,pia@climb.example,Gold\nQuin Doyle,,Gold\nRia Sen,ria@climb.example,Silver\n';

test('G13: the outcome against the goal, its gaps by reason, and the next steps', async () => {
  await withTempDir('xo-g13-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Climb' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
        .workspace.workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Email every member a reminder about their plan' });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; digest: string; trace: { plan?: unknown } }[] }>().designs[0]!;
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const a = run.waitingFor[0]!;
      // before approval: nothing has gone, and the outcome is not given for a run that has not finished
      const waiting = (await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: { outcome?: Outcome } }>().run;
      assert.equal(waiting.outcome, undefined);
      await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });

      // one of the four sent bounces (read from the mailbox)
      const box = (await server.request('GET', `${base}/sandbox`)).json<{ captured: { to: string[]; messageId: string }[] }>().captured;
      const otto = box.find((m) => m.to[0] === 'otto@climb.example')!;
      const w = await new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)).get(ws);
      assert.ok(w.ok);
      assert.equal(
        await recordMessageBounce({ workspace: w.value, dataConfig: { dataRootDir: dir } as never, env: {} }, wf, otto.messageId, {
          recipients: 1,
          status: '5.1.1',
        }),
        true,
      );

      const o = (await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: { outcome?: Outcome } }>().run.outcome!;
      assert.ok(o !== undefined, 'a finished run has its outcome');
      assert.equal(o.goal, 'Email every member a reminder about their plan');
      assert.deepEqual(o.measure, { kind: 'emails', target: 5, reached: 3, noun: 'members' });
      assert.equal(o.headline, '3 of 5 members had their email; 1 bounced; 1 no address.');
      assert.deepEqual(
        o.gaps.map((g) => [g.reason.split(' (')[0], g.labels]),
        [
          ['bounced', ['Otto Lind']],
          ['no address', ['Quin Doyle']],
        ],
      );
      assert.equal(o.complete, false);
      assert.deepEqual(
        o.next.map((n) => n.action),
        ['fix_and_run_again'],
      );
      assert.match(o.next[0]!.say, /Correct 2 rows in the source \(1 bounced, 1 without an address\), then run it again/);

      // a second run sends nothing twice: the three that went count as reached, the bounced one stays a gap (and is not resent)
      const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      if (run2.waitingFor[0] !== undefined) {
        const b = run2.waitingFor[0];
        await server.request('POST', `${W}/runs/${b.runId}/approvals/${b.approvalId}`, { action: 'approve', digest: b.digest });
      }
      const o2 = (await server.request('GET', `${W}/runs/${run2.runId}`)).json<{ run: { outcome?: Outcome } }>().run.outcome!;
      assert.equal(o2.headline, '3 of 5 members had their email; 1 bounced; 1 no address.', JSON.stringify(o2));
      assert.equal((await server.request('GET', `${base}/sandbox`)).json<{ total: number }>().total, 4, 'nothing was sent twice');
    } finally {
      await server.stop();
    }
  });
});

test('G13: the noun comes from the list the goal is about', () => {
  const plan = (label: string) => ({ version: 'xo.goal-plan.v2', name: 'x', stages: [{ op: 'records', label, layout: [] }] }) as never;
  assert.equal(nounOf(plan('Sample - clients.csv')), 'clients');
  assert.equal(nounOf(plan('members.csv')), 'members');
  assert.equal(nounOf(plan('Q3 data.xlsx')), 'rows');
});
