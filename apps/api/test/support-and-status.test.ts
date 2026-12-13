// O9 and M7 (production-readiness register): a public status page with incidents, support requests answered by severity with a
// tested escalation to engineering, and support access to a customer's data only with the owner's consent, time-boxed and audited.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { TestServer, withTempDir } from './test-helpers.js';
import { FakeMailSink } from '../src/lifecycle/system-mail.js';

const SECRET = 'oncall-secret-0123456789abcdef';
const pages: { body: string; sig: string }[] = [];
let oncallUrl = '';
const oncall = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    pages.push({ body: b, sig: String(req.headers['x-xo-signature'] ?? '') });
    res.end('ok');
  });
});
after(() => new Promise<void>((r) => oncall.close(() => r())));

async function start(dir: string, mail = new FakeMailSink()) {
  if (oncallUrl === '') {
    await new Promise<void>((r) => oncall.listen(0, '127.0.0.1', r));
    oncallUrl = `http://127.0.0.1:${(oncall.address() as { port: number }).port}/page`;
  }
  const port = Number(new URL(oncallUrl).port);
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    workspacesDir: join(dir, 'w'),
    systemMail: mail,
    oncallEgress: { allowPrivateNetwork: true, allowedPorts: [port] },
    env: {
      XO_INSTANCE_OPERATORS: 'test-identity',
      XO_SUPPORT_EMAIL: 'support@xo.example',
      XO_ONCALL_WEBHOOK: oncallUrl,
      XO_ONCALL_WEBHOOK_SECRET: SECRET,
      XO_SUPPORT_IDENTITIES: 'xo-support-1',
    },
  });
  return { server, mail };
}

test('O9: the status page is public, shows components and open incidents, and an operator posts and resolves them', async () => {
  await withTempDir('xo-o9-status-', async (dir) => {
    const { server } = await start(dir);
    try {
      const anon = { authorization: '' };
      const s0 = await server.request('GET', '/status', undefined, anon);
      assert.equal(s0.status, 200, s0.bodyText);
      assert.equal(s0.json<{ overall: string }>().overall, 'operational');
      const inc = await server.request('POST', '/instance/incidents', {
        title: 'Slow document reading',
        impact: 'major',
        message: 'Reading is slower than usual; we are looking.',
      });
      assert.equal(inc.status, 201, inc.bodyText);
      const id = inc.json<{ incident: { incidentId: string } }>().incident.incidentId;
      assert.equal((await server.request('GET', '/status', undefined, anon)).json<{ overall: string }>().overall, 'degraded');
      const html = await server.request('GET', '/status', undefined, { ...anon, accept: 'text/html' });
      assert.match(String(html.headers['content-type']), /text\/html/);
      assert.ok(html.bodyText.includes('Slow document reading'));
      assert.equal(
        (await server.request('PATCH', `/instance/incidents/${id}`, { status: 'resolved', message: 'Back to normal.' })).status,
        200,
      );
      const s2 = (await server.request('GET', '/status', undefined, anon)).json<{ overall: string; incidents: { status: string }[] }>();
      assert.deepEqual([s2.overall, s2.incidents[0]!.status], ['operational', 'resolved']);
      // only operators post incidents
      const other = await TestServer.start({ workspaceDataDir: join(dir, 'd'), env: {} }, 'someone-else');
      try {
        assert.equal((await other.request('POST', '/instance/incidents', { title: 'x', impact: 'minor', message: 'xyz' })).status, 404);
      } finally {
        await other.stop();
      }
    } finally {
      await server.stop();
    }
  });
});

test('M7: a support request gets its response time by severity; severity 1 pages engineering (signed, no customer text) and mails support', async () => {
  await withTempDir('xo-m7-', async (dir) => {
    const { server, mail } = await start(dir);
    try {
      pages.length = 0;
      const sev1 = await server.request('POST', '/support/requests', {
        severity: 1,
        subject: 'Sends are failing',
        description: 'No email has gone out since 10:00 for Acme.',
      });
      assert.equal(sev1.status, 201, sev1.bodyText);
      const r = sev1.json<{
        request: { requestId: string; openedAt: string; respondBy: string; escalated: { oncall: boolean; mailed: boolean } };
      }>().request;
      assert.equal(Date.parse(r.respondBy) - Date.parse(r.openedAt), 30 * 60_000);
      assert.deepEqual(r.escalated, { oncall: true, mailed: true });
      assert.equal(pages.length, 1);
      const [t, v] = pages[0]!.sig.replace('t=', '').split(',v1=') as [string, string];
      assert.equal(createHmac('sha256', SECRET).update(`${t}.${pages[0]!.body}`).digest('hex'), v, 'the page is signed');
      assert.ok(!pages[0]!.body.includes('Acme'), 'the page carries no customer text');
      assert.equal(mail.lastTo('support@xo.example')?.subject, '[XO support S1] Sends are failing');
      // severity 4 is mailed, not paged
      const q = await server.request('POST', '/support/requests', {
        severity: 4,
        subject: 'How do I export?',
        description: 'Where is the export button for the ledger?',
      });
      assert.deepEqual(q.json<{ request: { escalated: unknown } }>().request.escalated, { oncall: false, mailed: true });
      assert.equal(pages.length, 1);
      // the operator sees both and acknowledges; the customer sees their own
      const all = (await server.request('GET', '/instance/support/requests')).json<{ requests: { requestId: string }[] }>().requests;
      assert.equal(all.length, 2);
      assert.equal(
        (await server.request('PATCH', `/instance/support/requests/${r.requestId}`, { status: 'acknowledged', note: 'On it.' })).status,
        200,
      );
      assert.equal((await server.request('GET', '/support/requests')).json<{ requests: unknown[] }>().requests.length, 2);
      assert.equal((await server.request('POST', '/support/requests', { severity: 9, subject: 'x', description: 'y' })).status, 400);
    } finally {
      await server.stop();
    }
  });
});

test('O9: support reaches a workspace only after the owner lets them in, until the time ends or the owner ends it; all audited', async () => {
  await withTempDir('xo-o9-access-', async (dir) => {
    const { server } = await start(dir);
    const support = await TestServer.start(
      { workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w'), env: { XO_SUPPORT_IDENTITIES: 'xo-support-1' } },
      'xo-support-1',
    );
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', '/workspaces', { name: 'Ops', orgId: org })).json<{ workspaceId: string }>().workspaceId;
      assert.equal((await support.request('GET', `/workspaces/${ws}`)).status, 404, 'no access without consent');
      assert.equal(
        (
          await server.request('POST', `/organizations/${org}/support-access`, {
            supportIdentityId: 'a-stranger',
            hours: 2,
            reason: 'debug sends',
            ticket: 'sup_1',
          })
        ).status,
        400,
        'only XO support can be let in',
      );
      const g = await server.request('POST', `/organizations/${org}/support-access`, {
        supportIdentityId: 'xo-support-1',
        hours: 2,
        reason: 'investigate failing sends',
        ticket: 'sup_123',
      });
      assert.equal(g.status, 201, g.bodyText);
      const grant = g.json<{ grant: { grantId: string; workspaces: string[]; expiresAt: string } }>().grant;
      assert.deepEqual(grant.workspaces, [ws]);
      assert.equal((await support.request('GET', `/workspaces/${ws}`)).status, 200, 'in, with consent');
      assert.equal((await support.request('PUT', `/workspaces/${ws}/settings`, { airGapped: true })).status, 403, 'viewer: reads only');
      const list = (await server.request('GET', `/organizations/${org}/support-access`)).json<{ grants: { live: boolean }[] }>();
      assert.equal(list.grants[0]!.live, true);
      assert.equal((await server.request('DELETE', `/organizations/${org}/support-access/${grant.grantId}`)).status, 200);
      assert.equal((await support.request('GET', `/workspaces/${ws}`)).status, 404, 'out when the owner ends it');
      const log = (await server.request('GET', `/organizations/${org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      assert.ok(log.includes('organization.support_access_granted') && log.includes('organization.support_access_ended'));
    } finally {
      await support.stop();
      await server.stop();
    }
  });
});
