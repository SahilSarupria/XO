/**
 * X4 — a workspace's connections to hosted XO registries (`library/hosted-registries.ts`). Connecting one and publishing to one
 * send something outside the workspace, so they need the manage role and a recent sign-in; bringing an XO in needs the author role
 * (it is then installed as any XO in the workspace's registry is); reading needs read.
 *
 * X5: ordering a license spends money, so it needs the manage role and a recent sign-in; checking where an order stands needs
 * author (it only asks); the licenses are listed with read.
 */
import { PackageInstaller } from '@xo/package-sdk';
import { ErrorCode, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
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
): void {
  const ctx = (workspace: WorkspaceRecord): Ctx => ({ workspace, dataConfig, env });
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
