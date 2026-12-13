/**
 * S12 — retention, visible and testable.
 *
 *   GET  /workspaces/:workspaceId/retention          any member: the instance defaults and maximum, this workspace's choices, the
 *                                                    limits in effect, and the last sweep (counts only)
 *   POST /workspaces/:workspaceId/retention/sweep    `manage`: { dryRun?: boolean } — what is past its limit now (dry run), or
 *                                                    remove it now (a recent sign-in; recorded in the audit log)
 *
 * A workspace sets its own limits through PUT /workspaces/:workspaceId/settings { retention: { runs, previews, conversations } }
 * (days; null for the instance default), never above the instance maximum (XO_RETENTION_MAX_DAYS).
 */
import { ErrorCode, XoError } from '@xo/errors';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { effectiveRetention, instanceRetention, lastSweep } from '../protection/retention.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { enforceRetention } from '../workflow-controls/scheduler.js';
import { requireOwnedWorkspace, requirePermission, workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export function registerRetentionRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };

  router.get(
    '/workspaces/:workspaceId/retention',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      const inst = instanceRetention(env);
      const settings = await new FsSettingsStore(workspaceStateStore(w, dataConfig), w.workspaceId).get();
      return json(200, {
        instance: inst,
        workspace: settings.retention ?? {},
        effective: effectiveRetention(inst, settings.retention),
        kept: {
          sources: 'until you delete them, or the workspace',
          knowledge: 'until you change or roll it back, or delete the workspace',
          audit: 'by the declared audit retention (XO_API_AUDIT_RETENTION_DAYS); never removed by this sweep',
        },
        lastSweep: (await lastSweep(dataConfig.dataRootDir, w.workspaceId)) ?? null,
      });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/retention/sweep',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'run the retention sweep' });
      const r = await req.json();
      if (!r.ok) throw r.error;
      const b = (r.value ?? {}) as Record<string, unknown>;
      if (b['dryRun'] !== undefined && typeof b['dryRun'] !== 'boolean')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"dryRun" must be a boolean');
      const dryRun = b['dryRun'] === true;
      if (!dryRun) await requireRecentAuthentication(req, w, dataConfig, 'remove data past its retention');
      const report = await enforceRetention(w, { dataConfig, env }, new Date(), { force: true, dryRun });
      return json(200, { report });
    }),
  );
}
