/**
 * RT11 — "email each client, and if they have not replied in 3 working days, remind them": the run sends, waits until a moment
 * fixed when the emails went (weekends and the workspace's holidays skipped), across a restart; then it drafts a reminder, in the
 * same thread, only for those whose email has no reply in a connected mailbox; a person approves them; they go once.
 * Run in a sandbox (D7), so sending needs no mail connection and nothing leaves.
 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { recoverConstructedRuns, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';

type Run = {
  runId: string;
  state: string;
  waitingUntil?: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
};
type Captured = { kind: string; to: string[]; subject: string; body: string; messageId: string; inReplyTo?: string };

const CLIENTS = 'Client,Email,Form\nAsha Rao,asha@a.example,KYC\nRavi Shah,ravi@a.example,KYC\nMeera Iyer,meera@a.example,KYC\n';

test('RT11: wait for replies, across a restart, then remind only those who did not reply, in their thread, once approved', async () => {
  await withTempDir('xo-rt11-', async (dir) => {
    const opts = { workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w') };
    let server = await TestServer.start(opts);
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Firm' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
        .workspace.workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=clients.csv`, Buffer.from(CLIENTS))).status, 201);
      // the workspace's holidays: a wait in working days skips them
      const today = new Date();
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const next = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1));
      assert.equal((await server.request('PUT', `${base}/settings`, { holidays: ['2026-13-01'] })).status, 400);
      assert.equal((await server.request('PUT', `${base}/settings`, { holidays: [iso(next)] })).status, 200);

      const goal = 'Email each client a request for their KYC form, and if they have not replied in 3 working days, remind them';
      const made = await server.request('POST', `${base}/workflow-designs`, { goal });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: { designId: string; digest: string; trace: { steps: string[]; plan?: { followUp?: { workingDays?: number } } } }[];
      }>().designs[0]!;
      assert.equal(d.trace.plan?.followUp?.workingDays, 3);
      assert.ok(
        d.trace.steps.some((s) => s.startsWith('Then wait 3 working days (to 09:00, UTC) for replies')),
        d.trace.steps.join(' | '),
      );
      const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const W = `${base}/constructed-workflows/${ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const a = run.waitingFor[0]!;
      const dec = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
      const after = dec.json<{ run: Run }>().run;
      assert.equal(after.state, 'waiting', 'sent, and now waiting for replies');
      const until = Date.parse(after.waitingUntil!);
      // three working days, the holiday not counted: at least four calendar days when it falls on a weekday
      const holidayIsWeekday = next.getUTCDay() >= 1 && next.getUTCDay() <= 5;
      assert.ok(until - Date.now() > (holidayIsWeekday ? 3 : 2) * 86_400_000, `${after.waitingUntil}`);
      const sent = (await server.request('GET', `${base}/sandbox`)).json<{ captured: Captured[] }>().captured;
      assert.equal(sent.length, 3);

      // Ravi replies in the thread (his mailbox message arrives as a source)
      const ravi = sent.find((m) => m.to[0] === 'ravi@a.example')!;
      const reply = [
        'From: ravi@a.example',
        'To: firm@a.example',
        `Subject: Re: ${ravi.subject}`,
        'Message-ID: <reply-1@a.example>',
        `In-Reply-To: ${ravi.messageId}`,
        `References: ${ravi.messageId}`,
        'Date: Mon, 14 Dec 2026 10:00:00 +0000',
        '',
        'Attached is my form.',
        '',
      ].join('\r\n');
      assert.equal((await server.request('POST', `${base}/sources?filename=reply.eml`, Buffer.from(reply))).status, 201);

      // a restart: still waiting, until the same moment
      await server.stop();
      server = await TestServer.start(opts);
      assert.equal((await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: Run }>().run.waitingUntil, after.waitingUntil);

      const deps = schedulerDepsFrom(opts.workspacesDir, opts.workspaceDataDir, {
        permissionManager: undefined as never,
        audit: { tryRecord: async () => true } as never,
        packageTrustPolicy: undefined as never,
      });
      mock.timers.enable({ apis: ['Date'], now: until + 60_000 });
      try {
        await recoverConstructedRuns(deps);
      } finally {
        mock.timers.reset();
      }
      const waiting = (await server.request('GET', `${W}/runs/${run.runId}`)).json<{ run: Run }>().run;
      assert.equal(waiting.state, 'waiting', JSON.stringify(waiting));
      const b = waiting.waitingFor[0]!;
      assert.match(
        b.summary,
        /2 reminders to those who have not replied: Asha Rao → asha@a\.example; Meera Iyer → meera@a\.example\. Replied: Ravi Shah\./,
      );
      assert.equal((await server.request('GET', `${base}/sandbox`)).json<{ total: number }>().total, 3, 'nothing goes before the approval');
      const done = await server.request('POST', `${W}/runs/${b.runId}/approvals/${b.approvalId}`, { action: 'approve', digest: b.digest });
      assert.equal(done.json<{ run: Run }>().run.state, 'completed', done.bodyText);
      const all = (await server.request('GET', `${base}/sandbox`)).json<{ captured: Captured[] }>().captured;
      assert.equal(all.length, 5);
      const reminders = all.filter((m) => /^Re: /.test(m.subject));
      assert.deepEqual(reminders.map((m) => m.to[0]).sort(), ['asha@a.example', 'meera@a.example']);
      const asha = sent.find((m) => m.to[0] === 'asha@a.example')!;
      assert.equal(reminders.find((m) => m.to[0] === 'asha@a.example')!.inReplyTo, asha.messageId, 'in the thread of the first email');
      assert.match(reminders[0]!.body, /A short reminder about my message below/);
    } finally {
      await server.stop();
    }
  });
});
