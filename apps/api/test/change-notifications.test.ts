/**
 * C14 — a new Drive file and a new Graph message reach XO in seconds, because the provider says so, not at the next sync.
 *
 * Google and Microsoft are faked at the egress boundary, as they answer: Drive's `changes.watch` (a channel with a token, a sync
 * message first, then a change), and Graph's subscriptions (Graph proves the notification address by posting a validationToken,
 * which XO must echo as text, before it answers; then each notification carries the subscription's clientState). A notification
 * without the channel's secret is refused and syncs nothing. Channels are renewed a day before they end (Graph in place; Google
 * by a new channel and the old one stopped), and stopped when a connection is paused or retired. Graph's lifecycle notices are
 * acted on. Without a public https address there are no channels.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import type { CredentialsConfig } from '../src/credentials/credentials.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DRIVE = 'https://www.googleapis.com/auth/drive.readonly';
const TID = '11111111-2222-3333-4444-555555555555';
const idToken = (claims: Record<string, unknown>): string => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const PDF = (s: string) => `%PDF-1.4\n% ${s}\n%%EOF\n`;
const BASE_URL = 'https://xo.example.com';
const j = (status: number, body: unknown): EgressResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const jsonOf = (b: unknown): Record<string, unknown> | undefined => {
  if (typeof b !== 'string' || b === '') return undefined;
  try {
    return JSON.parse(b) as Record<string, unknown>;
  } catch {
    return undefined;
  }
};

interface Call {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}

/** Google: OAuth, a Drive folder, and its changes channels. */
function fakeGoogle(
  calls: Call[],
  files: Map<string, { id: string; name: string; mimeType: string; parent: string; body?: string }>,
): EgressDeps {
  let n = 0;
  return {
    resolve: async () => ['142.250.80.10'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      const body = jsonOf(req.body);
      calls.push({ method: req.method, path: req.url.pathname, ...(body !== undefined ? { body } : {}) });
      if (req.url.hostname === 'oauth2.googleapis.com')
        return j(200, {
          access_token: 'ya29.SECRET',
          refresh_token: '1//R',
          expires_in: 3599,
          token_type: 'Bearer',
          scope: `openid https://www.googleapis.com/auth/userinfo.email ${DRIVE}`,
          id_token: idToken({ iss: 'https://accounts.google.com', aud: 'cid.apps', sub: '1098', email: 'ops@acme.example' }),
        });
      if (req.headers['authorization'] !== 'Bearer ya29.SECRET') return j(401, {});
      const p = req.url.pathname;
      if (p === '/drive/v3/changes/startPageToken') return j(200, { startPageToken: `${100 + n}` });
      if (req.method === 'POST' && p === '/drive/v3/changes/watch') {
        const b = body as { id: string; address: string; token: string; expiration: number; type: string };
        assert.equal(b.type, 'web_hook');
        return j(200, { kind: 'api#channel', id: b.id, resourceId: `res-${++n}`, resourceUri: 'x', expiration: String(b.expiration) });
      }
      if (req.method === 'POST' && p === '/drive/v3/channels/stop') return { status: 204, headers: {}, body: '' };
      if (p === '/drive/v3/drives') return j(200, { drives: [] });
      if (p === '/drive/v3/files') {
        const parent = /'([^']+)' in parents/.exec(req.url.searchParams.get('q') ?? '')?.[1];
        return j(200, {
          files: [...files.values()]
            .filter((f) => f.parent === parent)
            .map((f) => ({ ...f, size: String((f.body ?? '').length), modifiedTime: '2026-12-30T10:00:00Z' })),
        });
      }
      const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(p);
      if (m !== null) {
        const f =
          files.get(m[1]!) ??
          (m[1] === 'fld1' ? { id: 'fld1', name: 'Renewals', mimeType: 'application/vnd.google-apps.folder', parent: '' } : undefined);
        if (f === undefined) return j(404, {});
        if (req.url.searchParams.get('alt') === 'media')
          return { status: 200, headers: {}, body: '', bytes: new TextEncoder().encode(f.body ?? '') };
        return j(200, f);
      }
      return j(404, {});
    },
  };
}

/** Microsoft: sign-in, an inbox, and subscriptions that prove their address on XO before they are made. */
function fakeMicrosoft(
  calls: Call[],
  inbox: { id: string; subject: string; receivedAt: string; raw: string }[],
  server: () => TestServer,
  opts: { refuseValidation?: boolean } = {},
): EgressDeps {
  let n = 0;
  return {
    resolve: async () => ['20.190.160.1'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      const body = jsonOf(req.body);
      calls.push({ method: req.method, path: req.url.pathname, ...(body !== undefined ? { body } : {}) });
      if (req.url.hostname === 'login.microsoftonline.com')
        return j(200, {
          access_token: 'graph-SECRET',
          refresh_token: 'r',
          expires_in: 3599,
          token_type: 'Bearer',
          scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Read',
          id_token: idToken({
            iss: `https://login.microsoftonline.com/${TID}/v2.0`,
            tid: TID,
            aud: 'ms-client',
            oid: 'o-1',
            sub: 's-1',
            email: 'ops@acme.example',
          }),
        });
      if (req.headers['authorization'] !== 'Bearer graph-SECRET') return j(401, {});
      const p = req.url.pathname;
      if (req.method === 'POST' && p === '/v1.0/subscriptions') {
        const b = body as {
          notificationUrl: string;
          lifecycleNotificationUrl: string;
          clientState: string;
          resource: string;
          expirationDateTime: string;
        };
        // Graph proves the address first: XO must answer the token, as text, at once
        const token = `vt-${randomBytes(4).toString('hex')}`;
        const url = new URL(b.notificationUrl);
        assert.equal(url.origin, BASE_URL);
        const proved = await server().request('POST', `${url.pathname}?validationToken=${encodeURIComponent(token)}`, undefined, {
          authorization: '',
        });
        if (
          opts.refuseValidation === true ||
          proved.status !== 200 ||
          proved.bodyText !== token ||
          !/^text\/plain/.test(String(proved.headers['content-type']))
        )
          return j(400, { error: { message: 'Subscription validation request failed' } });
        return j(201, { id: `sub-${++n}`, resource: b.resource, expirationDateTime: b.expirationDateTime, clientState: null });
      }
      const sub = /^\/v1\.0\/subscriptions\/([^/]+)$/.exec(p);
      if (sub !== null && req.method === 'PATCH')
        return j(200, { id: sub[1], expirationDateTime: (body as { expirationDateTime: string }).expirationDateTime });
      if (sub !== null && req.method === 'DELETE') return { status: 204, headers: {}, body: '' };
      if (p === '/v1.0/me/mailFolders/inbox/messages')
        return j(200, { value: inbox.map((m) => ({ id: m.id, subject: m.subject, receivedDateTime: m.receivedAt })) });
      const raw = /^\/v1\.0\/me\/messages\/([^/]+)\/\$value$/.exec(p);
      const msg = raw === null ? undefined : inbox.find((m) => m.id === decodeURIComponent(raw[1]!));
      if (msg !== undefined)
        return { status: 200, headers: { 'content-type': 'message/rfc822' }, body: '', bytes: new TextEncoder().encode(msg.raw) };
      return j(404, {});
    },
  };
}

const eml = (subject: string) =>
  `From: Asha Rao <asha@mail.example>\r\nTo: ops@acme.example\r\nSubject: ${subject}\r\nDate: Wed, 30 Dec 2026 10:00:00 +0000\r\nMessage-ID: <${randomBytes(6).toString('hex')}@mail.example>\r\nContent-Type: text/plain\r\n\r\nPlease see attached.\r\n`;

type Conn = {
  connectionId: string;
  items: { key: string }[];
  notifications?: { state: string; until?: string; why?: string; lastNotifiedAt?: string };
};

async function until(what: string, check: () => Promise<boolean>, ms = 15_000): Promise<number> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return Date.now() - start;
}

async function signIn(server: TestServer, base: string, provider: 'google' | 'microsoft', capability: string): Promise<string> {
  const start = await server.request('POST', `${base}/credentials/oauth`, { provider, capabilities: [capability] });
  assert.equal(start.status, 201, start.bodyText);
  const state = new URL(start.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;
  const cb = await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' });
  assert.equal(cb.status, 200, cb.bodyText);
  return (await server.request('GET', `${base}/credentials`))
    .json<{ credentials: { credentialId: string; provider: string }[] }>()
    .credentials.find((c) => c.provider === provider)!.credentialId;
}

test('C14: Google Drive tells XO of a new file; XO syncs within seconds; channels are renewed and stopped; a wrong token is refused', async () => {
  await withTempDir('xo-c14-drive-', async (dataDir) => {
    const calls: Call[] = [];
    const files = new Map([
      ['c1', { id: 'c1', name: 'clients.csv', mimeType: 'text/csv', parent: 'fld1', body: 'Name,Email\nAsha,asha@mail.example\n' }],
    ]);
    const credentials: CredentialsConfig = {
      masterKey: randomBytes(32),
      clients: { google: { clientId: 'cid.apps', clientSecret: 'client-secret' }, microsoft: undefined },
      redirectUri: 'https://xo.example.com/oauth/callback',
      oauth: fakeGoogle(calls, files),
    };
    const env = { XO_PUBLIC_BASE_URL: BASE_URL };
    const { FsWorkspaceStore } = await import('../src/workspace/fs-workspace-store.js');
    const { LocalFsBlobStore } = await import('@xo/storage');
    const workspacesDir = join(dataDir, 'workspace-records');
    const server = await TestServer.start({
      workspaceDataDir: dataDir,
      workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(workspacesDir)),
      credentials,
      env,
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const credentialId = await signIn(server, base, 'google', 'files.read');
      const made = await server.request('POST', `${base}/source-connections`, {
        kind: 'google_drive',
        credentialId,
        folder: 'fld1',
        sync: { mode: 'interval', everyMinutes: 60 },
      });
      assert.equal(made.status, 201, made.bodyText);
      const conn = made.json<{ connection: Conn }>().connection;
      assert.equal(conn.notifications?.state, 'live', JSON.stringify(conn.notifications));
      assert.ok(Date.parse(conn.notifications!.until!) > Date.now() + 5 * 86_400_000, 'a channel lives about six days');
      const watch = calls.find((c) => c.path === '/drive/v3/changes/watch')!;
      const { id: channelId, token, address } = watch.body as { id: string; token: string; address: string };
      assert.equal(address, `${BASE_URL}/notify/google/${ws}/${channelId}`);
      assert.ok(token.length >= 40, 'the channel has a secret of its own');
      const notify = (headers: Record<string, string>, id = channelId) =>
        server.request('POST', `/notify/google/${ws}/${id}`, undefined, { authorization: '', ...headers });
      const ok = {
        'x-goog-channel-id': channelId,
        'x-goog-channel-token': token,
        'x-goog-resource-id': 'res-1',
        'x-goog-message-number': '1',
      };
      const items = async () =>
        (await server.request('GET', `${base}/source-connections/${conn.connectionId}`)).json<{ connection: Conn }>().connection;
      // the channel's first word says nothing changed: nothing is synced for it
      assert.equal((await notify({ ...ok, 'x-goog-resource-state': 'sync' })).status, 200);
      // without the channel's secret, nothing is believed
      assert.equal((await notify({ ...ok, 'x-goog-channel-token': 'guess', 'x-goog-resource-state': 'change' })).status, 401);
      assert.equal((await notify({ ...ok, 'x-goog-resource-id': 'res-other', 'x-goog-resource-state': 'change' })).status, 401);
      assert.equal((await notify({ ...ok, 'x-goog-resource-state': 'change' }, 'nc_000000000000000000000000')).status, 404);
      assert.equal((await notify({ ...ok, 'x-goog-resource-state': 'change' }, '../../x')).status, 404);
      assert.equal((await items()).notifications?.lastNotifiedAt, undefined, 'a refused notification is not counted');
      // a new file in the folder, and Google says something changed: XO has it in seconds (no scheduled sync is due for an hour)
      files.set('p9', { id: 'p9', name: 'Chen Wei.pdf', mimeType: 'application/pdf', parent: 'fld1', body: PDF('chen') });
      assert.equal((await notify({ ...ok, 'x-goog-resource-state': 'change', 'x-goog-message-number': '2' })).status, 200);
      const took = await until('the new file', async () => (await items()).items.some((i) => i.key === 'Chen Wei.pdf'));
      assert.ok(took < 10_000, `it reached XO in ${took} ms`);
      assert.ok((await items()).notifications?.lastNotifiedAt !== undefined);
      // a burst of notifications is one sync, a few seconds apart at most
      const listings = () => calls.filter((c) => c.path === '/drive/v3/files').length;
      const before = listings();
      for (let i = 0; i < 5; i++) await notify({ ...ok, 'x-goog-resource-state': 'change', 'x-goog-message-number': `${3 + i}` });
      await until('the burst synced', async () => listings() > before);
      await new Promise((r) => setTimeout(r, 1500));
      assert.ok(listings() - before <= 2, `a burst of five is at most two syncs (${listings() - before} listings)`);

      // a day before it ends, the channel is replaced: a new one opened, the old one stopped (and no longer believed)
      const { keepConnectionChannels, listChannels } = await import('../src/source-connections/notifications.js');
      const wsRecord = { workspaceId: ws } as never;
      const dataConfig = { dataRootDir: dataDir, credentials: async () => credentials } as never;
      const ctx = { workspace: wsRecord, dataConfig, env };
      const { FsSourceConnectionStore } = await import('../src/source-connections/store.js');
      const later = new Date(Date.now() + 5.5 * 86_400_000);
      const stored2 = async () => (await new FsSourceConnectionStore(wsRecord, dataConfig).get(conn.connectionId))!;
      const stored = await stored2();
      assert.equal((await keepConnectionChannels(ctx, stored, later)).state, 'live');
      const now = await listChannels(ctx);
      assert.equal(now.length, 1);
      assert.notEqual(now[0]!.channelId, channelId, 'a new channel');
      assert.ok(
        calls.some((c) => c.path === '/drive/v3/channels/stop' && (c.body as { id: string }).id === channelId),
        'the old one stopped',
      );
      assert.equal((await notify({ ...ok, 'x-goog-resource-state': 'change' })).status, 404, 'the old one is no longer believed');

      // told while this instance was not the one listening (another instance, or a restart): the scheduler syncs it
      const { receiveGoogle, toldSince } = await import('../src/source-connections/notifications.js');
      const { runDueSchedules, schedulerDepsFrom } = await import('../src/workflow-controls/scheduler.js');
      const { PackageTrustPolicy } = await import('@xo/package-sdk');
      const second = calls.filter((c) => c.path === '/drive/v3/changes/watch').at(-1)!.body as { id: string; token: string };
      files.set('p10', { id: 'p10', name: 'Dina Shah.pdf', mimeType: 'application/pdf', parent: 'fld1', body: PDF('dina') });
      const told = await receiveGoogle(ctx, second.id, {
        'x-goog-channel-id': second.id,
        'x-goog-channel-token': second.token,
        'x-goog-resource-state': 'change',
      });
      assert.equal(told.ok, true);
      assert.equal(await toldSince(ctx, await stored2()), true);
      await runDueSchedules(
        {
          ...schedulerDepsFrom(workspacesDir, dataDir, {
            permissionManager: undefined as never,
            audit: { tryRecord: async () => true } as never,
            packageTrustPolicy: undefined as never,
            dataConfig: {
              dataRootDir: dataDir,
              credentials: async () => credentials,
              packageTrustPolicy: PackageTrustPolicy.development(),
            } as never,
          }),
          env,
        },
        new Date(),
      );
      assert.ok(
        (await items()).items.some((i) => i.key === 'Dina Shah.pdf'),
        'the scheduler synced what it was told of',
      );
      assert.equal(await toldSince(ctx, await stored2()), false);

      // paused: the channel is stopped, and the connection hears of nothing
      const paused = await server.request('POST', `${base}/source-connections/${conn.connectionId}/pause`, {});
      assert.equal(paused.status, 200, paused.bodyText);
      assert.equal(paused.json<{ connection: Conn }>().connection.notifications?.state, 'off');
      assert.equal((await listChannels(ctx)).length, 0);
      assert.ok(calls.some((c) => c.path === '/drive/v3/channels/stop' && (c.body as { id: string }).id === now[0]!.channelId));
      // without a public https address there is nothing to open
      const { notificationsOf } = await import('../src/source-connections/notifications.js');
      const off = await notificationsOf({ ...ctx, env: {} }, { ...stored, paused: false });
      assert.deepEqual(off.state, 'off');
      assert.match(off.why ?? '', /no public https address/);
    } finally {
      await server.stop();
    }
  });
});

test('C14: Graph tells XO of a new message after proving its address; renewals, lifecycle notices and retiring are acted on', async () => {
  await withTempDir('xo-c14-graph-', async (dataDir) => {
    const calls: Call[] = [];
    const inbox = [
      { id: 'AAMk1', subject: 'Renewal for policy P-1001', receivedAt: '2026-12-30T09:00:00Z', raw: eml('Renewal for policy P-1001') },
    ];
    let server!: TestServer;
    const credentials: CredentialsConfig = {
      masterKey: randomBytes(32),
      clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
      redirectUri: 'https://xo.example.com/oauth/callback',
      oauth: fakeMicrosoft(calls, inbox, () => server),
    };
    const env = { XO_PUBLIC_BASE_URL: BASE_URL };
    server = await TestServer.start({ workspaceDataDir: dataDir, credentials, env });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const credentialId = await signIn(server, base, 'microsoft', 'mail.read');
      const made = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: { protocol: 'microsoft_graph', credentialId, address: 'ops@acme.example', folders: [], since: '2026-12-01' },
        sync: { mode: 'interval', everyMinutes: 60 },
      });
      assert.equal(made.status, 201, made.bodyText);
      const conn = made.json<{ connection: Conn }>().connection;
      assert.equal(conn.items.length, 1);
      assert.equal(conn.notifications?.state, 'live', JSON.stringify(conn.notifications));
      const subscribe = calls.find((c) => c.method === 'POST' && c.path === '/v1.0/subscriptions')!;
      const sb = subscribe.body as {
        notificationUrl: string;
        lifecycleNotificationUrl: string;
        clientState: string;
        resource: string;
        changeType: string;
      };
      assert.deepEqual([sb.resource, sb.changeType], ["me/mailFolders('inbox')/messages", 'created']);
      assert.equal(sb.lifecycleNotificationUrl, `${sb.notificationUrl}/lifecycle`);
      const path = new URL(sb.notificationUrl).pathname;
      const notify = (items: unknown[], p = path) => server.request('POST', p, { value: items }, { authorization: '' });
      const note = {
        subscriptionId: 'sub-1',
        clientState: sb.clientState,
        changeType: 'created',
        resource: "Users/o-1/Messages('AAMk2')",
        tenantId: TID,
      };
      const items = async () =>
        (await server.request('GET', `${base}/source-connections/${conn.connectionId}`)).json<{ connection: Conn }>().connection;

      // a notification without the subscription's clientState is refused
      assert.equal((await notify([{ ...note, clientState: 'guess' }])).status, 401);
      assert.equal((await notify([{ ...note, subscriptionId: 'sub-other' }])).status, 401);
      // a new message: Graph tells, XO has it in seconds
      inbox.push({ id: 'AAMk2', subject: 'Claim form for P-1002', receivedAt: '2026-12-30T10:05:00Z', raw: eml('Claim form for P-1002') });
      assert.equal((await notify([note])).status, 202);
      const took = await until('the new message', async () => (await items()).items.length === 2);
      assert.ok(took < 10_000, `it reached XO in ${took} ms`);

      const { keepConnectionChannels, listChannels } = await import('../src/source-connections/notifications.js');
      const { FsSourceConnectionStore } = await import('../src/source-connections/store.js');
      const wsRecord = { workspaceId: ws } as never;
      const dataConfig = { dataRootDir: dataDir, credentials: async () => credentials } as never;
      const ctx = { workspace: wsRecord, dataConfig, env };
      const stored = async () => (await new FsSourceConnectionStore(wsRecord, dataConfig).get(conn.connectionId))!;
      // a day before it ends, the subscription is renewed in place
      await keepConnectionChannels(ctx, await stored(), new Date(Date.now() + 50 * 3600_000));
      assert.ok(
        calls.some((c) => c.method === 'PATCH' && c.path === '/v1.0/subscriptions/sub-1'),
        'renewed in place',
      );
      assert.equal((await listChannels(ctx)).length, 1);
      // Graph asks for reauthorization: renewed; Graph removed it: opened again (proved again)
      assert.equal((await notify([{ ...note, lifecycleEvent: 'reauthorizationRequired' }], `${path}/lifecycle`)).status, 202);
      assert.equal(calls.filter((c) => c.method === 'PATCH').length, 2);
      assert.equal((await notify([{ ...note, lifecycleEvent: 'subscriptionRemoved' }], `${path}/lifecycle`)).status, 202);
      await until('opened again', async () => (await listChannels(ctx)).some((x) => x.remoteId === 'sub-2'));
      assert.equal(calls.filter((c) => c.method === 'POST' && c.path === '/v1.0/subscriptions').length, 2);
      assert.equal((await notify([note])).status, 404, 'the removed one is no longer believed');
      // Graph missed some: XO syncs
      const ch = (await listChannels(ctx))[0]!;
      const listingsBefore = calls.filter((c) => c.path === '/v1.0/me/mailFolders/inbox/messages').length;
      const cs = (calls.filter((c) => c.method === 'POST' && c.path === '/v1.0/subscriptions').at(-1)!.body as { clientState: string })
        .clientState;
      const newPath = new URL(
        (calls.filter((c) => c.method === 'POST' && c.path === '/v1.0/subscriptions').at(-1)!.body as { notificationUrl: string })
          .notificationUrl,
      ).pathname;
      assert.equal(
        (await notify([{ ...note, subscriptionId: ch.remoteId, clientState: cs, lifecycleEvent: 'missed' }], `${newPath}/lifecycle`))
          .status,
        202,
      );
      await until(
        'the missed ones synced',
        async () => calls.filter((c) => c.path === '/v1.0/me/mailFolders/inbox/messages').length > listingsBefore,
      );

      // a validation long after the subscription was made is no validation: the address echoes nothing for anyone
      const fresh = await server.request('POST', `${newPath}?validationToken=hello`, undefined, { authorization: '' });
      assert.equal(fresh.status, 200, 'just made: Graph may still prove its lifecycle address');
      assert.equal(fresh.headers['x-content-type-options'], 'nosniff');
      const { receiveGraph } = await import('../src/source-connections/notifications.js');
      const later = await receiveGraph(
        ctx,
        ch.channelId,
        new URLSearchParams('validationToken=hello'),
        undefined,
        false,
        new Date(Date.now() + 11 * 60_000),
      );
      assert.equal(later.ok, false);

      // retired: the subscription is deleted
      const retired = await server.request('POST', `${base}/source-connections/${conn.connectionId}/retire`, {});
      assert.equal(retired.status, 200, retired.bodyText);
      assert.ok(calls.some((c) => c.method === 'DELETE' && c.path === `/v1.0/subscriptions/${ch.remoteId}`));
      assert.equal((await listChannels(ctx)).length, 0);
    } finally {
      await server.stop();
    }
  });
});

test('C14: an address Graph cannot prove is no channel; the connection still syncs on its interval and says why', async () => {
  await withTempDir('xo-c14-refused-', async (dataDir) => {
    const calls: Call[] = [];
    let server!: TestServer;
    const credentials: CredentialsConfig = {
      masterKey: randomBytes(32),
      clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
      redirectUri: 'https://xo.example.com/oauth/callback',
      oauth: fakeMicrosoft(calls, [], () => server, { refuseValidation: true }),
    };
    server = await TestServer.start({ workspaceDataDir: dataDir, credentials, env: { XO_PUBLIC_BASE_URL: BASE_URL } });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const credentialId = await signIn(server, base, 'microsoft', 'mail.read');
      const made = await server.request('POST', `${base}/source-connections`, {
        kind: 'mailbox',
        mailbox: { protocol: 'microsoft_graph', credentialId, address: 'ops@acme.example', folders: [], since: '2026-12-01' },
        sync: { mode: 'interval', everyMinutes: 15 },
      });
      assert.equal(made.status, 201, made.bodyText);
      const n = made.json<{ connection: Conn }>().connection.notifications!;
      assert.equal(n.state, 'failing');
      assert.match(n.why ?? '', /the provider answered 400 \(Subscription validation request failed\)/);
      const { listChannels } = await import('../src/source-connections/notifications.js');
      assert.equal(
        (await listChannels({ workspace: { workspaceId: ws } as never, dataConfig: { dataRootDir: dataDir } as never })).length,
        0,
        'no half-made channel is kept',
      );
    } finally {
      await server.stop();
    }
  });
});
