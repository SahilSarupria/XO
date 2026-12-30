/**
 * C14 — new mail and new files reach XO in moments, not at the next sync: the provider tells XO something changed, and XO syncs
 * the connection then (ADR 0039's deferral, lifted now XO has a public address).
 *
 *   Google Drive        `changes.watch` on the person's Drive; Google posts to `/notify/google/:ws/:channelId` with the channel's
 *                       token in `X-Goog-Channel-Token`. A channel lives at most a week; XO opens a new one a day before it ends.
 *   Microsoft Graph     a subscription to each mail folder's new messages (`created`) for a mailbox, or to the drive's root
 *                       (`updated`) for OneDrive and SharePoint; Graph posts to `/notify/graph/:ws/:channelId` with the
 *                       subscription's `clientState` in each notification, after proving the address (`validationToken`). XO
 *                       renews each subscription a day before it ends, and acts on Graph's lifecycle notices (renew when Graph
 *                       asks, open again when Graph removed it, sync when Graph missed some).
 *
 * A notification carries nothing XO keeps: it only says "look now". It is believed only with the channel's secret (XO keeps its
 * hash), and what XO then does is the connection's ordinary sync, through the broker, with everything a sync checks. Syncs a burst
 * of notifications asks for run once, a few seconds apart at most; a sync another instance is already running is left to it, and
 * the scheduler syncs any connection that was told of a change and not yet synced. Without a public https address
 * (`XO_PUBLIC_BASE_URL`), there are no channels and connections sync on their interval as before.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SourceConnection } from '@xo/connect';
import { CredentialError, OAUTH_PROVIDERS, egress, revealSecret, type EgressPolicy, type OAuthCapability } from '@xo/connectors';
import { workspaceBroker } from '../credentials/credentials.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { FsSourceConnectionStore } from './store.js';

export const NOTIFY_PUBLIC_PREFIX = '/notify/';

export type ChannelProvider = 'google_drive' | 'graph';

export interface NotificationChannel {
  readonly channelId: string;
  readonly connectionId: string;
  readonly provider: ChannelProvider;
  /** What is watched: `changes` (Google), a Graph resource (`me/mailFolders('inbox')/messages`, `drives/{id}/root`). */
  readonly resource: string;
  /** Google's resource id (to stop the channel), or Graph's subscription id. Empty while a Graph subscription is being made. */
  readonly remoteId: string;
  /** sha256 of the channel's secret: Google's channel token, or Graph's clientState. */
  readonly secretHash: string;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly notifications: number;
  readonly notifiedAt?: string;
  /** When XO synced the connection for a notification. */
  readonly syncedAt?: string;
}

/** Why a connection hears of nothing as it happens, or the channels that tell it. */
export interface ConnectionNotifications {
  readonly state: 'live' | 'off' | 'failing';
  readonly why?: string;
  readonly until?: string;
  readonly lastNotifiedAt?: string;
}

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** A channel lives at most this long: Google's limit for `changes.watch` is a week; Graph's for mail is under a week too. */
const GOOGLE_LIFETIME_MS = 6 * 24 * 3600_000;
const GRAPH_LIFETIME_MS = 70 * 3600_000;
/** A channel is renewed (or opened again) when it has less than this left. */
const RENEW_BEFORE_MS = 24 * 3600_000;
/** After a failure to open or renew, XO tries again this much later. */
const RETRY_MS = 15 * 60_000;
const GRAPH = 'https://graph.microsoft.com/v1.0';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const CHANNEL_ID = /^nc_[0-9a-f]{24}$/;
/** Graph proves a notification address (and its lifecycle address) while the subscription is being made: this long at most. */
const VALIDATION_WINDOW_MS = 10 * 60_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const sameSecret = (given: string, hash: string): boolean =>
  /^[0-9a-f]{64}$/.test(hash) && timingSafeEqual(Buffer.from(sha256(given), 'hex'), Buffer.from(hash, 'hex'));

/** The address providers post to, or nothing when this instance has no public https address. */
export function publicNotifyBase(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const raw = env['XO_PUBLIC_BASE_URL']?.trim();
  if (raw === undefined || raw === '') return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.hostname === 'localhost' || u.hostname.endsWith('.localhost')) return undefined;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

/** What a connection is watched through, or why it is not. */
export function watchKind(c: SourceConnection): { readonly provider: ChannelProvider; readonly resources: readonly string[] } | string {
  if (c.retiredAt !== undefined) return 'retired';
  if (c.paused) return 'paused';
  if (c.kind === 'google_drive' && c.remote?.provider === 'google') return { provider: 'google_drive', resources: ['changes'] };
  if (c.kind === 'microsoft_drive' && c.remote?.provider === 'microsoft') {
    const [driveId] = c.remote.folder.split(':');
    return driveId === undefined || driveId === '' ? 'no drive' : { provider: 'graph', resources: [`drives/${driveId}/root`] };
  }
  if (c.kind === 'mailbox' && c.mailbox?.protocol === 'microsoft_graph') {
    const folders = c.mailbox.folders.length > 0 ? c.mailbox.folders : ['inbox'];
    return { provider: 'graph', resources: folders.map((f) => `me/mailFolders('${f.replace(/'/g, "''")}')/messages`) };
  }
  if (c.kind === 'mailbox' && c.mailbox?.protocol === 'gmail_api') return 'Gmail tells of new mail only through Google Cloud Pub/Sub';
  return 'this kind of connection has no change notifications';
}

// ---------------------------------------------------------------------------------------------------------------------------
// The channels a workspace has

const file = (c: Pick<Ctx, 'workspace' | 'dataConfig'>) =>
  join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'notification-channels.json');
interface Stored {
  readonly channels: readonly NotificationChannel[];
  /** Per connection: the last failure to open or renew, and when to try again. */
  readonly failures: Readonly<Record<string, { readonly why: string; readonly retryAt: string }>>;
}
async function readStored(c: Pick<Ctx, 'workspace' | 'dataConfig'>): Promise<Stored> {
  try {
    const v = JSON.parse(await readFile(file(c), 'utf8')) as Stored;
    return { channels: v.channels ?? [], failures: v.failures ?? {} };
  } catch {
    return { channels: [], failures: {} };
  }
}
let writing: Promise<unknown> = Promise.resolve();
/** One change at a time per process (a notification and a renewal can arrive together). */
async function change<T>(c: Pick<Ctx, 'workspace' | 'dataConfig'>, f: (s: Stored) => { next: Stored; out: T }): Promise<T> {
  const run = writing.then(async () => {
    const { next, out } = f(await readStored(c));
    await mkdir(join(file(c), '..'), { recursive: true });
    const tmp = `${file(c)}.${randomBytes(4).toString('hex')}`;
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await rename(tmp, file(c));
    return out;
  });
  writing = run.catch(() => undefined);
  return run;
}

export async function listChannels(c: Pick<Ctx, 'workspace' | 'dataConfig'>): Promise<readonly NotificationChannel[]> {
  return (await readStored(c)).channels;
}

/** How a connection hears of changes, for people. */
export async function notificationsOf(c: Ctx, conn: SourceConnection, now = new Date()): Promise<ConnectionNotifications> {
  const kind = watchKind(conn);
  if (typeof kind === 'string') return { state: 'off', why: kind };
  if (publicNotifyBase(c.env) === undefined)
    return { state: 'off', why: 'this instance has no public https address (XO_PUBLIC_BASE_URL) for providers to tell' };
  const s = await readStored(c);
  const mine = s.channels.filter(
    (x) => x.connectionId === conn.connectionId && x.remoteId !== '' && Date.parse(x.expiresAt) > now.getTime(),
  );
  const last = mine
    .map((x) => x.notifiedAt)
    .filter((x): x is string => x !== undefined)
    .sort()
    .at(-1);
  if (mine.length >= kind.resources.length)
    return {
      state: 'live',
      until: mine.map((x) => x.expiresAt).sort()[0]!,
      ...(last !== undefined ? { lastNotifiedAt: last } : {}),
    };
  const f = s.failures[conn.connectionId];
  return f !== undefined ? { state: 'failing', why: f.why } : { state: 'off', why: 'not open yet: XO opens it within a few minutes' };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Talking to the provider

interface NotifyHttp {
  send(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<{ status: number; json: unknown }>;
}

/** The provider's API for one credential, through the broker: the connection's own read permission, the provider's API host only. */
async function notifyHttp(
  ctx: Ctx,
  credentialId: string,
  provider: 'google' | 'microsoft',
  capability: OAuthCapability,
): Promise<NotifyHttp> {
  const cfg = await ctx.dataConfig.credentials?.();
  if (cfg === undefined) throw new Error('connections are not configured on this instance (XO_CREDENTIALS_KEY)');
  const broker = workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg);
  const scopes = OAUTH_PROVIDERS[provider].capabilityScopes[capability];
  if (scopes === undefined) throw new Error(`${OAUTH_PROVIDERS[provider].displayName} has no permission for ${capability}`);
  const host = provider === 'google' ? 'www.googleapis.com' : 'graph.microsoft.com';
  const policy: EgressPolicy = { allowedHosts: [host], maxRequestBytes: 16_384, maxResponseBytes: 262_144 };
  return {
    async send(method, url, body) {
      try {
        return await broker.use(credentialId, { scopes, purpose: 'source-connection:notify' }, async (h) => {
          if (h.accessToken === undefined) throw new Error('the credential has no access token');
          const r = await egress(
            {
              url,
              method,
              headers: {
                authorization: `Bearer ${revealSecret(h.accessToken)}`,
                accept: 'application/json',
                ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
              },
              ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
              signal: AbortSignal.timeout(30_000),
            },
            policy,
            cfg.oauth ?? {},
          );
          let json: unknown = {};
          try {
            json = r.body === '' ? {} : (JSON.parse(r.body) as unknown);
          } catch {
            json = {};
          }
          return { status: r.status, json };
        });
      } catch (e) {
        if (e instanceof CredentialError) throw new Error(`the connection's sign-in cannot be used: ${e.message}`);
        throw e;
      }
    },
  };
}

const field = (v: unknown, k: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[k] : undefined);
const said = (status: number, json: unknown): string => {
  const e = field(json, 'error');
  const m = typeof e === 'object' ? field(e, 'message') : e;
  return `the provider answered ${status}${typeof m === 'string' ? ` (${m.slice(0, 160)})` : ''}`;
};

function credentialOf(conn: SourceConnection): { credentialId: string; provider: 'google' | 'microsoft'; capability: OAuthCapability } {
  if (conn.kind === 'mailbox' && conn.mailbox !== undefined)
    return {
      credentialId: conn.mailbox.credentialId,
      provider: conn.mailbox.protocol === 'gmail_api' ? 'google' : 'microsoft',
      capability: 'mail.read',
    };
  return { credentialId: conn.remote!.credentialId, provider: conn.remote!.provider, capability: 'files.read' };
}

/** Opens one channel: Google `changes.watch`, or a Graph subscription (Graph proves the address before it answers). */
async function open(
  ctx: Ctx,
  conn: SourceConnection,
  provider: ChannelProvider,
  resource: string,
  now: Date,
): Promise<NotificationChannel> {
  const base = publicNotifyBase(ctx.env);
  if (base === undefined) throw new Error('this instance has no public https address (XO_PUBLIC_BASE_URL)');
  const cred = credentialOf(conn);
  const http = await notifyHttp(ctx, cred.credentialId, cred.provider, cred.capability);
  const channelId = `nc_${randomBytes(12).toString('hex')}`;
  const secret = randomBytes(32).toString('base64url');
  const address = `${base}${NOTIFY_PUBLIC_PREFIX}${provider === 'google_drive' ? 'google' : 'graph'}/${ctx.workspace.workspaceId}/${channelId}`;
  const draft: NotificationChannel = {
    channelId,
    connectionId: conn.connectionId,
    provider,
    resource,
    remoteId: '',
    secretHash: sha256(secret),
    expiresAt: new Date(now.getTime() + (provider === 'google_drive' ? GOOGLE_LIFETIME_MS : GRAPH_LIFETIME_MS)).toISOString(),
    createdAt: now.toISOString(),
    notifications: 0,
  };
  // kept before the provider is asked: Graph proves the address at once, and Google may tell of a change before it answers
  await change(ctx, (s) => ({ next: { ...s, channels: [...s.channels, draft] }, out: undefined }));
  try {
    let remoteId: string;
    let expiresAt = draft.expiresAt;
    if (provider === 'google_drive') {
      const start = await http.send('GET', `${DRIVE}/changes/startPageToken?supportsAllDrives=true`);
      const token = field(start.json, 'startPageToken');
      if (start.status !== 200 || typeof token !== 'string') throw new Error(said(start.status, start.json));
      const w = await http.send(
        'POST',
        `${DRIVE}/changes/watch?pageToken=${encodeURIComponent(token)}&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { id: channelId, type: 'web_hook', address, token: secret, expiration: Date.parse(draft.expiresAt) },
      );
      const rid = field(w.json, 'resourceId');
      if (w.status !== 200 || typeof rid !== 'string') throw new Error(said(w.status, w.json));
      remoteId = rid;
      const exp = Number(field(w.json, 'expiration'));
      if (Number.isFinite(exp) && exp > now.getTime()) expiresAt = new Date(exp).toISOString();
    } else {
      const r = await http.send('POST', `${GRAPH}/subscriptions`, {
        changeType: resource.endsWith('/root') ? 'updated' : 'created',
        notificationUrl: address,
        lifecycleNotificationUrl: `${address}/lifecycle`,
        resource,
        expirationDateTime: draft.expiresAt,
        clientState: secret,
      });
      const id = field(r.json, 'id');
      if (r.status !== 201 || typeof id !== 'string') throw new Error(said(r.status, r.json));
      remoteId = id;
      const exp = field(r.json, 'expirationDateTime');
      if (typeof exp === 'string' && Date.parse(exp) > now.getTime()) expiresAt = new Date(exp).toISOString();
    }
    return await change(ctx, (s) => {
      const made = { ...draft, remoteId, expiresAt };
      const { [conn.connectionId]: _f, ...failures } = s.failures;
      return { next: { channels: s.channels.map((x) => (x.channelId === channelId ? made : x)), failures }, out: made };
    });
  } catch (e) {
    await change(ctx, (s) => ({ next: { ...s, channels: s.channels.filter((x) => x.channelId !== channelId) }, out: undefined }));
    throw e;
  }
}

/** Stops a channel at the provider (best effort: an expired or unknown channel is already stopped) and forgets it. */
async function close(ctx: Ctx, ch: NotificationChannel, conn: SourceConnection | undefined): Promise<void> {
  if (conn !== undefined && ch.remoteId !== '') {
    try {
      const cred = credentialOf(conn);
      const http = await notifyHttp(ctx, cred.credentialId, cred.provider, cred.capability);
      if (ch.provider === 'google_drive') await http.send('POST', `${DRIVE}/channels/stop`, { id: ch.channelId, resourceId: ch.remoteId });
      else await http.send('DELETE', `${GRAPH}/subscriptions/${encodeURIComponent(ch.remoteId)}`);
    } catch {
      // the channel ends on its own at its expiry; nothing XO receives on it is believed after this
    }
  }
  await change(ctx, (s) => ({ next: { ...s, channels: s.channels.filter((x) => x.channelId !== ch.channelId) }, out: undefined }));
}

/** Renews a Graph subscription in place; false when Graph no longer has it (it is opened again). */
async function renewGraph(ctx: Ctx, ch: NotificationChannel, conn: SourceConnection, now: Date): Promise<boolean> {
  const cred = credentialOf(conn);
  const http = await notifyHttp(ctx, cred.credentialId, cred.provider, cred.capability);
  const until = new Date(now.getTime() + GRAPH_LIFETIME_MS).toISOString();
  const r = await http.send('PATCH', `${GRAPH}/subscriptions/${encodeURIComponent(ch.remoteId)}`, { expirationDateTime: until });
  if (r.status === 404) return false;
  if (r.status !== 200) throw new Error(said(r.status, r.json));
  const exp = field(r.json, 'expirationDateTime');
  const expiresAt = typeof exp === 'string' && Date.parse(exp) > now.getTime() ? new Date(exp).toISOString() : until;
  await change(ctx, (s) => ({
    next: { ...s, channels: s.channels.map((x) => (x.channelId === ch.channelId ? { ...x, expiresAt } : x)) },
    out: undefined,
  }));
  return true;
}

/**
 * Keeps one connection's channels: opens what is missing, renews what ends within a day (Graph in place; Google by a new channel,
 * then the old one stopped), and stops what is no longer wanted (a paused or retired connection, a folder no longer read).
 */
export async function keepConnectionChannels(ctx: Ctx, conn: SourceConnection, now = new Date()): Promise<ConnectionNotifications> {
  const s = await readStored(ctx);
  const mine = s.channels.filter((x) => x.connectionId === conn.connectionId);
  const kind = watchKind(conn);
  const base = publicNotifyBase(ctx.env);
  if (typeof kind === 'string' || base === undefined) {
    for (const ch of mine) await close(ctx, ch, conn);
    return notificationsOf(ctx, conn, now);
  }
  const fail = s.failures[conn.connectionId];
  if (fail !== undefined && Date.parse(fail.retryAt) > now.getTime()) return { state: 'failing', why: fail.why };
  try {
    for (const ch of mine.filter((x) => x.provider !== kind.provider || !kind.resources.includes(x.resource))) await close(ctx, ch, conn);
    for (const resource of kind.resources) {
      // a draft older than a minute is one whose making failed midway: it is dropped
      const live = mine.filter(
        (x) =>
          x.resource === resource &&
          x.provider === kind.provider &&
          (x.remoteId !== '' || now.getTime() - Date.parse(x.createdAt) < 60_000),
      );
      const best = live.sort((a, b) => b.expiresAt.localeCompare(a.expiresAt))[0];
      for (const x of mine.filter((y) => y.resource === resource && y.remoteId === '' && !live.includes(y))) await close(ctx, x, undefined);
      if (best === undefined) {
        await open(ctx, conn, kind.provider, resource, now);
        continue;
      }
      if (best.remoteId === '' || Date.parse(best.expiresAt) - now.getTime() > RENEW_BEFORE_MS) {
        for (const old of live.filter((x) => x !== best)) await close(ctx, old, conn);
        continue;
      }
      if (kind.provider === 'graph' && (await renewGraph(ctx, best, conn, now).catch(() => false))) continue;
      await open(ctx, conn, kind.provider, resource, now);
      await close(ctx, best, conn);
    }
  } catch (e) {
    const why = e instanceof Error ? e.message.slice(0, 300) : 'it could not be opened';
    await change(ctx, (x) => ({
      next: { ...x, failures: { ...x.failures, [conn.connectionId]: { why, retryAt: new Date(now.getTime() + RETRY_MS).toISOString() } } },
      out: undefined,
    }));
    return { state: 'failing', why };
  }
  return notificationsOf(ctx, conn, now);
}

/** The scheduler's turn: every connection of every workspace, and channels of connections that are gone. */
export async function keepChannels(
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
  workspace: WorkspaceRecord,
  now = new Date(),
): Promise<void> {
  const ctx = { workspace, dataConfig: deps.dataConfig, env: deps.env };
  const conns = await new FsSourceConnectionStore(workspace, deps.dataConfig).list();
  for (const c of conns)
    if (typeof watchKind(c) !== 'string' || (await listChannels(ctx)).some((x) => x.connectionId === c.connectionId))
      await keepConnectionChannels(ctx, c, now);
  for (const ch of await listChannels(ctx)) if (!conns.some((c) => c.connectionId === ch.connectionId)) await close(ctx, ch, undefined);
}

// ---------------------------------------------------------------------------------------------------------------------------
// What providers send

export type Received =
  | { readonly ok: true; readonly connectionId?: string; readonly answer?: string }
  | { readonly ok: false; readonly status: 401 | 404; readonly why: string };

const record = async (ctx: Pick<Ctx, 'workspace' | 'dataConfig'>, channelId: string, now: Date) =>
  change(ctx, (s) => ({
    next: {
      ...s,
      channels: s.channels.map((x) =>
        x.channelId === channelId ? { ...x, notifications: x.notifications + 1, notifiedAt: now.toISOString() } : x,
      ),
    },
    out: undefined,
  }));

/** Google's notification: the channel's id and token in headers; `sync` is the channel's first word (nothing changed yet). */
export async function receiveGoogle(
  ctx: Pick<Ctx, 'workspace' | 'dataConfig'>,
  channelId: string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  now = new Date(),
): Promise<Received> {
  const h = (k: string) => {
    const v = headers[k];
    return Array.isArray(v) ? v[0] : v;
  };
  if (!CHANNEL_ID.test(channelId)) return { ok: false, status: 404, why: 'no such channel' };
  const ch = (await listChannels(ctx)).find((x) => x.channelId === channelId && x.provider === 'google_drive');
  if (ch === undefined) return { ok: false, status: 404, why: 'no such channel' };
  if (h('x-goog-channel-id') !== channelId || !sameSecret(h('x-goog-channel-token') ?? '', ch.secretHash))
    return { ok: false, status: 401, why: 'not the channel XO opened' };
  if (ch.remoteId !== '' && h('x-goog-resource-id') !== undefined && h('x-goog-resource-id') !== ch.remoteId)
    return { ok: false, status: 401, why: 'not the channel XO opened' };
  if (h('x-goog-resource-state') === 'sync') return { ok: true };
  await record(ctx, channelId, now);
  return { ok: true, connectionId: ch.connectionId };
}

/**
 * Graph's notifications for one channel: its address proved (`validationToken`, answered as it came), or notifications each carrying
 * the subscription's clientState; a lifecycle notice (`/lifecycle`) to renew, open again, or sync what Graph missed.
 */
export async function receiveGraph(
  ctx: Ctx,
  channelId: string,
  query: URLSearchParams,
  body: unknown,
  lifecycle: boolean,
  now = new Date(),
): Promise<Received> {
  if (!CHANNEL_ID.test(channelId)) return { ok: false, status: 404, why: 'no such channel' };
  const ch = (await listChannels(ctx)).find((x) => x.channelId === channelId && x.provider === 'graph');
  if (ch === undefined) return { ok: false, status: 404, why: 'no such channel' };
  const token = query.get('validationToken');
  // Graph proves the address while XO makes the subscription: answered only for a channel being made (or just made), so the
  // address does not echo text for anyone at any time
  if (token !== null) {
    const fresh = ch.remoteId === '' || now.getTime() - Date.parse(ch.createdAt) < VALIDATION_WINDOW_MS;
    return fresh && token.length > 0 && token.length <= 1024
      ? { ok: true, answer: token }
      : { ok: false, status: 401, why: 'not a validation XO is waiting for' };
  }
  const items = field(body, 'value');
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) return { ok: false, status: 401, why: 'no notifications' };
  for (const it of items) {
    const cs = field(it, 'clientState');
    const sid = field(it, 'subscriptionId');
    if (typeof cs !== 'string' || !sameSecret(cs, ch.secretHash) || (ch.remoteId !== '' && sid !== ch.remoteId))
      return { ok: false, status: 401, why: 'not the subscription XO made' };
  }
  if (lifecycle) {
    const events = new Set(items.map((x) => field(x, 'lifecycleEvent')));
    const conn = await new FsSourceConnectionStore(ctx.workspace, ctx.dataConfig).get(ch.connectionId).catch(() => undefined);
    if (conn !== undefined && (events.has('reauthorizationRequired') || events.has('subscriptionRemoved'))) {
      if (events.has('subscriptionRemoved'))
        await change(ctx, (s) => ({ next: { ...s, channels: s.channels.filter((x) => x.channelId !== ch.channelId) }, out: undefined }));
      else await renewGraph(ctx, ch, conn, now).catch(() => undefined);
      await keepConnectionChannels(ctx, conn, now).catch(() => undefined);
    }
    if (!events.has('missed')) return { ok: true };
  }
  await record(ctx, channelId, now);
  return { ok: true, connectionId: ch.connectionId };
}

/** The scheduler syncs a connection told of a change it has not synced since (another instance received it, or XO restarted). */
export async function toldSince(c: Pick<Ctx, 'workspace' | 'dataConfig'>, conn: SourceConnection): Promise<boolean> {
  const last = conn.lastSync?.at ?? '';
  return (await listChannels(c)).some((x) => x.connectionId === conn.connectionId && x.notifiedAt !== undefined && x.notifiedAt > last);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Syncing when told

/** Notifications a few seconds apart are one sync; a sync never starts within this of the last one (Google tells of the whole Drive). */
export const NOTIFY_GAP_MS = 5_000;
const queued = new Map<string, { timer: ReturnType<typeof setTimeout> | undefined; running: boolean; again: boolean }>();

/**
 * Syncs a connection soon after it was told of a change: once for a burst, never two at a time here, and never sooner than
 * NOTIFY_GAP_MS after the last. `sync` is the connection's ordinary sync; a failure is the sync's to record.
 */
export function syncSoon(key: string, sync: () => Promise<void>, gapMs = NOTIFY_GAP_MS): void {
  const q = queued.get(key) ?? { timer: undefined, running: false, again: false };
  queued.set(key, q);
  if (q.running) {
    q.again = true;
    return;
  }
  if (q.timer !== undefined) return;
  const go = (delay: number) => {
    q.timer = setTimeout(() => {
      q.timer = undefined;
      q.running = true;
      q.again = false;
      void sync()
        .catch(() => undefined)
        .finally(() => {
          q.running = false;
          if (q.again) go(gapMs);
          else queued.delete(key);
        });
    }, delay);
    q.timer.unref();
  };
  go(Math.min(1_000, gapMs));
}
