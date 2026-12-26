/** ADR 0110 — who keeps a goal: whoever set it, until somebody else takes it over. */
import { NotFoundError } from '@xo/errors';
import { listDocs, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { KeptGoal } from './service.js';

interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);

export const heldGoals = async (c: Where, person: string): Promise<KeptGoal[]> =>
  (await listDocs<KeptGoal>(store(c), 'kept-goals')).filter((g) => g.status === 'open' && (g.keptBy ?? g.setBy) === person);
export async function takeGoal(c: Where, goalId: string, by: string): Promise<void> {
  await updateDoc<KeptGoal>(store(c), c.workspace.workspaceId, `kept-goals/${goalId}.json`, (g) => {
    if (g === undefined) throw new NotFoundError('no such goal');
    return { ...g, keptBy: by };
  });
}
