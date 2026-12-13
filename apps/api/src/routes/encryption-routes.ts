/**
 * S4 — the organization's keys, in its owners' hands.
 *
 *   GET    /organizations/:orgId/encryption           owner or admin: whether data is sealed at rest, whose key wraps it, and each
 *                                                     workspace's data keys (ids and counts, never key material)
 *   PUT    /organizations/:orgId/encryption/key       owner, recent sign-in: { key } (256 bits, base64 or hex) installs or replaces
 *                                                     the organization's own key, or restores the one it revoked
 *   DELETE /organizations/:orgId/encryption/key       owner, recent sign-in: { confirmName } destroys the organization's key here;
 *                                                     every workspace of it is unreadable (423) until the key is supplied again
 *   POST   /organizations/:orgId/encryption/rotate    owner, recent sign-in: a new data key per workspace, everything resealed
 */
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf, type OrgRole } from '../organizations/organization.js';
import {
  installCustomerKey,
  orgKeyStatus,
  parseCustomerKey,
  revokeCustomerKey,
  rotateDataKeys,
  workspaceKeyring,
} from '../protection/encryption.js';
import { DEFAULT_STEP_UP_MAX_AGE_MINUTES } from '../auth/step-up.js';
import { orgAudit } from './organization-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export function registerEncryptionRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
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
  const me = (req: ApiRequest) => {
    if (req.identity === undefined) throw new XoError(ErrorCode.UNKNOWN, 'internal error: protected route reached with no identity');
    return { id: req.identity.identityId, kind: req.principal?.kind === 'service' ? ('service' as const) : ('user' as const) };
  };
  async function memberOf(req: ApiRequest, allowed: readonly OrgRole[], action: string) {
    const id = req.params['orgId'] ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined ? undefined : orgRoleOf(org, me(req).id);
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    if (!allowed.includes(role))
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot ${action}`);
    return { org, role };
  }
  function recent(req: ApiRequest, action: string): void {
    const auth = req.authentication;
    if (auth === undefined || auth.credential === 'api-key') return;
    const max = req.stepUpMaxAgeMinutes ?? DEFAULT_STEP_UP_MAX_AGE_MINUTES;
    if (max === 0) return;
    const at = auth.authenticatedAt !== undefined ? Date.parse(auth.authenticatedAt) : Number.NaN;
    if (Number.isFinite(at) && Date.now() - at <= max * 60_000) return;
    throw new AuthError(ErrorCode.AUTH_STEP_UP_REQUIRED, `sign in again to ${action}: this needs a sign-in from the last ${max} minutes`);
  }
  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const r = await req.json();
    if (!r.ok) throw r.error;
    const v = r.value;
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return v as Record<string, unknown>;
  }
  const workspacesOf = async (orgId: string) => {
    if (workspaceStore.listByOrg === undefined) return [];
    const r = await workspaceStore.listByOrg(orgId);
    if (!r.ok) throw r.error;
    return r.value;
  };
  const needSealing = () => {
    if (dataConfig.encryption !== 'on')
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'data is not sealed at rest on this instance (XO_ENCRYPT_AT_REST is off), so a key of your own would protect nothing',
      );
  };

  router.get(
    '/organizations/:orgId/encryption',
    guarded(async (req) => {
      const { org } = await memberOf(req, ['owner', 'admin'], 'see its keys');
      const status = await orgKeyStatus(dataConfig, org.orgId);
      const workspaces = [];
      if (dataConfig.encryption === 'on')
        for (const w of await workspacesOf(org.orgId)) {
          const d = await workspaceKeyring(w, dataConfig)
            .describe()
            .catch(() => undefined);
          workspaces.push({
            workspaceId: w.workspaceId,
            ...(d !== undefined
              ? { dataKeys: d.keys, wrappedBy: d.wrappedBy.startsWith('customer:') ? 'organization' : 'instance', readable: d.readable }
              : { readable: false }),
          });
        }
      return json(200, { atRest: dataConfig.encryption ?? 'off', key: status, workspaces });
    }),
  );

  router.put(
    '/organizations/:orgId/encryption/key',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner'], 'set its key');
      recent(req, 'set the organization key');
      needSealing();
      const key = parseCustomerKey((await body(req))['key']);
      const r = await installCustomerKey(dataConfig, org.orgId, await workspacesOf(org.orgId), key, me(req).id);
      key.fill(0);
      await orgAudit(dataConfig, org.orgId, me(req).id, me(req).kind, role, {
        event: 'organization.key_installed',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
        detail: { keyId: r.keyId, rewrapped: r.rewrapped, restored: r.restored },
      });
      return json(200, { keyId: r.keyId, rewrapped: r.rewrapped, restored: r.restored });
    }),
  );

  router.delete(
    '/organizations/:orgId/encryption/key',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner'], 'revoke its key');
      recent(req, 'revoke the organization key');
      needSealing();
      if ((await body(req))['confirmName'] !== org.name)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'to revoke the key, give the organization\'s exact name as "confirmName"');
      const r = await revokeCustomerKey(dataConfig, org.orgId);
      await orgAudit(dataConfig, org.orgId, me(req).id, me(req).kind, role, {
        event: 'organization.key_revoked',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
        detail: { keyId: r.keyId },
      });
      return json(200, {
        revoked: r.keyId,
        revokedAt: r.revokedAt,
        note: 'every workspace of the organization is locked until the same key is supplied again',
      });
    }),
  );

  router.post(
    '/organizations/:orgId/encryption/rotate',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner'], 'rotate its data keys');
      recent(req, 'rotate the data keys');
      needSealing();
      const r = await rotateDataKeys(dataConfig, await workspacesOf(org.orgId));
      await orgAudit(dataConfig, org.orgId, me(req).id, me(req).kind, role, {
        event: 'organization.keys_rotated',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
        detail: { workspaces: r.workspaces, resealed: r.resealed, retired: r.retired },
      });
      return json(200, r);
    }),
  );
}
