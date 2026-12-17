/**
 * S9 — deletion a customer can rely on.
 *
 *   DELETE /workspaces/:workspaceId                          the workspace's owner, or an owner of its organization; a recent
 *                                                            sign-in; body { confirm: <the workspace's name, or its id> }.
 *                                                            Erases it at once (files, knowledge rows, references, record) and
 *                                                            answers with the signed certificate of deletion.
 *   GET    /deletion-certificates/:certificateId            any signed-in person holding the id (ids, counts and times only)
 *   POST   /deletion-certificates/verify                    { certificate }: whether this instance signed it, unchanged
 *   GET    /instance/deletion-certificates                  instance operators: every certificate (ids and outcomes)
 *
 * An organization is deleted through POST /organizations/:orgId/deletion (a grace period); its certificate id is given then and
 * the certificate is issued when the instance purges it.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { actorFromPrincipal, SYSTEM_ACTOR } from '@xo/audit';
import { newCorrelationId, type AuditService } from '../audit/audit-service.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  eraseWorkspace,
  issueDeletionCertificate,
  listDeletionCertificates,
  readDeletionCertificate,
  residueChecks,
  verifyDeletionCertificate,
} from '../lifecycle/erasure.js';
import { organizationStoreFor, orgRoleOf } from '../organizations/organization.js';
import { orgAudit } from './organization-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { isInstanceOperator } from '../instance/operators.js';

export function registerErasureRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly audit: AuditService;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): void {
  const { workspaceStore, dataConfig } = deps;
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const who = (req: ApiRequest): string => {
    if (req.identity === undefined) throw new XoError(ErrorCode.UNKNOWN, 'internal error: protected route reached with no identity');
    return req.identity.identityId;
  };
  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const r = await req.json();
    if (!r.ok) throw r.error;
    const v = r.value;
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return v as Record<string, unknown>;
  }

  router.delete(
    '/workspaces/:workspaceId',
    guarded(async (req) => {
      const id = req.params['workspaceId'] ?? '';
      const me = who(req);
      const found = await workspaceStore.get(id);
      if (!found.ok) throw new NotFoundError(`workspace "${id}"`);
      const w = found.value;
      const org = w.orgId !== undefined ? await organizationStoreFor(dataConfig.dataRootDir).get(w.orgId) : undefined;
      const orgRole = org !== undefined ? orgRoleOf(org, me) : undefined;
      const isMember = w.identityId === me || (w.members ?? []).some((m) => m.identityId === me) || orgRole !== undefined;
      if (!isMember) throw new NotFoundError(`workspace "${id}"`);
      if (w.identityId !== me && orgRole !== 'owner')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, "only the workspace's owner or an owner of its organization can delete it");
      await requireRecentAuthentication(req, w, dataConfig, 'delete the workspace');
      const b = await body(req);
      const confirm = b['confirm'];
      if (confirm !== w.workspaceId && (w.name === undefined || confirm !== w.name))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'to delete it, give the workspace\'s exact name (or its id) as "confirm"');
      const requestedAt = new Date().toISOString();
      const erased = await eraseWorkspace(dataConfig, workspaceStore, w);
      const checks = await residueChecks(dataConfig, workspaceStore, [w], undefined);
      const cert = await issueDeletionCertificate(dataConfig, deps.env, {
        subject: { kind: 'workspace', id: w.workspaceId },
        requestedBy: me,
        requestedAt,
        erasedAt: new Date().toISOString(),
        workspaces: [erased],
        checks,
      });
      // the workspace's own audit log went with it: the record lives in the organization's log and the instance's
      if (org !== undefined)
        await orgAudit(dataConfig, org.orgId, me, req.principal?.kind === 'service' ? 'service' : 'user', orgRole ?? 'member', {
          event: 'organization.workspace_deleted',
          result: cert.complete ? 'succeeded' : 'failed',
          target: { kind: 'workspace', id: w.workspaceId },
          detail: { certificate: cert.certificateId, files: erased.files, knowledgeRows: erased.knowledgeRows },
        });
      await deps.audit.tryRecord({
        action: 'workspace.erase',
        actor: req.principal !== undefined ? actorFromPrincipal(req.principal) : SYSTEM_ACTOR,
        correlationId: newCorrelationId(),
        target: { kind: 'workspace', id: w.workspaceId },
        type: 'workspace.deleted',
        outcome: cert.complete ? 'completed' : 'failed',
        metadata: { certificate: cert.certificateId, files: erased.files, knowledgeRows: erased.knowledgeRows },
      });
      return json(200, { deleted: w.workspaceId, certificate: cert });
    }),
  );

  router.get(
    '/deletion-certificates/:certificateId',
    guarded(async (req) => {
      who(req);
      return json(200, { certificate: await readDeletionCertificate(dataConfig.dataRootDir, req.params['certificateId'] ?? '') });
    }),
  );

  router.post(
    '/deletion-certificates/verify',
    guarded(async (req) => {
      who(req);
      const b = await body(req);
      return json(200, await verifyDeletionCertificate(dataConfig.dataRootDir, b['certificate']));
    }),
  );

  router.get(
    '/instance/deletion-certificates',
    guarded(async (req) => {
      if (!(await isInstanceOperator(deps.env, dataConfig.dataRootDir, who(req)))) throw new NotFoundError('route');
      const all = await listDeletionCertificates(dataConfig.dataRootDir);
      return json(200, {
        certificates: all.map((c) => ({
          certificateId: c.certificateId,
          subject: c.subject,
          erasedAt: c.erasedAt,
          complete: c.complete,
          workspaces: c.workspaces.length,
        })),
      });
    }),
  );
}
