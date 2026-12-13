// O7 (production-readiness register): XO's own mail goes out through a production provider (SMTP, Postmark, Resend, SendGrid),
// and a bounce or complaint, reported by the provider's signed webhook, stops further mail to that address.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { TestServer, withTempDir } from './test-helpers.js';
import {
  createSystemMail,
  MailSuppressions,
  parseMailEvents,
  signWebhook,
  systemMailConfig,
  type SystemMailConfig,
} from '../src/lifecycle/system-mail-providers.js';

interface Seen {
  readonly path: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: Record<string, unknown>;
}

async function fakeProvider(): Promise<{ url: string; seen: Seen[]; close: () => Promise<void> }> {
  const seen: Seen[] = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push({ path: req.url ?? '', headers: req.headers, body: JSON.parse(b) as Record<string, unknown> });
      res.setHeader('content-type', 'application/json');
      res.end('{"id":"ok"}');
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/send`,
    seen,
    close: () => new Promise((r) => srv.close(() => r())),
  };
}

const closers: (() => Promise<void>)[] = [];
after(async () => {
  for (const c of closers) await c();
});

test('O7: configuration is checked at start-up', () => {
  assert.equal(systemMailConfig({}), undefined);
  assert.throws(() => systemMailConfig({ XO_SYSTEM_MAIL: 'pigeon' }), /XO_SYSTEM_MAIL/);
  assert.throws(() => systemMailConfig({ XO_SYSTEM_MAIL: 'postmark', XO_SYSTEM_MAIL_FROM: 'no' }), /XO_SYSTEM_MAIL_FROM/);
  assert.throws(() => systemMailConfig({ XO_SYSTEM_MAIL: 'resend', XO_SYSTEM_MAIL_FROM: 'xo@mail.example.com' }), /API_KEY/);
  assert.throws(
    () =>
      systemMailConfig({
        XO_SYSTEM_MAIL: 'smtp',
        XO_SYSTEM_MAIL_FROM: 'xo@mail.example.com',
        XO_SYSTEM_MAIL_SMTP_HOST: 'smtp.example.com',
        XO_SYSTEM_MAIL_SMTP_PORT: '25',
      }),
    /465 \(TLS\) or 587/,
  );
  assert.deepEqual(
    systemMailConfig({
      XO_SYSTEM_MAIL: 'smtp',
      XO_SYSTEM_MAIL_FROM: 'xo@mail.example.com',
      XO_SYSTEM_MAIL_SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com',
      XO_SYSTEM_MAIL_SMTP_USER: 'AKIA',
      XO_SYSTEM_MAIL_SMTP_PASSWORD: 'p',
    })?.smtp,
    { host: 'email-smtp.ap-south-1.amazonaws.com', port: 587, user: 'AKIA', password: 'p' },
  );
  assert.throws(
    () =>
      systemMailConfig({
        XO_SYSTEM_MAIL: 'resend',
        XO_SYSTEM_MAIL_FROM: 'xo@mail.example.com',
        XO_SYSTEM_MAIL_API_KEY: 're_12345678',
        XO_SYSTEM_MAIL_API_URL: 'http://x',
      }),
    /https/,
  );
});

for (const provider of ['postmark', 'resend', 'sendgrid'] as const)
  test(`O7: ${provider}: the message reaches the provider's API with its key, one recipient, a Message-ID, plain text`, async () => {
    await withTempDir('xo-o7-', async (dir) => {
      const p = await fakeProvider();
      closers.push(p.close);
      const cfg: SystemMailConfig = { provider, from: 'xo@mail.example.com', apiKey: 'key_0123456789' };
      const mail = createSystemMail(cfg, {
        suppressions: new MailSuppressions(dir),
        endpoints: { api: p.url, egress: { allowPrivateNetwork: true } },
      });
      await mail.send({ to: 'ana@client.example', subject: 'Your XO sign-in code', text: 'Your code is 123456.' });
      assert.equal(p.seen.length, 1);
      const s = p.seen[0]!;
      const text = JSON.stringify(s.body);
      assert.ok(
        text.includes('ana@client.example') && text.includes('Your code is 123456.') && /<xo\.[0-9a-f]{24}@mail\.example\.com>/.test(text),
      );
      if (provider === 'postmark') assert.equal(s.headers['x-postmark-server-token'], 'key_0123456789');
      else assert.equal(s.headers['authorization'], 'Bearer key_0123456789');
      await assert.rejects(mail.send({ to: 'ana@client.example', subject: 'two\nlines', text: 'x' }), /one line/);
    });
  });

test('O7: SMTP: the relay is given the sender, the one recipient and its credentials', async () => {
  await withTempDir('xo-o7-smtp-', async (dir) => {
    const sent: unknown[] = [];
    const mail = createSystemMail(
      { provider: 'smtp', from: 'xo@mail.example.com', smtp: { host: 'smtp.example.com', port: 465, user: 'u', password: 'p' } },
      { suppressions: new MailSuppressions(dir), smtpTransport: { send: async (m, auth) => void sent.push({ m, auth }) } },
    );
    await mail.send({ to: 'ana@client.example', subject: 'Invitation', text: 'Join Acme on XO.' });
    const [{ m, auth }] = sent as [{ m: { to: string[]; from: string; body: string }; auth: { user: string } }];
    assert.deepEqual([m.to, m.from, m.body, auth.user], [['ana@client.example'], 'xo@mail.example.com', 'Join Acme on XO.', 'u']);
  });
});

test('O7: provider events are read in each provider’s shape', () => {
  assert.deepEqual(parseMailEvents({ RecordType: 'Bounce', Type: 'HardBounce', Email: 'a@x.example' }), [
    { address: 'a@x.example', kind: 'hard_bounce' },
  ]);
  assert.deepEqual(parseMailEvents({ RecordType: 'Bounce', Type: 'Transient', Email: 'a@x.example' }), [
    { address: 'a@x.example', kind: 'soft_bounce' },
  ]);
  assert.deepEqual(parseMailEvents({ type: 'email.complained', data: { to: ['b@x.example'] } }), [
    { address: 'b@x.example', kind: 'complaint' },
  ]);
  assert.deepEqual(
    parseMailEvents([
      { event: 'bounce', email: 'c@x.example' },
      { event: 'delivered', email: 'd@x.example' },
    ]).map((e) => e.kind),
    ['hard_bounce', 'delivered'],
  );
});

test('O7: a signed hard bounce suppresses the address through the API; an unsigned event changes nothing; an operator lifts it', async () => {
  await withTempDir('xo-o7-hook-', async (dir) => {
    const secret = randomBytes(24).toString('hex');
    const p = await fakeProvider();
    closers.push(p.close);
    const suppressions = new MailSuppressions(join(dir, 'd'));
    const mail = createSystemMail(
      { provider: 'postmark', from: 'xo@mail.example.com', apiKey: 'key_0123456789' },
      { suppressions, endpoints: { api: p.url, egress: { allowPrivateNetwork: true } } },
    );
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      systemMail: mail,
      env: {
        XO_SYSTEM_MAIL: 'postmark',
        XO_SYSTEM_MAIL_FROM: 'xo@mail.example.com',
        XO_SYSTEM_MAIL_API_KEY: 'key_0123456789',
        XO_SYSTEM_MAIL_WEBHOOK_SECRET: secret,
        XO_INSTANCE_OPERATORS: 'test-identity',
      },
    });
    try {
      const noAuth = { authorization: '' };
      const bounce = JSON.stringify({ RecordType: 'Bounce', Type: 'HardBounce', Email: 'gone@client.example' });
      assert.equal((await server.request('POST', '/system-mail/events', Buffer.from(bounce), noAuth)).status, 401, 'unsigned');
      const ok = await server.request('POST', '/system-mail/events', Buffer.from(bounce), {
        ...noAuth,
        'x-xo-signature': signWebhook(secret, bounce),
      });
      assert.equal(ok.status, 200, ok.bodyText);
      assert.deepEqual(ok.json(), { received: 1, suppressed: 1 });
      await assert.rejects(mail.send({ to: 'gone@client.example', subject: 'Invitation', text: 'x' }), /bounced or complained/);
      assert.equal(p.seen.length, 0, 'nothing reached the provider');
      // Resend's (Svix) signature on a complaint
      const complaint = JSON.stringify({ type: 'email.complained', data: { to: ['spam@client.example'] } });
      const id = 'msg_1';
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = createHmac('sha256', Buffer.from(secret, 'base64')).update(`${id}.${ts}.${complaint}`).digest('base64');
      const svix = await server.request('POST', '/system-mail/events', Buffer.from(complaint), {
        ...noAuth,
        'svix-id': id,
        'svix-timestamp': ts,
        'svix-signature': `v1,${sig}`,
      });
      assert.equal(svix.status, 200, svix.bodyText);
      assert.ok(await suppressions.has('Spam@Client.example'));
      // Postmark's Basic credentials on a soft bounce: received, nothing suppressed
      const soft = JSON.stringify({ RecordType: 'Bounce', Type: 'Transient', Email: 'later@client.example' });
      const basic = await server.request('POST', '/system-mail/events', Buffer.from(soft), {
        ...noAuth,
        authorization: `Basic ${Buffer.from(`xo:${secret}`).toString('base64')}`,
      });
      assert.deepEqual(basic.json(), { received: 1, suppressed: 0 });
      // the operator sees the configuration and lifts a suppression
      assert.deepEqual((await server.request('GET', '/instance/system-mail')).json(), {
        configured: true,
        provider: 'postmark',
        from: 'xo@mail.example.com',
        events: true,
      });
      assert.deepEqual((await server.request('DELETE', '/instance/system-mail/suppressions', { address: 'gone@client.example' })).json(), {
        lifted: true,
      });
      await mail.send({ to: 'gone@client.example', subject: 'Invitation', text: 'x' });
      assert.equal(p.seen.length, 1);
    } finally {
      await server.stop();
    }
  });
});
