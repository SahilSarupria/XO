/**
 * X4 — the hosted registry's routes (`registry-hosting/catalogue.ts`):
 *
 * - `/registry/v1/…` (public prefix): other XO instances read an organisation's catalogue and publish to it, proving themselves
 *   with a registry token (`Authorization: Bearer xoreg_…`), never a person's credential.
 * - `/organizations/:orgId/registry…`: the organisation's owners and admins set the catalogue's visibility and make and revoke its
 *   tokens (with a recent sign-in), each recorded in the organisation's audit log.
 *
 * X5: licences and royalties (`registry-hosting/licensing.ts`) — a catalogue's owners set each XO's license and royalty split;
 * another instance orders a license (`POST …/orders`), pays where the payment provider says, and fetches the archive with its
 * license key; the provider's signed webhook (`POST /registry/v1/payments/webhook`) settles the order. Owners see orders, the
 * settlement ledger and what each contributor is owed, record payouts, and revoke or refund a license.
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
import { orgAudit, organizationAuditLog } from './organization-routes.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import {
  offerView,
  orderView,
  parseOffer,
  platformBps,
  salesFromEnv,
  type CatalogueSales,
  type SalesProvider,
} from '../registry-hosting/licensing.js';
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
  /** X5: how sales are paid; absent: what `XO_REGISTRY_PAYMENTS` names; null: none. */
  salesProvider?: SalesProvider | null,
): void {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const on = () => hostingEnabled(env);
  const provider: SalesProvider | undefined = salesProvider === null ? undefined : (salesProvider ?? salesFromEnv(env));
  const keyring = () => approvalKeyring(dataConfig.dataRootDir, env);
  const salesOf = async (c: Catalogue): Promise<CatalogueSales> => c.sales((await orgs.get(c.orgId))?.name ?? c.orgId);
  const header = (req: ApiRequest, name: string): string | undefined => {
    const h = req.headers[name];
    const v = Array.isArray(h) ? h[0] : h;
    return typeof v === 'string' && v !== '' ? v.trim() : undefined;
  };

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
      const keys = await keyring();
      return json(200, {
        protocol: REGISTRY_PROTOCOL,
        catalogue: c.orgId,
        name: org?.name ?? c.orgId,
        visibility: state.visibility,
        // X5: how licenses are paid for, and the keys licenses are signed with (every key ever active, so old ones verify)
        licensing: {
          payments: provider?.name ?? 'none',
          keys: [...keys.publicKeys].map(([keyId, publicKeyPem]) => ({ keyId, publicKeyPem })),
        },
      });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/packages`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const q = req.query.get('q') ?? undefined;
      const found = await c.list(q);
      const offers = await (await salesOf(c)).offers();
      return json(200, {
        packages: found.map(({ record, search }) => ({
          ...packageView(record),
          license: offerView(offers[record.manifest.name]),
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
      return json(200, { name, versions, license: offerView(await (await salesOf(c)).offer(name)) });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/archives/:packageId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const id = req.params['packageId'] ?? '';
      const record = await c.record(id);
      if (record === undefined) throw new NotFoundError(`package "${id}"`);
      // X5: a commercial XO is fetched with a paid license's key, from one of its seats
      const admitted = await (await salesOf(c)).admit(record.manifest.name, header(req, 'x-xo-license-key'), header(req, 'x-xo-seat'));
      const bytes = await c.archive(id);
      return {
        status: 200,
        body: Buffer.from(bytes),
        headers: {
          'content-type': 'application/vnd.xo.package',
          'x-xo-package-id': id,
          ...(admitted.licenseId !== undefined
            ? { 'x-xo-license-id': admitted.licenseId, 'cache-control': 'private, no-store' }
            : { 'cache-control': 'private, max-age=31536000, immutable' }),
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

  // ---- X5: licenses ------------------------------------------------------------------------------------------------------

  /** Settles a payment the provider reported; recorded in the catalogue's audit log either way. */
  async function settle(c: Catalogue, e: Parameters<CatalogueSales['settle']>[0], via: string) {
    const sales = await salesOf(c);
    const key = (await keyring()).active;
    const log = organizationAuditLog(dataConfig, c.orgId);
    try {
      const r = await sales.settle(e, platformBps(env), key);
      if (r.changed)
        await log.append({
          event: e.status === 'paid' ? 'registry.license_issued' : 'registry.license_ended',
          result: 'succeeded',
          actor: { identityId: `payments:${via}`, kind: 'system' },
          target: { kind: 'registry_order', id: r.order.orderId, label: r.order.name },
          detail:
            e.status === 'paid'
              ? { licenseId: r.order.licenseId ?? null, amount: r.order.amount, currency: r.order.currency, provider: r.order.provider }
              : { how: r.order.status, reason: r.order.reason ?? null },
        });
      return r;
    } catch (cause) {
      await log.append({
        event: 'registry.payment_refused',
        result: 'failed',
        actor: { identityId: `payments:${via}`, kind: 'system' },
        target: { kind: 'registry_order', id: e.orderId },
        detail: { reason: (cause instanceof Error ? cause.message : String(cause)).slice(0, 300) },
      });
      throw cause;
    }
  }

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/orders`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const who = await c.authorize(bearer(req), 'read');
      if (provider === undefined)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this catalogue does not sell licenses (the instance takes no payments)');
      const b = await body(req);
      const name = typeof b['name'] === 'string' ? b['name'] : '';
      if (!NAME.test(name) || !(await c.list()).some((p) => p.record.manifest.name === name)) throw new NotFoundError(`package "${name}"`);
      if (b['seats'] !== undefined && !Number.isInteger(b['seats']))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"seats" is a whole number');
      const sales = await salesOf(c);
      const { order, key } = await sales.order(
        {
          name,
          ...(b['seats'] !== undefined ? { seats: b['seats'] as number } : {}),
          licensee: typeof b['licensee'] === 'string' ? b['licensee'] : '',
          ...(who.tokenId !== undefined ? { tokenId: who.tokenId } : {}),
        },
        provider,
      );
      await organizationAuditLog(dataConfig, c.orgId).append({
        event: 'registry.license_ordered',
        result: 'succeeded',
        actor: { identityId: who.tokenId ?? 'public-reader', kind: 'service' },
        target: { kind: 'registry_order', id: order.orderId, label: name },
        detail: {
          seats: order.seats,
          amount: order.amount,
          currency: order.currency,
          licensee: order.licensee.name,
          provider: order.provider,
        },
      });
      // a test payment is made at once
      let current = order;
      if (provider.name === 'test')
        current = (
          await settle(c, { catalogue: c.orgId, orderId: order.orderId, status: 'paid', reference: order.reference ?? '' }, 'test')
        ).order;
      const license = current.licenseId !== undefined ? await sales.license(current.licenseId) : undefined;
      return json(201, {
        order: orderView(current),
        licenseKey: key,
        ...(current.checkoutUrl !== undefined && current.status === 'pending' ? { checkoutUrl: current.checkoutUrl } : {}),
        ...(license !== undefined ? { license } : {}),
        note: 'the license key is shown once: it fetches the XO once the order is paid',
      });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/orders/:orderId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const sales = await salesOf(c);
      const orderId = req.params['orderId'] ?? '';
      if (!/^ord_[0-9a-f]{16}$/.test(orderId))
        throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'that license key does not open this order');
      let o = await sales.orderFor(orderId, header(req, 'x-xo-license-key'));
      // a webhook that never arrived: ask the provider
      if (o.status === 'pending' && provider !== undefined && provider.name === o.provider && o.reference !== undefined) {
        const e = await provider.lookup({ catalogue: c.orgId, orderId, reference: o.reference }).catch(() => undefined);
        if (e !== undefined) o = (await settle(c, e, `${provider.name}-lookup`)).order;
      }
      const license = o.licenseId !== undefined ? await sales.license(o.licenseId) : undefined;
      return json(200, {
        order: orderView(o),
        ...(o.checkoutUrl !== undefined && o.status === 'pending' ? { checkoutUrl: o.checkoutUrl } : {}),
        ...(license !== undefined ? { license } : {}),
      });
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/payments/webhook`,
    guarded(async (req) => {
      if (!on() || provider === undefined) throw new NotFoundError('route');
      const raw = await req.rawBody();
      const e = await provider.verify(new Uint8Array(raw), req.headers as Readonly<Record<string, string | undefined>>);
      if (e === undefined) throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'not a genuine payment event');
      if (!isValidOrgId(e.catalogue) || (await orgs.get(e.catalogue)) === undefined) return json(200, { ignored: true });
      const c = new Catalogue(dataConfig.dataRootDir, e.catalogue, workspacePackageValidator(dataConfig));
      try {
        const r = await settle(c, e, provider.name);
        return json(200, { order: r.order.orderId, status: r.order.status });
      } catch (cause) {
        // a payment that does not match its order, or an unknown order, is not fixed by delivering it again
        if (cause instanceof XoError && (cause.code === ErrorCode.PRECONDITION_FAILED || cause instanceof NotFoundError))
          return json(200, { ignored: true });
        throw cause;
      }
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

  // ---- X5: what the catalogue sells, and what it owes --------------------------------------------------------------------

  router.get(
    '/organizations/:orgId/registry/sales',
    guarded(async (req) => {
      const { c } = await admin(req, 'see its sales', false);
      const sales = await salesOf(c);
      const ledger = req.query.get('ledger');
      if (ledger !== null && ledger !== 'test' && ledger !== 'live')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"ledger" is "test" or "live"');
      const test = ledger === null ? provider?.name === 'test' : ledger === 'test';
      const offers = await sales.offers();
      const names = [...new Set((await c.packages.listAll()).map((r) => r.manifest.name))].sort();
      const settlement = await sales.settlement(test);
      return json(200, {
        payments: provider?.name ?? 'none',
        platformBps: platformBps(env),
        xos: names.map((name) => ({ name, license: offerView(offers[name]), updatedAt: offers[name]?.updatedAt ?? null })),
        orders: await sales.listOrders(200),
        settlement: {
          ledger: test ? 'test' : 'live',
          verified: settlement.verified,
          ...(settlement.problem !== undefined ? { problem: settlement.problem } : {}),
          balances: settlement.balances,
          entries: settlement.entries.slice(-100).reverse(),
          entryCount: settlement.entries.length,
        },
      });
    }),
  );

  router.put(
    '/organizations/:orgId/registry/licenses/:name',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'set the license of an XO', true);
      const name = req.params['name'] ?? '';
      if (!NAME.test(name) || !(await c.packages.listAll()).some((r) => r.manifest.name === name))
        throw new NotFoundError(`package "${name}"`);
      const b = await body(req);
      const expected = b['expectedRevision'];
      if (expected !== undefined && !Number.isInteger(expected))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"expectedRevision" is the revision you read');
      const sales = await salesOf(c);
      const offer = await sales.setOffer(parseOffer(name, b), me, expected as number | undefined);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.license_terms_set',
        result: 'succeeded',
        target: { kind: 'xo', id: name, label: name },
        detail: {
          licenseType: offer.licenseType,
          price: offer.price ?? null,
          revision: offer.revision,
          recipients: offer.royaltySplit.length,
        },
      });
      return json(200, { name, license: offerView(offer) });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/orders/:orderId/end',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'revoke or refund a license', true);
      const orderId = req.params['orderId'] ?? '';
      if (!/^ord_[0-9a-f]{16}$/.test(orderId)) throw new NotFoundError(`order "${orderId}"`);
      const b = await body(req);
      const how = b['how'];
      if (how !== 'revoked' && how !== 'refunded') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"how" is "revoked" or "refunded"');
      const reason = typeof b['reason'] === 'string' ? b['reason'].trim() : '';
      if (reason === '' || reason.length > 300)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"reason" says why, in at most 300 characters');
      const r = await (await salesOf(c)).end(orderId, how, me, reason);
      if (r.changed)
        await orgAudit(dataConfig, c.orgId, me, kind, role, {
          event: 'registry.license_ended',
          result: 'succeeded',
          target: { kind: 'registry_order', id: orderId, label: r.order.name },
          detail: { how: r.order.status, reason, reversed: r.entry !== undefined },
        });
      return json(200, {
        order: orderView(r.order),
        changed: r.changed,
        ...(how === 'refunded' && r.order.provider === 'razorpay'
          ? { note: 'the ledger is reversed; send the refund itself from the Razorpay dashboard' }
          : {}),
      });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/payouts',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'record a payout', true);
      if (role !== 'owner')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot record a payout`, {
          context: { role },
        });
      const b = await body(req);
      const recipient = typeof b['recipient'] === 'string' ? b['recipient'] : '';
      const currency = typeof b['currency'] === 'string' ? b['currency'].toUpperCase() : '';
      const reference = typeof b['reference'] === 'string' ? b['reference'].trim() : '';
      const ledger = b['ledger'] ?? (provider?.name === 'test' ? 'test' : 'live');
      if (ledger !== 'test' && ledger !== 'live') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"ledger" is "test" or "live"');
      if (!/^[A-Z]{3}$/.test(currency)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"currency" is a three-letter currency code');
      if (!/^[\p{L}\p{N} ._:#/-]{1,80}$/u.test(reference))
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          '"reference" is the transfer’s reference (as the bank shows it), at most 80 characters',
        );
      const entry = await (await salesOf(c)).ledger(ledger === 'test').recordPayout({
        recipient,
        amount: b['amount'] as number,
        currency,
        reference,
      });
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.payout_recorded',
        result: 'succeeded',
        target: { kind: 'organization', id: c.orgId },
        detail: { recipient, amount: b['amount'] as number, currency, reference, ledger, seq: entry.seq },
      });
      return json(201, { entry });
    }),
  );
}

/** For the hosted-registry client and the tests: a package name as catalogues accept it. */
export const isPackageName = (s: string): boolean => NAME.test(s);
