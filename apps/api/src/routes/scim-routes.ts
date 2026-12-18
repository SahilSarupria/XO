/**
 * S8 — SCIM 2.0 provisioning: an organization's directory keeps its people in step with XO.
 *
 * An owner creates a provisioning token (`POST /organizations/{orgId}/scim-tokens`, shown once) and gives the directory the base
 * URL `<api>/scim/v2` and that token. From then on:
 *
 *  - a user the directory provisions joins the organization as a member the first time they sign in through a domain the
 *    organization verified (ADR 0077). While provisioning is on, only provisioned, active users join that way;
 *  - deactivating or deleting the user removes them from the organization and from every workspace of it at once (their access
 *    ends with the next request), recorded in the organization's audit log. The organization's last owner cannot be removed this way;
 *  - reactivating them gives their membership back (within the plan's member limit).
 *
 * Turning provisioning on removes no one: members who joined before stay until they are removed. Revoking every token turns it
 * off. The SCIM routes authenticate with the token alone (never a person's credential) and answer in SCIM's own shapes.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { requireRecentSignIn } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { checkGauge, QuotaExceededError } from '../plans/plans.js';
import {
  applyPatch,
  listResponse,
  parseFilter,
  resourceTypes,
  schemas,
  SCIM_CONTENT_TYPE,
  SCIM_MAX_PAGE,
  SCIM_USER,
  ScimError,
  scimErrorBody,
  serviceProviderConfig,
  userFields,
  userResource,
  type UserFields,
} from '../organizations/scim.js';
import { orgOfScimToken, ScimLimit, scimStoreFor, type ScimStore, type ScimUser } from '../organizations/scim-store.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf, type OrganizationRecord } from '../organizations/organization.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { orgAudit } from './organization-routes.js';

export const SCIM_PUBLIC_PREFIX = '/scim/v2/';
const BASE = '/scim/v2';
const MAX_BODY_BYTES = 256 * 1024;

/** The API's public address, for the base URL the directory is given (`XO_PUBLIC_API_URL`, else `XO_PUBLIC_BASE_URL/api`). */
function publicScimBase(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const api = (env['XO_PUBLIC_API_URL'] ?? '').trim();
  const site = (env['XO_PUBLIC_BASE_URL'] ?? '').trim();
  const root = api !== '' ? api : site !== '' ? `${site.replace(/\/+$/, '')}/api` : undefined;
  return root === undefined ? undefined : `${root.replace(/\/+$/, '')}${BASE}`;
}

export function registerScimRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): void {
  const { workspaceStore, dataConfig, env } = deps;
  const root = dataConfig.dataRootDir;
  const orgs = organizationStoreFor(root);
  const failures = failureLimit(60_000, 30);
  const base = (): string => publicScimBase(env) ?? BASE;

  // ---- tokens: an owner turns provisioning on and off --------------------------------------------------------------

  const ownerOf = async (req: ApiRequest): Promise<{ org: OrganizationRecord; by: string }> => {
    const id = req.params['orgId'] ?? '';
    const by = req.identity?.identityId ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined ? undefined : orgRoleOf(org, by);
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    if (role !== 'owner')
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot manage provisioning`, {
        context: { role },
      });
    return { org, by };
  };
  const guardedJson =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const kind = (req: ApiRequest): 'user' | 'service' => (req.principal?.kind === 'service' ? 'service' : 'user');

  router.get(
    '/organizations/:orgId/scim-tokens',
    guardedJson(async (req) => {
      const { org } = await ownerOf(req);
      const store = scimStoreFor(root, org.orgId);
      const tokens = await store.listTokens();
      return json(
        200,
        {
          enabled: tokens.length > 0,
          scimBaseUrl: base(),
          provisionedUsers: (await store.listUsers()).length,
          tokens: tokens.map((t) => ({
            tokenId: t.tokenId,
            createdBy: t.createdBy,
            createdAt: t.createdAt,
            ...(t.lastUsedAt !== undefined ? { lastUsedAt: t.lastUsedAt } : {}),
          })),
        },
        { 'cache-control': 'no-store' },
      );
    }),
  );

  router.post(
    '/organizations/:orgId/scim-tokens',
    guardedJson(async (req) => {
      const { org, by } = await ownerOf(req);
      requireRecentSignIn(req, 'create a provisioning token');
      if (org.deletion !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the organization is being deleted');
      let made;
      try {
        made = await scimStoreFor(root, org.orgId).createToken(by, new Date().toISOString());
      } catch (e) {
        if (e instanceof ScimLimit) throw new XoError(ErrorCode.PRECONDITION_FAILED, e.message);
        throw e;
      }
      await orgAudit(dataConfig, org.orgId, by, kind(req), 'owner', {
        event: 'organization.scim_token_created',
        result: 'succeeded',
        target: { kind: 'scim_token', id: made.record.tokenId },
      });
      return json(
        201,
        { tokenId: made.record.tokenId, token: made.token, createdAt: made.record.createdAt, scimBaseUrl: base() },
        { 'cache-control': 'no-store' },
      );
    }),
  );

  router.delete(
    '/organizations/:orgId/scim-tokens/:tokenId',
    guardedJson(async (req) => {
      const { org, by } = await ownerOf(req);
      requireRecentSignIn(req, 'revoke a provisioning token');
      const tokenId = req.params['tokenId'] ?? '';
      if (!(await scimStoreFor(root, org.orgId).revokeToken(tokenId))) throw new NotFoundError(`provisioning token "${tokenId}"`);
      await orgAudit(dataConfig, org.orgId, by, kind(req), 'owner', {
        event: 'organization.scim_token_revoked',
        result: 'succeeded',
        target: { kind: 'scim_token', id: tokenId },
      });
      return json(200, { revoked: tokenId }, { 'cache-control': 'no-store' });
    }),
  );

  // ---- SCIM ---------------------------------------------------------------------------------------------------------

  interface Caller {
    readonly orgId: string;
    readonly store: ScimStore;
    /** Who the organization's audit log names: the directory, by its token. */
    readonly actor: string;
  }

  const scimAnswer = (status: number, body?: unknown, headers: Record<string, string> = {}): ApiResponse => ({
    status,
    headers: { 'content-type': SCIM_CONTENT_TYPE, 'cache-control': 'no-store', ...headers },
    ...(body !== undefined ? { body: Buffer.from(JSON.stringify(body), 'utf8') } : {}),
  });

  const authenticate = async (req: ApiRequest): Promise<Caller> => {
    const client = req.remoteAddress ?? 'unknown';
    const refuse = (): ScimError => {
      failures.fail(client);
      return new ScimError(401, 'a valid provisioning token is required');
    };
    if (failures.blocked(client)) throw new ScimError(429, 'too many failed attempts; try again shortly');
    const header = req.headers['authorization'];
    const token = typeof header === 'string' && /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '').trim() : '';
    const orgId = orgOfScimToken(token);
    if (orgId === undefined) throw refuse();
    const org = await orgs.get(orgId);
    if (org === undefined) throw refuse();
    const store = scimStoreFor(root, orgId);
    const held = await store.authenticate(token, new Date());
    if (held === undefined) throw refuse();
    if (org.deletion !== undefined) throw new ScimError(403, 'the organization is being deleted');
    return { orgId, store, actor: `scim:${held.tokenId}` };
  };

  const scim =
    (h: (req: ApiRequest, c: Caller) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req, await authenticate(req));
      } catch (e) {
        if (e instanceof ScimError) return scimAnswer(e.status, scimErrorBody(e), e.status === 401 ? { 'www-authenticate': 'Bearer' } : {});
        if (e instanceof ScimLimit) return scimAnswer(400, scimErrorBody(new ScimError(400, e.message)));
        if (e instanceof XoError && e.code === ErrorCode.NOT_FOUND) return scimAnswer(404, scimErrorBody(new ScimError(404, e.message)));
        const mapped = errorToResponse(e);
        return scimAnswer(
          mapped.status,
          scimErrorBody(
            new ScimError(mapped.status, mapped.status >= 500 ? 'the request could not be completed' : 'the request was refused'),
          ),
        );
      }
    };

  const bodyOf = async (req: ApiRequest): Promise<unknown> => {
    const raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_BODY_BYTES).catch(() => undefined) : await req.rawBody();
    if (raw === undefined || raw.length > MAX_BODY_BYTES) throw new ScimError(413, 'the request body is too large');
    try {
      return JSON.parse(raw.toString('utf8')) as unknown;
    } catch {
      throw new ScimError(400, 'the body is not JSON', 'invalidSyntax');
    }
  };

  /** The person's membership follows the directory: out of the organization and its workspaces, or back in. */
  const follow = async (c: Caller, before: ScimUser | undefined, after: ScimUser | undefined): Promise<void> => {
    const identityId = after?.identityId ?? before?.identityId;
    if (identityId === undefined) return;
    const wasActive = before?.active === true;
    const isActive = after?.active === true;
    if (wasActive === isActive && after !== undefined) return;
    if (!isActive) await removeMember(c, identityId);
    else await restoreMember(c, identityId);
  };

  const removeMember = async (c: Caller, identityId: string): Promise<void> => {
    const org = await orgs.get(c.orgId);
    const role = org === undefined ? undefined : orgRoleOf(org, identityId);
    if (org === undefined || role === undefined) return;
    if (role === 'owner' && org.members.filter((m) => m.role === 'owner').length === 1)
      throw new ScimError(409, 'the organization’s last owner cannot be deprovisioned; make another member an owner first', 'mutability');
    const workspaces = workspaceStore.listByOrg === undefined ? [] : await unwrap(workspaceStore.listByOrg(c.orgId));
    let fromWorkspaces = 0;
    for (const w of workspaces) {
      if (!(w.members ?? []).some((m) => m.identityId === identityId)) continue;
      const r = await workspaceStore.update(w.workspaceId, { members: (w.members ?? []).filter((m) => m.identityId !== identityId) });
      if (!r.ok) throw r.error;
      fromWorkspaces++;
    }
    await orgs.update(c.orgId, (o) => {
      if (
        o.members.some((m) => m.identityId === identityId && m.role === 'owner') &&
        o.members.filter((m) => m.role === 'owner').length === 1
      )
        throw new ScimError(409, 'the organization’s last owner cannot be deprovisioned; make another member an owner first', 'mutability');
      return { ...o, members: o.members.filter((m) => m.identityId !== identityId) };
    });
    await orgAudit(dataConfig, c.orgId, c.actor, 'service', undefined, {
      event: 'organization.member_removed',
      result: 'succeeded',
      target: { kind: 'member', id: identityId },
      detail: { role, workspaces: fromWorkspaces, through: 'scim' },
    });
  };

  const restoreMember = async (c: Caller, identityId: string): Promise<void> => {
    let added = false;
    await orgs.update(c.orgId, async (o) => {
      if (orgRoleOf(o, identityId) !== undefined) return o;
      try {
        await checkGauge(dataConfig, o, 'members', o.members.length, 1);
      } catch (e) {
        if (e instanceof QuotaExceededError)
          throw new ScimError(409, `${o.name} has used every seat on its plan; add a seat or remove a member first`);
        throw e;
      }
      added = true;
      return { ...o, members: [...o.members, { identityId, role: 'member', addedBy: c.actor, addedAt: new Date().toISOString() }] };
    });
    if (added)
      await orgAudit(dataConfig, c.orgId, c.actor, 'service', undefined, {
        event: 'organization.member_added',
        result: 'succeeded',
        target: { kind: 'member', id: identityId },
        detail: { role: 'member', through: 'scim' },
      });
  };

  const audit = async (
    c: Caller,
    event: 'organization.scim_user_provisioned' | 'organization.scim_user_changed' | 'organization.scim_user_deleted',
    u: ScimUser,
  ) =>
    orgAudit(dataConfig, c.orgId, c.actor, 'service', undefined, {
      event,
      result: 'succeeded',
      target: { kind: 'scim_user', id: u.id },
      detail: { active: u.active, ...(u.identityId !== undefined ? { identityId: u.identityId } : {}) },
    });

  const taken = (users: readonly ScimUser[], f: UserFields, except?: string): void => {
    const name = f.userName.toLowerCase();
    if (users.some((u) => u.id !== except && u.userName.toLowerCase() === name))
      throw new ScimError(409, 'a user with that userName is already provisioned', 'uniqueness');
  };

  const replaced = (u: ScimUser, f: UserFields): ScimUser => ({
    id: u.id,
    userName: f.userName,
    active: f.active,
    ...(f.externalId !== undefined ? { externalId: f.externalId } : {}),
    ...(f.name !== undefined ? { name: f.name } : {}),
    ...(f.displayName !== undefined ? { displayName: f.displayName } : {}),
    ...(f.emails !== undefined ? { emails: f.emails } : {}),
    ...(f.title !== undefined ? { title: f.title } : {}),
    ...(f.department !== undefined ? { department: f.department } : {}),
    ...(f.managerId !== undefined ? { managerId: f.managerId } : {}),
    ...(u.identityId !== undefined ? { identityId: u.identityId } : {}),
    created: u.created,
    lastModified: new Date().toISOString(),
    version: u.version + 1,
  });

  const fieldsOf = (u: ScimUser): UserFields => ({
    userName: u.userName,
    active: u.active,
    ...(u.externalId !== undefined ? { externalId: u.externalId } : {}),
    ...(u.name !== undefined ? { name: u.name } : {}),
    ...(u.displayName !== undefined ? { displayName: u.displayName } : {}),
    ...(u.emails !== undefined ? { emails: u.emails } : {}),
    ...(u.title !== undefined ? { title: u.title } : {}),
    ...(u.department !== undefined ? { department: u.department } : {}),
    ...(u.managerId !== undefined ? { managerId: u.managerId } : {}),
  });

  router.get(
    `${BASE}/ServiceProviderConfig`,
    scim(async () => scimAnswer(200, serviceProviderConfig(base()))),
  );
  router.get(
    `${BASE}/ResourceTypes`,
    scim(async () => scimAnswer(200, resourceTypes(base()))),
  );
  router.get(
    `${BASE}/ResourceTypes/:id`,
    scim(async (req) => {
      if (req.params['id'] !== 'User') throw new ScimError(404, 'only the User resource type is offered');
      return scimAnswer(200, (resourceTypes(base())['Resources'] as unknown[])[0]);
    }),
  );
  router.get(
    `${BASE}/Schemas`,
    scim(async () => scimAnswer(200, schemas(base()))),
  );
  router.get(
    `${BASE}/Schemas/:id`,
    scim(async (req) => {
      if (req.params['id'] !== SCIM_USER) throw new ScimError(404, 'only the core User schema is offered');
      return scimAnswer(200, (schemas(base())['Resources'] as unknown[])[0]);
    }),
  );

  router.get(
    `${BASE}/Users`,
    scim(async (req, c) => {
      const q = req.query;
      const match = parseFilter(q.get('filter') ?? undefined);
      const start = Math.max(1, Number.parseInt(q.get('startIndex') ?? '1', 10) || 1);
      const countRaw = Number.parseInt(q.get('count') ?? '100', 10);
      const count = Math.min(SCIM_MAX_PAGE, Math.max(0, Number.isFinite(countRaw) ? countRaw : 100));
      const all = (await c.store.listUsers()).filter((u) => match === undefined || match(u));
      const page = all.slice(start - 1, start - 1 + count).map((u) => userResource(u, base()));
      return scimAnswer(200, listResponse(page, all.length, start));
    }),
  );

  router.get(
    `${BASE}/Users/:id`,
    scim(async (req, c) => {
      const u = await c.store.getUser(req.params['id'] ?? '');
      if (u === undefined) throw new ScimError(404, 'no such user');
      return scimAnswer(200, userResource(u, base()));
    }),
  );

  router.post(
    `${BASE}/Users`,
    scim(async (req, c) => {
      const f = userFields(await bodyOf(req));
      const made = await c.store.changeUsers((users) => {
        taken(users, f);
        const now = new Date().toISOString();
        const u: ScimUser = {
          ...replaced({ id: c.store.newUserId(), userName: f.userName, active: f.active, created: now, lastModified: now, version: 0 }, f),
        };
        return { users: [...users, u], result: u };
      });
      await audit(c, 'organization.scim_user_provisioned', made);
      return scimAnswer(201, userResource(made, base()), { location: `${base()}/Users/${made.id}` });
    }),
  );

  const change = (fieldsFrom: (u: ScimUser, body: unknown) => UserFields) =>
    scim(async (req, c) => {
      const body = await bodyOf(req);
      const id = req.params['id'] ?? '';
      const next = await c.store.changeUsers(async (users) => {
        const u = users.find((x) => x.id === id);
        if (u === undefined) throw new ScimError(404, 'no such user');
        const f = fieldsFrom(u, body);
        taken(users, f, id);
        const n = replaced(u, f);
        await follow(c, u, n);
        return { users: users.map((x) => (x.id === id ? n : x)), result: n };
      });
      await audit(c, 'organization.scim_user_changed', next);
      return scimAnswer(200, userResource(next, base()));
    });
  router.put(
    `${BASE}/Users/:id`,
    change((_u, body) => userFields(body)),
  );
  router.patch(
    `${BASE}/Users/:id`,
    change((u, body) => applyPatch(fieldsOf(u), body)),
  );

  router.delete(
    `${BASE}/Users/:id`,
    scim(async (req, c) => {
      const id = req.params['id'] ?? '';
      const gone = await c.store.changeUsers(async (users) => {
        const u = users.find((x) => x.id === id);
        if (u === undefined) throw new ScimError(404, 'no such user');
        await follow(c, u, undefined);
        return { users: users.filter((x) => x.id !== id), result: u };
      });
      await audit(c, 'organization.scim_user_deleted', { ...gone, active: false });
      return scimAnswer(204);
    }),
  );
}

/** Failed token checks per client address: past `max` in `windowMs`, the client is refused before any lookup. */
function failureLimit(windowMs: number, max: number): { fail(key: string): void; blocked(key: string): boolean } {
  const seen = new Map<string, { start: number; count: number }>();
  const current = (key: string, now: number) => {
    const w = seen.get(key);
    return w === undefined || now - w.start >= windowMs ? undefined : w;
  };
  return {
    fail(key) {
      const now = Date.now();
      if (seen.size > 10_000) for (const [k, w] of seen) if (now - w.start >= windowMs) seen.delete(k);
      const w = current(key, now);
      seen.set(key, w === undefined ? { start: now, count: 1 } : { start: w.start, count: w.count + 1 });
    },
    blocked(key) {
      return (current(key, Date.now())?.count ?? 0) >= max;
    },
  };
}

async function unwrap<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: XoError }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw r.error;
  return r.value;
}
