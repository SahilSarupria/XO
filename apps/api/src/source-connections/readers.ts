/**
 * UW-12a part 2 (ADR 0039) — the reader for each kind of source connection, and the authorised HTTP cloud drives read through.
 *
 *   local_folder      the folder on this machine, re-approved against XO_SOURCE_FOLDER_ROOTS at every listing
 *   microsoft_drive   OneDrive / SharePoint through Microsoft Graph, with the workspace credential named on the connection
 *   google_drive      Google Drive, likewise
 *   agent_folder      no reader here: the agent on the person's computer sends the listing and bytes (routes/agent-routes.ts)
 *   mailbox           Phase 1.1 (ADR 0068): IMAP or POP3 with a password credential (any host), or Microsoft Graph / the Gmail API with
 *                     a `mail.read` sign-in. Each message is one `.eml` item; nothing in the mailbox is ever changed.
 *
 * Every drive request goes through the UW-9 broker (`use`, never `get`: the token is revealed only into the request's header) and
 * the pinned egress transport, to the provider's own hosts only. Microsoft's pre-authenticated download addresses are fetched
 * WITHOUT the token, and only on Microsoft storage hosts.
 */
import {
  DRIVE_API_HOSTS,
  GOOGLE_FORMS_HOSTS,
  FolderError,
  MAILBOX_API_HOSTS,
  MAILBOX_LIMITS,
  gmailMailboxPort,
  graphMailboxPort,
  mailboxSourceReader,
  mailboxWindowStart,
  CALENDAR_API_HOSTS,
  calendarSourceReader,
  calendarWindowStart,
  googleCalendarPort,
  graphCalendarPort,
  type CalendarLocation,
  type CalendarPort,
  type MailboxLocation,
  type MailboxPort,
  MICROSOFT_DOWNLOAD_HOSTS,
  googleDriveReader,
  folderLimitsFrom,
  localFolderReader,
  microsoftDriveReader,
  type CloudDriveProvider,
  type DriveHttp,
  type SourceConnection,
  type SourceReader,
} from '@xo/connect';
import {
  CredentialError,
  OAUTH_PROVIDERS,
  egress,
  imapFolders,
  imapMailboxReader,
  pop3MailboxReader,
  revealSecret,
  type EgressPolicy,
  type MailboxServer,
  type OAuthCapability,
} from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { workspaceBroker, type CredentialsConfig } from '../credentials/credentials.js';
import { appSourceReader } from '../plugs/reader.js';
import { SUPPORTED_EXTENSIONS } from '../sources/source.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { sourceFolderRoots } from './sync.js';

const JSON_MAX = 8 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

export interface ReaderContext {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditService;
}

const fail = (status: number, what: string): FolderError =>
  status === 401 || status === 403
    ? new FolderError('credential_unusable', `${what}: the provider refused the connection's credential (${status}); reconnect it`)
    : status === 404
      ? new FolderError('item_missing', `${what}: not found (it was moved, deleted, or is no longer shared)`)
      : new FolderError('remote_unavailable', `${what}: the provider answered ${status}`);

/**
 * Authorised drive HTTP for one credential: every call is a broker `use` that needs the read scope. Phase 1.1: also mail APIs, with
 * the `mail.read` capability, the mail API hosts and a larger JSON bound (Gmail returns a raw message inside JSON).
 */
export async function driveHttp(
  ctx: ReaderContext,
  credentialId: string,
  provider: CloudDriveProvider,
  over: {
    readonly capability?: OAuthCapability;
    readonly hosts?: readonly string[];
    readonly jsonMax?: number;
    /** Extra request headers for this provider's API (never an authorization header: the broker sets that). */
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Promise<DriveHttp> {
  const cfg: CredentialsConfig | undefined = await ctx.dataConfig.credentials?.();
  if (cfg === undefined)
    throw new FolderError('credential_unusable', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)');
  const broker = workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg, ctx.audit);
  const scopes = OAUTH_PROVIDERS[provider].capabilityScopes[over.capability ?? 'files.read'];
  if (scopes === undefined)
    throw new FolderError(
      'credential_unusable',
      `${OAUTH_PROVIDERS[provider].displayName} has no permission for ${over.capability ?? 'files.read'}`,
    );
  const need = { scopes, purpose: 'source-connection:read' };
  const apiHosts = over.hosts ?? DRIVE_API_HOSTS[provider];
  const jsonMax = over.jsonMax ?? JSON_MAX;
  const policy = (hosts: readonly string[], max: number): EgressPolicy => ({
    allowedHosts: hosts,
    maxRequestBytes: 0,
    maxResponseBytes: max,
  });
  const deps = cfg.oauth ?? {};
  const authorised = async (url: string, max: number, bytes: boolean) => {
    try {
      return await broker.use(credentialId, need, async (h) => {
        if (h.accessToken === undefined) throw new FolderError('credential_unusable', 'the credential has no access token');
        return egress(
          {
            url,
            method: 'GET',
            headers: {
              ...(over.headers ?? {}),
              authorization: `Bearer ${revealSecret(h.accessToken)}`,
              accept: bytes ? '*/*' : 'application/json',
            },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            ...(bytes ? { responseType: 'bytes' as const } : {}),
          },
          policy(apiHosts, max),
          deps,
        );
      });
    } catch (e) {
      if (e instanceof CredentialError)
        throw new FolderError('credential_unusable', `the connection's credential cannot be used: ${e.message}`);
      if (e instanceof FolderError) throw e;
      throw new FolderError('remote_unavailable', `the drive could not be reached: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return {
    async getJson(url) {
      const r = await authorised(url, jsonMax, false);
      if (r.status !== 200) throw fail(r.status, 'the drive listing');
      try {
        return JSON.parse(r.body) as unknown;
      } catch {
        throw new FolderError('remote_unavailable', 'the drive answered something that is not JSON');
      }
    },
    async getBytes(url, max) {
      const r = await authorised(url, max, true);
      if (r.status !== 200) throw fail(r.status, 'a file download');
      return r.bytes ?? new Uint8Array();
    },
    async getPublicBytes(url, max) {
      let r;
      try {
        // No Authorization header: the address carries its own short-lived authorisation.
        r = await egress(
          { url, method: 'GET', headers: { accept: '*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS), responseType: 'bytes' },
          policy(MICROSOFT_DOWNLOAD_HOSTS, max),
          deps,
        );
      } catch (e) {
        throw new FolderError('remote_unavailable', `a file download failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (r.status !== 200) throw fail(r.status, 'a file download');
      return r.bytes ?? new Uint8Array();
    },
  };
}

export async function readerFor(ctx: ReaderContext, c: SourceConnection): Promise<SourceReader> {
  switch (c.kind) {
    case 'local_folder':
      if (c.root === undefined) throw new XoError(ErrorCode.UNKNOWN, 'a local folder connection without a folder');
      return localFolderReader(c.root, sourceFolderRoots(ctx.env), SUPPORTED_EXTENSIONS, folderLimitsFrom(ctx.env));
    case 'microsoft_drive':
    case 'google_drive': {
      const r = c.remote;
      if (r === undefined) throw new XoError(ErrorCode.UNKNOWN, 'a drive connection without a drive');
      const http = await driveHttp(ctx, r.credentialId, r.provider);
      if (r.provider === 'microsoft') {
        const [driveId, folderId] = r.folder.split(':');
        return microsoftDriveReader(
          { driveId: driveId ?? '', folderId: folderId ?? '' },
          http,
          SUPPORTED_EXTENSIONS,
          folderLimitsFrom(ctx.env),
        );
      }
      // K14: a Google Form is read through the Forms API, with the connection's forms permission (checked when it is used)
      const forms = await driveHttp(ctx, r.credentialId, 'google', { capability: 'forms.read', hosts: GOOGLE_FORMS_HOSTS });
      return googleDriveReader({ folderId: r.folder }, http, SUPPORTED_EXTENSIONS, folderLimitsFrom(ctx.env), forms);
    }
    case 'agent_folder':
      throw new FolderError('not_staged', 'the agent on the computer syncs this connection');
    case 'mailbox': {
      const m = c.mailbox;
      if (m === undefined) throw new XoError(ErrorCode.UNKNOWN, 'a mailbox connection without a mailbox');
      const newestHeld = c.items.reduce<string | undefined>((a, i) => (a === undefined || i.modifiedAt > a ? i.modifiedAt : a), undefined);
      return mailboxSourceReader(await mailboxPort(ctx, m), mailboxWindowStart(m, newestHeld));
    }
    case 'app': {
      if (c.app === undefined) throw new XoError(ErrorCode.UNKNOWN, 'an app connection without an app');
      return appSourceReader(ctx, c.app.plugId);
    }
    case 'calendar': {
      const cal = c.calendar;
      if (cal === undefined) throw new XoError(ErrorCode.UNKNOWN, 'a calendar connection without a calendar');
      const newestHeld = c.items.reduce<string | undefined>((a, i) => (a === undefined || i.modifiedAt > a ? i.modifiedAt : a), undefined);
      return calendarSourceReader(await calendarPort(ctx, cal), calendarWindowStart(cal, newestHeld));
    }
  }
}

/** K2: the calendar behind a connection, read with the connection's `calendar.read` sign-in. */
export async function calendarPort(ctx: ReaderContext, cal: CalendarLocation): Promise<CalendarPort> {
  const provider = cal.protocol === 'microsoft_graph' ? 'microsoft' : 'google';
  const http = await driveHttp(ctx, cal.credentialId, provider, {
    capability: 'calendar.read',
    hosts: CALENDAR_API_HOSTS[cal.protocol],
    // Graph answers in the zone asked for: UTC, so every time XO keeps is an instant
    ...(cal.protocol === 'microsoft_graph' ? { headers: { prefer: 'outlook.timezone="UTC"' } } : {}),
  });
  return cal.protocol === 'microsoft_graph' ? graphCalendarPort(cal.calendars, http) : googleCalendarPort(cal.calendars, http);
}

/** The mailbox behind a connection, signed in with the connection's credential. */
export async function mailboxPort(ctx: ReaderContext, m: MailboxLocation): Promise<MailboxPort> {
  if (m.protocol === 'microsoft_graph' || m.protocol === 'gmail_api') {
    const provider = m.protocol === 'microsoft_graph' ? 'microsoft' : 'google';
    const http = await driveHttp(ctx, m.credentialId, provider, {
      capability: 'mail.read',
      hosts: MAILBOX_API_HOSTS[m.protocol],
      jsonMax: Math.ceil(MAILBOX_LIMITS.maxMessageBytes * 1.4),
    });
    return m.protocol === 'microsoft_graph' ? graphMailboxPort(m.folders, http) : gmailMailboxPort(m.folders, http);
  }
  // IMAP / POP3: a password credential for this protocol, with the `message.read` capability. The password is revealed only into the
  // sign-in, inside the broker's `use`, for each listing and each read.
  const cfg = await ctx.dataConfig.credentials?.();
  if (cfg === undefined)
    throw new FolderError('credential_unusable', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)');
  const broker = workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg, ctx.audit);
  const test = cfg.mailTest?.loopbackPlainText === true;
  const options = { allowLoopback: test, maxMessageBytes: MAILBOX_LIMITS.maxMessageBytes };
  const withServer = async <T>(fn: (s: MailboxServer) => Promise<T>): Promise<T> => {
    try {
      return await broker.use(m.credentialId, { kind: 'basic', purpose: 'source-connection:read-mail' }, async (h) => {
        if (h.record.provider !== m.protocol || !h.record.capabilities.includes('message.read'))
          throw new FolderError(
            'credential_unusable',
            `the connection's credential is not a ${m.protocol.toUpperCase()} password for reading mail`,
          );
        if (h.password === undefined) throw new FolderError('credential_unusable', 'the credential has no password');
        const { host, port } = mailServerOf(h.record.host ?? '', m.protocol as 'imap' | 'pop3', m.port, test);
        return fn({
          host,
          port,
          security: test ? 'none' : 'tls',
          user: h.record.username ?? m.address,
          password: revealSecret(h.password),
        });
      });
    } catch (e) {
      if (e instanceof CredentialError)
        throw new FolderError('credential_unusable', `the connection's credential cannot be used: ${e.message}`);
      throw e;
    }
  };
  return {
    list: (since, max) =>
      withServer(async (s) => {
        const r = m.protocol === 'imap' ? imapMailboxReader(s, m.folders, options) : pop3MailboxReader(s, options);
        return r.list(since, max);
      }),
    read: (msg) =>
      withServer(async (s) => {
        const r = m.protocol === 'imap' ? imapMailboxReader(s, m.folders, options) : pop3MailboxReader(s, options);
        return r.read({ ...msg, folder: msg.id.slice(0, Math.max(0, msg.id.lastIndexOf('/'))) || 'INBOX' });
      }),
  };
}

/**
 * The server for a password credential: its host (as stored, the IMAP part when it holds `smtp|imap`), and the connection's port or
 * the protocol's implicit-TLS port. Tests send every connection to loopback, where the fake servers listen.
 */
export function mailServerOf(
  stored: string,
  protocol: 'imap' | 'pop3',
  port: number | undefined,
  test: boolean,
): { host: string; port: number } {
  const parts = stored.split('|');
  const host = (parts.length > 1 && protocol === 'imap' ? parts[1] : parts[0]) ?? '';
  if (host === '') throw new FolderError('credential_unusable', 'the credential does not name a mail server');
  return { host: test ? '127.0.0.1' : host, port: port ?? (protocol === 'imap' ? 993 : 995) };
}

/** The folders of an IMAP mailbox behind a password credential, so a person can choose which ones XO reads. */
export async function imapFolderChoices(ctx: ReaderContext, credentialId: string, port?: number): Promise<string[]> {
  const cfg = await ctx.dataConfig.credentials?.();
  if (cfg === undefined)
    throw new FolderError('credential_unusable', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)');
  const test = cfg.mailTest?.loopbackPlainText === true;
  try {
    return await workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg, ctx.audit).use(
      credentialId,
      { kind: 'basic', purpose: 'source-connection:list-mail-folders' },
      async (h) => {
        if (h.record.provider !== 'imap' || h.password === undefined)
          throw new FolderError('credential_unusable', 'the credential is not an IMAP password');
        const server = mailServerOf(h.record.host ?? '', 'imap', port, test);
        return imapFolders(
          { ...server, security: test ? 'none' : 'tls', user: h.record.username ?? '', password: revealSecret(h.password) },
          { allowLoopback: test },
        );
      },
    );
  } catch (e) {
    if (e instanceof CredentialError) throw new FolderError('credential_unusable', `the credential cannot be used: ${e.message}`);
    if (e instanceof FolderError) throw e;
    throw new FolderError('remote_unavailable', `the mailbox could not be reached: ${e instanceof Error ? e.message : String(e)}`);
  }
}
