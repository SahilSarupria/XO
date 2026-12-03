/**
 * The signed-in person's own routes, behind the workspace screen:
 *
 *   GET  /me                                          who is signed in, and whether this instance can email invitations
 *   GET  /me/invitations                              open invitations addressed to the person's VERIFIED email
 *   POST /me/invitations/:invitationId/accept|decline
 *   POST /workspaces/:workspaceId/opened              remembers when the person last opened it
 *   POST /workspaces/:workspaceId/leave               the person removes their own access (never the owner)
 *
 * Everything is derived from the authenticated identity; no route takes an identity or an address from the request. An
 * invitation that is not the caller's answers the same 404 as one that does not exist.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import { recordAudit } from '../audit/record.js';
import { organizationStoreFor } from '../organizations/organization.js';
import { peopleStoreFor } from '../people/people-store.js';
import { callerIdentityId, requireOwnedWorkspace, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import {
  exclusive,
  joinThroughInvitation,
  readInvitations,
  saveInvitation,
  stateOf,
  type InvitationMail,
  type InvitationRecord,
} from './invitation-routes.js';

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

export function registerMeRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  delivery: InvitationMail = {},
): void {
  const people = peopleStoreFor(dataConfig.dataRootDir);
  const orgs = organizationStoreFor(dataConfig.dataRootDir);

  /** The open invitation behind a pointer, if it is still one for `email` that `caller` could take. */
  async function openInvitation(
    workspaceId: string,
    invitationId: string,
    email: string,
    caller: string,
  ): Promise<{ workspace: WorkspaceRecord; record: InvitationRecord } | undefined> {
    const found = await workspaceStore.get(workspaceId);
    if (!found.ok) return undefined;
    const workspace = found.value;
    if (workspace.orgId !== undefined && (await orgs.get(workspace.orgId))?.deletion !== undefined) return undefined;
    const record = (await readInvitations(workspace, dataConfig)).find((r) => r.invitationId === invitationId);
    if (record === undefined || record.email !== email || stateOf(record, Date.now()) !== 'pending') return undefined;
    if (workspace.identityId === caller || (workspace.members ?? []).some((m) => m.identityId === caller)) return undefined;
    return { workspace, record };
  }

  async function me(req: ApiRequest): Promise<ApiResponse> {
    const identityId = callerIdentityId(req);
    const { email } = await people.get(identityId);
    return json(200, {
      identityId,
      ...(email !== undefined ? { email } : {}),
      emailsInvitations: delivery.mail !== undefined && delivery.publicBaseUrl !== undefined,
    });
  }

  async function myInvitations(req: ApiRequest): Promise<ApiResponse> {
    const caller = callerIdentityId(req);
    const { email } = await people.get(caller);
    const invitations: Record<string, unknown>[] = [];
    for (const p of email === undefined ? [] : await people.invitationsFor(email)) {
      const open = await openInvitation(p.workspaceId, p.invitationId, email!, caller);
      if (open === undefined) continue;
      const inviterEmail = (await people.get(open.record.createdBy)).email;
      invitations.push({
        invitationId: open.record.invitationId,
        workspaceId: open.workspace.workspaceId,
        ...(open.workspace.name !== undefined ? { workspaceName: open.workspace.name } : {}),
        role: open.record.role,
        ...(inviterEmail !== undefined ? { inviterEmail } : {}),
        expiresAt: open.record.expiresAt,
      });
    }
    return json(200, { invitations });
  }

  /** Runs `act` on the caller's own open invitation, one at a time per workspace. */
  async function onMine(
    req: ApiRequest,
    act: (workspace: WorkspaceRecord, record: InvitationRecord) => Promise<ApiResponse>,
  ): Promise<ApiResponse> {
    const caller = callerIdentityId(req);
    const invitationId = req.params['invitationId'] ?? '';
    const { email } = await people.get(caller);
    const pointer = email === undefined ? undefined : (await people.invitationsFor(email)).find((p) => p.invitationId === invitationId);
    if (email === undefined || pointer === undefined) throw new NotFoundError('invitation');
    return exclusive(pointer.workspaceId, async () => {
      const open = await openInvitation(pointer.workspaceId, invitationId, email, caller);
      if (open === undefined) throw new NotFoundError('invitation');
      return act(open.workspace, open.record);
    });
  }

  const accept = (req: ApiRequest) =>
    onMine(req, async (workspace, record) => json(200, await joinThroughInvitation(req, workspaceStore, dataConfig, workspace, record)));

  const decline = (req: ApiRequest) =>
    onMine(req, async (workspace, record) => {
      await saveInvitation(workspace, dataConfig, { ...record, declinedAt: new Date().toISOString() });
      await people.removeInvitation(record.email!, record.invitationId);
      await recordAudit(req, workspace, dataConfig, {
        event: 'invitation.revoked',
        result: 'succeeded',
        target: { kind: 'invitation', id: record.invitationId },
        detail: { role: record.role, declinedByInvitee: true },
      });
      return json(200, { declined: record.invitationId });
    });

  async function opened(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    const at = new Date().toISOString();
    await people.markOpened(callerIdentityId(req), workspace.workspaceId, at);
    return json(200, { lastOpenedAt: at });
  }

  async function leave(req: ApiRequest): Promise<ApiResponse> {
    const { workspaceId } = await requireOwnedWorkspace(req, workspaceStore);
    const caller = callerIdentityId(req);
    return exclusive(workspaceId, async () => {
      const current = await workspaceStore.get(workspaceId);
      if (!current.ok) throw current.error;
      const workspace = current.value;
      if (workspace.identityId === caller) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the owner cannot leave their own workspace');
      const mine = (workspace.members ?? []).find((m) => m.identityId === caller);
      if (mine === undefined) throw new NotFoundError(`workspace "${workspaceId}"`);
      const updated = await workspaceStore.update(workspaceId, {
        members: (workspace.members ?? []).filter((m) => m.identityId !== caller),
      });
      if (!updated.ok) throw updated.error;
      await recordAudit(req, updated.value, dataConfig, {
        event: 'member.removed',
        result: 'succeeded',
        target: { kind: 'member', id: caller },
        detail: { role: mine.role, left: true },
      });
      return json(200, { left: workspaceId });
    });
  }

  router.get('/me', guarded(me));
  router.get('/me/invitations', guarded(myInvitations));
  router.post('/me/invitations/:invitationId/accept', guarded(accept));
  router.post('/me/invitations/:invitationId/decline', guarded(decline));
  router.post('/workspaces/:workspaceId/opened', guarded(opened));
  router.post('/workspaces/:workspaceId/leave', guarded(leave));
}
