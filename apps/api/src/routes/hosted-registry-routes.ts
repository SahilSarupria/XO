/**
 * X4 — a workspace's connections to hosted XO registries (`library/hosted-registries.ts`). Connecting one and publishing to one
 * send something outside the workspace, so they need the manage role and a recent sign-in; bringing an XO in needs the author role
 * (it is then installed as any XO in the workspace's registry is); reading needs read.
 *
 * X6: publishing a score sends it outside the workspace (manage, recent sign-in); challenging one and re-running a challenge as a
 * verified runner spend model calls, as running a suite does (author); reading needs read.
 *
 * M10: accepting a partner agreement signs for the firm and connects the catalogue (manage, recent sign-in); pricing a partner XO
 * changes what buyers pay (manage, recent sign-in); the partner's view of its sales needs read.
 *
 * L6: relying on a catalogue's trust list changes whose signatures this workspace accepts, so adding or removing one needs the
 * manage role and a recent sign-in; reading one again (which the scheduler also does) needs author; listing them needs read.
 *
 * X5: ordering a license spends money, so it needs the manage role and a recent sign-in; checking where an order stands needs
 * author (it only asks); the licenses are listed with read.
 */
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { PackageInstaller } from '@xo/package-sdk';
import { ErrorCode, XoError } from '@xo/errors';
import { actorFor, recordAudit } from '../audit/record.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { acceptAgreement, listAgreements, partnerOverview, setPartnerLicense } from '../library/partner-client.js';
import { addAnchor, listAnchors, refreshAnchor, removeAnchor } from '../capabilities/trust-anchors.js';
import {
  challengeScore,
  listVerifications,
  publishScore,
  remoteChallenges,
  remoteScores,
  signingKey,
  verifyChallenge,
} from '../library/score-verification.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  addRegistry,
  checkLicense,
  fetchInto,
  listLicenses,
  orderLicense,
  registryConformance,
  listRegistries,
  publishTo,
  remotePackages,
  removeRegistry,
  updatesFrom,
  type Ctx,
} from '../library/hosted-registries.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspacePackageValidator,
  workspacePackagesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { isPackageName } from './registry-hosting-routes.js';

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

const REGISTRY_ID = /^hr_[0-9a-f]{16}$/;

export function registerHostedRegistryRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly providerFactory?: ProviderFactory; readonly residency?: ResidencyPolicy } = {},
): void {
  const ctx = (workspace: WorkspaceRecord): Ctx => ({ workspace, dataConfig, env });
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const PACKAGE_ID = /^sha256:[0-9a-f]{64}$/;
  const CHALLENGE_ID = /^chl_[0-9a-f]{16}$/;
  const registryId = (req: ApiRequest): string => {
    const id = req.params['registryId'] ?? '';
    if (!REGISTRY_ID.test(id)) throw new XoError(ErrorCode.NOT_FOUND, `registry "${id}" not found`);
    return id;
  };
  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const b = await req.json();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return b.value as Record<string, unknown>;
  }

  router.get(
    '/workspaces/:workspaceId/hosted-registries',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { registries: await listRegistries(ctx(w)) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'connect another XO registry' });
      await requireRecentAuthentication(req, w, dataConfig, 'connect another XO registry');
      const b = await body(req);
      const made = await addRegistry(ctx(w), { url: b['url'], token: b['token'] }, callerIdentityId(req));
      await recordAudit(req, w, dataConfig, {
        event: 'hosted_registry.added',
        result: 'succeeded',
        target: { kind: 'hosted_registry', id: made.registryId, label: made.name },
        detail: { url: made.url, withToken: made.withToken },
      });
      return json(201, { registry: made });
    }),
  );

  router.delete(
    '/workspaces/:workspaceId/hosted-registries/:registryId',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'disconnect an XO registry' });
      const gone = await removeRegistry(ctx(w), registryId(req));
      await recordAudit(req, w, dataConfig, {
        event: 'hosted_registry.removed',
        result: 'succeeded',
        target: { kind: 'hosted_registry', id: gone.registryId, label: gone.name },
      });
      return json(200, { registry: gone });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/:registryId/packages',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const q = req.query.get('q') ?? undefined;
      if (q !== undefined && q.length > 200) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"q" is at most 200 characters');
      return json(200, await remotePackages(ctx(w), registryId(req), q));
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/fetch',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'bring an XO in from another registry' });
      const id = registryId(req);
      const b = await body(req);
      const name = typeof b['name'] === 'string' ? b['name'] : '';
      const version = typeof b['version'] === 'string' ? b['version'] : '';
      if (!isPackageName(name) || !/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(version))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" and "version" name a package in the catalogue');
      const got = await fetchInto(ctx(w), id, { name, version });
      for (const p of [...got.dependencies, got.root].filter((x) => x.state === 'fetched'))
        await recordAudit(req, w, dataConfig, {
          event: 'xo.fetched',
          result: 'succeeded',
          target: { kind: 'xo', id: p.packageId, label: `${p.name}@${p.version}` },
          detail: { registryId: id, ...(p !== got.root ? { neededBy: `${got.root.name}@${got.root.version}` } : {}) },
        });
      return json(201, got);
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/publish',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'publish an XO to another registry' });
      await requireRecentAuthentication(req, w, dataConfig, 'publish an XO to another registry');
      const id = registryId(req);
      const packageId = (await body(req))['packageId'];
      if (typeof packageId !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(packageId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"packageId" is the id of an XO in this workspace’s registry');
      const done = await publishTo(ctx(w), id, packageId);
      await recordAudit(req, w, dataConfig, {
        event: 'xo.published_to_registry',
        result: 'succeeded',
        target: { kind: 'xo', id: packageId, label: `${done.name}@${done.version}` },
        detail: { registryId: id, alreadyPublished: done.alreadyPublished },
      });
      return json(done.alreadyPublished ? 200 : 201, done);
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/licenses',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { licenses: await listLicenses(ctx(w)) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/licenses',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'order a license for an XO' });
      await requireRecentAuthentication(req, w, dataConfig, 'order a license for an XO');
      const id = registryId(req);
      const b = await body(req);
      const name = typeof b['name'] === 'string' ? b['name'] : '';
      if (!isPackageName(name)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" names an XO in the catalogue');
      const seats = b['seats'];
      if (seats !== undefined && (!Number.isInteger(seats) || (seats as number) < 1))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"seats" is how many workspaces will use it, at least 1');
      const licensee = typeof b['licensee'] === 'string' && b['licensee'].trim() !== '' ? b['licensee'].trim() : (w.name ?? w.workspaceId);
      const made = await orderLicense(
        ctx(w),
        id,
        { name, licensee, ...(seats !== undefined ? { seats: seats as number } : {}) },
        callerIdentityId(req),
      );
      await recordAudit(req, w, dataConfig, {
        event: 'hosted_registry.license_ordered',
        result: 'succeeded',
        target: { kind: 'license_order', id: made.orderId, label: name },
        detail: { registryId: id, seats: made.seats, amount: made.amount, currency: made.currency, status: made.status },
      });
      if (made.status === 'paid')
        await recordAudit(req, w, dataConfig, {
          event: 'hosted_registry.license_received',
          result: 'succeeded',
          target: { kind: 'license_order', id: made.orderId, label: name },
          detail: { licenseId: made.licenseId ?? null, test: made.test === true },
        });
      return json(201, { license: made });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/licenses/:orderId/check',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'check a license order' });
      const orderId = req.params['orderId'] ?? '';
      if (!/^ord_[0-9a-f]{16}$/.test(orderId)) throw new XoError(ErrorCode.NOT_FOUND, `license order "${orderId}" not found`);
      const r = await checkLicense(ctx(w), orderId);
      if (r.changed && r.license.status === 'paid')
        await recordAudit(req, w, dataConfig, {
          event: 'hosted_registry.license_received',
          result: 'succeeded',
          target: { kind: 'license_order', id: orderId, label: r.license.name },
          detail: { licenseId: r.license.licenseId ?? null, test: r.license.test === true },
        });
      return json(200, r);
    }),
  );

  // ---- X6: scores, challenges and independent re-runs ---------------------------------------------------------------------

  router.get(
    '/workspaces/:workspaceId/hosted-registries/signing-key',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, await signingKey(ctx(w)));
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/verifications',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { verifications: await listVerifications(ctx(w)) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/scores',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'publish an XO’s score to another registry' });
      await requireRecentAuthentication(req, w, dataConfig, 'publish an XO’s score to another registry');
      const id = registryId(req);
      const b = await body(req);
      const packageId = b['packageId'];
      const runId = b['runId'];
      if (typeof packageId !== 'string' || !PACKAGE_ID.test(packageId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"packageId" is the id of an XO in this workspace’s registry');
      if (runId !== undefined && (typeof runId !== 'string' || !/^sr_[0-9a-f]{24}$/.test(runId)))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"runId" names one of this XO’s suite runs');
      const score = await publishScore(ctx(w), id, packageId, runId as string | undefined);
      await recordAudit(req, w, dataConfig, {
        event: 'xo.score_published_to_registry',
        result: 'succeeded',
        target: { kind: 'xo', id: packageId, label: String(score['name'] ?? packageId) },
        detail: {
          registryId: id,
          withXo: (score['withXo'] as number | undefined) ?? null,
          model: (score['model'] as string | undefined) ?? null,
        },
      });
      return json(201, { score });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/:registryId/packages/:packageId/scores',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const packageId = req.params['packageId'] ?? '';
      if (!PACKAGE_ID.test(packageId)) throw new XoError(ErrorCode.NOT_FOUND, `package "${packageId}" not found`);
      return json(200, await remoteScores(ctx(w), registryId(req), packageId));
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/:registryId/challenges',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const state = req.query.get('state') ?? undefined;
      if (state !== undefined && !['open', 'running', 'upheld', 'rejected', 'invalid'].includes(state))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"state" is open, running, upheld, rejected or invalid');
      return json(200, { challenges: await remoteChallenges(ctx(w), registryId(req), state) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/challenges',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'challenge an XO’s published score' });
      const id = registryId(req);
      const b = await body(req);
      const packageId = b['packageId'];
      const entryId = b['entryId'];
      if (
        typeof packageId !== 'string' ||
        !PACKAGE_ID.test(packageId) ||
        typeof entryId !== 'string' ||
        !/^sce_[0-9a-f]{16}$/.test(entryId)
      )
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"packageId" and "entryId" name the score being challenged');
      const challenger =
        typeof b['challenger'] === 'string' && b['challenger'].trim() !== '' ? b['challenger'].trim() : (w.name ?? w.workspaceId);
      const made = await challengeScore(ctx(w), id, {
        packageId,
        entryId,
        taskSet: b['taskSet'],
        methodology: typeof b['methodology'] === 'string' ? b['methodology'] : '',
        challenger,
      });
      await recordAudit(req, w, dataConfig, {
        event: 'xo.score_challenged',
        result: 'succeeded',
        target: { kind: 'xo', id: packageId, label: String(made['name'] ?? packageId) },
        detail: { registryId: id, challengeId: (made['challengeId'] as string | undefined) ?? null, entryId },
      });
      return json(201, { challenge: made });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/challenges/:challengeId/verify',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 're-run a challenged score as a verified runner' });
      const id = registryId(req);
      const challengeId = req.params['challengeId'] ?? '';
      if (!CHALLENGE_ID.test(challengeId)) throw new XoError(ErrorCode.NOT_FOUND, `challenge "${challengeId}" not found`);
      const job = await verifyChallenge(ctx(w), { workspace: w, dataConfig, env, providerFor }, id, challengeId, actorFor(req, w));
      await recordAudit(req, w, dataConfig, {
        event: 'xo.challenge_rerun_started',
        result: 'succeeded',
        target: { kind: 'xo', id: job.packageId, label: `${job.name}@${job.version}` },
        detail: { registryId: id, challengeId, model: job.model },
      });
      return json(202, { verification: job });
    }),
  );

  // X20: is the catalogue a conformant registry? (XO_PROTOCOL §8, checked from here, as any client sees it)
  router.post(
    '/workspaces/:workspaceId/hosted-registries/:registryId/conformance',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'check another registry’s conformance' });
      return json(200, { report: await registryConformance(ctx(w), registryId(req)) });
    }),
  );

  // ---- L6: catalogues' trust lists this workspace relies on ---------------------------------------------------------------

  const anchorId = (req: ApiRequest): string => {
    const id = req.params['anchorId'] ?? '';
    if (!/^ta_[0-9a-f]{16}$/.test(id)) throw new XoError(ErrorCode.NOT_FOUND, `no trust anchor "${id}"`);
    return id;
  };

  router.get(
    '/workspaces/:workspaceId/trust-anchors',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { anchors: await listAnchors(w, dataConfig) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/trust-anchors',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'rely on a catalogue’s trust list' });
      await requireRecentAuthentication(req, w, dataConfig, 'rely on a catalogue’s trust list');
      const b = await req.json<{ registryId?: unknown }>();
      if (!b.ok) throw b.error;
      const id = b.value?.registryId;
      if (typeof id !== 'string' || !REGISTRY_ID.test(id))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"registryId" is a connected registry (hr_…)');
      const anchor = await addAnchor(ctx(w), id, callerIdentityId(req));
      await recordAudit(req, w, dataConfig, {
        event: 'trust_anchor.added',
        result: 'succeeded',
        target: { kind: 'trust-anchor', id: anchor.anchorId, label: anchor.catalogue.name },
        detail: { sequence: anchor.sequence, signers: anchor.signers.length, pinnedKeys: anchor.pinnedKeyIds.join(', ') },
      });
      return json(201, { anchor });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/trust-anchors/:anchorId/refresh',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'read a trust list again' });
      const id = anchorId(req);
      try {
        const r = await refreshAnchor(ctx(w), id);
        await recordAudit(req, w, dataConfig, {
          event: 'trust_anchor.refreshed',
          result: 'succeeded',
          target: { kind: 'trust-anchor', id, label: r.anchor.catalogue.name },
          detail: {
            sequence: r.anchor.sequence,
            added: r.added,
            revoked: r.revoked
              .map((k) => `${k.signerDid} (${k.reason})`)
              .join(', ')
              .slice(0, 300),
          },
        });
        return json(200, r);
      } catch (cause) {
        await recordAudit(req, w, dataConfig, {
          event: 'trust_anchor.refresh_failed',
          result: 'failed',
          target: { kind: 'trust-anchor', id },
          detail: { error: (cause instanceof Error ? cause.message : String(cause)).slice(0, 200) },
        }).catch(() => undefined);
        throw cause;
      }
    }),
  );

  router.delete(
    '/workspaces/:workspaceId/trust-anchors/:anchorId',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'stop relying on a catalogue’s trust list' });
      await requireRecentAuthentication(req, w, dataConfig, 'stop relying on a catalogue’s trust list');
      const anchor = await removeAnchor(w, dataConfig, anchorId(req));
      await recordAudit(req, w, dataConfig, {
        event: 'trust_anchor.removed',
        result: 'succeeded',
        target: { kind: 'trust-anchor', id: anchor.anchorId, label: anchor.catalogue.name },
      });
      return json(200, { anchor });
    }),
  );

  // ---- M10: as a partner of a catalogue -----------------------------------------------------------------------------------

  router.get(
    '/workspaces/:workspaceId/hosted-registries/partner-agreements',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { agreements: await listAgreements(ctx(w)) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/hosted-registries/partner-agreements',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'sign a partner agreement' });
      await requireRecentAuthentication(req, w, dataConfig, 'sign a partner agreement');
      const b = await body(req);
      const signedBy = typeof b['signedBy'] === 'string' && b['signedBy'].trim() !== '' ? b['signedBy'].trim() : (w.name ?? w.workspaceId);
      const done = await acceptAgreement(
        ctx(w),
        { url: b['url'], agreementId: b['agreementId'], code: b['code'], signedBy },
        callerIdentityId(req),
      );
      await recordAudit(req, w, dataConfig, {
        event: 'hosted_registry.partner_agreement_accepted',
        result: 'succeeded',
        target: { kind: 'partner_agreement', id: done.agreement.agreementId, label: done.agreement.catalogue.name },
        detail: {
          registryId: done.registry.registryId,
          commissionBps: done.agreement.terms.commissionBps,
          namespace: done.agreement.terms.namespace,
        },
      });
      return json(201, done);
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/:registryId/partner',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, await partnerOverview(ctx(w), registryId(req)));
    }),
  );

  router.put(
    '/workspaces/:workspaceId/hosted-registries/:registryId/partner/licenses/:name',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'price an XO you resell' });
      await requireRecentAuthentication(req, w, dataConfig, 'price an XO you resell');
      const name = req.params['name'] ?? '';
      if (!isPackageName(name)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'name an XO in your namespace');
      const id = registryId(req);
      const out = await setPartnerLicense(ctx(w), id, name, await body(req));
      await recordAudit(req, w, dataConfig, {
        event: 'xo.partner_license_set',
        result: 'succeeded',
        target: { kind: 'xo', id: name, label: name },
        detail: { registryId: id },
      });
      return json(200, out);
    }),
  );

  router.get(
    '/workspaces/:workspaceId/hosted-registries/:registryId/updates',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const installer = new PackageInstaller(workspacePackagesStore(w, dataConfig), { validator: workspacePackageValidator(dataConfig) });
      const installed = (await installer.listInstalled()).map((i) => ({ name: i.name, version: i.version }));
      return json(200, { updates: await updatesFrom(ctx(w), registryId(req), installed) });
    }),
  );
}
