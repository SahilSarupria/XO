/**
 * X4 — the hosted registry's routes (`registry-hosting/catalogue.ts`):
 *
 * - `/registry/v1/…` (public prefix): other XO instances read an organisation's catalogue and publish to it, proving themselves
 *   with a registry token (`Authorization: Bearer xoreg_…`), never a person's credential.
 * - `/organizations/:orgId/registry…`: the organisation's owners and admins set the catalogue's visibility and make and revoke its
 *   tokens (with a recent sign-in), each recorded in the organisation's audit log.
 *
 * Everything answers 404 on an instance that does not host registries (`XO_REGISTRY_HOSTING`), and for an organisation that does
 * not exist, without saying which.
 */
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { DEFAULT_STEP_UP_MAX_AGE_MINUTES } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf, type OrgRole } from '../organizations/organization.js';
import { workspacePackageValidator, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { orgAudit } from './organization-routes.js';
import { publicNotifyBase } from '../source-connections/notifications.js';
import {
  Catalogue,
  REGISTRY_PROTOCOL,
  REGISTRY_PUBLIC_PREFIX,
  hostingEnabled,
  packageView,
  type TokenScope,
} from '../registry-hosting/catalogue.js';

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

const LABEL = /^[\p{L}\p{N} ._'’()-]{1,80}$/u;
const NAME = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

export function registerRegistryHostingRoutes(
  router: Router,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const on = () => hostingEnabled(env);

  /** The catalogue of an organisation that exists, on an instance that hosts registries; 404 otherwise. */
  async function catalogueOf(orgId: string | undefined): Promise<Catalogue> {
    const id = orgId ?? '';
    if (!on() || !isValidOrgId(id) || (await orgs.get(id)) === undefined) throw new NotFoundError(`catalogue "${id}"`);
    return new Catalogue(dataConfig.dataRootDir, id, workspacePackageValidator(dataConfig));
  }
  const bearer = (req: ApiRequest): string | undefined => {
    const h = req.headers['authorization'];
    const v = Array.isArray(h) ? h[0] : h;
    return v !== undefined && /^Bearer\s+/i.test(v) ? v.replace(/^Bearer\s+/i, '').trim() : undefined;
  };

  // ---- what other instances call ----------------------------------------------------------------------------------------

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/info`,
    guarded(async () => {
      if (!on()) throw new NotFoundError('registry');
      return json(200, { protocol: REGISTRY_PROTOCOL });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const org = await orgs.get(c.orgId);
      const state = await c.state();
      return json(200, { protocol: REGISTRY_PROTOCOL, catalogue: c.orgId, name: org?.name ?? c.orgId, visibility: state.visibility });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/packages`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const q = req.query.get('q') ?? undefined;
      const found = await c.list(q);
      return json(200, {
        packages: found.map(({ record, search }) => ({
          ...packageView(record),
          ...(search !== undefined
            ? { search: { score: search.score, relevance: search.relevance, matched: search.matched, byName: search.byName } }
            : {}),
        })),
      });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/packages/:name`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const name = req.params['name'] ?? '';
      const versions = (await c.list()).filter((p) => p.record.manifest.name === name).map((p) => packageView(p.record));
      if (versions.length === 0) throw new NotFoundError(`package "${name}"`);
      return json(200, { name, versions });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/archives/:packageId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const id = req.params['packageId'] ?? '';
      const bytes = await c.archive(id);
      return {
        status: 200,
        body: Buffer.from(bytes),
        headers: {
          'content-type': 'application/vnd.xo.package',
          'x-xo-package-id': id,
          'cache-control': 'private, max-age=31536000, immutable',
        },
      };
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/packages`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const who = await c.authorize(bearer(req), 'publish');
      const { record, already } = await c.publish(new Uint8Array(await req.rawBody()));
      if (!already)
        await orgAudit(dataConfig, c.orgId, who.tokenId ?? 'registry-token', 'service', undefined, {
          event: 'registry.package_published',
          result: 'succeeded',
          target: { kind: 'xo', id: record.id, label: `${record.manifest.name}@${record.manifest.version}` },
          detail: { tokenId: who.tokenId ?? null },
        });
      return json(already ? 200 : 201, { package: packageView(record), alreadyPublished: already });
    }),
  );

  // ---- the organisation's own settings ---------------------------------------------------------------------------------

  async function admin(
    req: ApiRequest,
    action: string,
    recent: boolean,
  ): Promise<{ c: Catalogue; me: string; kind: 'user' | 'service'; role: OrgRole }> {
    if (req.identity === undefined || req.principal === undefined)
      throw new XoError(ErrorCode.UNKNOWN, 'internal error: protected route reached with no authenticated principal');
    const id = req.params['orgId'] ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined ? undefined : orgRoleOf(org, req.identity.identityId);
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    if (!on()) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this instance does not host registries (XO_REGISTRY_HOSTING)');
    if (role !== 'owner' && role !== 'admin')
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot ${action}`, {
        context: { role },
      });
    if (recent) {
      const auth = req.authentication;
      const max = req.stepUpMaxAgeMinutes ?? DEFAULT_STEP_UP_MAX_AGE_MINUTES;
      if (auth !== undefined && auth.credential !== 'api-key' && max !== 0) {
        const at = auth.authenticatedAt !== undefined ? Date.parse(auth.authenticatedAt) : Number.NaN;
        if (!(Number.isFinite(at) && Date.now() - at <= max * 60_000))
          throw new AuthError(
            ErrorCode.AUTH_STEP_UP_REQUIRED,
            `sign in again to ${action}: this needs a sign-in from the last ${max} minutes`,
          );
      }
    }
    return {
      c: new Catalogue(dataConfig.dataRootDir, id, workspacePackageValidator(dataConfig)),
      me: req.identity.identityId,
      kind: req.principal.kind === 'service' ? 'service' : 'user',
      role,
    };
  }

  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const b = await req.json();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return b.value as Record<string, unknown>;
  }

  const view = async (c: Catalogue) => {
    const base = publicNotifyBase(env);
    const state = await c.state();
    return {
      hosting: true,
      catalogue: c.orgId,
      url: base === undefined ? null : `${base}${REGISTRY_PUBLIC_PREFIX}/catalogues/${c.orgId}`,
      visibility: state.visibility,
      tokens: await c.tokens(),
      packages: (await c.packages.listAll()).length,
    };
  };

  router.get(
    '/organizations/:orgId/registry',
    guarded(async (req) => {
      if (req.identity === undefined) throw new XoError(ErrorCode.UNKNOWN, 'internal error: no authenticated principal');
      const id = req.params['orgId'] ?? '';
      const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
      const role = org === undefined ? undefined : orgRoleOf(org, req.identity.identityId);
      if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
      if (!on()) return json(200, { hosting: false });
      if (role !== 'owner' && role !== 'admin')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot see its registry`, {
          context: { role },
        });
      return json(200, await view(new Catalogue(dataConfig.dataRootDir, id, workspacePackageValidator(dataConfig))));
    }),
  );

  router.put(
    '/organizations/:orgId/registry',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'change who can read its catalogue', true);
      const v = (await body(req))['visibility'];
      if (v !== 'private' && v !== 'public') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"visibility" is "private" or "public"');
      await c.setVisibility(v, me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.visibility_set',
        result: 'succeeded',
        target: { kind: 'organization', id: c.orgId },
        detail: { visibility: v },
      });
      return json(200, await view(c));
    }),
  );

  router.post(
    '/organizations/:orgId/registry/tokens',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'make a registry token', true);
      const b = await body(req);
      const scope = b['scope'];
      if (scope !== 'read' && scope !== 'publish') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"scope" is "read" or "publish"');
      const label = typeof b['label'] === 'string' ? b['label'].trim() : '';
      if (!LABEL.test(label))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"label" names who it is for, in at most 80 letters, digits and spaces');
      const made = await c.createToken(scope as TokenScope, label, me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.token_created',
        result: 'succeeded',
        target: { kind: 'registry_token', id: made.token.tokenId, label },
        detail: { scope },
      });
      return json(201, {
        token: made.token,
        secret: made.secret,
        note: 'the secret is shown once; keep it where the other instance can use it',
      });
    }),
  );

  router.delete(
    '/organizations/:orgId/registry/tokens/:tokenId',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'revoke a registry token', false);
      const tokenId = req.params['tokenId'] ?? '';
      if (!/^rt_[0-9a-f]{16}$/.test(tokenId)) throw new NotFoundError(`registry token "${tokenId}"`);
      const revoked = await c.revokeToken(tokenId, me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.token_revoked',
        result: 'succeeded',
        target: { kind: 'registry_token', id: tokenId, label: revoked.label },
      });
      return json(200, { token: revoked });
    }),
  );
}

/** For the hosted-registry client and the tests: a package name as catalogues accept it. */
export const isPackageName = (s: string): boolean => NAME.test(s);
