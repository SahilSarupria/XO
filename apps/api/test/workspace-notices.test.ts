/**
 * U9 — the workspace's notifications by mail as its settings say: a decision waiting goes to those who may take it, a failed run
 * or a finished workflow to the admins, never to the person who did it, at most one of each kind every ten minutes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { FakeMailSink } from '../src/lifecycle/system-mail.js';
import { peopleStoreFor } from '../src/people/people-store.js';
import { classify, resetNoticeThrottle } from '../src/notifications/workspace-notices.js';
import type { AuditEntry } from '../src/audit/audit-entry.js';
import type { WorkspaceSettings } from '../src/settings/workspace-settings.js';

const on = { notifications: { onEscalation: true, onRunFailure: true, onWorkflowComplete: true } } as unknown as WorkspaceSettings;
const off = { notifications: { onEscalation: false, onRunFailure: false, onWorkflowComplete: false } } as unknown as WorkspaceSettings;
const entry = (e: Partial<AuditEntry>): AuditEntry =>
  ({
    seq: 1,
    at: '2026-12-19T00:00:00.000Z',
    actor: { identityId: 'x', kind: 'user' },
    result: 'succeeded',
    event: 'x',
    ...e,
  }) as AuditEntry;

test('U9: one rule says what a notification is, in the app and by mail, and the settings switch each kind', () => {
  assert.equal(classify(entry({ event: 'execution.created', result: 'escalated' }), on), 'escalation');
  assert.equal(classify(entry({ event: 'constructed_workflow.run_started', detail: { state: 'waiting' } }), on), 'escalation');
  assert.equal(classify(entry({ event: 'constructed_workflow.triggered', detail: { state: 'failed' } }), on), 'run_failure');
  assert.equal(classify(entry({ event: 'workflow.started', result: 'failed' }), on), 'run_failure');
  assert.equal(classify(entry({ event: 'constructed_workflow.decided', detail: { state: 'completed' } }), on), 'workflow_complete');
  assert.equal(classify(entry({ event: 'workflow.started', detail: { status: 'succeeded' } }), on), 'workflow_complete');
  assert.equal(classify(entry({ event: 'constructed_workflow.run_started', detail: { state: 'running' } }), on), undefined);
  assert.equal(classify(entry({ event: 'source.uploaded', detail: { state: 'failed' } }), on), undefined, 'only runs');
  for (const e of [
    entry({ event: 'constructed_workflow.run_started', detail: { state: 'waiting' } }),
    entry({ event: 'workflow.started', result: 'failed' }),
    entry({ event: 'workflow.started', detail: { status: 'succeeded' } }),
  ])
    assert.equal(classify(e, off), undefined);
});

test('U9: a run waiting for a decision mails the reviewers and admins (not who started it), once in ten minutes, as the settings say', async () => {
  await withTempDir('xo-u9-', async (dir) => {
    resetNoticeThrottle();
    const mail = new FakeMailSink();
    const opts = { workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w') };
    const server = await TestServer.start({ ...opts, systemMail: mail, env: { XO_PUBLIC_BASE_URL: 'https://xo.example.com' } });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Firm' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
        .workspace.workspaceId;
      const W0 = `/workspaces/${ws}`;
      const owner = (await server.request('GET', W0)).json<{ identityId: string }>().identityId;
      for (const [id, role] of [
        ['rev-a', 'reviewer'],
        ['view-b', 'viewer'],
      ] as const) {
        await server.request('POST', `/organizations/${org}/members`, { identityId: id, role: 'member' });
        assert.equal((await server.request('POST', `${W0}/members`, { identityId: id, role })).status, 201);
      }
      const people = peopleStoreFor(opts.workspaceDataDir);
      await people.setVerifiedEmail('rev-a', 'rhea@firm.example');
      await people.setVerifiedEmail('view-b', 'vik@firm.example');
      await people.setVerifiedEmail(owner, 'owner@firm.example');

      await server.request('POST', `${W0}/sources?filename=clients.csv`, Buffer.from('Client,Email\nAsha Rao,asha@a.example\n'));
      const d = (await server.request('POST', `${W0}/workflow-designs`, { goal: 'Email every client a reminder' })).json<{
        designs: { designId: string; digest: string }[];
      }>().designs[0]!;
      const ap = await server.request('POST', `${W0}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string; name: string } }>().workflow;
      const start = () => server.request('POST', `${W0}/constructed-workflows/${wf.workflowId}/runs`, {});
      const settle = async (n: number) => {
        for (let i = 0; i < 100 && mail.sent.length < n; i++) await new Promise((r) => setTimeout(r, 20));
        await new Promise((r) => setTimeout(r, 50));
      };

      const r1 = await start();
      assert.equal(r1.status, 201, r1.bodyText);
      assert.equal(r1.json<{ run: { state: string } }>().run.state, 'waiting');
      await settle(1);
      assert.deepEqual(
        mail.sent.map((m) => m.to),
        ['rhea@firm.example'],
        'the reviewer; not the viewer, not the owner who started it',
      );
      const m = mail.sent[0]!;
      assert.equal(
        m.subject,
        `A step needs a decision in ${(await server.request('GET', W0)).json<{ name?: string }>().name ?? 'your workspace'}`,
      );
      assert.match(m.text, new RegExp(`“${wf.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}” is waiting for a person to decide`));
      assert.match(m.text, new RegExp(`https://xo\\.example\\.com/workspaces/${ws}/inbox`));
      assert.ok(!m.text.includes('asha') && !m.text.includes('Asha'), 'no row or address');

      // a second within ten minutes is held, and counted in the next
      assert.equal((await start()).status, 201);
      await settle(2);
      assert.equal(mail.sent.length, 1, 'at most one of a kind every ten minutes');

      // the settings say: no mail for decisions
      const put = await server.request('PUT', `${W0}/settings`, { expectedRevision: 0, notifications: { onEscalation: false } });
      assert.equal(put.status, 200, put.bodyText);
      assert.equal(put.json<{ effect: { notifications: { delivery: string } } }>().effect.notifications.delivery, 'in_app_and_mail');
      resetNoticeThrottle();
      assert.equal((await start()).status, 201);
      await settle(2);
      assert.equal(mail.sent.length, 1, 'off in the settings: none');
      const list = (await server.request('GET', `${W0}/notifications`, undefined)).json<{ delivery: string }>();
      assert.equal(list.delivery, 'in_app_and_mail');
    } finally {
      await server.stop();
    }
  });
});
