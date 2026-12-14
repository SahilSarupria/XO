/**
 * D7 — a sandbox workspace from one API call: the made-up documents of a sample, fake connectors (mail captured and marked sent,
 * integration calls captured and answered), nothing leaving it; erased with a deletion certificate after it expires.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';
import { expireSandboxes } from '../src/sandbox/expire.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { LocalFsBlobStore } from '@xo/storage';

type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; digest: string }[] };

test('D7: one call makes a sandbox; a workflow there sends through the fake mail connector, and nothing is delivered', async () => {
  await withTempDir('xo-d7-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Dev' })).json<{ orgId: string }>().orgId;
      assert.equal((await server.request('POST', `/organizations/${org}/sandboxes`, { days: 0 })).status, 400);
      assert.equal((await server.request('POST', `/organizations/${org}/sandboxes`, { sample: 'nope' })).status, 400);
      assert.equal((await server.request('POST', `/organizations/${org}/sandboxes`, { color: 'red' })).status, 400);
      const made = await server.request('POST', `/organizations/${org}/sandboxes`, { sample: 'certificates', days: 3 });
      assert.equal(made.status, 201, made.bodyText);
      const sb = made.json<{
        workspace: { workspaceId: string; sandbox?: { expiresAt: string } };
        sources: { filename: string }[];
        sandbox: { expiresAt: string; fakeConnectors: { kind: string }[]; outbox: string };
      }>();
      const ws = sb.workspace.workspaceId;
      assert.equal(sb.sources.length, 4);
      assert.deepEqual(
        sb.sandbox.fakeConnectors.map((c) => c.kind),
        ['mail', 'integration'],
      );
      const days = (Date.parse(sb.sandbox.expiresAt) - Date.now()) / 86_400_000;
      assert.ok(days > 2.9 && days <= 3, String(days));
      assert.equal((await server.request('GET', `/workspaces/${ws}`)).json<{ sandbox?: unknown }>().sandbox !== undefined, true);

      // a workflow that emails each client their own certificate: no mail connection, no sending switch, and it "sends"
      const base = `/workspaces/${ws}`;
      const d = await server.request('POST', `${base}/workflow-designs`, { goal: 'Send every client their own certificate' });
      assert.equal(d.status, 201, d.bodyText);
      const design = d.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
      const ap = await server.request('POST', `${base}/workflow-designs/${design.designId}/approve`, {
        digest: design.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const W = `${base}/constructed-workflows/${ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      assert.equal(run.state, 'waiting', JSON.stringify(run));
      const a = run.waitingFor[0]!;
      const done = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
      assert.equal(done.json<{ run: Run }>().run.state, 'completed', done.bodyText);
      const drafts = (await server.request('GET', `${W}/runs/${run.runId}/messages`)).json<{ messages: { drafts: { status: string }[] } }>()
        .messages.drafts;
      assert.deepEqual(
        drafts.map((x) => x.status),
        ['sent', 'sent', 'sent'],
        JSON.stringify(drafts),
      );
      const box = (await server.request('GET', `${base}/sandbox`)).json<{
        captured: { kind: string; to: string[]; attachments: string[]; messageId: string }[];
        total: number;
      }>();
      assert.equal(box.total, 3);
      assert.deepEqual(box.captured.map((m) => m.to[0]).sort(), ['asha@example.com', 'meera@example.com', 'ravi@example.com']);
      assert.ok(box.captured.every((m) => m.kind === 'mail' && /@sandbox\.xo\.invalid>$/.test(m.messageId)));
      // a second run sends nothing again
      const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      if (run2.waitingFor[0] !== undefined) {
        const b = run2.waitingFor[0];
        await server.request('POST', `${W}/runs/${b.runId}/approvals/${b.approvalId}`, { action: 'approve', digest: b.digest });
      }
      assert.equal((await server.request('GET', `${base}/sandbox`)).json<{ total: number }>().total, 3);
      // an ordinary workspace has no sandbox outbox
      const plain = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      assert.equal((await server.request('GET', `/workspaces/${plain}/sandbox`)).status, 404);
    } finally {
      await server.stop();
    }
  });
});

test('D7: an integration call in a sandbox is captured and answered; nothing goes to the network', async () => {
  await withTempDir('xo-d7i-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Dev' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
        .workspace.workspaceId;
      const base = `/workspaces/${ws}`;
      // an address nothing answers on: a real call would fail
      const added = await server.request('POST', `${base}/integrations`, {
        name: 'Ledgerly',
        system: 'accounting',
        url: 'https://ledgerly.invalid/api',
        auth: { kind: 'header', header: 'X-Api-Key' },
        key: 'ledgerly-key-123',
      });
      assert.equal(added.status, 201, added.bodyText);
      const I = `${base}/integrations/${added.json<{ integration: { integrationId: string } }>().integration.integrationId}`;
      const op = (
        await server.request('PUT', `${I}/operations`, {
          capability: 'finance.payment.verify',
          label: 'Check payment',
          method: 'GET',
          path: '/payments',
          query: { ref: '{reference}' },
          outputs: { Paid: '/paid', 'Amount paid': '/amount' },
        })
      ).json<{ operation: { operationId: string } }>().operation.operationId;
      const v = await server.request('POST', `${I}/operations/${op}/verify`, { sample: { reference: 'M-1001' } });
      assert.equal(v.status, 200, v.bodyText);
      assert.deepEqual(v.json<{ result: { outputs: Record<string, string> } }>().result.outputs, { Paid: '', 'Amount paid': '' });
      const box = (await server.request('GET', `${base}/sandbox`)).json<{
        captured: { kind: string; method: string; path: string; query?: Record<string, string> }[];
      }>();
      assert.equal(box.captured[0]!.kind, 'call');
      assert.equal(box.captured[0]!.method, 'GET');
      assert.match(box.captured[0]!.path, /\/payments$/);
      assert.deepEqual(box.captured[0]!.query, { ref: 'M-1001' });
      assert.ok(!JSON.stringify(box).includes('ledgerly-key-123'), 'the key is never captured');
    } finally {
      await server.stop();
    }
  });
});

test('D7: a sandbox past its expiry is erased with a deletion certificate; an ordinary workspace is never touched', async () => {
  await withTempDir('xo-d7e-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Dev' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, { days: 1 })).json<{
        workspace: { workspaceId: string };
      }>().workspace.workspaceId;
      const plain = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const deps = {
        workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)),
        dataConfig: { dataRootDir: dir } as never,
        env: {},
      };
      assert.deepEqual(await expireSandboxes(deps, new Date(), true), [], 'not yet');
      const later = new Date(Date.now() + 2 * 86_400_000);
      assert.deepEqual(await expireSandboxes(deps, later, true), [ws]);
      assert.equal((await server.request('GET', `/workspaces/${ws}`)).status, 404);
      assert.equal((await server.request('GET', `/workspaces/${plain}`)).status, 200);
      const { organizationAuditLog } = await import('../src/routes/organization-routes.js');
      const log = await organizationAuditLog({ dataRootDir: dir } as never, org).list({ limit: 50 });
      const del = log.entries.find((e) => e.event === 'organization.workspace_deleted');
      assert.equal(del?.target?.id, ws);
      assert.equal(del?.detail?.['sandbox'], true);
      assert.match(String(del?.detail?.['certificate']), /./);
    } finally {
      await server.stop();
    }
  });
});
