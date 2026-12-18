import { isLiveSupport } from '../workspace/workspace-context.js';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { ApiKeyIdentity } from '../auth/identity.js';
import { roleOf, type WorkspaceKind, type WorkspaceRecord, type WorkspaceRole, type WorkspaceStore } from '../workspace/workspace.js';
import { isKnownRegion, regionLabel } from '../workspace/regions.js';
import { workspaceRegionProblem } from '../residency/residency.js';
import { recordAudit } from '../audit/record.js';
import { peopleStoreFor } from '../people/people-store.js';
import { organizationAdmits, organizationStoreFor, orgRoleOf } from '../organizations/organization.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';

/**
 * `identity -> workspace -> storage namespace` is the whole point of
 * this file. Every handler below derives ownership exclusively from
 * `req.identity` (set by the auth middleware, `http/auth.ts`, before
 * any handler runs) — never from anything in the request body or a URL
 * param. A request body MAY carry an optional `name`; if it also
 * carries `identityId` (or anything else claiming to say who the
 * caller is), that field is simply never read. There is no code path
 * in this file that looks at `body.identityId`.
 */

/**
 * Since every route registered here is reached only after
 * `createApiKeyAuth` middleware runs (see `auth.ts` — `/workspaces*` is
 * not in `EXEMPT_PATHS`), `req.identity` is always set by the time a
 * handler executes; this is a defensive assertion, not a real
 * authentication check of its own.
 */
function requireIdentity(req: ApiRequest): ApiKeyIdentity {
  if (req.identity === undefined) {
    throw new XoError(ErrorCode.UNKNOWN, 'internal error: workspace route reached with no resolved identity');
  }
  return req.identity;
}

/**
 * The wire shape returned to a client. Identical to `WorkspaceRecord`
 * today — kept as its own function/type rather than returning the
 * record directly so a future field on `WorkspaceRecord` that
 * shouldn't be client-visible doesn't leak by default; every field
 * currently on `WorkspaceRecord` is safe to expose (`storageKeyPrefix`
 * is an opaque logical label, never a filesystem path — see
 * `workspace.ts`'s doc comment).
 */
export interface WorkspaceWire {
  readonly workspaceId: string;
  readonly identityId: string;
  readonly orgId?: string;
  readonly name?: string;
  /** P-6: the sample this workspace was opened from; everything in it is made up. */
  readonly sample?: string;
  readonly kind: WorkspaceKind;
  readonly region?: string;
  readonly regionLabel?: string;
  /** Owner plus members. */
  readonly memberCount: number;
  /** The caller's own role in this workspace. */
  readonly role?: WorkspaceRole;
  /** The caller made this workspace; an owner cannot leave it. */
  readonly isOwner?: boolean;
  /** When the caller was added (members only). */
  readonly joinedAt?: string;
  /** When the caller last opened it (`POST …/opened`). */
  readonly lastOpenedAt?: string;
  readonly createdAt: string;
  readonly storageKeyPrefix: string;
}

/** The member list itself is served by `GET /workspaces/:id/members`; the workspace wire carries only the count and the caller's role. */
export function toWireRecord(record: WorkspaceRecord, callerIdentityId?: string, lastOpenedAt?: string): WorkspaceWire {
  const joinedAt = record.members?.find((m) => m.identityId === callerIdentityId)?.addedAt;
  const role = callerIdentityId !== undefined ? roleOf(record, callerIdentityId) : undefined;
  return {
    workspaceId: record.workspaceId,
    identityId: record.identityId,
    ...(record.orgId !== undefined ? { orgId: record.orgId } : {}),
    ...(record.name !== undefined ? { name: record.name } : {}),
    ...(record.sample !== undefined ? { sample: record.sample } : {}),
    ...(record.sandbox !== undefined ? { sandbox: record.sandbox } : {}),
    kind: record.kind ?? 'team',
    ...(record.region !== undefined
      ? {
          region: record.region,
          ...(regionLabel(record.region) !== undefined ? { regionLabel: regionLabel(record.region) as string } : {}),
        }
      : {}),
    memberCount: 1 + (record.members?.length ?? 0),
    ...(role !== undefined ? { role, isOwner: record.identityId === callerIdentityId } : {}),
    ...(joinedAt !== undefined ? { joinedAt } : {}),
    ...(lastOpenedAt !== undefined ? { lastOpenedAt } : {}),
    createdAt: record.createdAt,
    storageKeyPrefix: record.storageKeyPrefix,
  };
}

interface CreateWorkspaceBody {
  readonly orgId?: unknown;
  readonly name?: unknown;
  readonly kind?: unknown;
  readonly region?: unknown;
  // Deliberately not typed further: any other field (e.g. an attempted
  // `identityId` override) is inert here. See parseCreateBody below.
}

function parseCreateBody(body: CreateWorkspaceBody): {
  readonly name?: string;
  readonly kind?: WorkspaceKind;
  readonly region?: string;
  readonly orgId?: string;
} {
  if (body.orgId !== undefined && typeof body.orgId !== 'string') {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"orgId", if present, must be a string');
  }
  if (body.name !== undefined && typeof body.name !== 'string') {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name", if present, must be a string');
  }
  if (body.kind !== undefined && body.kind !== 'team' && body.kind !== 'personal') {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"kind", if present, must be "team" or "personal"');
  }
  if (body.region !== undefined && !isKnownRegion(body.region)) {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"region", if present, must be one of the ids from GET /regions');
  }
  return {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.kind !== undefined ? { kind: body.kind } : {}),
    ...(body.region !== undefined ? { region: body.region } : {}),
    ...(body.orgId !== undefined ? { orgId: body.orgId } : {}),
  };
}

function makeHandlers(
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig | undefined,
  env: Readonly<Record<string, string | undefined>>,
) {
  async function createWorkspace(req: ApiRequest): Promise<ApiResponse> {
    const identity = requireIdentity(req);

    // A missing/empty body is fine (name is optional) — only a
    // present-but-unparseable body is a real 400.
    const raw = await req.rawBody();
    let parsed: { readonly name?: string; readonly kind?: WorkspaceKind; readonly region?: string; readonly orgId?: string } = {};
    if (raw.length > 0) {
      const bodyResult = await req.json<CreateWorkspaceBody>();
      if (!bodyResult.ok) throw bodyResult.error;
      parsed = parseCreateBody(bodyResult.value);
      // S5: with enforced residency, a workspace declares only a region in the instance's country
      const problem = parsed.region !== undefined ? workspaceRegionProblem(env, parsed.region) : undefined;
      if (problem !== undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, `"region": ${problem}`);
    }

    // P-1: every new workspace belongs to an organization: the one named (the caller must be a member, else 404, never "it exists"),
    // or the caller's personal organization, made on first need
    let orgId: string | undefined;
    if (dataConfig !== undefined) {
      const orgs = organizationStoreFor(dataConfig.dataRootDir);
      if (parsed.orgId !== undefined) {
        const org = await orgs.get(parsed.orgId);
        if (org === undefined || orgRoleOf(org, identity.identityId) === undefined)
          throw new NotFoundError(`organization "${parsed.orgId}"`);
        if (org.deletion !== undefined)
          throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this organization is being deleted; an owner can cancel the deletion');
        orgId = org.orgId;
      } else orgId = (await orgs.personalOf(identity.identityId)).orgId;
    }
    const { orgId: _named, ...rest } = parsed;
    void _named;
    const created = await workspaceStore.create(identity.identityId, { ...rest, ...(orgId !== undefined ? { orgId } : {}) });
    if (!created.ok) throw created.error;
    if (dataConfig !== undefined) {
      await recordAudit(req, created.value, dataConfig, {
        event: 'workspace.created',
        result: 'succeeded',
        target: {
          kind: 'workspace',
          id: created.value.workspaceId,
          ...(created.value.name !== undefined ? { label: created.value.name } : {}),
        },
      });
    }
    return json(201, toWireRecord(created.value, identity.identityId));
  }

  async function listWorkspaces(req: ApiRequest): Promise<ApiResponse> {
    const identity = requireIdentity(req);
    const listed = await workspaceStore.listByIdentity(identity.identityId);
    if (!listed.ok) throw listed.error;
    const visible: WorkspaceRecord[] = [];
    for (const w of listed.value) if (await organizationAdmits(w, identity.identityId, dataConfig?.dataRootDir)) visible.push(w);
    const opened = dataConfig === undefined ? {} : ((await peopleStoreFor(dataConfig.dataRootDir).get(identity.identityId)).opened ?? {});
    return json(200, { workspaces: visible.map((w) => toWireRecord(w, identity.identityId, opened[w.workspaceId])) });
  }

  async function getWorkspace(req: ApiRequest): Promise<ApiResponse> {
    const identity = requireIdentity(req);
    const workspaceId = req.params['workspaceId'];
    if (workspaceId === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'missing workspace id');

    const found = await workspaceStore.get(workspaceId);
    if (!found.ok) throw found.error;

    // An identity asking for a workspace it doesn't own gets the exact
    // same response as a workspace that doesn't exist at all —
    // deliberately not a 403. Distinguishing "forbidden" from "not
    // found" here would let one identity learn that a given workspace
    // id belongs to *someone*, which is exactly the kind of
    // cross-identity leak this milestone exists to prevent. This is
    // the one place in this file ownership is actually enforced.
    if (
      roleOf(found.value, identity.identityId) === undefined ||
      // O9: a live support grant needs no organization membership
      (!isLiveSupport(found.value, identity.identityId) &&
        !(await organizationAdmits(found.value, identity.identityId, dataConfig?.dataRootDir)))
    ) {
      throw new NotFoundError(`workspace "${workspaceId}"`);
    }

    return json(200, toWireRecord(found.value, identity.identityId));
  }

  return { createWorkspace, listWorkspaces, getWorkspace };
}

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

export function registerWorkspaceRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig?: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const { createWorkspace, listWorkspaces, getWorkspace } = makeHandlers(workspaceStore, dataConfig, env);
  router.post('/workspaces', guarded(createWorkspace));
  router.get('/workspaces', guarded(listWorkspaces));
  router.get('/workspaces/:workspaceId', guarded(getWorkspace));
}
