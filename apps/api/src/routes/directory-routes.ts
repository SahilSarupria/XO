/**
 * K9 — a workspace's people directory (Google Workspace or Microsoft Entra ID; else its organization's SCIM provisioning):
 *
 *   GET    /workspaces/{ws}/directory          where it comes from, when it was read, its teams and their leads, who is away now
 *   PUT    /workspaces/{ws}/directory          { provider, credentialId } connects one and reads it (a manager, recent sign-in)
 *   POST   /workspaces/{ws}/directory/sync     reads it again now (a manager)
 *   DELETE /workspaces/{ws}/directory          disconnects it and forgets the copy (a manager, recent sign-in)
 *   POST   /workspaces/{ws}/directory/route    { approver, team?, requester? } who a rule's words mean for one request (a reviewer)
 *
 * Connecting and disconnecting are recorded in the workspace's audit log (ids only). Nothing here changes the directory itself.
 */
import { ErrorCode, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { workspaceBroker } from '../credentials/credentials.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { readConnection, directoryFor, syncDirectory, writeConnection, type DirectoryHttpFor } from '../people/directory-connection.js';
import { Directory, readDirectory, removeDirectory, routeApprover } from '../people/directory.js';
import { DirectoryError, directoryProblem } from '../people/directory-sources.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

const BASE = '/workspaces/:workspaceId/directory';
const MAX_TEAMS = 500;

export function registerDirectoryRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  audit?: AuditService,
  /** Test seam: the HTTP a sync uses instead of the credential broker's. */
  httpFor?: DirectoryHttpFor,
): void {
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const r = await req.json();
    if (!r.ok) throw r.error;
    if (typeof r.value !== 'object' || r.value === null || Array.isArray(r.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return r.value as Record<string, unknown>;
  };
  const sync = async (w: Parameters<typeof syncDirectory>[0]['workspace']) => {
    try {
      return await syncDirectory({
        workspace: w,
        dataConfig,
        ...(audit !== undefined ? { audit } : {}),
        ...(httpFor !== undefined ? { httpFor } : {}),
      });
    } catch (e) {
      if (e instanceof DirectoryError) throw directoryProblem(e);
      throw e;
    }
  };

  router.get(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'see who approves by the directory' });
    const connection = await readConnection(dataConfig, w);
    const now = new Date();
    const dir = await directoryFor(dataConfig, w, now);
    const teams = dir === undefined ? [] : [...dir.teams.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_TEAMS);
    return json(
      200,
      {
        ...(connection !== undefined
          ? {
              connection: {
                provider: connection.provider,
                credentialId: connection.credentialId,
                connectedBy: connection.connectedBy,
                connectedAt: connection.connectedAt,
                ...(connection.lastSync !== undefined ? { lastSync: connection.lastSync } : {}),
              },
            }
          : {}),
        source: dir?.snapshot.source ?? null,
        ...(dir !== undefined
          ? {
              syncedAt: dir.snapshot.syncedAt,
              people: dir.snapshot.people.length,
              inactive: dir.snapshot.inactive,
              ...(dir.snapshot.awayChecked !== undefined ? { awayChecked: dir.snapshot.awayChecked } : {}),
            }
          : {}),
        teams: teams.map((t) => {
          const l = dir!.leadOf(t.name);
          return {
            name: t.name,
            members: t.members.length,
            ...('lead' in l
              ? { lead: { ...(l.lead.name !== undefined ? { name: l.lead.name } : {}), email: l.lead.email } }
              : { noLead: l.unresolved }),
          };
        }),
        away:
          dir === undefined
            ? []
            : dir.snapshot.people
                .filter((p) => dir.awayAt(p, now))
                .map((p) => ({
                  ...(p.name !== undefined ? { name: p.name } : {}),
                  email: p.email,
                  until: (p.away ?? []).find((a) => Date.parse(a.from) <= now.getTime() && now.getTime() < Date.parse(a.until))!.until,
                })),
      },
      { 'cache-control': 'no-store' },
    );
  });

  router.put(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'connect a directory' });
    await requireRecentAuthentication(req, w, dataConfig, 'directory.connect');
    const b = await body(req);
    const provider = b['provider'];
    const credentialId = b['credentialId'];
    if (provider !== 'google' && provider !== 'microsoft')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"provider" is google or microsoft');
    if (typeof credentialId !== 'string' || !/^crd_[0-9a-f]{24}$/.test(credentialId))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"credentialId" names a connected account (crd_…) with the directory.read capability');
    if (httpFor === undefined) {
      const creds = await dataConfig.credentials?.();
      if (creds === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'connections are not set up on this XO yet');
      const account = (await workspaceBroker(w, dataConfig.dataRootDir, creds).list()).find((c) => c.credentialId === credentialId);
      if (
        account === undefined ||
        account.state !== 'active' ||
        account.provider !== provider ||
        !account.capabilities.includes('directory.read')
      )
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          `"credentialId" must be an active ${provider === 'google' ? 'Google' : 'Microsoft'} account connected with the directory.read capability`,
        );
    }
    const previous = await readConnection(dataConfig, w);
    const by = callerIdentityId(req);
    await writeConnection(dataConfig, w, { provider, credentialId, connectedBy: by, connectedAt: new Date().toISOString() });
    let snapshot;
    try {
      snapshot = await sync(w);
    } catch (e) {
      // a directory that cannot be read is not connected: the earlier connection (if any) stands
      if (previous !== undefined) await writeConnection(dataConfig, w, previous);
      else await removeDirectory(dataConfig.dataRootDir, w.workspaceId);
      throw e;
    }
    await recordAudit(req, w, dataConfig, {
      event: 'directory.connected',
      result: 'succeeded',
      target: { kind: 'directory', id: provider },
      detail: { credentialId, people: snapshot.people.length },
    });
    const dir = new Directory(snapshot);
    return json(200, { provider, people: snapshot.people.length, teams: dir.teams.size, syncedAt: snapshot.syncedAt });
  });

  router.post(`${BASE}/sync`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'read the directory again' });
    if ((await readConnection(dataConfig, w)) === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'no directory is connected to this workspace');
    const snapshot = await sync(w);
    return json(200, { people: snapshot.people.length, teams: new Directory(snapshot).teams.size, syncedAt: snapshot.syncedAt });
  });

  router.delete(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'disconnect the directory' });
    await requireRecentAuthentication(req, w, dataConfig, 'directory.disconnect');
    const c = await readConnection(dataConfig, w);
    if (c === undefined && (await readDirectory(dataConfig.dataRootDir, w.workspaceId)) === undefined)
      throw new XoError(ErrorCode.NOT_FOUND, 'no directory is connected to this workspace');
    await removeDirectory(dataConfig.dataRootDir, w.workspaceId);
    await recordAudit(req, w, dataConfig, {
      event: 'directory.disconnected',
      result: 'succeeded',
      target: { kind: 'directory', id: c?.provider ?? 'unknown' },
    });
    return json(200, { disconnected: true });
  });

  router.post(`${BASE}/route`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'see who approves by the directory' });
    const b = await body(req);
    const approver = b['approver'];
    if (typeof approver !== 'string' || approver.trim() === '' || approver.length > 120)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"approver" is the rule’s words for who approves, such as “the team lead”');
    const opt = (k: string): string | undefined =>
      typeof b[k] === 'string' && (b[k] as string).trim() !== '' ? (b[k] as string).slice(0, 320) : undefined;
    const dir = await directoryFor(dataConfig, w);
    if (dir === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this workspace has no directory: connect Google Workspace or Microsoft Entra ID');
    const team = opt('team');
    const requester = opt('requester');
    const r = routeApprover(
      dir,
      approver,
      { ...(team !== undefined ? { team } : {}), ...(requester !== undefined ? { requester } : {}) },
      new Date(),
    );
    if ('unresolved' in r) return json(200, { unresolved: r.unresolved });
    const who = (p: { name?: string; email: string }) => ({ ...(p.name !== undefined ? { name: p.name } : {}), email: p.email });
    return json(200, { person: who(r.person), how: r.how, passedOver: r.passedOver.map(who) });
  });
}
