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
 * X6: independent verification (`registry-hosting/verification.ts`) — a publisher publishes a signed score report for an XO; anyone
 * who reads the catalogue challenges a standing score with a task set of their own; a verified runner (a runner token made with that
 * runner's signing key) re-runs both and sends its signed reports; the catalogue decides by its tolerance and keeps everything.
 *
 * X20: the protocol beyond one registry (`registry-hosting/mirrors.ts`, `conformance.ts`) — discovery names the protocol, its versions,
 * the public catalogues and their federation peers; each catalogue has a content-addressed index a mirror diffs against; a catalogue
 * mirrors others by pull, each archive checked and kept byte for byte; this instance's own conformance per role is published.
 *
 * M10: the partner channel (`registry-hosting/partners.ts`) — owners offer a firm a signed agreement (commission, namespace, term);
 * the firm's server countersigns it and gets a partner publish token; partners publish and price XOs in their namespace and see
 * their sales; each sale credits the catalogue its commission.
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
import { keyIdOfPem } from '../library/score-reports.js';
import { CatalogueMirrors } from '../registry-hosting/mirrors.js';
import { CataloguePartners, parseTerms, type AgreementView } from '../registry-hosting/partners.js';
import { CatalogueTrust } from '../registry-hosting/trust-list.js';
import { rotationDelayHours } from '../capabilities/signing-keys.js';
import { instanceConformance } from '../registry-hosting/conformance.js';
import type { Challenge, ScoreEntry } from '../registry-hosting/verification.js';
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

  const mirrorsOf = (orgId: string) => new CatalogueMirrors(dataConfig.dataRootDir, orgId, env);
  const partnersOf = async (c: Catalogue) =>
    new CataloguePartners(dataConfig.dataRootDir, { id: c.orgId, name: (await orgs.get(c.orgId))?.name ?? c.orgId });
  const selfUrl = (orgId: string): string | null => {
    const base = publicNotifyBase(env);
    return base === undefined ? null : `${base}${REGISTRY_PUBLIC_PREFIX}/catalogues/${orgId}`;
  };

  // X20 (§8.2): what this registry is: the protocol and its versions, its public catalogues (namespaces) and their federation peers
  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/info`,
    guarded(async () => {
      if (!on()) throw new NotFoundError('registry');
      const catalogues: { id: string; name: string; url: string | null }[] = [];
      const peers = new Set<string>();
      for (const org of await orgs.list()) {
        const c = new Catalogue(dataConfig.dataRootDir, org.orgId, workspacePackageValidator(dataConfig));
        if ((await c.state()).visibility !== 'public') continue;
        catalogues.push({ id: org.orgId, name: org.name, url: selfUrl(org.orgId) });
        for (const p of (await mirrorsOf(org.orgId).state()).peers) peers.add(p);
      }
      return json(200, {
        protocol: REGISTRY_PROTOCOL,
        specVersions: ['1.0'],
        catalogues,
        peers: [...peers].sort(),
        conformance: {
          suite: 'xo-conformance/1',
          roles: ['registry', 'distribution', 'loader', 'benchmark'],
          report: `${REGISTRY_PUBLIC_PREFIX}/conformance`,
        },
      });
    }),
  );

  // X20 (§4): this instance's conformance, per role it checks itself
  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/conformance`,
    guarded(async () => {
      if (!on()) throw new NotFoundError('registry');
      return json(200, await instanceConformance(async () => (await keyring()).active, true));
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const who = await c.authorize(bearer(req), 'read');
      const org = await orgs.get(c.orgId);
      const state = await c.state();
      const keys = await keyring();
      return json(200, {
        protocol: REGISTRY_PROTOCOL,
        catalogue: c.orgId,
        name: org?.name ?? c.orgId,
        visibility: state.visibility,
        // X6: what the caller's token may do here (a runner re-runs challenged scores)
        access: who.scope ?? 'public',
        // X20: the catalogues this one federates with
        peers: (await mirrorsOf(c.orgId).state()).peers,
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
      const standing = await c.verification().standing();
      const from = await mirrorsOf(c.orgId).provenance();
      return json(200, {
        packages: found.map(({ record, search }) => ({
          ...packageView(record),
          ...(from[record.id] !== undefined ? { mirroredFrom: from[record.id]!.from } : {}),
          license: offerView(offers[record.manifest.name]),
          scores: (standing.get(record.id) ?? []).map(scoreSummary),
          ...(search !== undefined
            ? { search: { score: search.score, relevance: search.relevance, matched: search.matched, byName: search.byName } }
            : {}),
        })),
      });
    }),
  );

  // X20 (§8.3): the content-addressed index a mirror diffs against: every package's Merkle root, and nothing else to sync by
  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/index`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const all = await c.packages.listAll();
      const from = await mirrorsOf(c.orgId).provenance();
      return json(200, {
        protocol: REGISTRY_PROTOCOL,
        catalogue: c.orgId,
        roots: [...all]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((r) => ({
            id: r.id,
            name: r.manifest.name,
            version: r.manifest.version,
            publishedAt: r.publishedAt,
            signed: (r.manifest.signatures ?? []).length > 0,
            ...(from[r.id] !== undefined ? { mirroredFrom: from[r.id]!.from } : {}),
          })),
        count: all.length,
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
      // M10: a partner publishes only in its namespace, while its agreement is in force; nobody else publishes in a partner's
      const partners = await partnersOf(c);
      const mine = await partners.ofToken(who.tokenId);
      const { record, already } = await c.publish(new Uint8Array(await req.rawBody()), async ({ name }) => {
        if (mine !== undefined) {
          if (mine.state !== 'in_force')
            throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'your partner agreement with this catalogue has ended');
          if (!name.startsWith(mine.terms.namespace))
            throw new XoError(
              ErrorCode.RUNTIME_PERMISSION_DENIED,
              `as a partner you publish XOs whose names start with "${mine.terms.namespace}"`,
            );
          return;
        }
        const theirs = await partners.covering(name);
        if (theirs !== undefined && theirs.state === 'in_force')
          throw new XoError(
            ErrorCode.RUNTIME_PERMISSION_DENIED,
            `names starting with "${theirs.terms.namespace}" are ${theirs.partner.name}’s, under its partner agreement`,
          );
      });
      if (!already)
        await orgAudit(dataConfig, c.orgId, who.tokenId ?? 'registry-token', 'service', undefined, {
          event: 'registry.package_published',
          result: 'succeeded',
          target: { kind: 'xo', id: record.id, label: `${record.manifest.name}@${record.manifest.version}` },
          detail: {
            tokenId: who.tokenId ?? null,
            ...(mine !== undefined ? { partner: mine.partner.name, agreementId: mine.agreementId } : {}),
          },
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
      // M10: a partner's XO is sold while its agreement is in force, the catalogue keeping its commission
      const partner = await (await partnersOf(c)).covering(name);
      if (partner !== undefined && partner.state !== 'in_force')
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `${name} is no longer sold here: its partner agreement has ended`);
      const { order, key } = await sales.order(
        {
          name,
          ...(b['seats'] !== undefined ? { seats: b['seats'] as number } : {}),
          licensee: typeof b['licensee'] === 'string' ? b['licensee'] : '',
          ...(who.tokenId !== undefined ? { tokenId: who.tokenId } : {}),
        },
        provider,
        partner === undefined
          ? undefined
          : { agreementId: partner.agreementId, recipient: `${sales.catalogue.name} (catalogue)`, bps: partner.terms.commissionBps },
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

  // ---- X6: scores, challenges and independent re-runs ---------------------------------------------------------------------

  /** The verified runner a runner token names: its token, its name, its key. */
  async function runnerIdentity(c: Catalogue, req: ApiRequest) {
    const who = await c.authorize(bearer(req), 'runner');
    const token = (await c.tokens()).find((t) => t.tokenId === who.tokenId);
    if (who.tokenId === undefined || who.runnerKey === undefined || token === undefined)
      throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this registry token is not valid for this');
    return { tokenId: who.tokenId, label: token.label, keyId: who.runnerKey.keyId };
  }
  const challengeId = (req: ApiRequest): string => {
    const id = req.params['challengeId'] ?? '';
    if (!/^chl_[0-9a-f]{16}$/.test(id)) throw new NotFoundError(`challenge "${id}"`);
    return id;
  };

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/packages/:packageId/scores`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const id = req.params['packageId'] ?? '';
      if ((await c.record(id)) === undefined) throw new NotFoundError(`package "${id}"`);
      const s = await c.verification().scoresOf(id);
      return json(200, {
        tolerancePoints: await c.tolerancePoints(),
        current: s.current.map(scoreSummary),
        history: s.history.map(entryView),
        challenges: s.challenges.map(challengeView),
      });
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/packages/:packageId/scores`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const who = await c.authorize(bearer(req), 'publish');
      const id = req.params['packageId'] ?? '';
      const record = await c.record(id);
      if (record === undefined) throw new NotFoundError(`package "${id}"`);
      const entry = await c
        .verification()
        .claim(
          await body(req),
          { packageId: id, name: record.manifest.name, version: record.manifest.version, suiteDigest: await c.suiteDigest(id) },
          who.tokenId ?? 'registry-token',
        );
      await orgAudit(dataConfig, c.orgId, who.tokenId ?? 'registry-token', 'service', undefined, {
        event: 'registry.score_published',
        result: 'succeeded',
        target: { kind: 'xo', id, label: `${record.manifest.name}@${record.manifest.version}` },
        detail: {
          entryId: entry.entryId,
          withXo: entry.withXo,
          model: `${entry.hostModel.provider}/${entry.hostModel.model}`,
          certified: entry.certified,
        },
      });
      return json(201, { score: entryView(entry) });
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challenges`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const who = await c.authorize(bearer(req), 'read');
      const b = await body(req);
      const packageId = typeof b['packageId'] === 'string' ? b['packageId'] : '';
      const entryId = typeof b['entryId'] === 'string' ? b['entryId'] : '';
      const challenger = typeof b['challenger'] === 'string' ? b['challenger'].trim() : '';
      const methodology = typeof b['methodology'] === 'string' ? b['methodology'].trim() : '';
      if (!LABEL.test(challenger))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"challenger" names who is challenging, in at most 80 letters, digits and spaces');
      if (methodology.length < 10 || methodology.length > 2000)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"methodology" says how the task set was made and checked, in 10 to 2000 characters');
      if (typeof b['taskSet'] !== 'object' || b['taskSet'] === null || Array.isArray(b['taskSet']))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"taskSet" is a test suite: { items: [{ id, category, input, expected }] }');
      if ((await c.record(packageId)) === undefined) throw new NotFoundError(`package "${packageId}"`);
      const made = await c
        .verification()
        .open({ packageId, entryId, taskSet: b['taskSet'], methodology, challenger, tokenId: who.tokenId ?? null });
      await orgAudit(dataConfig, c.orgId, who.tokenId ?? 'public-reader', 'service', undefined, {
        event: 'registry.challenge_opened',
        result: 'succeeded',
        target: { kind: 'registry_challenge', id: made.challengeId, label: made.name },
        detail: { entryId, challenger, tasks: made.set.tasks, claimed: made.claimed },
      });
      return json(201, { challenge: challengeView(made) });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challenges`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const state = req.query.get('state');
      if (state !== null && !['open', 'running', 'upheld', 'rejected', 'invalid'].includes(state))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"state" is open, running, upheld, rejected or invalid');
      const list = await c.verification().challenges(state !== null ? { state: state as Challenge['state'] } : undefined);
      return json(200, { challenges: list.map(challengeView) });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challenges/:challengeId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      return json(200, { challenge: challengeView(await c.verification().challenge(challengeId(req))) });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challenges/:challengeId/task-set`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await runnerIdentity(c, req);
      return json(200, { taskSet: await c.verification().taskSet(challengeId(req)) });
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challenges/:challengeId/claim`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const runner = await runnerIdentity(c, req);
      const claimed = await c.verification().claimChallenge(challengeId(req), runner);
      await orgAudit(dataConfig, c.orgId, runner.tokenId, 'service', undefined, {
        event: 'registry.challenge_claimed',
        result: 'succeeded',
        target: { kind: 'registry_challenge', id: claimed.challengeId, label: claimed.name },
        detail: { runner: runner.label },
      });
      return json(200, { challenge: challengeView(claimed) });
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challenges/:challengeId/results`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const runner = await runnerIdentity(c, req);
      const b = await body(req);
      const decided = await c.verification().decide(challengeId(req), runner, b['original'], b['challenger'], await c.tolerancePoints());
      await orgAudit(dataConfig, c.orgId, runner.tokenId, 'service', undefined, {
        event: 'registry.challenge_decided',
        result: 'succeeded',
        target: { kind: 'registry_challenge', id: decided.challengeId, label: decided.name },
        detail: {
          state: decided.state,
          claimed: decided.claimed,
          original: decided.outcome?.original.withXo ?? null,
          challenger: decided.outcome?.challenger.withXo ?? null,
          revised: decided.outcome?.revised ?? null,
        },
      });
      return json(200, { challenge: challengeView(decided) });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/challengers`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      return json(200, { challengers: await c.verification().challengers() });
    }),
  );

  // ---- L6: the catalogue's trust list ------------------------------------------------------------------------------------

  const trustOf = async (c: Catalogue) =>
    new CatalogueTrust(dataConfig.dataRootDir, { id: c.orgId, name: (await orgs.get(c.orgId))?.name ?? c.orgId });

  // §7.2: the signers this catalogue vouches for, signed by the instance; readers pin `instanceKeys` on first use
  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/trust`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      await c.authorize(bearer(req), 'read');
      const ring = await keyring();
      return json(200, { trustList: await (await trustOf(c)).signed(ring.active, ring.publicKeys) });
    }),
  );

  // ---- M10: the partner channel ------------------------------------------------------------------------------------------

  const agreementId = (req: ApiRequest): string => {
    const id = req.params['agreementId'] ?? '';
    if (!/^pag_[0-9a-f]{16}$/.test(id)) throw new NotFoundError(`partner agreement "${id}"`);
    return id;
  };
  /** The partner a publish token belongs to; 401 for any other token. */
  async function partnerOf(c: Catalogue, req: ApiRequest): Promise<{ readonly agreement: AgreementView; readonly tokenId: string }> {
    const who = await c.authorize(bearer(req), 'publish');
    const agreement = await (await partnersOf(c)).ofToken(who.tokenId);
    if (agreement === undefined || who.tokenId === undefined)
      throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this is not a partner’s token');
    return { agreement, tokenId: who.tokenId };
  }
  const hostKeys = async () => [...(await keyring()).publicKeys].map(([keyId, publicKeyPem]) => ({ keyId, publicKeyPem }));

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/partners/:agreementId`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const id = agreementId(req);
      const partners = await partnersOf(c);
      const code = header(req, 'x-xo-partner-code');
      const agreement =
        code !== undefined
          ? await partners.openByCode(id, code)
          : await (async () => {
              const p = await partnerOf(c, req);
              if (p.agreement.agreementId !== id) throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this is not your agreement');
              return p.agreement;
            })();
      return json(200, { agreement, hostKeys: await hostKeys() });
    }),
  );

  router.post(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/partners/:agreementId/accept`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const id = agreementId(req);
      const b = await body(req);
      const sig = b['signature'] as { keyid?: unknown; sig?: unknown } | undefined;
      if (
        typeof sig?.keyid !== 'string' ||
        typeof sig.sig !== 'string' ||
        typeof b['publicKeyPem'] !== 'string' ||
        typeof b['signedBy'] !== 'string'
      )
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'acceptance is { code, signature: { keyid, sig }, publicKeyPem, signedBy }');
      const done = await (
        await partnersOf(c)
      ).accept(
        id,
        typeof b['code'] === 'string' ? b['code'] : undefined,
        { keyid: sig.keyid, sig: sig.sig, publicKeyPem: b['publicKeyPem'], signedBy: b['signedBy'].trim() },
        async (label) => {
          const made = await c.createToken('publish', label.slice(0, 80), `partner:${id}`);
          return { tokenId: made.token.tokenId, secret: made.secret };
        },
      );
      await organizationAuditLog(dataConfig, c.orgId).append({
        event: 'registry.partner_accepted',
        result: 'succeeded',
        actor: { identityId: `partner:${id}`, kind: 'service' },
        target: { kind: 'partner_agreement', id, label: done.agreement.partner.name },
        detail: { signedBy: done.agreement.partnerKey?.signedBy ?? null, keyId: done.agreement.partnerKey?.keyId ?? null },
      });
      return json(200, { agreement: done.agreement, token: done.secret, note: 'the partner’s publish token is shown once' });
    }),
  );

  router.get(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/partner`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const { agreement } = await partnerOf(c, req);
      const sales = await salesOf(c);
      const offers = await sales.offers();
      const names = [
        ...new Set((await c.packages.listAll()).map((r) => r.manifest.name).filter((n) => n.startsWith(agreement.terms.namespace))),
      ].sort();
      const orders = (await sales.listOrders(1000)).filter((o) => names.includes(o.name));
      const recipients = new Set(names.flatMap((n) => (offers[n]?.royaltySplit ?? []).map((s) => s.recipient)));
      const live = await sales.settlement(provider?.name === 'test');
      return json(200, {
        agreement,
        xos: names.map((name) => ({ name, license: offerView(offers[name]) })),
        orders,
        balances: live.balances.filter((x) => recipients.has(x.recipient)),
        ledger: provider?.name === 'test' ? 'test' : 'live',
      });
    }),
  );

  router.put(
    `${REGISTRY_PUBLIC_PREFIX}/catalogues/:orgId/partner/licenses/:name`,
    guarded(async (req) => {
      const c = await catalogueOf(req.params['orgId']);
      const { agreement, tokenId } = await partnerOf(c, req);
      if (agreement.state !== 'in_force')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'your partner agreement with this catalogue has ended');
      const name = req.params['name'] ?? '';
      if (!name.startsWith(agreement.terms.namespace))
        throw new XoError(
          ErrorCode.RUNTIME_PERMISSION_DENIED,
          `as a partner you price XOs whose names start with "${agreement.terms.namespace}"`,
        );
      if (!NAME.test(name) || !(await c.packages.listAll()).some((r) => r.manifest.name === name))
        throw new NotFoundError(`package "${name}"`);
      const b = await body(req);
      const expected = b['expectedRevision'];
      if (expected !== undefined && !Number.isInteger(expected))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"expectedRevision" is the revision you read');
      const offer = await (
        await salesOf(c)
      ).setOffer(parseOffer(name, b), `partner:${agreement.agreementId}`, expected as number | undefined);
      await orgAudit(dataConfig, c.orgId, tokenId, 'service', undefined, {
        event: 'registry.license_terms_set',
        result: 'succeeded',
        target: { kind: 'xo', id: name, label: name },
        detail: { licenseType: offer.licenseType, price: offer.price ?? null, revision: offer.revision, partner: agreement.partner.name },
      });
      return json(200, { name, license: offerView(offer) });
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
      if (scope !== 'read' && scope !== 'publish' && scope !== 'runner')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"scope" is "read", "publish" or "runner"');
      const label = typeof b['label'] === 'string' ? b['label'].trim() : '';
      if (!LABEL.test(label))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"label" names who it is for, in at most 80 letters, digits and spaces');
      // X6: a runner token is made with the runner's signing key (its server shows it), so its reports are certified here
      let runnerKey: { keyId: string; publicKeyPem: string } | undefined;
      if (scope === 'runner') {
        const pem = typeof b['publicKeyPem'] === 'string' ? b['publicKeyPem'].trim() : '';
        const keyId = pem.length <= 2000 ? keyIdOfPem(pem) : undefined;
        if (keyId === undefined)
          throw new XoError(ErrorCode.INVALID_ARGUMENT, '"publicKeyPem" is the runner server’s signing key (a PEM public key)');
        runnerKey = { keyId, publicKeyPem: pem };
      }
      const made = await c.createToken(scope as TokenScope, label, me, runnerKey);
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

  // ---- X6: independent verification ---------------------------------------------------------------------------------------

  router.get(
    '/organizations/:orgId/registry/verification',
    guarded(async (req) => {
      const { c } = await admin(req, 'see its score checks', false);
      const v = c.verification();
      return json(200, {
        tolerancePoints: await c.tolerancePoints(),
        runners: (await c.tokens()).filter((t) => t.scope === 'runner' && t.revokedAt === undefined),
        challenges: (await v.challenges()).map(challengeView),
        challengers: await v.challengers(),
      });
    }),
  );

  router.put(
    '/organizations/:orgId/registry/verification',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'change how far a score may differ', true);
      const t = (await body(req))['tolerancePoints'];
      if (typeof t !== 'number' || !Number.isFinite(t) || t < 0.5 || t > 20 || Math.round(t * 10) !== t * 10)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"tolerancePoints" is 0.5 to 20 percentage points, in tenths');
      await c.setTolerance(t, me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.verification_set',
        result: 'succeeded',
        target: { kind: 'organization', id: c.orgId },
        detail: { tolerancePoints: t },
      });
      return json(200, { tolerancePoints: t });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/challenges/:challengeId/invalid',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'end a challenge', true);
      const reason = (await body(req))['reason'];
      if (typeof reason !== 'string' || reason.trim().length < 5 || reason.length > 500)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"reason" says what is wrong with the task set, in 5 to 500 characters');
      const ended = await c.verification().invalidate(challengeId(req), me, reason.trim());
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.challenge_invalidated',
        result: 'succeeded',
        target: { kind: 'registry_challenge', id: ended.challengeId, label: ended.name },
        detail: { reason: reason.trim() },
      });
      return json(200, { challenge: challengeView(ended) });
    }),
  );

  // ---- X20: mirrors and federation peers -----------------------------------------------------------------------------------

  router.get(
    '/organizations/:orgId/registry/mirrors',
    guarded(async (req) => {
      const { c } = await admin(req, 'see its mirrors', false);
      return json(200, await mirrorsOf(c.orgId).list());
    }),
  );

  router.post(
    '/organizations/:orgId/registry/mirrors',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'mirror another catalogue', true);
      const b = await body(req);
      const made = await mirrorsOf(c.orgId).add({ url: b['url'], token: b['token'] }, selfUrl(c.orgId), me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.mirror_added',
        result: 'succeeded',
        target: { kind: 'registry_mirror', id: made.mirrorId, label: made.name },
        detail: { url: made.url, withToken: made.withToken },
      });
      return json(201, { mirror: made });
    }),
  );

  router.delete(
    '/organizations/:orgId/registry/mirrors/:mirrorId',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'stop mirroring a catalogue', false);
      const id = req.params['mirrorId'] ?? '';
      if (!/^mir_[0-9a-f]{16}$/.test(id)) throw new NotFoundError(`mirror "${id}"`);
      const gone = await mirrorsOf(c.orgId).remove(id);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.mirror_removed',
        result: 'succeeded',
        target: { kind: 'registry_mirror', id, label: gone.name },
      });
      return json(200, { mirror: gone });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/mirrors/:mirrorId/sync',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'sync a mirror', false);
      const id = req.params['mirrorId'] ?? '';
      if (!/^mir_[0-9a-f]{16}$/.test(id)) throw new NotFoundError(`mirror "${id}"`);
      const report = await mirrorsOf(c.orgId).sync(id, c);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.mirror_synced',
        result: 'succeeded',
        target: { kind: 'registry_mirror', id },
        detail: {
          listed: report.listed,
          fetched: report.fetched.length,
          already: report.already,
          refused: report.refused.length,
          remaining: report.remaining,
        },
      });
      return json(200, { report });
    }),
  );

  router.put(
    '/organizations/:orgId/registry/peers',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'change the catalogues it federates with', true);
      const peers = await mirrorsOf(c.orgId).setPeers((await body(req))['peers']);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.peers_set',
        result: 'succeeded',
        target: { kind: 'organization', id: c.orgId },
        detail: { peers: peers.length },
      });
      return json(200, { peers });
    }),
  );

  // ---- L6: the signers this catalogue vouches for ----------------------------------------------------------------------------

  router.get(
    '/organizations/:orgId/registry/signers',
    guarded(async (req) => {
      const { c } = await admin(req, 'see the signers it vouches for', false);
      const now = new Date().toISOString();
      const list = await (await trustOf(c)).list();
      return json(200, {
        sequence: list.sequence,
        maxAgeHours: list.maxAgeHours,
        delayHours: rotationDelayHours(env),
        signers: list.signers.map((k) => ({ ...k, inForce: k.status === 'active' && k.notBefore <= now })),
      });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/signers',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'vouch for a signer', true);
      const b = await body(req);
      const signer = await (
        await trustOf(c)
      ).vouch({ signerDid: b['signerDid'], publicKeyPem: b['publicKeyPem'], comment: b['comment'] }, me, rotationDelayHours(env));
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.signer_vouched',
        result: 'succeeded',
        target: { kind: 'signing_key', id: signer.keyId, label: signer.signerDid },
        detail: { notBefore: signer.notBefore },
      });
      return json(201, { signer });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/signers/:keyId/revoke',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'revoke a signer’s key', true);
      const b = await body(req);
      const signer = await (await trustOf(c)).revoke(req.params['keyId'] ?? '', b['reason'], b['comment'], me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.signer_revoked',
        result: 'succeeded',
        target: { kind: 'signing_key', id: signer.keyId, label: signer.signerDid },
        detail: { reason: signer.revocation?.reason ?? null },
      });
      return json(200, { signer });
    }),
  );

  router.put(
    '/organizations/:orgId/registry/signers/settings',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'change how long its trust list may be relied on', true);
      const hours = (await body(req))['maxAgeHours'];
      const trust = await trustOf(c);
      await trust.setMaxAge(typeof hours === 'number' ? hours : Number.NaN);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.trust_list_settings_changed',
        result: 'succeeded',
        target: { kind: 'organization', id: c.orgId },
        detail: { maxAgeHours: hours as number },
      });
      const list = await trust.list();
      return json(200, { sequence: list.sequence, maxAgeHours: list.maxAgeHours });
    }),
  );

  // ---- M10: partner agreements ---------------------------------------------------------------------------------------------

  router.get(
    '/organizations/:orgId/registry/partners',
    guarded(async (req) => {
      const { c } = await admin(req, 'see its partners', false);
      const partners = await partnersOf(c);
      const names = (await c.packages.listAll()).map((r) => r.manifest.name);
      return json(200, {
        partners: (await partners.list()).map((a) => ({
          ...a,
          xos: [...new Set(names.filter((n) => n.startsWith(a.terms.namespace)))].sort(),
        })),
      });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/partners',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'offer a partner agreement', true);
      const { partner, terms } = parseTerms(await body(req));
      const made = await (await partnersOf(c)).offer({ partner, terms }, (await keyring()).active, me);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.partner_offered',
        result: 'succeeded',
        target: { kind: 'partner_agreement', id: made.agreement.agreementId, label: partner },
        detail: { commissionBps: terms.commissionBps, namespace: terms.namespace, endsAt: terms.endsAt },
      });
      return json(201, {
        agreement: made.agreement,
        code: made.code,
        note: 'give the partner the agreement id and this code (shown once); their XO server accepts it with its own key',
      });
    }),
  );

  router.post(
    '/organizations/:orgId/registry/partners/:agreementId/end',
    guarded(async (req) => {
      const { c, me, kind, role } = await admin(req, 'end a partner agreement', true);
      const reason = (await body(req))['reason'];
      if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 300)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"reason" says why, in 3 to 300 characters');
      const ended = await (await partnersOf(c)).end(agreementId(req), me, reason.trim());
      if (ended.tokenId !== undefined) await c.revokeToken(ended.tokenId, me).catch(() => undefined);
      await orgAudit(dataConfig, c.orgId, me, kind, role, {
        event: 'registry.partner_ended',
        result: 'succeeded',
        target: { kind: 'partner_agreement', id: ended.agreementId, label: ended.partner.name },
        detail: { reason: reason.trim() },
      });
      return json(200, { agreement: ended });
    }),
  );
}

/** What a reader sees of a score that stands. */
function scoreSummary(e: ScoreEntry) {
  return {
    entryId: e.entryId,
    model: `${e.hostModel.provider}/${e.hostModel.model}`,
    withXo: e.withXo,
    alone: e.alone,
    scored: e.scored,
    kind: e.kind,
    status: e.status,
    certified: e.certified,
    signedBy: e.signer.runner,
    reproduced: (e.reproducedBy ?? []).length,
  };
}

/** A recorded score in full: the signed report itself, so anyone can check it. */
function entryView(e: ScoreEntry) {
  return {
    ...scoreSummary(e),
    packageId: e.packageId,
    name: e.name,
    version: e.version,
    suite: { digest: e.suite.digest, origin: e.suite.origin, tasks: e.suite.tasks },
    signer: e.signer,
    ...(e.report !== undefined ? { report: e.report } : {}),
    ...(e.challengeId !== undefined ? { challengeId: e.challengeId } : {}),
    ...(e.revises !== undefined ? { revises: e.revises, evidence: e.evidence ?? [] } : {}),
    reproducedBy: e.reproducedBy ?? [],
    submittedAt: e.submittedAt,
    history: e.history,
  };
}

/** A challenge as anyone reading the catalogue sees it: never its task set, nor the challenger's token. */
function challengeView(ch: Challenge) {
  const { challenger, runner, disputedSuite, ...rest } = ch;
  return {
    ...rest,
    challenger: { name: challenger.name, anonymous: challenger.tokenId === null },
    // the claim's task ids (the tasks themselves are in the package's own suite): a re-run asks exactly these
    disputedSuite: { digest: disputedSuite.digest, taskIds: disputedSuite.taskIds },
    ...(runner !== undefined ? { runner: { label: runner.label, claimedAt: runner.claimedAt } } : {}),
  };
}

/** For the hosted-registry client and the tests: a package name as catalogues accept it. */
export const isPackageName = (s: string): boolean => NAME.test(s);
