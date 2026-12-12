/**
 * ADR 0094 — which approved workflows use what: an installed XO (and at which version they were approved with), or an
 * application's operations. Used to say exactly which workflows a change touches, and only those.
 */
import type { CapabilityUse } from '@xo/capability-registry';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface WorkflowUse {
  readonly workflowId: string;
  readonly name: string;
  readonly uses: readonly CapabilityUse[];
}

/** Every approved workflow with the capability steps that satisfy `pick`. */
export async function workflowsUsing(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  pick: (u: CapabilityUse) => boolean,
): Promise<WorkflowUse[]> {
  const all = await constructedWorkflowsStore(w, dataConfig)
    .list()
    .catch(() => []);
  return all
    .map((wf) => ({ workflowId: wf.workflowId, name: wf.name, uses: (wf.trace.capabilities?.uses ?? []).filter(pick) }))
    .filter((x) => x.uses.length > 0);
}

/** The workflows that use any of these operations of an integration (an application's, say). */
export const workflowsUsingOperations = (
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  integrationId: string,
  operationIds: ReadonlySet<string>,
) =>
  workflowsUsing(
    w,
    dataConfig,
    (u) => u.means.integrationId === integrationId && u.means.operationId !== undefined && operationIds.has(u.means.operationId),
  );

/** The workflows that use an installed XO, with the version each was approved with. */
export const workflowsUsingPackage = (w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, name: string) =>
  workflowsUsing(w, dataConfig, (u) => u.means.package?.name === name);
