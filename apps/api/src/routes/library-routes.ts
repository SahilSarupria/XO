import {
  authorAndReviewer,
  listSigningKeys,
  effectiveSigningKeys,
  registerSigningKey,
  revokeSigningKey,
  rotationDelayHours,
} from '../capabilities/signing-keys.js';
import { bundlePackage, installedVersions } from '../capabilities/packages.js';
import { carryOut, dependents, planInstall, type InstallPlan, type PlannedPackage } from '../capabilities/dependencies.js';
import { upgradeReports } from '../capabilities/upgrade.js';
import { listPolicies } from '../organisation/policies.js';
import { RegistryClient, FsPackageRepository, queryTerms, type RankedXo } from '@xo/registry';
import { searchLibrary } from '../library/capability-search.js';
import { PackageInstaller } from '@xo/package-sdk';
import type { PackageRecord } from '@xo/registry-core';
import type { XoManifest } from '@xo/types';
import { ErrorCode, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  hasPermission,
  requirePermission,
  workspaceArchivesStore,
  workspacePackagesStore,
  workspaceRegistryStore,
  workspaceStateStore,
  type WorkspaceDataConfig,
  workspacePackageValidator,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { recordAudit } from '../audit/record.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { loadArchive, readPublishers, retainedBundle, summarizeBenchmarks, type BenchmarkSummary } from '../library/package-meta.js';
import { suiteRunState, type SuiteRunSummary } from '../library/suite-runs.js';

/**
 * The Library: what this workspace's registry holds, joined with what is installed and what benchmark runs exist.
 *
 * Scope, stated plainly: there is NO cross-workspace or public marketplace catalog behind this API. Every item is a
 * package that was published into THIS workspace's registry. A listing of other organizations' XOs, star ratings,
 * prices and "verified by independent runner" badges have no data source here and are therefore not in the response —
 * `trust` reports only what the records actually say (signed or not, benchmark runs recorded, and that the runner is
 * not recorded).
 */

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

type Scope = 'all' | 'installed' | 'mine';

interface LibraryItem {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly creatorDid: string;
  readonly publishedAt: string;
  readonly summary: string | null;
  readonly capabilities: readonly { readonly id: string; readonly name: string }[];
  readonly installed: boolean;
  readonly madeByMe: boolean;
  readonly trust: {
    /** The manifest carries signature entries. NOT verified: see `signaturesVerified`. */
    readonly signed: boolean;
    readonly signerCount: number;
    /** Always false: this server resolves no signer keys, so it never verifies a signature. */
    readonly signaturesVerified: false;
    readonly benchmarked: boolean;
    readonly overallScore: number | null;
    readonly independentlyVerified: false;
  };
  /** X3: the newest finished run of its own test suite on this workspace's model (with it, and the model alone), if any. */
  readonly onYourModel: SuiteRunSummary | null;
}

function toItem(
  record: PackageRecord,
  installed: ReadonlySet<string>,
  publishers: Readonly<Record<string, string>>,
  me: { identityId: string; creatorDid?: string },
  bench: BenchmarkSummary,
  onYourModel: SuiteRunSummary | null,
): LibraryItem {
  const m = record.manifest;
  const caps = m.capabilities ?? [];
  return {
    id: record.id,
    name: m.name,
    version: m.version,
    creatorDid: m.creatorDid,
    publishedAt: record.publishedAt,
    summary: caps[0]?.description ?? null,
    capabilities: caps.map((c) => ({ id: c.id, name: c.name })),
    installed: installed.has(`${m.name}@${m.version}`),
    madeByMe: publishers[record.id] === me.identityId || (me.creatorDid !== undefined && m.creatorDid === me.creatorDid),
    trust: {
      signed: (m.signatures ?? []).length > 0,
      signerCount: (m.signatures ?? []).length,
      signaturesVerified: false,
      benchmarked: bench.runs > 0,
      overallScore: bench.overall,
      independentlyVerified: false,
    },
    onYourModel,
  };
}

/** X23: what an install brings with it, for a person to read. */
function planView(plan: InstallPlan, installedNow: readonly PlannedPackage[]) {
  const now = new Set(installedNow.map((d) => `${d.name}@${d.version}`));
  return {
    dependencies: plan.dependencies.map((d) => ({
      name: d.name,
      version: d.version,
      packageId: d.packageId,
      state: d.already
        ? ('already_installed' as const)
        : now.has(`${d.name}@${d.version}`)
          ? ('installed_now' as const)
          : ('to_install' as const),
    })),
    skippedOptional: plan.resolution.skippedOptional.map((s) => ({
      name: s.name,
      versionRange: s.versionRange,
      requestedBy: s.requestedBy,
      reason: s.reason,
    })),
    lock: { state: plan.lockState, dependencies: plan.lock.dependencies },
  };
}

export function registerLibraryRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const ctx = (workspace: WorkspaceRecord) => ({
    registry: new RegistryClient(workspaceRegistryStore(workspace, dataConfig), { validator: workspacePackageValidator(dataConfig) }),
    packages: new FsPackageRepository(workspaceRegistryStore(workspace, dataConfig)),
    installer: new PackageInstaller(workspacePackagesStore(workspace, dataConfig), { validator: workspacePackageValidator(dataConfig) }),
    archives: workspaceArchivesStore(workspace, dataConfig),
    state: workspaceStateStore(workspace, dataConfig),
  });

  async function listLibrary(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    const scope = (req.query.get('scope') ?? 'all') as Scope;
    if (scope !== 'all' && scope !== 'installed' && scope !== 'mine')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"scope" must be "all", "installed" or "mine"');
    const q = req.query.get('q');
    const c = ctx(workspace);

    // X19: a query searches by what the XOs can do, ranked by relevance × trust × fit with this workspace's model
    const searching = q !== null && q.trim().length > 0;
    let ranked: Map<string, RankedXo> | undefined;
    let host: { provider: string; model: string } | null = null;
    if (searching) {
      const settings = await new FsSettingsStore(workspaceStateStore(workspace, dataConfig), workspace.workspaceId).get();
      const choice = settings.model.primary ?? settings.model.fallback;
      host = choice === null ? null : { provider: choice.provider, model: choice.model };
      const found = await searchLibrary({
        query: q,
        packages: c.packages,
        archives: c.archives,
        keys: await effectiveSigningKeys(workspace, dataConfig),
        host,
        benchOf: async (id) => summarizeBenchmarks(await c.registry.listBenchmarksForPackage(id)),
        onYourModelOf: async (id) => (await suiteRunState(c.state, id)).latest,
      });
      ranked = new Map(found.ranked.map((r) => [r.id, r]));
    }
    const records = (await c.packages.listAll()).filter((r) => ranked === undefined || ranked.has(r.id));
    const installedList = await c.installer.listInstalled();
    const installed = new Set(installedList.map((i) => `${i.name}@${i.version}`));
    const publishers = await readPublishers(c.state);
    const me = {
      identityId: callerIdentityId(req),
      ...(req.identity?.creatorDid !== undefined ? { creatorDid: req.identity.creatorDid } : {}),
    };

    const items: LibraryItem[] = [];
    for (const record of records) {
      const bench = summarizeBenchmarks(await c.registry.listBenchmarksForPackage(record.id));
      items.push(toItem(record, installed, publishers, me, bench, (await suiteRunState(c.state, record.id)).latest));
    }
    const filtered = items.filter((i) => (scope === 'installed' ? i.installed : scope === 'mine' ? i.madeByMe : true));
    if (ranked === undefined) filtered.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0));
    else {
      const order = [...ranked.keys()];
      filtered.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    return json(200, {
      items: filtered.map((i) => {
        const r = ranked?.get(i.id);
        return r === undefined
          ? i
          : { ...i, search: { score: r.score, relevance: r.relevance, trust: r.trust, fit: r.fit, matched: r.matched, byName: r.byName } };
      }),
      counts: { all: items.length, installed: items.filter((i) => i.installed).length, mine: items.filter((i) => i.madeByMe).length },
      catalog: 'workspace',
      ...(searching ? { search: { terms: queryTerms(q), host } } : {}),
    });
  }

  async function getPackage(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    const id = req.params['packageId'];
    if (id === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'missing package id');
    const c = ctx(workspace);
    const found = await c.registry.get(id);
    if (!found.ok) throw found.error;
    const runs = await c.registry.listBenchmarksForPackage(id);
    const bench = summarizeBenchmarks(runs);
    const installed = new Set((await c.installer.listInstalled()).map((i) => `${i.name}@${i.version}`));
    const me = {
      identityId: callerIdentityId(req),
      ...(req.identity?.creatorDid !== undefined ? { creatorDid: req.identity.creatorDid } : {}),
    };
    const suite = await suiteRunState(c.state, id);
    const item = toItem(found.value, installed, await readPublishers(c.state), me, bench, suite.latest);
    const manifest = found.value.manifest;
    return json(200, {
      ...item,
      suiteRunning: suite.running,
      formatVersion: manifest.formatVersion,
      components: Object.entries(manifest.components).map(([kind, entry]) => ({ kind, path: entry.path, required: entry.required })),
      signatures: (manifest.signatures ?? []).map((sig) => ({ signerDid: sig.signerDid, role: sig.role })),
      benchmarks: bench,
      runs: runs.map((r) => ({ id: r.id, category: r.category, score: r.score, runAt: r.runAt, challengeable: r.challengeable })),
      installable: (await loadArchive(c.archives, id)) !== undefined,
    });
  }

  async function listInstalled(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    const installed = await ctx(workspace).installer.listInstalled();
    return json(200, { installs: installed });
  }

  async function install(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, 'author', dataConfig, { action: 'install package' });
    const bodyResult = await req.json<{ packageId?: unknown; force?: unknown; relock?: unknown }>();
    if (!bodyResult.ok) throw bodyResult.error;
    const { packageId, force } = bodyResult.value ?? {};
    if (typeof packageId !== 'string' || packageId.length === 0)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"packageId" (string) is required');
    if (force !== undefined && typeof force !== 'boolean')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"force", if present, must be a boolean');

    const c = ctx(workspace);
    const record = await c.registry.get(packageId);
    if (!record.ok) throw record.error;

    // X23: the XO and every XO it needs, resolved (or taken from its lock file), each held to this workspace's trust settings
    const relock = bodyResult.value?.relock;
    if (relock !== undefined && typeof relock !== 'boolean')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"relock", if present, must be a boolean');
    const plan = await planInstall(dependencyContext(workspace), record.value, { relock: relock === true });
    const refusals = await trustRefusals(workspace, [
      record.value.manifest,
      ...plan.dependencies.filter((d) => !d.already).map((d) => d.manifest),
    ]);
    if (refusals.length > 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, refusals.join('; '));
    const bundle = await candidateBundle(c, packageId);
    const done = await carryOut(dependencyContext(workspace), plan, bundle, force === true ? { force: true } : {});
    const installed = done.root;
    if (!installed.ok) throw installed.error;
    for (const dep of done.installedNow)
      await recordAudit(req, workspace, dataConfig, {
        event: 'xo.installed',
        result: 'succeeded',
        target: { kind: 'xo', id: dep.packageId, label: `${dep.name}@${dep.version}` },
        detail: { neededBy: `${record.value.manifest.name}@${record.value.manifest.version}` },
      });
    await recordAudit(req, workspace, dataConfig, {
      event: 'xo.installed',
      result: 'succeeded',
      target: { kind: 'xo', id: packageId, label: `${record.value.manifest.name}@${record.value.manifest.version}` },
      ...(plan.dependencies.length > 0 || plan.lockState !== 'written'
        ? { detail: { dependencies: plan.dependencies.length, installedNow: done.installedNow.length, lock: plan.lockState } }
        : {}),
    });
    return json(201, { ...installed.value, ...planView(plan, done.installedNow) });
  }

  /** X23: the context dependency resolution and installs work in. */
  const dependencyContext = (workspace: WorkspaceRecord) => {
    const c = ctx(workspace);
    return { packages: c.packages, archives: c.archives, installer: c.installer, store: workspacePackagesStore(workspace, dataConfig) };
  };

  /** Why this workspace's trust settings refuse any of these packages (empty when it accepts them all). */
  async function trustRefusals(workspace: WorkspaceRecord, manifests: readonly XoManifest[]): Promise<string[]> {
    const settings = await new FsSettingsStore(workspaceStateStore(workspace, dataConfig), workspace.workspaceId).get();
    const keys = settings.trust.requireAuthorAndReviewer === true ? await effectiveSigningKeys(workspace, dataConfig) : [];
    const out: string[] = [];
    for (const m of manifests) {
      const label = `${m.name}@${m.version}`;
      if (settings.trust.requireSignedPackages && (m.signatures ?? []).length === 0)
        out.push(`this workspace requires signed packages (Settings → Trust and signing); ${label} carries no signature entries`);
      // X12: an author's and a different reviewer's signatures, by keys this workspace holds and in force now
      if (settings.trust.requireAuthorAndReviewer === true) {
        const verdict = authorAndReviewer(m, keys);
        if (!verdict.acceptable)
          out.push(
            `this workspace installs an XO only with its author’s and a reviewer’s signatures: ${label}: ${verdict.reasons.join('; ')}`,
          );
      }
    }
    return out;
  }

  /** The retained archive of a registry package, unpacked and matched against the registry's id for it. */
  const candidateBundle = (c: ReturnType<typeof ctx>, packageId: string) => retainedBundle(c.archives, packageId);

  // X10: before installing a new version, what it changes for every workflow that decides with an earlier one
  async function preview(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, 'read', dataConfig, { action: 'see what an upgrade changes' });
    const b = await req.json<{ packageId?: unknown; relock?: unknown }>();
    if (!b.ok) throw b.error;
    const packageId = b.value?.packageId;
    if (typeof packageId !== 'string' || packageId.length === 0)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"packageId" (string) is required');
    const c = ctx(workspace);
    const record = await c.registry.get(packageId);
    if (!record.ok) throw record.error;
    const candidate = bundlePackage(await candidateBundle(c, packageId));
    const { name, version } = record.value.manifest;
    // X23: what installing it brings with it, or why it cannot be installed as things are
    let dependencies: ReturnType<typeof planView> | { readonly dependencyProblem: string };
    try {
      const relock = b.value?.relock === true;
      const plan = await planInstall(dependencyContext(workspace), record.value, { relock });
      const refusals = await trustRefusals(
        workspace,
        plan.dependencies.filter((d) => !d.already).map((d) => d.manifest),
      );
      dependencies = refusals.length > 0 ? { dependencyProblem: refusals.join('; ') } : planView(plan, []);
    } catch (e) {
      if (!(e instanceof XoError)) throw e;
      dependencies = { dependencyProblem: e.message };
    }
    const installedVersionsOf = (await installedVersions({ workspace, dataConfig })).get(name) ?? [];
    const onYourModel = (await suiteRunState(c.state, packageId)).latest;
    if (candidate === undefined)
      return json(200, { package: { name, version }, installed: installedVersionsOf, workflows: [], onYourModel, ...dependencies });
    const { constructedWorkflowsStore } = await import('./constructed-workflow-routes.js');
    const workflows = await upgradeReports(
      { workspace, dataConfig, env: process.env, by: callerIdentityId(req) },
      candidate,
      await constructedWorkflowsStore(workspace, dataConfig).list(),
      await listPolicies(workspace, dataConfig),
    );
    return json(200, {
      package: { name, version },
      installed: installedVersionsOf,
      workflows,
      onYourModel,
      ...dependencies,
      note:
        workflows.length === 0
          ? 'no workflow decides with an earlier version'
          : 'installing it changes nothing for these workflows: each keeps its version until a person upgrades it',
    });
  }

  async function uninstall(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, 'author', dataConfig, { action: 'uninstall package' });
    const name = req.params['name'];
    const version = req.params['version'];
    if (name === undefined || version === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'missing name/version');
    // X23: an XO another installed XO needs stays, unless the person says to remove it anyway
    const needing = await dependents(ctx(workspace).installer, name);
    if (needing.length > 0 && req.query.get('force') !== 'true')
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `${name} ${version} is needed by ${needing.length === 1 ? needing[0] : `${needing.slice(0, -1).join(', ')} and ${needing.at(-1)}`}: uninstall ${needing.length === 1 ? 'it' : 'those'} first`,
      );
    const result = await ctx(workspace).installer.uninstall(name, version);
    if (!result.ok) throw result.error;
    await recordAudit(req, workspace, dataConfig, {
      event: 'xo.uninstalled',
      result: 'succeeded',
      target: { kind: 'xo', id: `${name}@${version}`, label: `${name}@${version}` },
    });
    return json(200, { uninstalled: `${name}@${version}` });
  }

  // X12: the keys of the people who author and review XOs here
  router.get(
    '/workspaces/:workspaceId/signing-keys',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig);
      const now = new Date().toISOString();
      return json(200, {
        delayHours: rotationDelayHours(process.env),
        keys: (await listSigningKeys(workspace, dataConfig)).map((k) => ({
          ...k,
          inForce: k.status === 'active' && k.notBefore <= now,
        })),
      });
    }),
  );
  router.post(
    '/workspaces/:workspaceId/signing-keys',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      // an author signs what they write, a reviewer what they review (X1): either registers their own key
      if (!(await hasPermission(req, workspace, 'author')))
        await requirePermission(req, workspace, 'review', dataConfig, { action: 'register a signing key' });
      const b = await req.json<{ publicKeyPem?: unknown; signerDid?: unknown; comment?: unknown }>();
      if (!b.ok) throw b.error;
      const v = b.value ?? {};
      const me = callerIdentityId(req);
      const own = req.identity?.creatorDid ?? `did:xo:${me}`;
      const signerDid = typeof v.signerDid === 'string' ? v.signerDid : own;
      // a key for another signer (an outside author or reviewer) is a manager's to register
      if (signerDid !== own) await requirePermission(req, workspace, 'manage', dataConfig, { action: 'register a key for another signer' });
      const key = await registerSigningKey(
        workspace,
        dataConfig,
        { signerDid, publicKeyPem: v.publicKeyPem, ...(typeof v.comment === 'string' ? { comment: v.comment } : {}) },
        me,
        rotationDelayHours(process.env),
      );
      await recordAudit(req, workspace, dataConfig, {
        event: 'signing_key.registered',
        result: 'succeeded',
        target: { kind: 'signing-key', id: key.keyId },
        detail: { signer: key.signerDid, inForceFrom: key.notBefore },
      });
      return json(201, { key });
    }),
  );
  router.delete(
    '/workspaces/:workspaceId/signing-keys/:keyId',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'manage', dataConfig, { action: 'revoke a signing key' });
      const key = await revokeSigningKey(workspace, dataConfig, req.params['keyId'] ?? '', callerIdentityId(req));
      if (key === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such key');
      await recordAudit(req, workspace, dataConfig, {
        event: 'signing_key.revoked',
        result: 'succeeded',
        target: { kind: 'signing-key', id: key.keyId },
        detail: { signer: key.signerDid },
      });
      return json(200, { key });
    }),
  );
  router.get(
    '/workspaces/:workspaceId/library/packages/:packageId/signing',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig);
      const record = await ctx(workspace).registry.get(req.params['packageId'] ?? '');
      if (!record.ok) throw record.error;
      // L6 (§7.2): which keys verified it, and whose trust list each came from; for an installed XO, as of its install
      const installed = (
        await ctx(workspace)
          .installer.listAllInstalledRecords()
          .catch(() => [])
      ).find((r) => r.name === record.value.manifest.name && r.version === record.value.manifest.version);
      return json(
        200,
        authorAndReviewer(
          record.value.manifest,
          await effectiveSigningKeys(workspace, dataConfig),
          new Date(),
          installed !== undefined ? new Date(installed.installedAt) : undefined,
        ),
      );
    }),
  );

  router.get('/workspaces/:workspaceId/library', guarded(listLibrary));
  router.get('/workspaces/:workspaceId/library/packages/:packageId', guarded(getPackage));
  router.get('/workspaces/:workspaceId/library/installs', guarded(listInstalled));
  router.post('/workspaces/:workspaceId/library/installs', guarded(install));
  router.post('/workspaces/:workspaceId/library/installs/preview', guarded(preview));
  // RT8: past runs' decisions made again with what is known now (today's rules, and a version of an XO), every change listed
  router.post(
    '/workspaces/:workspaceId/what-if',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig, { action: 'replay past decisions' });
      const b = await req.json<{ packageId?: unknown; days?: unknown }>();
      if (!b.ok) throw b.error;
      const packageId = b.value?.packageId;
      if (packageId !== undefined && (typeof packageId !== 'string' || packageId.length === 0))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"packageId" is the id of a package in the Library');
      const days = b.value?.days ?? 30;
      if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 365)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"days" is a whole number of days, from 1 to 365');
      const c = ctx(workspace);
      let candidate: ReturnType<typeof bundlePackage> | undefined;
      if (packageId !== undefined) {
        const record = await c.registry.get(packageId);
        if (!record.ok) throw record.error;
        candidate = bundlePackage(await candidateBundle(c, packageId));
        if (candidate === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'that package decides nothing XO can replay');
      }
      const { constructedWorkflowsStore } = await import('./constructed-workflow-routes.js');
      const { whatIf } = await import('../capabilities/what-if.js');
      const report = await whatIf(
        { workspace, dataConfig, env: process.env, by: callerIdentityId(req) },
        await constructedWorkflowsStore(workspace, dataConfig).list(),
        await listPolicies(workspace, dataConfig),
        { days, ...(candidate !== undefined ? { candidate } : {}) },
      );
      await recordAudit(req, workspace, dataConfig, {
        event: 'xo.replayed',
        result: 'succeeded',
        target: { kind: 'xo', id: candidate !== undefined ? `${candidate.name}@${candidate.version}` : 'current' },
        detail: { days, runs: report.totals.runs, decisions: report.totals.decisions, changed: report.totals.changed },
      });
      return json(200, report);
    }),
  );
  router.delete('/workspaces/:workspaceId/library/installs/:name/:version', guarded(uninstall));
}
