/**
 * X14 — the starter XOs a workspace can add from the Library: list them (with their review status, sources, what a reviewer checks
 * and whether this workspace already has each one), and put one into this workspace's registry. Putting it there goes through the
 * same checks as an uploaded package (the instance's trust policy and the workspace's signing settings); installing it is the
 * ordinary install (`POST /workspaces/:id/library/installs`), so an author-and-reviewer policy (X12) applies to starters too.
 */
import { RegistryClient } from '@xo/registry';
import { ErrorCode, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceArchivesStore,
  workspacePackageValidator,
  workspaceRegistryStore,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { recordAudit } from '../audit/record.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { installedVersions } from '../capabilities/packages.js';
import { recordPublisher, retainArchive } from '../library/package-meta.js';
import { starterArchive, starterBundle, starterById, starterCatalogue, type Starter } from '../library/starters.js';

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

/** What Studio shows for one starter, and where this workspace stands with it. */
function view(s: Starter, packageId: string, inRegistry: boolean, installed: readonly string[]) {
  const categories = [...new Set(s.benchmark.map((c) => c.category))];
  return {
    id: s.id,
    collection: s.collection,
    name: s.name,
    version: s.version,
    title: s.title,
    domain: s.domain,
    description: s.description,
    scope: s.scope,
    limitations: s.limitations,
    review: s.review,
    sources: s.sources,
    checklist: s.checklist,
    knowledge: s.knowledge,
    decision: {
      id: s.decision.id,
      description: s.decision.description,
      inputs: s.decision.inputs.map((i) => ({
        name: i.name,
        type: i.type,
        description: i.description,
        ...(i.enum ? { enum: i.enum } : {}),
      })),
    },
    ...(s.judgment !== undefined ? { judgment: s.judgment } : {}),
    benchmark: { cases: s.benchmark.length, categories },
    packageId,
    inRegistry,
    installedVersions: installed,
    installed: installed.includes(s.version),
  };
}

export function registerStarterRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const registryOf = (workspace: WorkspaceRecord) =>
    new RegistryClient(workspaceRegistryStore(workspace, dataConfig), { validator: workspacePackageValidator(dataConfig) });

  async function list(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, 'read', dataConfig, { action: 'see the starter XOs' });
    const catalogue = starterCatalogue();
    const registry = registryOf(workspace);
    const installed = await installedVersions({ workspace, dataConfig });
    const collections = [];
    for (const c of catalogue.collections) {
      const starters = [];
      for (const s of c.starters) {
        const packageId = starterBundle(s).manifest.merkleRoot as string;
        const inRegistry = (await registry.get(packageId)).ok;
        starters.push(view(s, packageId, inRegistry, installed.get(s.name) ?? []));
      }
      collections.push({ id: c.id, title: c.title, description: c.description, starters });
    }
    return json(200, { collections, unavailable: catalogue.problems });
  }

  async function add(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, 'publish', dataConfig, { action: 'add a starter XO to the registry' });
    const id = `${req.params['collection'] ?? ''}/${req.params['name'] ?? ''}`;
    const starter = starterById(id);
    if (starter === undefined) throw new XoError(ErrorCode.NOT_FOUND, `there is no starter XO “${id}”`);
    const bundle = starterBundle(starter);
    const packageId = bundle.manifest.merkleRoot as string;
    const registry = registryOf(workspace);
    const trust = () => workspacePackageValidator(dataConfig).evaluateTrust(bundle.manifest);
    const existing = await registry.get(packageId);
    if (existing.ok) return json(200, { package: existing.value, starter: starter.id, alreadyInRegistry: true, trust: trust() });

    const unsigned = (bundle.manifest.signatures ?? []).length === 0;
    const settings = await new FsSettingsStore(workspaceStateStore(workspace, dataConfig), workspace.workspaceId).get();
    if (settings.trust.requireSignedPackages && unsigned)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `this workspace takes only signed XOs (Settings → Trust and signing), and “${starter.title}” is ${starter.review.status}: it carries no signature yet`,
      );
    const published = await registry.publish(bundle);
    if (!published.ok) {
      if (unsigned && published.error.code === ErrorCode.REGISTRY_PACKAGE_UNVERIFIED && /signature|trust/i.test(published.error.message))
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `this server accepts only XOs signed by a publisher it trusts, and “${starter.title}” is ${starter.review.status}: it carries no signature yet (${published.error.message})`,
        );
      throw published.error;
    }
    await retainArchive(workspaceArchivesStore(workspace, dataConfig), packageId, await starterArchive(starter));
    await recordPublisher(workspaceStateStore(workspace, dataConfig), workspace.workspaceId, packageId, callerIdentityId(req));
    await recordAudit(req, workspace, dataConfig, {
      event: 'xo.published',
      result: 'succeeded',
      target: { kind: 'xo', id: packageId, label: `${starter.name}@${starter.version}` },
      detail: { starter: starter.id, review: starter.review.status, signedOff: starter.review.signedOff },
    });
    return json(201, { package: published.value, starter: starter.id, alreadyInRegistry: false, trust: trust() });
  }

  router.get('/workspaces/:workspaceId/library/starters', guarded(list));
  router.post('/workspaces/:workspaceId/library/starters/:collection/:name', guarded(add));
}
