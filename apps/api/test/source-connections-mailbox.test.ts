// Phase 1.1 (ADR 0068) — mailboxes in XO Connect: IMAP and POP3 with a password (any host), Gmail and Outlook through their APIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  deliver,
  fakeImapServer,
  fakeMailStore,
  fakePop3Server,
  type EgressDeps,
  type EgressResponse,
  type VettedRequest,
} from '@xo/connectors';
import type { CredentialsConfig } from '../src/credentials/credentials.js';
import { TestServer, withTempDir } from './test-helpers.js';

const eml = (subject: string, at: string, attachment?: { name: string; body: string }) => {
  const head = `From: Statements <statements@insurer.example>\r\nTo: accounts@broker.example\r\nSubject: ${subject}\r\nDate: ${new Date(at).toUTCString()}\r\nMessage-ID: <${subject.replace(/\W/g, '')}@insurer.example>\r\nMIME-Version: 1.0\r\n`;
  if (attachment === undefined) return `${head}Content-Type: text/plain; charset=utf-8\r\n\r\nPlease find the payment details below.\r\n`;
  return (
    `${head}Content-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/plain\r\n\r\nStatement attached.\r\n` +
    `--b1\r\nContent-Type: text/csv; name="${attachment.name}"\r\nContent-Disposition: attachment; filename="${attachment.name}"\r\n\r\n${attachment.body}\r\n--b1--\r\n`
  );
};

interface Conn {
  connectionId: string;
  kind: string;
  displayName: string;
  mailbox?: { protocol: string; address: string };
  items: { key: string; name: string; extension: string; sourceId: string }[];
  lastSync: { outcome: string; added: number; removed: number; unchanged: number };
  freshness: { state: string };
}

async function withMailServer(
  credentials: Partial<CredentialsConfig>,
  fn: (s: { server: TestServer; base: string }) => Promise<void>,
): Promise<void> {
  await withTempDir('xo-mailbox-', async (dataDir) => {
    const server = await TestServer.start({
      workspaceDataDir: dataDir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.broker.example/oauth/callback',
        mailTest: { loopbackPlainText: true },
        ...credentials,
      },
      env: { XO_MAIL_MX_LOOKUP: 'off' },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      await fn({ server, base: `/workspaces/${ws}` });
    } finally {
      await server.stop();
    }
  });
}

const password = async (server: TestServer, base: string, provider: 'imap' | 'pop3', host: string, user: string, pw: string) => {
  // the test servers listen on loopback: the host is a real-looking name, the port goes on the connection
  const r = await server.request('POST', `${base}/credentials/basic`, {
    provider,
    capabilities: ['message.read'],
    username: user,
    host,
    password: pw,
  });
  assert.equal(r.status, 201, r.bodyText);
  return r.json<{ credential: { credentialId: string } }>().credential.credentialId;
};

test('IMAP mailbox: choose folders, sync messages as .eml sources, walk forward, never change the mailbox', async () => {
  const store = fakeMailStore('accounts@broker.example', 'app-password-SECRET');
  deliver(store, eml('Old newsletter', '2026-09-01T09:00:00Z'), '2026-09-01T09:00:00Z');
  deliver(
    store,
    eml('Brokerage statement October', '2026-11-02T09:00:00Z', { name: 'statement.csv', body: 'Policy,Brokerage\nP-1,1200\n' }),
    '2026-11-02T09:00:00Z',
  );
  deliver(store, eml('Payment advice', '2026-11-04T09:00:00Z'), '2026-11-04T09:00:00Z');
  deliver(store, eml('Filed by hand', '2026-11-05T09:00:00Z'), '2026-11-05T09:00:00Z', 'Statements');
  const imap = await fakeImapServer(store);
  try {
    await withMailServer({}, async ({ server, base }) => {
      const credentialId = await password(server, base, 'imap', 'imap.broker.example', store.user, store.password);
      const folders = await server.request('GET', `${base}/source-connections/mail-folders?credentialId=${credentialId}&port=${imap.port}`);
      assert.equal(folders.status, 200, folders.bodyText);
      assert.deepEqual(folders.json<{ folders: string[] }>().folders, ['INBOX', 'Sent', 'Statements']);

      const options = (await server.request('GET', `${base}/source-connections/options`)).json<{
        mailboxes: { protocol: string; available: boolean }[];
      }>();
      assert.deepEqual(
        options.mailboxes.map((m) => [m.protocol, m.available]),
        [
          ['imap', true],
          ['pop3', true],
          ['microsoft_graph', false],
          ['gmail_api', false],
        ],
      );

      const res = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: {
          protocol: 'imap',
          port: imap.port,
          credentialId,
          address: 'Accounts@Broker.example',
          folders: ['INBOX', 'Statements'],
          since: '2026-10-01',
        },
      });
      assert.equal(res.status, 201, res.bodyText);
      assert.ok(!res.bodyText.includes('SECRET'));
      const c = res.json<{ connection: Conn }>().connection;
      assert.equal(c.kind, 'mailbox');
      assert.equal(c.displayName, 'accounts@broker.example (INBOX, Statements)');
      assert.equal(c.lastSync.outcome, 'complete', JSON.stringify(c.lastSync));
      assert.deepEqual(c.items.map((i) => i.name).sort(), [
        '2026-11-02 Brokerage statement October.eml',
        '2026-11-04 Payment advice.eml',
        '2026-11-05 Filed by hand.eml',
      ]);
      assert.ok(c.items.every((i) => i.extension === '.eml'));

      // The stored source is the message exactly as received.
      const statement = c.items.find((i) => i.name.includes('statement'))!;
      const src = await server.request('GET', `${base}/sources/${statement.sourceId}`);
      assert.equal(src.status, 200, src.bodyText);
      assert.match(src.bodyText, /message\/rfc822|\.eml/);

      // Next sync: one new message arrives; the earlier ones are outside the window now and are kept, not retired.
      deliver(store, eml('Payment advice November', '2026-11-20T09:00:00Z'), '2026-11-20T09:00:00Z');
      const again = (await server.request('POST', `${base}/source-connections/${c.connectionId}/sync`, {})).json<{ connection: Conn }>()
        .connection;
      assert.equal(again.lastSync.added, 1);
      assert.equal(again.lastSync.removed, 0);
      assert.equal(again.items.length, 4);

      // XO only ever examined folders and peeked: nothing marked read, moved or deleted.
      assert.ok(
        imap.commands.every((x) => !/^(STORE|EXPUNGE|SELECT|COPY|MOVE|DELETE|APPEND)\b/.test(x)),
        imap.commands.join('\n'),
      );
      assert.ok(
        imap.commands.some((x) => x.startsWith('LOGIN ***')),
        'the password is never logged',
      );

      // The same mailbox cannot be connected twice.
      const dup = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: { protocol: 'imap', port: imap.port, credentialId, address: 'accounts@broker.example', folders: [], since: '2026-10-01' },
      });
      assert.equal(dup.status, 409, dup.bodyText);
    });
  } finally {
    await imap.close();
  }
});

test('POP3 mailbox (for example free Rediffmail): inbox only, never deletes; a wrong password needs attention', async () => {
  const store = fakeMailStore('broker@rediffmail.example', 'pop-SECRET');
  deliver(store, eml('Commission credited', '2026-11-03T09:00:00Z'), '2026-11-03T09:00:00Z');
  const pop = await fakePop3Server(store);
  try {
    await withMailServer({}, async ({ server, base }) => {
      const credentialId = await password(server, base, 'pop3', 'pop.rediffmail.example', store.user, store.password);
      const folders = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: { protocol: 'pop3', port: pop.port, credentialId, address: store.user, folders: ['Statements'], since: '2026-10-01' },
      });
      assert.equal(folders.status, 400, 'POP3 has no folders');
      const res = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: { protocol: 'pop3', port: pop.port, credentialId, address: store.user, folders: [], since: '2026-10-01' },
      });
      assert.equal(res.status, 201, res.bodyText);
      const c = res.json<{ connection: Conn }>().connection;
      assert.deepEqual(
        c.items.map((i) => i.name),
        ['2026-11-03 Commission credited.eml'],
      );
      assert.ok(pop.commands.every((x) => !/^(DELE|RSET)/i.test(x)));

      const wrong = await password(server, base, 'pop3', 'pop.rediffmail.example', store.user, 'stale');
      const bad = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: {
          protocol: 'pop3',
          port: pop.port,
          credentialId: wrong,
          address: 'other@rediffmail.example',
          folders: [],
          since: '2026-10-01',
        },
      });
      assert.equal(bad.status, 201, bad.bodyText);
      const b = bad.json<{ connection: Conn }>().connection;
      assert.equal(b.lastSync.outcome, 'failed');
      assert.equal(b.freshness.state, 'needs_attention');

      // Testing a connection: the good one finds the week's mail; the stale password says what to check.
      const probe = (id: string) =>
        server
          .request('POST', `${base}/source-connections/${id}/probe`, {})
          .then((r) => r.json<{ probe: { ok: boolean; messages?: number; kind?: string; problem?: string } }>().probe);
      const good = await probe(c.connectionId);
      assert.equal(good.ok, true);
      assert.equal(typeof good.messages, 'number');
      const stale = await probe(b.connectionId);
      assert.equal(stale.ok, false);
      assert.equal(stale.kind, 'sign_in', stale.problem);
      assert.match(stale.problem!, /switched on/);

      // How to connect an address, without the person knowing the server
      const suggestion = (
        await server.request('GET', `${base}/source-connections/mail-provider?address=${encodeURIComponent('accounts@rediffmail.com')}`)
      ).json<{ suggestion: { protocol: string; host: string; port: number } }>().suggestion;
      assert.deepEqual([suggestion.protocol, suggestion.host, suggestion.port], ['pop3', 'pop.rediffmail.com', 995]);

      // An IMAP password is not a POP3 one: the connection says so instead of trying it.
      const imapCred = await password(server, base, 'imap', 'pop.rediffmail.example', store.user, store.password);
      const mismatch = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: {
          protocol: 'pop3',
          port: pop.port,
          credentialId: imapCred,
          address: 'third@rediffmail.example',
          folders: [],
          since: '2026-10-01',
        },
      });
      assert.equal(mismatch.json<{ connection: Conn }>().connection.lastSync.outcome, 'failed');
    });
  } finally {
    await pop.close();
  }
});

test('Gmail through its API with mail.read: read-only scope, raw messages, only Gmail hosts', async () => {
  const seen: string[] = [];
  const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  const raw = Buffer.from(eml('Statement for October', '2026-11-02T09:00:00Z')).toString('base64url');
  const oauth: EgressDeps = {
    resolve: async () => ['142.250.80.10'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      seen.push(req.url.toString());
      const j = (status: number, body: unknown): EgressResponse => ({
        status,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (req.url.hostname === 'oauth2.googleapis.com')
        return j(200, {
          access_token: 'ya29.MAIL-SECRET',
          refresh_token: '1//R',
          expires_in: 3599,
          token_type: 'Bearer',
          scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly',
          id_token: idToken({ iss: 'https://accounts.google.com', aud: 'cid.apps', sub: '77', email: 'ops@broker.example' }),
        });
      if (req.headers['authorization'] !== 'Bearer ya29.MAIL-SECRET') return j(401, {});
      const p = req.url.pathname;
      if (p === '/gmail/v1/users/me/messages') return j(200, { messages: [{ id: 'abc123' }] });
      if (p === '/gmail/v1/users/me/messages/abc123')
        return req.url.searchParams.get('format') === 'raw'
          ? j(200, { raw })
          : j(200, {
              internalDate: String(Date.parse('2026-11-02T09:00:00Z')),
              sizeEstimate: 400,
              payload: { headers: [{ name: 'Subject', value: 'Statement for October' }] },
            });
      return j(404, {});
    },
  };
  await withMailServer(
    { clients: { google: { clientId: 'cid.apps', clientSecret: 's' }, microsoft: undefined }, oauth },
    async ({ server, base }) => {
      const start = await server.request('POST', `${base}/credentials/oauth`, { provider: 'google', capabilities: ['mail.read'] });
      assert.equal(start.status, 201, start.bodyText);
      assert.deepEqual(start.json<{ scopes: string[] }>().scopes, ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly']);
      const state = new URL(start.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;
      assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=x`, undefined, { authorization: '' })).status, 200);
      const credentialId = (await server.request('GET', `${base}/credentials`)).json<{ credentials: { credentialId: string }[] }>()
        .credentials[0]!.credentialId;
      const res = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: { protocol: 'gmail_api', credentialId, address: 'ops@broker.example', folders: [], since: '2026-10-01' },
      });
      assert.equal(res.status, 201, res.bodyText);
      const c = res.json<{ connection: Conn }>().connection;
      assert.deepEqual(
        c.items.map((i) => i.name),
        ['2026-11-02 Statement for October.eml'],
      );
      const api = seen.filter((u) => !u.includes('oauth2.googleapis.com'));
      assert.ok(api.length > 0 && api.every((u) => u.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/')), api.join('\n'));
      assert.ok(!seen.some((u) => u.includes('SECRET')));
    },
  );
});

test('XO Connect directory: every connector XO uses is listed, and a new one cannot be added without an entry', async () => {
  const { CONNECTOR_DIRECTORY, SOURCE_CONNECTION_KINDS, MAILBOX_PROTOCOLS } = await import('@xo/connect');
  const { CONNECTOR_BINDING_KINDS } = await import('@xo/pre-execution');
  const { OAUTH_CAPABILITIES } = await import('@xo/connectors');
  const setups = CONNECTOR_DIRECTORY.map((d) => d.setup);
  for (const kind of SOURCE_CONNECTION_KINDS.filter((k) => k !== 'mailbox'))
    assert.ok(
      setups.some((s) => s.via === 'source_connection' && s.kind === kind),
      `no directory entry for the ${kind} connection`,
    );
  for (const protocol of MAILBOX_PROTOCOLS)
    assert.ok(
      setups.some((s) => s.via === 'source_connection' && s.kind === 'mailbox' && s.protocol === protocol),
      `no entry for ${protocol} mail`,
    );
  for (const kind of CONNECTOR_BINDING_KINDS)
    assert.ok(
      setups.some((s) => s.via === 'workflow_binding' && s.kind === kind),
      `no directory entry for the ${kind} workflow connector`,
    );
  for (const cap of OAUTH_CAPABILITIES.filter((c) => c !== 'mail.lookup'))
    assert.ok(
      CONNECTOR_DIRECTORY.some((d) => d.capability === cap),
      `no directory entry uses the ${cap} sign-in capability`,
    );
  for (const p of ['smtp', 'imap', 'pop3'])
    assert.ok(
      CONNECTOR_DIRECTORY.some((d) => d.provider === p),
      `no entry for ${p} passwords`,
    );
  assert.equal(new Set(CONNECTOR_DIRECTORY.map((d) => d.id)).size, CONNECTOR_DIRECTORY.length, 'ids are unique');

  await withMailServer({}, async ({ server, base }) => {
    const r = await server.request('GET', `${base}/connect/directory`);
    assert.equal(r.status, 200, r.bodyText);
    const entries = r.json<{ entries: { id: string; available: boolean; missingText?: string[]; connected?: number }[] }>().entries;
    const by = (id: string) => entries.find((x) => x.id === id)!;
    assert.equal(by('mail_in.imap').available, true);
    assert.equal(by('mail_in.imap').connected, 0);
    assert.equal(by('mail_in.microsoft').available, false);
    assert.deepEqual(by('mail_in.microsoft').missingText, ['Microsoft sign-in is not set up on this XO yet.']);
    assert.equal(by('documents.server_folder').available, false);
    assert.equal(by('actions.mcp').available, true);
  });
});

test('Google calendar with calendar.read (K2): read-only scope, a repeating event kept once with its rule, only Google hosts, then what it shows', async () => {
  const seen: string[] = [];
  const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  const oauth: EgressDeps = {
    resolve: async () => ['142.250.80.10'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      seen.push(`${req.method} ${req.url.toString()}`);
      const j = (status: number, body: unknown): EgressResponse => ({
        status,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (req.url.hostname === 'oauth2.googleapis.com')
        return j(200, {
          access_token: 'ya29.CAL-SECRET',
          refresh_token: '1//R',
          expires_in: 3599,
          token_type: 'Bearer',
          scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.events.readonly',
          id_token: idToken({ iss: 'https://accounts.google.com', aud: 'cid.apps', sub: '78', email: 'ops@broker.example' }),
        });
      if (req.headers['authorization'] !== 'Bearer ya29.CAL-SECRET') return j(401, {});
      if (req.url.pathname === '/calendar/v3/calendars/primary/events')
        return j(200, {
          items: [
            {
              id: 'renewals1',
              summary: 'Renewal pipeline review',
              start: { dateTime: '2026-11-02T10:00:00+05:30' },
              recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
              organizer: { email: 'ops@broker.example' },
              attendees: [{ email: 'ops@broker.example' }, { email: 'desk@insurer.example', displayName: 'Insurer desk' }],
              description: 'Every renewal list must be sent before the 25th.',
              updated: '2026-11-01T00:00:00Z',
            },
          ],
        });
      return j(404, {});
    },
  };
  await withMailServer(
    { clients: { google: { clientId: 'cid.apps', clientSecret: 's' }, microsoft: undefined }, oauth },
    async ({ server, base }) => {
      const start = await server.request('POST', `${base}/credentials/oauth`, { provider: 'google', capabilities: ['calendar.read'] });
      assert.equal(start.status, 201, start.bodyText);
      assert.deepEqual(start.json<{ scopes: string[] }>().scopes, [
        'openid',
        'email',
        'https://www.googleapis.com/auth/calendar.events.readonly',
      ]);
      const state = new URL(start.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;
      assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=x`, undefined, { authorization: '' })).status, 200);
      const credentialId = (await server.request('GET', `${base}/credentials`)).json<{ credentials: { credentialId: string }[] }>()
        .credentials[0]!.credentialId;
      // a calendar needs a sign-in that can read calendars
      const res = await server.request('POST', `${base}/source-connections`, {
        kind: 'calendar',
        calendar: { protocol: 'google_calendar', credentialId, address: 'ops@broker.example', calendars: [], since: '2026-10-01' },
      });
      assert.equal(res.status, 201, res.bodyText);
      const c = res.json<{ connection: Conn & { calendar?: { protocol: string; address: string } } }>().connection;
      assert.equal(c.kind, 'calendar');
      assert.equal(c.calendar?.address, 'ops@broker.example');
      assert.deepEqual(
        c.items.map((i) => [i.name, i.extension]),
        [['2026-11-02 Renewal pipeline review.ics', '.ics']],
      );
      const api = seen.filter((u) => !u.includes('oauth2.googleapis.com'));
      assert.ok(api.length > 0 && api.every((u) => u.startsWith('GET https://www.googleapis.com/calendar/v3/')), api.join('\n'));
      assert.ok(!seen.some((u) => u.includes('SECRET')));
      // one connection per address and protocol
      const again = await server.request('POST', `${base}/source-connections`, {
        kind: 'calendar',
        calendar: { protocol: 'google_calendar', credentialId, address: 'ops@broker.example', calendars: [], since: '2026-10-01' },
      });
      assert.equal(again.status, 409, again.bodyText);

      // what the calendar shows, with the connection's own address as "us"
      const scan = await server.request('POST', `${base}/work-signals/scan`, { from: '2026-11-01', to: '2026-11-30' });
      assert.equal(scan.status, 200, scan.bodyText);
      const r = scan.json<{ ownDomains: string[]; signals: { kind: string; statement: string; evidence: { quote: string }[] }[] }>();
      assert.deepEqual(r.ownDomains, ['broker.example']);
      assert.deepEqual(
        r.signals.map((s) => s.kind),
        ['recurring', 'deadline', 'party'],
      );
      assert.match(r.signals[0]!.statement, /Renewal pipeline review.*every week on Monday/);
      assert.match(r.signals[1]!.evidence[0]!.quote, /Every renewal list must be sent before the 25th\./);
      assert.equal(seen.filter((u) => !u.startsWith('GET ') && !u.includes('oauth2')).length, 0, 'nothing but reads');
    },
  );
});
