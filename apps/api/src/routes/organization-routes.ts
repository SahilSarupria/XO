/**
 * P-1 (ADR 0061) — organizations: the tenant above workspaces.
 *
 *   POST   /organizations                                  create one (the caller is its owner)
 *   GET    /organizations                                  the caller's organizations, with their role
 *   GET    /organizations/:orgId                           members (any member)
 *   POST   /organizations/:orgId/members                   add a member (owner, admin; only an owner adds an owner)
 *   PATCH  /organizations/:orgId/members/:identityId       change a role (owner; an admin may move members and admins only)
 *   DELETE /organizations/:orgId/members/:identityId       remove (and from every workspace of the organization)
 *   GET    /organizations/:orgId/workspaces                its workspaces' ids, names and member counts (owner, admin)
 *   GET    /organizations/:orgId/audit/events              its own audit log (owner, admin)
 *   GET    /organizations/:orgId/domains                   its company domains and the DNS record each needs (owner, admin)
 *   POST   /organizations/:orgId/domains                   claim one (owner, recent sign-in; never a public mail domain)
 *   POST   /organizations/:orgId/domains/:domain/verify    look for the DNS record now (owner, admin)
 *   DELETE /organizations/:orgId/domains/:domain           release it (owner)
 *   GET    /instance/organizations                         instance operators: ids and counts, nothing else
 *
 * A caller who is not a member gets 404 for every route of an organization, the same as for one that does not exist. An
 * organization role never opens a workspace: workspace content still needs a role in that workspace.
 */
import { checkMembers } from '../plans/enforce.js';
import {
  TXT_PREFIX,
  dnsTxt,
  domainClaimsFor,
  newDomainToken,
  normalizeDomain,
  publishes,
  unclaimable,
  type DomainClaim,
  type TxtResolver,
} from '../organizations/domains.js';
import { join } from 'node:path';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { LocalFsBlobStore } from '@xo/storage';
import { FsAuditLog } from '../audit/fs-audit-log.js';
import type { AuditEventInput } from '../audit/audit-entry.js';
import { DEFAULT_STEP_UP_MAX_AGE_MINUTES } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  isOrgRole,
  isValidOrgId,
  orgDir,
  organizationStoreFor,
  orgRoleOf,
  type OrganizationRecord,
  type OrgRole,
} from '../organizations/organization.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { isInstanceOperator } from '../instance/operators.js';

const ID = /^[A-Za-z0-9._:@-]{1,128}$/;

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

export function organizationAuditLog(dataConfig: WorkspaceDataConfig, orgId: string): FsAuditLog {
  return new FsAuditLog(
    new LocalFsBlobStore(join(orgDir(dataConfig.dataRootDir, orgId), 'audit')),
    orgId,
    undefined,
    dataConfig.auditAnchor,
  );
}

export async function orgAudit(
  dataConfig: WorkspaceDataConfig,
  orgId: string,
  actorId: string,
  kind: 'user' | 'service',
  role: OrgRole | undefined,
  e: Omit<AuditEventInput, 'actor'>,
): Promise<void> {
  await organizationAuditLog(dataConfig, orgId).append({
    ...e,
    actor: { identityId: actorId, kind, ...(role !== undefined ? { role } : {}) },
  });
}

/**
 * P-1: a person added to a workspace of an organization becomes a member of it (role member), recorded in its audit log. Called
 * by the workspace member route; a no-op when they already are.
 */
export async function joinOrganization(
  dataConfig: WorkspaceDataConfig,
  workspace: WorkspaceRecord,
  identityId: string,
  by: string,
): Promise<void> {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  // P-3: joining through a workspace counts against the plan's members too
  const current = await orgs.get(workspace.orgId!);
  if (current !== undefined && orgRoleOf(current, identityId) === undefined) await checkMembers(dataConfig, current);
  let added = false;
  await orgs.update(workspace.orgId!, (o) => {
    if (orgRoleOf(o, identityId) !== undefined) return o;
    added = true;
    return { ...o, members: [...o.members, { identityId, role: 'member', addedBy: by, addedAt: new Date().toISOString() }] };
  });
  if (added)
    await orgAudit(dataConfig, workspace.orgId!, by, 'user', undefined, {
      event: 'organization.member_added',
      result: 'succeeded',
      target: { kind: 'member', id: identityId },
      detail: { role: 'member', through: 'workspace', workspaceId: workspace.workspaceId },
    });
}

export function registerOrganizationRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  txtResolver: TxtResolver = dnsTxt,
): void {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const claims = domainClaimsFor(dataConfig.dataRootDir);

  const caller = (req: ApiRequest): { id: string; kind: 'user' | 'service' } => {
    if (req.identity === undefined || req.principal === undefined)
      throw new XoError(ErrorCode.UNKNOWN, 'internal error: protected route reached with no authenticated principal');
    return { id: req.identity.identityId, kind: req.principal.kind === 'service' ? 'service' : 'user' };
  };

  /** The organization, if the caller is a member, with the caller's role; otherwise 404, never "it exists". */
  async function memberOf(req: ApiRequest): Promise<{ org: OrganizationRecord; role: OrgRole }> {
    const id = req.params['orgId'] ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined ? undefined : orgRoleOf(org, caller(req).id);
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    return { org, role };
  }

  function requireRole(role: OrgRole, allowed: readonly OrgRole[], action: string): void {
    if (!allowed.includes(role))
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot ${action}`, {
        context: { role },
      });
  }

  /** Changing who is in an organization needs a recent interactive sign-in, like workspace membership changes (S1). */
  function requireRecent(req: ApiRequest, action: string): void {
    const auth = req.authentication;
    if (auth === undefined || auth.credential === 'api-key') return;
    const max = req.stepUpMaxAgeMinutes ?? DEFAULT_STEP_UP_MAX_AGE_MINUTES;
    if (max === 0) return;
    const at = auth.authenticatedAt !== undefined ? Date.parse(auth.authenticatedAt) : Number.NaN;
    if (Number.isFinite(at) && Date.now() - at <= max * 60_000) return;
    throw new AuthError(ErrorCode.AUTH_STEP_UP_REQUIRED, `sign in again to ${action}: this needs a sign-in from the last ${max} minutes`);
  }

  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const b = await req.json();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return b.value as Record<string, unknown>;
  }

  const wire = (o: OrganizationRecord, role: OrgRole) => ({
    orgId: o.orgId,
    name: o.name,
    role,
    personal: o.personal === true,
    memberCount: o.members.length,
    createdAt: o.createdAt,
    // P-2 / S9: a deletion in its grace period, so Studio can say when everything goes and offer to cancel or export
    ...(o.deletion !== undefined
      ? {
          deletion: {
            requestedAt: o.deletion.requestedAt,
            purgeAfter: o.deletion.purgeAfter,
            ...(o.deletion.certificateId !== undefined ? { certificateId: o.deletion.certificateId } : {}),
          },
        }
      : {}),
  });

  router.post(
    '/organizations',
    guarded(async (req) => {
      const me = caller(req);
      const b = await body(req);
      const name = b['name'];
      if (typeof name !== 'string' || name.trim() === '' || name.length > 120)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" must be 1-120 characters');
      const org = await orgs.create({ name: name.trim(), createdBy: me.id });
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, 'owner', {
        event: 'organization.created',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
      });
      return json(201, wire(org, 'owner'));
    }),
  );

  router.get(
    '/organizations',
    guarded(async (req) => {
      const me = caller(req);
      const list = await orgs.listByIdentity(me.id);
      return json(200, { organizations: list.map((o) => wire(o, orgRoleOf(o, me.id)!)) });
    }),
  );

  // ADR 0077 — verified company domains: people with a verified address at the domain join as members when they sign in.
  const claimView = (c: DomainClaim) => ({
    domain: c.domain,
    state: c.verifiedAt === undefined ? 'waiting_for_dns' : c.lapsed === true ? 'lapsed' : 'verified',
    record: { name: `${TXT_PREFIX}.${c.domain}`, type: 'TXT', value: c.token },
    claimedAt: c.claimedAt,
    ...(c.verifiedAt !== undefined ? { verifiedAt: c.verifiedAt } : {}),
    ...(c.lastCheckedAt !== undefined ? { lastCheckedAt: c.lastCheckedAt } : {}),
  });

  router.get(
    '/organizations/:orgId/domains',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'see the organization’s company domains');
      return json(200, { domains: (await claims.list()).filter((c) => c.orgId === org.orgId).map(claimView) });
    }),
  );

  router.post(
    '/organizations/:orgId/domains',
    guarded(async (req) => {
      const me = caller(req);
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner'], 'claim a company domain');
      requireRecent(req, 'claim a company domain');
      if (org.personal === true) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a personal organization cannot claim a company domain');
      const raw = (await body(req))['domain'];
      const domain = typeof raw === 'string' ? normalizeDomain(raw) : '';
      const why = unclaimable(domain);
      if (why !== undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, why);
      const claim = await claims.change((all) => {
        const held = all.find((c) => c.domain === domain);
        if (held !== undefined && held.orgId !== org.orgId)
          throw new XoError(ErrorCode.ALREADY_EXISTS, 'another organization has claimed this domain; it must release it first');
        if (held !== undefined) return { claims: all, result: held };
        const made: DomainClaim = {
          orgId: org.orgId,
          domain,
          token: newDomainToken(),
          claimedBy: me.id,
          claimedAt: new Date().toISOString(),
        };
        return { claims: [...all, made], result: made };
      });
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, role, {
        event: 'organization.domain_claimed',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
      });
      return json(201, { domain: claimView(claim) });
    }),
  );

  router.post(
    '/organizations/:orgId/domains/:domain/verify',
    guarded(async (req) => {
      const me = caller(req);
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'verify a company domain');
      const domain = normalizeDomain(req.params['domain'] ?? '');
      const claim = (await claims.list()).find((c) => c.orgId === org.orgId && c.domain === domain);
      if (claim === undefined) throw new NotFoundError(`domain "${domain}"`);
      const found = await publishes(claim, txtResolver);
      const at = new Date().toISOString();
      const next = await claims.change((all) => {
        const updated = all.map((c) =>
          c.orgId === org.orgId && c.domain === domain
            ? {
                ...c,
                lastCheckedAt: at,
                ...(found ? { verifiedAt: c.verifiedAt ?? at, lapsed: false } : c.verifiedAt !== undefined ? { lapsed: true } : {}),
              }
            : c,
        );
        return { claims: updated, result: updated.find((c) => c.orgId === org.orgId && c.domain === domain)! };
      });
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, role, {
        event: 'organization.domain_checked',
        result: found ? 'succeeded' : 'failed',
        target: { kind: 'organization', id: org.orgId },
      });
      return json(200, {
        domain: claimView(next),
        ...(found
          ? {}
          : { problem: `the TXT record ${TXT_PREFIX}.${domain} was not found with the value; DNS changes can take an hour to appear` }),
      });
    }),
  );

  router.delete(
    '/organizations/:orgId/domains/:domain',
    guarded(async (req) => {
      const me = caller(req);
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner'], 'release a company domain');
      const domain = normalizeDomain(req.params['domain'] ?? '');
      const removed = await claims.change((all) => {
        const keep = all.filter((c) => !(c.orgId === org.orgId && c.domain === domain));
        return { claims: keep, result: keep.length !== all.length };
      });
      if (!removed) throw new NotFoundError(`domain "${domain}"`);
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, role, {
        event: 'organization.domain_released',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
      });
      return json(200, { released: true });
    }),
  );

  router.get(
    '/organizations/:orgId',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      return json(200, {
        ...wire(org, role),
        members: org.members.map((m) => ({ identityId: m.identityId, role: m.role, addedAt: m.addedAt })),
      });
    }),
  );

  router.post(
    '/organizations/:orgId/members',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'add members');
      requireRecent(req, 'add a member');
      const b = await body(req);
      const identityId = b['identityId'];
      const newRole = b['role'];
      if (typeof identityId !== 'string' || !ID.test(identityId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"identityId" must be 1-128 characters: letters, digits, and . _ : @ -');
      if (!isOrgRole(newRole)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"role" must be owner, admin or member');
      if (newRole === 'owner') requireRole(role, ['owner'], 'add an owner');
      const me = caller(req);
      // P-3: the plan has room for another member
      await checkMembers(dataConfig, org);
      await orgs.update(org.orgId, (o) => {
        if (orgRoleOf(o, identityId) !== undefined)
          throw new XoError(ErrorCode.ALREADY_EXISTS, `identity "${identityId}" is already a member`);
        return { ...o, members: [...o.members, { identityId, role: newRole, addedBy: me.id, addedAt: new Date().toISOString() }] };
      });
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, role, {
        event: 'organization.member_added',
        result: 'succeeded',
        target: { kind: 'member', id: identityId },
        detail: { role: newRole },
      });
      return json(201, { member: { identityId, role: newRole } });
    }),
  );

  router.patch(
    '/organizations/:orgId/members/:identityId',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'change roles');
      requireRecent(req, 'change a role');
      const target = req.params['identityId'] ?? '';
      const b = await body(req);
      const newRole = b['role'];
      if (!isOrgRole(newRole)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"role" must be owner, admin or member');
      const current = orgRoleOf(org, target);
      if (current === undefined) throw new NotFoundError(`member "${target}"`);
      if (current === 'owner' || newRole === 'owner') requireRole(role, ['owner'], 'change an owner');
      const me = caller(req);
      await orgs.update(org.orgId, (o) => {
        if (current === 'owner' && newRole !== 'owner' && o.members.filter((m) => m.role === 'owner').length === 1)
          throw new XoError(ErrorCode.PRECONDITION_FAILED, 'an organization keeps at least one owner: make another owner first');
        return { ...o, members: o.members.map((m) => (m.identityId === target ? { ...m, role: newRole } : m)) };
      });
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, role, {
        event: 'organization.member_role_changed',
        result: 'succeeded',
        target: { kind: 'member', id: target },
        detail: { from: current, to: newRole },
      });
      return json(200, { member: { identityId: target, role: newRole } });
    }),
  );

  router.delete(
    '/organizations/:orgId/members/:identityId',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'remove members');
      requireRecent(req, 'remove a member');
      const target = req.params['identityId'] ?? '';
      const current = orgRoleOf(org, target);
      if (current === undefined) throw new NotFoundError(`member "${target}"`);
      if (current === 'owner') requireRole(role, ['owner'], 'remove an owner');
      if (current === 'owner' && org.members.filter((m) => m.role === 'owner').length === 1)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'an organization keeps at least one owner');
      const workspaces = workspaceStore.listByOrg === undefined ? [] : await unwrap(workspaceStore.listByOrg(org.orgId));
      const owned = workspaces.filter((w) => w.identityId === target);
      if (owned.length > 0)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `they own ${owned.length} workspace${owned.length === 1 ? '' : 's'} of this organization; delete or hand ${owned.length === 1 ? 'it' : 'them'} over first`,
          { context: { workspaces: owned.length } },
        );
      // out of every workspace of the organization first, so no access remains through a workspace role
      let removedFrom = 0;
      for (const w of workspaces) {
        if (!(w.members ?? []).some((m) => m.identityId === target)) continue;
        const r = await workspaceStore.update(w.workspaceId, { members: (w.members ?? []).filter((m) => m.identityId !== target) });
        if (!r.ok) throw r.error;
        removedFrom++;
      }
      const me = caller(req);
      await orgs.update(org.orgId, (o) => ({ ...o, members: o.members.filter((m) => m.identityId !== target) }));
      await orgAudit(dataConfig, org.orgId, me.id, me.kind, role, {
        event: 'organization.member_removed',
        result: 'succeeded',
        target: { kind: 'member', id: target },
        detail: { role: current, workspaces: removedFrom },
      });
      return json(200, { removed: target, fromWorkspaces: removedFrom });
    }),
  );

  router.get(
    '/organizations/:orgId/workspaces',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'list its workspaces');
      const list = workspaceStore.listByOrg === undefined ? [] : await unwrap(workspaceStore.listByOrg(org.orgId));
      return json(200, {
        workspaces: list.map((w) => ({
          workspaceId: w.workspaceId,
          ...(w.name !== undefined ? { name: w.name } : {}),
          owner: w.identityId,
          memberCount: 1 + (w.members?.length ?? 0),
          createdAt: w.createdAt,
        })),
      });
    }),
  );

  router.get(
    '/organizations/:orgId/audit/events',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      requireRole(role, ['owner', 'admin'], 'read its audit log');
      const page = await organizationAuditLog(dataConfig, org.orgId).list({ limit: 200 });
      return json(200, { events: page.entries });
    }),
  );

  router.get(
    '/instance/organizations',
    guarded(async (req) => {
      // an instance operator runs the instance and sees ids and counts only; anyone else is told nothing is here
      if (!(await isInstanceOperator(env, dataConfig.dataRootDir, caller(req).id))) throw new NotFoundError('route');
      const list = await orgs.list();
      const out = [];
      for (const o of list) {
        const ws = workspaceStore.listByOrg === undefined ? [] : await unwrap(workspaceStore.listByOrg(o.orgId));
        out.push({ orgId: o.orgId, members: o.members.length, workspaces: ws.length, createdAt: o.createdAt });
      }
      return json(200, { organizations: out });
    }),
  );
}

async function unwrap<T>(r: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>): Promise<T> {
  const v = await r;
  if (!v.ok) throw v.error;
  return v.value;
}
