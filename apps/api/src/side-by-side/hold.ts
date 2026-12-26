/** ADR 0124 — whether a workflow is being compared with the way it is done today and may not start for real yet. Read by every start. */
import { listDocs } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

interface Held {
  readonly sideId: string;
  readonly workflows: readonly string[];
  readonly holds: boolean;
  readonly ended?: unknown;
}
/** The workflows being compared now, and whether each may start for real meanwhile. */
export async function comparedNow(c: {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}): Promise<Map<string, { readonly sideId: string; readonly holds: boolean }>> {
  const all = await listDocs<Held>(workspaceStateStore(c.workspace, c.dataConfig), 'side-by-side');
  return new Map(all.filter((s) => s.ended === undefined).map((s) => [s.workflows.at(-1)!, { sideId: s.sideId, holds: s.holds }]));
}
export async function isHeld(
  c: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  workflowId: string,
): Promise<boolean> {
  return (await comparedNow(c)).get(workflowId)?.holds === true;
}
