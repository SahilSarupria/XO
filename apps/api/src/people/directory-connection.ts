/**
 * K9 — which directory a workspace reads its people from, and keeping its copy fresh.
 *
 *   `<data>/<workspaceId>/directory/connection.json`  { provider: google | microsoft, credentialId, connectedBy, connectedAt, lastSync }
 *
 * A workspace connects Google Workspace or Microsoft Entra ID with a connected account that carries `directory.read`. Without a
 * connection, a workspace whose organization provisions people through SCIM reads them from there. The copy is refreshed when the
 * connection is made, on request, and by the scheduler every six hours; a refresh that fails keeps the last copy and says why.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AuditService } from '../audit/audit-service.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { Directory, directoryDir, readDirectory, writeDirectory, type DirectorySnapshot } from './directory.js';
import {
  DirectoryError,
  directoryHttp,
  readGoogleDirectory,
  readMicrosoftDirectory,
  readScimDirectory,
  type DirectoryHttp,
} from './directory-sources.js';

export const DIRECTORY_REFRESH_MS = 6 * 3_600_000;

export interface DirectoryConnection {
  readonly provider: 'google' | 'microsoft';
  readonly credentialId: string;
  readonly connectedBy: string;
  readonly connectedAt: string;
  readonly lastSync?: {
    readonly at: string;
    readonly ok: boolean;
    readonly people?: number;
    readonly problem?: string;
  };
}

const file = (dc: WorkspaceDataConfig, w: WorkspaceRecord) => join(directoryDir(dc.dataRootDir, w.workspaceId), 'connection.json');

export async function readConnection(dc: WorkspaceDataConfig, w: WorkspaceRecord): Promise<DirectoryConnection | undefined> {
  try {
    return JSON.parse(await readFile(file(dc, w), 'utf8')) as DirectoryConnection;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

export async function writeConnection(dc: WorkspaceDataConfig, w: WorkspaceRecord, c: DirectoryConnection): Promise<void> {
  await mkdir(directoryDir(dc.dataRootDir, w.workspaceId), { recursive: true, mode: 0o700 });
  const tmp = `${file(dc, w)}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  await rename(tmp, file(dc, w));
}

/** Test seam: the HTTP a sync uses, when not the credential broker's. */
export type DirectoryHttpFor = (provider: 'google' | 'microsoft', credentialId: string) => Promise<DirectoryHttp>;

/** Reads the connected directory now and keeps the copy. Throws `DirectoryError` (the last copy stays; the reason is kept). */
export async function syncDirectory(
  ctx: {
    readonly workspace: WorkspaceRecord;
    readonly dataConfig: WorkspaceDataConfig;
    readonly audit?: AuditService;
    readonly httpFor?: DirectoryHttpFor;
  },
  now: Date = new Date(),
): Promise<DirectorySnapshot> {
  const c = await readConnection(ctx.dataConfig, ctx.workspace);
  if (c === undefined) throw new DirectoryError('credential_unusable', 'no directory is connected to this workspace');
  const at = now.toISOString();
  try {
    const http =
      ctx.httpFor !== undefined ? await ctx.httpFor(c.provider, c.credentialId) : await directoryHttp(ctx, c.credentialId, c.provider);
    const snapshot = c.provider === 'google' ? await readGoogleDirectory(http, now) : await readMicrosoftDirectory(http, now);
    await writeDirectory(ctx.dataConfig.dataRootDir, ctx.workspace.workspaceId, snapshot);
    await writeConnection(ctx.dataConfig, ctx.workspace, { ...c, lastSync: { at, ok: true, people: snapshot.people.length } });
    return snapshot;
  } catch (e) {
    const problem = e instanceof Error ? e.message.slice(0, 300) : String(e);
    await writeConnection(ctx.dataConfig, ctx.workspace, { ...c, lastSync: { at, ok: false, problem } }).catch(() => undefined);
    throw e instanceof DirectoryError ? e : new DirectoryError('unavailable', problem);
  }
}

/** The directory a workspace routes by: its own connection's copy, else its organization's SCIM provisioning, else none. */
export async function directoryFor(dc: WorkspaceDataConfig, w: WorkspaceRecord, now: Date = new Date()): Promise<Directory | undefined> {
  if ((await readConnection(dc, w)) !== undefined) {
    const s = await readDirectory(dc.dataRootDir, w.workspaceId);
    return s === undefined ? undefined : new Directory(s);
  }
  if (w.orgId === undefined) return undefined;
  const s = await readScimDirectory(dc.dataRootDir, w.orgId, now);
  return s === undefined ? undefined : new Directory(s);
}

/** Whether a connected directory is due for a refresh (the scheduler asks every pass). */
export async function directoryDue(dc: WorkspaceDataConfig, w: WorkspaceRecord, now: Date): Promise<boolean> {
  const c = await readConnection(dc, w);
  if (c === undefined) return false;
  return c.lastSync === undefined || now.getTime() - Date.parse(c.lastSync.at) >= DIRECTORY_REFRESH_MS;
}
