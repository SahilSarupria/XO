/**
 * X3 — run an XO's own test suite on this workspace's model, before installing it, and see its score next to the model's alone.
 *
 *   POST /workspaces/:workspaceId/library/packages/:packageId/suite-runs          start a run (202; it goes on in the background)
 *   GET  /workspaces/:workspaceId/library/packages/:packageId/suite-runs          this XO's runs here, newest first, without answers
 *   GET  /workspaces/:workspaceId/library/packages/:packageId/suite-runs/:runId   one run: every task, both answers, the scores
 *   GET  /workspaces/:workspaceId/library/packages/:packageId/portability         L7: what it gives each model, and how they compare
 *
 * Starting a run spends the workspace's model calls (two per task), so it needs the same permission as installing an XO.
 */
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { RegistryClient } from '@xo/registry';
import { recordAudit } from '../audit/record.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { retainedBundle } from '../library/package-meta.js';
import { getSuiteRun, listSuiteRuns, maxSuiteTasks, startSuiteRun, summarise } from '../library/suite-runs.js';
import { portabilityReport } from '../library/model-portability.js';
import { reachableModels } from '../chat/governed.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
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
import type { WorkspaceStore } from '../workspace/workspace.js';

export function registerSuiteRunRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly providerFactory?: ProviderFactory; readonly residency?: ResidencyPolicy } = {},
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const base = '/workspaces/:workspaceId/library/packages/:packageId/suite-runs';

  /** The package, as this workspace's registry holds it (404 when it does not), once the caller may do what they ask. */
  async function packageOf(req: ApiRequest, level: 'read' | 'author') {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(
      req,
      workspace,
      level,
      dataConfig,
      level === 'author' ? { action: 'run an XO’s test suite on the workspace’s model' } : undefined,
    );
    const packageId = req.params['packageId'] ?? '';
    const registry = new RegistryClient(workspaceRegistryStore(workspace, dataConfig), {
      validator: workspacePackageValidator(dataConfig),
    });
    const record = await registry.get(packageId);
    if (!record.ok) throw record.error;
    return { workspace, packageId, record: record.value };
  }

  router.post(base, async (req) => {
    const { workspace, packageId, record } = await packageOf(req, 'author');
    const b = await req.json<{ model?: unknown }>();
    if (!b.ok) throw b.error;
    const m = b.value?.model;
    let model: { provider: string; model: string } | undefined;
    if (m !== undefined && m !== null) {
      const o = m as { provider?: unknown; model?: unknown };
      if (typeof m !== 'object' || typeof o.provider !== 'string' || typeof o.model !== 'string' || o.provider === '' || o.model === '')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"model" is {"provider", "model"}: one of the workspace’s selected models');
      model = { provider: o.provider, model: o.model };
    }
    const bundle = await retainedBundle(workspaceArchivesStore(workspace, dataConfig), packageId);
    const run = await startSuiteRun(
      { workspace, dataConfig, env, providerFor },
      { packageId, bundle, by: callerIdentityId(req), maxTasks: maxSuiteTasks(env), ...(model !== undefined ? { model } : {}) },
    );
    await recordAudit(req, workspace, dataConfig, {
      event: 'xo.suite_run_started',
      result: 'succeeded',
      target: { kind: 'xo', id: packageId, label: `${record.manifest.name}@${record.manifest.version}` },
      detail: { runId: run.runId, tasks: run.suite.asked, provider: run.model.provider },
    });
    return json(202, {
      run: summarise(run),
      note: `asking ${run.suite.asked} ${run.suite.asked === 1 ? 'task' : 'tasks'} twice (with this XO and without it) on ${run.model.provider}/${run.model.model}`,
    });
  });

  router.get(base, async (req) => {
    const { workspace, packageId } = await packageOf(req, 'read');
    const runs = await listSuiteRuns(workspaceStateStore(workspace, dataConfig), packageId);
    return json(200, { runs: runs.map(summarise) });
  });

  // L7: what the XO gives each of the workspace's models, its tests compared across them, and its decisions (no model)
  router.get('/workspaces/:workspaceId/library/packages/:packageId/portability', async (req) => {
    const { workspace, packageId } = await packageOf(req, 'read');
    const bundle = await retainedBundle(workspaceArchivesStore(workspace, dataConfig), packageId);
    const state = workspaceStateStore(workspace, dataConfig);
    const settings = await new FsSettingsStore(state, workspace.workspaceId).get();
    let reachable: { provider: string; model: string }[] = [];
    try {
      reachable = reachableModels(settings, providerFor).map((r) => r.choice);
    } catch {
      reachable = [];
    }
    const selected = (
      [
        ['primary', settings.model.primary],
        ['fallback', settings.model.fallback],
      ] as const
    ).flatMap(([slot, c]) =>
      c === null
        ? []
        : [
            {
              provider: c.provider,
              model: c.model,
              selected: slot,
              reachable: reachable.some((r) => r.provider === c.provider && r.model === c.model),
            },
          ],
    );
    const runs = await listSuiteRuns(state, packageId);
    return json(200, portabilityReport(bundle, selected, runs, env));
  });

  router.get(`${base}/:runId`, async (req) => {
    const { workspace, packageId } = await packageOf(req, 'read');
    const run = await getSuiteRun(workspaceStateStore(workspace, dataConfig), packageId, req.params['runId'] ?? '');
    if (run === undefined) throw new NotFoundError('this test suite run');
    return json(200, { run });
  });
}
