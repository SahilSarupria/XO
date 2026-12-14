/**
 * D7 — sandbox workspaces (see `sandbox.ts`).
 *
 *   POST /organizations/:orgId/sandboxes        { sample?, days?, name? }   any member; 201 with the workspace, its sources and when it expires
 *   GET  /workspaces/:workspaceId/sandbox       what the fake connectors captured (newest first; `?limit=`), members only
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf } from '../organizations/organization.js';
import { toWireRecord } from '../routes/workspace-routes.js';
import { loadSamples, storeSample } from '../samples/sample-routes.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readOutbox, SANDBOX_DAYS } from './sandbox.js';

export function registerSandboxRoutes(router: Router, dataConfig: WorkspaceDataConfig, workspaceStore: WorkspaceStore): void {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };

  router.post(
    '/organizations/:orgId/sandboxes',
    guarded(async (req) => {
      const id = req.params['orgId'] ?? '';
      const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
      const identityId = req.identity?.identityId;
      if (org === undefined || identityId === undefined || orgRoleOf(org, identityId) === undefined)
        throw new NotFoundError(`organization "${id}"`);
      if (org.deletion !== undefined)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this organization is being deleted; an owner can cancel the deletion');
      const body = await req.json<{ sample?: unknown; days?: unknown; name?: unknown }>();
      if (!body.ok) throw body.error;
      const b = body.value ?? {};
      const extra = Object.keys(b).filter((k) => !['sample', 'days', 'name'].includes(k));
      if (extra.length > 0) throw new XoError(ErrorCode.INVALID_ARGUMENT, `unknown field(s): ${extra.join(', ')}`);
      const samples = await loadSamples();
      const spec = b.sample === undefined ? samples[0] : samples.find((s) => s.id === b.sample);
      if (spec === undefined)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"sample" must be one of: ${samples.map((s) => s.id).join(', ')}`);
      const days = b.days ?? SANDBOX_DAYS.default;
      if (typeof days !== 'number' || !Number.isInteger(days) || days < SANDBOX_DAYS.min || days > SANDBOX_DAYS.max)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"days" is a whole number from ${SANDBOX_DAYS.min} to ${SANDBOX_DAYS.max}`);
      if (b.name !== undefined && (typeof b.name !== 'string' || b.name.trim() === '' || b.name.length > 80 || /[\r\n]/.test(b.name)))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" is one line of at most 80 characters');
      const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
      const name = typeof b.name === 'string' ? b.name.trim() : `Sandbox - ${spec.name}`;
      const created = await workspaceStore.create(identityId, { name, orgId: org.orgId, sample: spec.id, sandbox: { expiresAt } });
      if (!created.ok) throw created.error;
      const workspace = created.value;
      await recordAudit(req, workspace, dataConfig, {
        event: 'workspace.created',
        result: 'succeeded',
        target: { kind: 'workspace', id: workspace.workspaceId, label: name },
        detail: { sample: spec.id, sandbox: true, days },
      });
      const sources = await storeSample(req, workspace, dataConfig, identityId, spec);
      return json(201, {
        workspace: toWireRecord(workspace, identityId),
        sources,
        sandbox: {
          expiresAt,
          fakeConnectors: [
            { kind: 'mail', does: 'every email a workflow sends is captured in the sandbox outbox and marked sent; none is delivered' },
            { kind: 'integration', does: 'every call to an integration is captured and answered 200 with empty outputs; nothing leaves' },
          ],
          outbox: `/workspaces/${workspace.workspaceId}/sandbox`,
        },
      });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/sandbox',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig, { action: 'read the sandbox outbox' });
      if (w.sandbox === undefined) throw new NotFoundError(`sandbox "${w.workspaceId}"`);
      const raw = req.query.get('limit');
      const limit = raw === null ? 200 : Number(raw);
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"limit" is 1 to 2000');
      const { entries, total } = await readOutbox(w, dataConfig, limit);
      return json(200, { expiresAt: w.sandbox.expiresAt, captured: entries, total });
    }),
  );
}
