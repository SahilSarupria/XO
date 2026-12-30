/**
 * UW-12a (ADR 0038) — workspace source connections over HTTP.
 *
 *   GET  /workspaces/:ws/source-connections                       list (read role)
 *   GET  /workspaces/:ws/source-connections/options               what this instance can connect: folders, drives, the agent (read)
 *   GET  /workspaces/:ws/source-connections/local-folders?path=   choose a folder on XO's own computer: subfolders of an allowed one (manage)
 *   POST /workspaces/:ws/source-connections                       connect a folder (manage role, recent sign-in); syncs it at once
 *   GET  /workspaces/:ws/connect/directory                        every outside system XO talks to: available here, connected (read)
 *   GET  /workspaces/:ws/source-connections/mail-folders          an IMAP mailbox's folders, to choose which XO reads (manage role)
 *   GET  /workspaces/:ws/source-connections/:id                   detail: files, freshness, last sync, proposed roles (read role)
 *   POST /workspaces/:ws/source-connections/:id/sync              sync now (author role)
 *   PUT  /workspaces/:ws/source-connections/:id/schedule          manual, or every N minutes (manage role)
 *   POST /workspaces/:ws/source-connections/:id/pause|resume      stop or restart syncing (manage role)
 *   POST /workspaces/:ws/source-connections/:id/retire            retire it and every version it holds (manage role, recent sign-in)
 *   POST /workspaces/:ws/source-connections/:id/proposals/:pid/decision   confirm or reject a proposed role (author role)
 *   GET  /workspaces/:ws/discovery                                what the active connections hold, as proposals, and the message (read)
 *   POST /workspaces/:ws/discovery/conversation                   start a conversation with that message (any member; it is theirs)
 *
 * A connection shows only its folder's last segment; the folder chooser shows paths inside the allowed folders to a person who may
 * connect one. Every change is audited.
 */
import { checkConnections } from '../plans/enforce.js';
import { SUPPORTED_EXTENSIONS } from '../sources/source.js';
import { workspaceBroker } from '../credentials/credentials.js';
import {
  FolderError,
  approveRoot,
  browseFolders,
  discoveryMessage,
  folderDisplayName,
  driveFolderName,
  listDriveFolders,
  freshnessOf,
  CONNECTOR_DIRECTORY,
  REQUIREMENT_TEXT,
  directoryAvailability,
  validMailboxLocation,
  validCalendarLocation,
  mailProviderFor,
  proposalDigests,
  proposalViews,
  type ProposalView,
  type SourceConnection,
} from '@xo/connect';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { actorFor, recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { FsConversationStore, MAX_CONVERSATIONS_PER_IDENTITY } from '../intelligence/conversation-store.js';
import { discoveryItems, retireConnection, sourceFolderRoots, syncConnection, type SyncDeps } from '../source-connections/sync.js';
import { keepConnectionChannels, notificationsOf } from '../source-connections/notifications.js';
import { driveHttp, imapFolderChoices, mailboxPort, readerFor } from '../source-connections/readers.js';
import { probeMailbox, mailHostsOf } from '../source-connections/mail-probe.js';
import { PAIRING_TTL_MS, agentLastSeen, newPairingCode, revokePairings, savePairing } from '../source-connections/agent-pairing.js';
import type { AuditService } from '../audit/audit-service.js';
import { FsSourceConnectionStore, newConnectionId } from '../source-connections/store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { readConnection } from '../people/directory-connection.js';

const MIN_INTERVAL_MINUTES = 15;
const MAX_INTERVAL_MINUTES = 7 * 24 * 60;

/** A connection as the API shows it: never the folder path. */
export function connectionView(c: SourceConnection, now = new Date()): Record<string, unknown> {
  return {
    connectionId: c.connectionId,
    kind: c.kind,
    displayName: c.displayName,
    sync: c.sync,
    paused: c.paused,
    ...(c.remote !== undefined ? { remote: { provider: c.remote.provider, credentialId: c.remote.credentialId } } : {}),
    ...(c.mailbox !== undefined
      ? {
          mailbox: {
            protocol: c.mailbox.protocol,
            credentialId: c.mailbox.credentialId,
            address: c.mailbox.address,
            folders: c.mailbox.folders,
            since: c.mailbox.since,
          },
        }
      : {}),
    ...(c.calendar !== undefined
      ? {
          calendar: {
            protocol: c.calendar.protocol,
            credentialId: c.calendar.credentialId,
            address: c.calendar.address,
            calendars: c.calendar.calendars,
            since: c.calendar.since,
          },
        }
      : {}),
    ...(c.kind === 'agent_folder'
      ? {
          agent: {
            paired: c.agent?.tokenHash !== undefined,
            ...(c.agent?.label !== undefined ? { label: c.agent.label } : {}),
            ...(c.agent?.platform !== undefined ? { platform: c.agent.platform } : {}),
            ...(c.agent?.pairedAt !== undefined ? { pairedAt: c.agent.pairedAt } : {}),
            ...(c.agent?.pairingExpiresAt !== undefined ? { pairingExpiresAt: c.agent.pairingExpiresAt } : {}),
            ...(c.agent?.syncRequestedAt !== undefined ? { syncRequestedAt: c.agent.syncRequestedAt } : {}),
          },
        }
      : {}),
    ...(c.retiredAt !== undefined ? { retiredAt: c.retiredAt } : {}),
    freshness: freshnessOf(c, now),
    createdAt: c.createdAt,
    createdBy: c.createdBy,
    revision: c.revision,
    updatedAt: c.updatedAt,
    files: c.items.length,
    ...(c.lastSync !== undefined ? { lastSync: c.lastSync } : {}),
    proposals: proposalViews(c).length,
  };
}

function detailView(c: SourceConnection, now = new Date()): Record<string, unknown> {
  return {
    ...connectionView(c, now),
    items: c.items.map((i) => ({
      key: i.key,
      name: i.name,
      extension: i.extension,
      sizeBytes: i.sizeBytes,
      modifiedAt: i.modifiedAt,
      sourceId: i.sourceId,
      syncedAt: i.syncedAt,
    })),
    retired: c.retired.slice(-50),
    proposals: proposalViews(c),
  };
}

function folderProblem(e: FolderError): XoError {
  return new XoError(e.code === 'root_not_allowed' ? ErrorCode.PRECONDITION_FAILED : ErrorCode.INVALID_ARGUMENT, e.message, {
    context: { reason: e.code },
  });
}

export function registerSourceConnectionRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const BASE = '/workspaces/:workspaceId/source-connections';
  const store = (w: WorkspaceRecord) => new FsSourceConnectionStore(w, dataConfig);
  const deps = (req: ApiRequest, w: WorkspaceRecord): SyncDeps => ({
    workspace: w,
    dataConfig,
    readerFor: (c) => readerFor({ workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}) }, c),
    actor: actorFor(req, w),
  });
  const readerContext = (w: WorkspaceRecord) => ({ workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}) });
  /** The pairing the person shows the agent: once, now. */
  const pairing = async (w: WorkspaceRecord, connectionId: string, now: Date) => {
    const code = newPairingCode();
    const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS).toISOString();
    await revokePairings(dataConfig.dataRootDir, connectionId, now);
    await savePairing(dataConfig.dataRootDir, code, { workspaceId: w.workspaceId, connectionId, expiresAt });
    const server = env['XO_PUBLIC_BASE_URL'] ?? '<this instance’s address>';
    return { code, expiresAt, command: `xo agent pair --server ${server} --code ${code} --folder <the folder on your computer>` };
  };
  const driveProblem = (e: FolderError): XoError =>
    new XoError(e.code === 'credential_unusable' ? ErrorCode.PRECONDITION_FAILED : ErrorCode.INVALID_ARGUMENT, e.message, {
      context: { reason: e.code },
    });
  const body = async (req: ApiRequest, allowed: readonly string[]): Promise<Record<string, unknown>> => {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body is a JSON object');
    const unknown = Object.keys(b.value).filter((k) => !allowed.includes(k));
    if (unknown.length > 0) throw new XoError(ErrorCode.INVALID_ARGUMENT, `unknown field(s): ${unknown.join(', ').slice(0, 200)}`);
    return b.value;
  };
  const revisionOf = (b: Record<string, unknown>): number | undefined => {
    const r = b['expectedRevision'];
    if (r === undefined) return undefined;
    if (typeof r !== 'number' || !Number.isInteger(r) || r < 1)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"expectedRevision" is a positive whole number');
    return r;
  };
  const syncPolicy = (v: unknown): SourceConnection['sync'] => {
    if (v === undefined) return { mode: 'manual' };
    const o = v as { mode?: unknown; everyMinutes?: unknown };
    if (typeof o === 'object' && o !== null && o.mode === 'manual' && Object.keys(o).length === 1) return { mode: 'manual' };
    if (
      typeof o === 'object' &&
      o !== null &&
      o.mode === 'interval' &&
      typeof o.everyMinutes === 'number' &&
      Number.isInteger(o.everyMinutes) &&
      o.everyMinutes >= MIN_INTERVAL_MINUTES &&
      o.everyMinutes <= MAX_INTERVAL_MINUTES
    )
      return { mode: 'interval', everyMinutes: o.everyMinutes };
    throw new XoError(
      ErrorCode.INVALID_ARGUMENT,
      `"sync" is { "mode": "manual" } or { "mode": "interval", "everyMinutes": ${MIN_INTERVAL_MINUTES}…${MAX_INTERVAL_MINUTES} }`,
    );
  };
  const target = (c: SourceConnection) => ({ kind: 'source-connection', id: c.connectionId, label: c.displayName });

  router.get(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const all = await store(w).list();
    const showRetired = req.query.get('retired') === 'true';
    return json(200, { connections: all.filter((c) => showRetired || c.retiredAt === undefined).map((c) => connectionView(c)) });
  });

  router.post(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    const action = 'source-connection.create';
    await requirePermission(req, w, 'manage', dataConfig, { action: 'connect a folder' });
    await requireRecentAuthentication(req, w, dataConfig, action);
    // P-3: the organization's plan has room for another connected source
    await checkConnections(dataConfig, w, audit);
    const b = await body(req, ['kind', 'root', 'sync', 'credentialId', 'folder', 'mailbox', 'calendar']);
    const kind = b['kind'];
    if (
      kind !== 'local_folder' &&
      kind !== 'agent_folder' &&
      kind !== 'microsoft_drive' &&
      kind !== 'google_drive' &&
      kind !== 'mailbox' &&
      kind !== 'calendar'
    )
      throw new XoError(
        ErrorCode.INVALID_ARGUMENT,
        '"kind" is local_folder, agent_folder, microsoft_drive, google_drive, mailbox or calendar',
      );
    const sync = syncPolicy(b['sync']);
    const active = (await store(w).list()).filter((c) => c.retiredAt === undefined);
    let place: Pick<SourceConnection, 'displayName' | 'root' | 'remote' | 'mailbox' | 'calendar'>;
    if (kind === 'calendar') {
      // K2: a calendar, read through Microsoft Graph or the Google Calendar API with a `calendar.read` sign-in
      const c = b['calendar'];
      if (!validCalendarLocation(c) || !/^crd_[0-9a-f]{24}$/.test(c.credentialId))
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          '"calendar" is { protocol: microsoft_graph | google_calendar, credentialId: crd_…, address, calendars: [], since: date }',
        );
      const address = c.address.toLowerCase();
      const calendars = [...new Set(c.calendars)];
      const existing = active.find(
        (x) =>
          x.calendar?.address === address && x.calendar.protocol === c.protocol && x.calendar.calendars.join(',') === calendars.join(','),
      );
      if (existing !== undefined)
        throw new XoError(ErrorCode.ALREADY_EXISTS, `this calendar is already connected (${existing.connectionId})`, {
          context: { connectionId: existing.connectionId },
        });
      place = {
        displayName: `${address} calendar${calendars.length > 0 ? ` (${calendars.join(', ')})` : ''}`.slice(0, 120),
        calendar: { protocol: c.protocol, credentialId: c.credentialId, address, calendars, since: new Date(c.since).toISOString() },
      };
    } else if (kind === 'mailbox') {
      // Phase 1.1 (ADR 0068): a mailbox, read through IMAP, POP3, Microsoft Graph or the Gmail API.
      const m = b['mailbox'];
      if (!validMailboxLocation(m) || !/^crd_[0-9a-f]{24}$/.test(m.credentialId))
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          '"mailbox" is { protocol: imap | pop3 | microsoft_graph | gmail_api, credentialId: crd_…, address, folders: [], since: date }',
        );
      if (m.protocol === 'pop3' && m.folders.length > 0)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'POP3 has no folders: it reads the inbox only');
      const address = m.address.toLowerCase();
      const existing = active.find((c) => c.mailbox?.address === address && c.mailbox.protocol === m.protocol);
      if (existing !== undefined)
        throw new XoError(ErrorCode.ALREADY_EXISTS, `this mailbox is already connected (${existing.connectionId})`, {
          context: { connectionId: existing.connectionId },
        });
      const folders = [...new Set(m.folders)];
      place = {
        displayName: `${address}${folders.length > 0 ? ` (${folders.join(', ')})` : ''}`.slice(0, 120),
        mailbox: {
          protocol: m.protocol,
          credentialId: m.credentialId,
          address,
          ...(m.port !== undefined ? { port: m.port } : {}),
          folders,
          since: new Date(m.since).toISOString(),
        },
      };
    } else if (kind === 'local_folder') {
      if (typeof b['root'] !== 'string' || b['root'].length > 4096)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"root" is the folder’s absolute path');
      let root: string;
      try {
        root = await approveRoot(b['root'], sourceFolderRoots(env));
      } catch (e) {
        if (e instanceof FolderError) throw folderProblem(e);
        throw e;
      }
      const existing = active.find((c) => c.root === root);
      if (existing !== undefined)
        throw new XoError(ErrorCode.ALREADY_EXISTS, `this folder is already connected (${existing.connectionId})`, {
          context: { connectionId: existing.connectionId },
        });
      place = { displayName: folderDisplayName(root), root };
    } else if (kind === 'agent_folder') {
      // The folder is chosen on the computer, when the agent pairs; until then it has no name.
      place = { displayName: 'Folder on a computer (not paired yet)' };
    } else {
      const provider = kind === 'microsoft_drive' ? 'microsoft' : 'google';
      const credentialId = b['credentialId'];
      const folder = b['folder'];
      if (typeof credentialId !== 'string' || !/^crd_[0-9a-f]{24}$/.test(credentialId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"credentialId" names a connected account (crd_…) with the files.read capability');
      if (typeof folder !== 'string' || folder.length > 600)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"folder" is the folder chosen from GET …/source-connections/drive-folders');
      const existing = active.find((c) => c.remote?.provider === provider && c.remote.folder === folder);
      if (existing !== undefined)
        throw new XoError(ErrorCode.ALREADY_EXISTS, `this folder is already connected (${existing.connectionId})`, {
          context: { connectionId: existing.connectionId },
        });
      let name: string;
      try {
        name = await driveFolderName(provider, await driveHttp(readerContext(w), credentialId, provider), folder);
      } catch (e) {
        if (e instanceof FolderError) throw driveProblem(e);
        throw e;
      }
      place = { displayName: name.slice(0, 120), remote: { provider, credentialId, folder } };
    }
    const now = new Date();
    const created = await store(w).create({
      connectionId: newConnectionId(),
      kind,
      ...place,
      sync,
      ...(kind === 'agent_folder' ? { agent: { pairingExpiresAt: new Date(Date.now() + PAIRING_TTL_MS).toISOString() } } : {}),
      paused: false,
      createdAt: now.toISOString(),
      createdBy: callerIdentityId(req),
      updatedAt: now.toISOString(),
      items: [],
      retired: [],
      proposals: [],
      decisions: [],
    });
    await recordAudit(req, w, dataConfig, {
      event: 'source_connection.created',
      result: 'succeeded',
      target: target(created),
      detail: {
        kind: created.kind,
        sync: created.sync.mode,
        ...(created.sync.mode === 'interval' ? { everyMinutes: created.sync.everyMinutes } : {}),
      },
    });
    if (kind === 'agent_folder') {
      const p = await pairing(w, created.connectionId, now);
      const withExpiry = await store(w).update(created.connectionId, undefined, now, (cur) => ({
        ...cur,
        agent: { ...cur.agent, pairingExpiresAt: p.expiresAt },
      }));
      return json(201, { connection: detailView(withExpiry), pairing: p });
    }
    const synced = await syncConnection(deps(req, w), created.connectionId, now);
    // C14: the provider is asked to tell XO of changes as they happen (where it can, and this instance has a public address)
    const notifications = await keepConnectionChannels(readerContext(w), synced, now).catch((e: unknown) => ({
      state: 'failing' as const,
      why: e instanceof Error ? e.message : 'not opened',
    }));
    return json(201, { connection: { ...detailView(synced), notifications } });
  });

  // What this instance can connect, so a client offers only that. Registered before `/:id` (as is drive-folders).
  router.get(`${BASE}/options`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    let creds: Awaited<ReturnType<NonNullable<WorkspaceDataConfig['credentials']>>>;
    try {
      creds = await dataConfig.credentials?.();
    } catch {
      creds = undefined;
    }
    const drive = (provider: 'microsoft' | 'google', displayName: string) => ({
      provider,
      kind: provider === 'microsoft' ? 'microsoft_drive' : 'google_drive',
      displayName,
      available: creds !== undefined && creds.clients[provider] !== undefined,
      ...(creds === undefined
        ? { reason: 'connections_not_configured' }
        : creds.clients[provider] === undefined
          ? { reason: 'provider_not_configured' }
          : {}),
    });
    const server = env['XO_PUBLIC_BASE_URL']?.replace(/\/+$/, '');
    return json(200, {
      localFolder: {
        available: sourceFolderRoots(env).length > 0,
        ...(sourceFolderRoots(env).length === 0 ? { reason: 'no_folders_allowed' } : {}),
      },
      drives: [drive('microsoft', 'OneDrive or SharePoint'), drive('google', 'Google Drive')],
      agent: { available: true, ...(server !== undefined && server !== '' ? { serverAddress: server } : {}) },
      // Phase 1.1: mailboxes. IMAP and POP3 work with any host and a password; Graph and Gmail need the instance's sign-in client.
      mailboxes: [
        {
          protocol: 'imap',
          displayName: 'Any mailbox (IMAP)',
          available: creds !== undefined,
          ...(creds === undefined ? { reason: 'connections_not_configured' } : {}),
        },
        {
          protocol: 'pop3',
          displayName: 'Mailbox that offers only POP3',
          available: creds !== undefined,
          ...(creds === undefined ? { reason: 'connections_not_configured' } : {}),
        },
        { ...drive('microsoft', 'Outlook, Hotmail or Microsoft 365'), protocol: 'microsoft_graph', kind: 'mailbox' },
        { ...drive('google', 'Gmail'), protocol: 'gmail_api', kind: 'mailbox' },
      ],
      // K2: calendars, read through the instance's sign-in clients
      calendars: [
        { ...drive('microsoft', 'Outlook or Microsoft 365 calendar'), protocol: 'microsoft_graph', kind: 'calendar' },
        { ...drive('google', 'Google calendar'), protocol: 'google_calendar', kind: 'calendar' },
      ],
    });
  });

  // Choosing a folder on the machine XO runs on: the subfolders of an allowed folder (names and paths, to a person who may connect
  // one), never a file's content. Without ?path, the allowed folders themselves.
  router.get(`${BASE}/local-folders`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'choose a folder to connect' });
    const roots = sourceFolderRoots(env);
    if (roots.length === 0)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'this instance allows no folders on its own computer to be connected: its operator sets XO_SOURCE_FOLDER_ROOTS (npm run dev allows your home folder)',
      );
    const path = req.query.get('path') ?? undefined;
    try {
      return json(200, await browseFolders(path, roots, SUPPORTED_EXTENSIONS));
    } catch (e) {
      if (e instanceof FolderError) throw new XoError(ErrorCode.PRECONDITION_FAILED, e.message);
      throw e;
    }
  });

  // Phase 1.1 (ADR 0068): the XO Connect directory. Every connector XO uses, whether this instance can use it, and how many this
  // workspace has connected. Counts only: never an address, a folder or an account.
  router.get('/workspaces/:workspaceId/connect/directory', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    let creds: Awaited<ReturnType<NonNullable<WorkspaceDataConfig['credentials']>>>;
    try {
      creds = await dataConfig.credentials?.();
    } catch {
      creds = undefined;
    }
    const facts = {
      sourceFolderRoots: sourceFolderRoots(env).length > 0,
      credentialsKey: creds !== undefined,
      oauthClients: { microsoft: creds?.clients.microsoft !== undefined, google: creds?.clients.google !== undefined },
    };
    const active = (await store(w).list()).filter((c) => c.retiredAt === undefined);
    let accounts: readonly { provider: string; capabilities: readonly string[]; state: string }[] = [];
    if (creds !== undefined) {
      try {
        accounts = await workspaceBroker(w, dataConfig.dataRootDir, creds).list();
      } catch {
        accounts = [];
      }
    }
    const people = await readConnection(dataConfig, w);
    const entries = CONNECTOR_DIRECTORY.map((d) => {
      const a = directoryAvailability(d, facts);
      let connected: number | undefined;
      if (d.setup.via === 'source_connection') {
        const { kind, protocol } = d.setup;
        connected = active.filter(
          (c) => c.kind === kind && (protocol === undefined || (c.mailbox?.protocol ?? c.calendar?.protocol) === protocol),
        ).length;
      } else if (d.setup.via === 'email_sending')
        connected = accounts.filter(
          (c) => c.state === 'active' && c.provider === d.provider && c.capabilities.includes('message.send'),
        ).length;
      else if (d.setup.via === 'people_directory') connected = people?.provider === d.setup.provider ? 1 : 0;
      // G2g: the sign-ins that may file into a drive
      else if (d.setup.via === 'drive_filing') {
        const provider = d.setup.provider;
        connected = accounts.filter(
          (c) => c.state === 'active' && c.provider === provider && c.capabilities.includes('files.write'),
        ).length;
      }
      return {
        ...d,
        available: a.available,
        ...(a.available ? {} : { missing: a.missing, missingText: a.missing.map((m) => REQUIREMENT_TEXT[m]) }),
        ...(connected !== undefined ? { connected } : {}),
      };
    });
    return json(200, { entries });
  });

  // Phase 1.1: the folders of an IMAP mailbox, to choose which ones XO reads. Registered before `/:id`.
  router.get(`${BASE}/mail-folders`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'list a mailbox’s folders to choose which XO reads' });
    const credentialId = req.query.get('credentialId') ?? '';
    if (!/^crd_[0-9a-f]{24}$/.test(credentialId)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"credentialId" names an IMAP password');
    try {
      const port = req.query.get('port');
      if (port !== null && !/^\d{1,5}$/.test(port)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"port" is a number');
      return json(200, { folders: await imapFolderChoices(readerContext(w), credentialId, port === null ? undefined : Number(port)) });
    } catch (e) {
      if (e instanceof FolderError) throw driveProblem(e);
      throw e;
    }
  });

  // How to connect an address: the protocol, the server and the sign-in, worked out from the domain's mail records when it is a
  // company's own. Registered before `/:id`.
  router.get(`${BASE}/mail-provider`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const address = req.query.get('address') ?? '';
    if (!/^[^\s@]{1,64}@[A-Za-z0-9.-]{1,253}$/.test(address))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"address" is an email address');
    const domain = address.split('@')[1]!;
    return json(200, { suggestion: mailProviderFor(address, await mailHostsOf(domain, env)) });
  });

  // Tests a mailbox connection against the real server: signs in, finds the last week's mail and says how long it took. Reads no
  // message and changes nothing; the answer has counts and dates only.
  router.post(`${BASE}/:id/probe`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'test a mailbox connection' });
    const c = await one(req, w);
    if (c.mailbox === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'only a mailbox connection can be tested this way');
    const mailbox = c.mailbox;
    const result = await probeMailbox(() => mailboxPort(readerContext(w), mailbox), new Date());
    await recordAudit(req, w, dataConfig, {
      event: 'source_connection.probed',
      result: result.ok ? 'succeeded' : 'failed',
      target: target(c),
      detail: { ok: result.ok, messages: result.ok ? result.messages : 0, elapsedMs: result.elapsedMs },
    });
    return json(200, { probe: result });
  });

  // Registered before `/:id`, so `drive-folders` is never read as a connection id.
  router.get(`${BASE}/drive-folders`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'browse a drive to choose a folder' });
    const credentialId = req.query.get('credentialId') ?? '';
    const provider = req.query.get('provider');
    if (!/^crd_[0-9a-f]{24}$/.test(credentialId)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"credentialId" names a connected account');
    if (provider !== 'microsoft' && provider !== 'google')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"provider" is microsoft or google');
    const parent = req.query.get('parent') ?? undefined;
    try {
      const folders = await listDriveFolders(provider, await driveHttp(readerContext(w), credentialId, provider), parent);
      return json(200, { folders });
    } catch (e) {
      if (e instanceof FolderError) throw driveProblem(e);
      throw e;
    }
  });

  const one = async (req: ApiRequest, w: WorkspaceRecord) => store(w).require(req.params['id'] ?? '');

  router.get(`${BASE}/:id`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const c = await one(req, w);
    const view: Record<string, unknown> = { ...detailView(c), notifications: await notificationsOf(readerContext(w), c) };
    if (c.kind === 'agent_folder') {
      const seen = await agentLastSeen(dataConfig.dataRootDir, w.workspaceId, c.connectionId);
      if (seen !== undefined) (view['agent'] as Record<string, unknown>)['lastSeenAt'] = seen;
    }
    return json(200, { connection: view });
  });

  router.post(`${BASE}/:id/sync`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'sync a source connection' });
    const c = await one(req, w);
    if (c.retiredAt !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is retired');
    if (c.paused) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is paused; resume it first');
    if (c.kind === 'agent_folder') {
      // The agent on the computer does the reading: it sees the request at its next check (about a minute).
      if (c.agent?.tokenHash === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the agent on the computer is not paired yet');
      const now = new Date();
      const next = await store(w).update(c.connectionId, undefined, now, (cur) => ({
        ...cur,
        agent: { ...cur.agent, syncRequestedAt: now.toISOString() },
      }));
      return json(202, { connection: detailView(next) });
    }
    return json(200, { connection: detailView(await syncConnection(deps(req, w), c.connectionId)) });
  });

  const change = (
    path: string,
    label: string,
    allowed: readonly string[],
    apply: (c: SourceConnection, b: Record<string, unknown>) => Partial<SourceConnection>,
  ) =>
    router[path.endsWith('schedule') ? 'put' : 'post'](`${BASE}/:id/${path}`, async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: label });
      const b = await body(req, [...allowed, 'expectedRevision']);
      const c = await one(req, w);
      if (c.retiredAt !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is retired');
      const patch = apply(c, b);
      const next = await store(w).update(c.connectionId, revisionOf(b), new Date(), (cur) => ({ ...cur, ...patch }));
      await recordAudit(req, w, dataConfig, {
        event: 'source_connection.changed',
        result: 'succeeded',
        target: target(next),
        detail: { change: path },
      });
      // C14: a paused connection hears of nothing; a resumed one is told again
      const notifications = await keepConnectionChannels(readerContext(w), next).catch(() => undefined);
      return json(200, { connection: { ...detailView(next), ...(notifications !== undefined ? { notifications } : {}) } });
    });
  change('schedule', 'change how a source connection syncs', ['sync'], (_c, b) => ({ sync: syncPolicy(b['sync']) }));
  change('pause', 'pause a source connection', [], (c) => {
    if (c.paused) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is already paused');
    return { paused: true };
  });
  change('resume', 'resume a source connection', [], (c) => {
    if (!c.paused) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is not paused');
    return { paused: false };
  });

  router.post(`${BASE}/:id/retire`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    const action = 'source-connection.retire';
    await requirePermission(req, w, 'manage', dataConfig, { action: 'retire a source connection' });
    await requireRecentAuthentication(req, w, dataConfig, action);
    const b = await body(req, ['expectedRevision']);
    const c = await one(req, w);
    const retired = await retireConnection(deps(req, w), c.connectionId, revisionOf(b));
    await revokePairings(dataConfig.dataRootDir, c.connectionId);
    await keepConnectionChannels(readerContext(w), retired).catch(() => undefined);
    return json(200, { connection: detailView(retired) });
  });

  router.post(`${BASE}/:id/agent/pair`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    const action = 'source-connection.agent-pair';
    await requirePermission(req, w, 'manage', dataConfig, { action: 'pair the agent on a computer' });
    await requireRecentAuthentication(req, w, dataConfig, action);
    const c = await one(req, w);
    if (c.kind !== 'agent_folder') throw new XoError(ErrorCode.INVALID_ARGUMENT, 'only a folder on a computer has an agent');
    if (c.retiredAt !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is retired');
    const now = new Date();
    const p = await pairing(w, c.connectionId, now);
    // A new pairing revokes the agent that was paired before: its token no longer opens the connection.
    const next = await store(w).update(c.connectionId, undefined, now, (cur) => ({ ...cur, agent: { pairingExpiresAt: p.expiresAt } }));
    await recordAudit(req, w, dataConfig, {
      event: 'source_connection.changed',
      result: 'succeeded',
      target: target(next),
      detail: { change: 'agent_pairing' },
    });
    return json(200, { connection: detailView(next), pairing: p });
  });

  router.post(`${BASE}/:id/proposals/:proposalId/decision`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'confirm or reject what a file is' });
    const b = await body(req, ['decision', 'expectedRevision']);
    const decision = b['decision'];
    if (decision !== 'confirmed' && decision !== 'rejected')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"decision" is confirmed or rejected');
    const c = await one(req, w);
    if (c.retiredAt !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this source connection is retired');
    const proposalId = req.params['proposalId'] ?? '';
    const now = new Date();
    const next = await store(w).update(c.connectionId, revisionOf(b), now, (cur) => {
      const p = cur.proposals.find((x) => x.proposalId === proposalId);
      if (p === undefined) throw new NotFoundError(`proposal "${proposalId.slice(0, 40)}" (not current for this connection)`);
      return {
        ...cur,
        decisions: [
          ...cur.decisions.filter((d) => d.proposalId !== proposalId),
          { proposalId, decision, by: callerIdentityId(req), at: now.toISOString(), digests: proposalDigests(p, cur.items) },
        ],
      };
    });
    const p = next.proposals.find((x) => x.proposalId === proposalId)!;
    await recordAudit(req, w, dataConfig, {
      event: 'source_connection.role_decided',
      result: decision === 'confirmed' ? 'approved' : 'rejected',
      target: target(next),
      detail: { proposalId, role: p.role },
    });
    return json(200, { connection: detailView(next) });
  });

  // ---- discovery: what the active connections hold, and the message XO opens a conversation with ----

  const discovery = async (w: WorkspaceRecord, only?: readonly string[]) => {
    const active = (await store(w).list()).filter(
      (c) => c.retiredAt === undefined && (only === undefined || only.includes(c.connectionId)),
    );
    const connections = [];
    const proposals: (ProposalView & { readonly connectionId: string })[] = [];
    for (const c of active) {
      connections.push({ displayName: c.displayName, items: await discoveryItems({ workspace: w, dataConfig }, c) });
      for (const p of proposalViews(c)) proposals.push({ ...p, connectionId: c.connectionId });
    }
    return {
      connections: active.map((c) => connectionView(c)),
      proposals,
      message: discoveryMessage({ connections, proposals }),
    };
  };

  router.get('/workspaces/:workspaceId/discovery', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, await discovery(w));
  });

  router.post('/workspaces/:workspaceId/discovery/conversation', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const b = await body(req, ['connectionIds']);
    const ids = b['connectionIds'];
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 50 || ids.some((x) => typeof x !== 'string')))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"connectionIds" is a list of source connection ids');
    const d = await discovery(w, ids as string[] | undefined);
    if (d.connections.length === 0)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'no active source connection to talk about; connect a folder first');
    const conversations = new FsConversationStore(workspaceStateStore(w, dataConfig), w.workspaceId);
    if ((await conversations.listOwned(callerIdentityId(req))).length >= MAX_CONVERSATIONS_PER_IDENTITY)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `you have reached the limit of ${MAX_CONVERSATIONS_PER_IDENTITY} conversations; delete some first`,
      );
    const now = new Date();
    const c = await conversations.create(callerIdentityId(req), 'What I found', now);
    const withMessage = await conversations.append(
      c.conversationId,
      [
        {
          role: 'assistant',
          content: d.message,
          discovery: {
            connectionIds: d.connections.map((x) => x.connectionId as string),
            proposals: d.proposals
              .filter((p) => p.status !== 'rejected')
              .map((p) => ({
                connectionId: p.connectionId,
                proposalId: p.proposalId,
                role: p.role,
                label: p.label,
                basis: p.basis,
                strength: p.strength,
                status: p.status,
              })),
          },
        },
      ],
      now,
    );
    return json(201, withMessage ?? c);
  });
}
