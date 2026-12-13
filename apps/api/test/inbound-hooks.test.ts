/**
 * C5 — inbound webhooks from each launch system: its own signature scheme verified over the exact bytes, a replay refused, a stale
 * timestamp refused, and an accepted delivery starts the workflow the hook names.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { TestServer, withTempDir } from './test-helpers.js';
import { signWebhook } from '../src/lifecycle/system-mail-providers.js';

/** A delivery as the system sends it: no XO credential, its own headers. */
function deliver(server: TestServer, path: string, body: string, headers: Record<string, string>) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      `${server.baseUrl}${path}`,
      { method: 'POST', headers: { 'content-type': 'application/json', ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

const hex = (secret: string | Buffer, data: string) => createHmac('sha256', secret).update(data).digest('hex');
const b64 = (secret: string | Buffer, data: string) => createHmac('sha256', secret).update(data).digest('base64');
const now = () => Math.floor(Date.now() / 1000);

test('C5: each system’s signature is checked, a replay and a stale delivery are refused, and an accepted one starts the workflow', async () => {
  await withTempDir('xo-c5-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=orders.csv`,
        Buffer.from('Order No,Customer,Order Value\nB-1,Corner Cafe,1200\nB-2,Hill Deli,800\n'),
      );
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Tell me the total order value per customer' });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
      const wf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;

      const add = async (scheme: string, secret?: string) => {
        const r = await server.request('POST', `${base}/inbound-hooks`, {
          name: `from ${scheme}`,
          scheme,
          workflowId: wf,
          ...(secret !== undefined ? { secret } : {}),
        });
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ path: string; secret?: string; hook: { hookId: string } }>();
      };
      assert.equal(
        (await server.request('POST', `${base}/inbound-hooks`, { name: 'x', scheme: 'stripe', workflowId: wf })).status,
        400,
        'stripe gives the secret',
      );

      const body = JSON.stringify({ id: 'evt_1', type: 'invoice.paid' });
      const cases: { scheme: string; secret?: string; sign: (secret: string, body: string) => Record<string, string> }[] = [
        {
          scheme: 'stripe',
          secret: 'whsec_stripe_test',
          sign: (s, b) => {
            const t = now();
            return { 'stripe-signature': `t=${t},v1=${hex(s, `${t}.${b}`)}` };
          },
        },
        {
          scheme: 'slack',
          secret: 'slack-signing-secret',
          sign: (s, b) => {
            const t = String(now());
            return { 'x-slack-request-timestamp': t, 'x-slack-signature': `v0=${hex(s, `v0:${t}:${b}`)}` };
          },
        },
        {
          scheme: 'github',
          secret: 'gh-secret-123',
          sign: (s, b) => ({ 'x-hub-signature-256': `sha256=${hex(s, b)}`, 'x-github-delivery': randomBytes(8).toString('hex') }),
        },
        {
          scheme: 'shopify',
          secret: 'shpss_secret',
          sign: (s, b) => ({ 'x-shopify-hmac-sha256': b64(s, b), 'x-shopify-webhook-id': randomBytes(8).toString('hex') }),
        },
        {
          scheme: 'razorpay',
          secret: 'rzp-webhook-secret',
          sign: (s, b) => ({ 'x-razorpay-signature': hex(s, b), 'x-razorpay-event-id': randomBytes(8).toString('hex') }),
        },
        {
          scheme: 'svix',
          secret: `whsec_${Buffer.from('svix-key-0123456789').toString('base64')}`,
          sign: (s, b) => {
            const id = `msg_${randomBytes(6).toString('hex')}`;
            const t = String(now());
            const key = Buffer.from(s.slice(6), 'base64');
            return { 'svix-id': id, 'svix-timestamp': t, 'svix-signature': `v1,${b64(key, `${id}.${t}.${b}`)}` };
          },
        },
        { scheme: 'xo', sign: (s, b) => ({ 'x-xo-signature': signWebhook(s, b) }) },
      ];
      for (const c of cases) {
        const h = await add(c.scheme, c.secret);
        const secret = c.secret ?? h.secret!;
        assert.ok(c.scheme !== 'xo' || h.secret?.startsWith('xohk_'), 'XO makes a secret for its own scheme and shows it once');
        const headers = c.sign(secret, body);
        const ok = await deliver(server, h.path, body, headers);
        assert.equal(ok.status, 202, `${c.scheme}: ${ok.body}`);
        assert.match(ok.body, /"started":"run_/);
        // the same delivery again: accepted as a duplicate, nothing started
        const again = await deliver(server, h.path, body, headers);
        assert.equal(again.status, 200, `${c.scheme} replay: ${again.body}`);
        assert.match(again.body, /"duplicate":true/);
        // one byte changed: refused
        const tampered = await deliver(server, h.path, body.replace('paid', 'pa1d'), c.sign(secret, body));
        assert.equal(tampered.status, 401, `${c.scheme} tampered`);
        // the wrong secret: refused
        const wrongSecret = c.scheme === 'svix' ? `whsec_${Buffer.from('another-key-entirely').toString('base64')}` : `${secret}-wrong`;
        const wrong = await deliver(server, h.path, body, c.sign(wrongSecret, body));
        assert.equal(wrong.status, 401, `${c.scheme} wrong secret`);
      }
      // a stale Stripe delivery (signed 10 minutes ago) is refused
      const stripe = await add('stripe', 'whsec_two');
      const t = now() - 600;
      const stale = await deliver(server, stripe.path, body, { 'stripe-signature': `t=${t},v1=${hex('whsec_two', `${t}.${body}`)}` });
      assert.equal(stale.status, 401);
      assert.equal((await deliver(server, '/hooks/hk_000000000000000000000000', body, {})).status, 404);

      const runs = (await server.request('GET', `${base}/constructed-workflows/${wf}/runs`)).json<{ runs: { trigger: string }[] }>().runs;
      assert.equal(runs.length, cases.length, 'one run per accepted delivery');
      assert.ok(runs.every((r) => r.trigger === 'webhook'));
      const listed = await server.request('GET', `${base}/inbound-hooks`);
      assert.ok(!listed.bodyText.includes('whsec_stripe_test') && !listed.bodyText.includes('sealed'), 'secrets are never listed');
      const audit = (await server.request('GET', `${base}/audit/events?event=inbound_hook.refused`)).bodyText;
      assert.match(audit, /"reason":"signature"/);
      assert.ok(!audit.includes('invoice.paid'), 'the delivery’s body is never in the audit');
    } finally {
      await server.stop();
    }
  });
});
