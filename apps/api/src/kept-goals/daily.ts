/**
 * ADR 0102 — the daily reading of every open goal, in every workspace, by the scheduler. When a goal's course changes (it is behind
 * now, it is reached, it slipped back), the workspace's log says so, and the daily brief takes it from there.
 */
import { readdir } from 'node:fs/promises';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { readGoalsDue } from './service.js';

const last = new Map<string, number>();

/** Looks every hour; a goal already read that day is left alone. Returns how many goals changed course. */
export async function keepGoalsDue(
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly log?: (message: string) => void;
  },
  now: Date,
  force = false,
): Promise<number> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (last.get(root) ?? 0) < 3_600_000) return 0;
  last.set(root, now.getTime());
  let changed = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    try {
      const moved = await readGoalsDue({ workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env }, now);
      for (const g of moved)
        await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
          event: 'kept_goal.course_changed',
          actor: { identityId: 'kept-goals', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'kept-goal', id: g.goalId },
          detail: { was: g.was, is: g.is },
        });
      changed += moved.length;
    } catch (e) {
      // one workspace that cannot be read (its key revoked, a record damaged) does not stop the others
      deps.log?.(`scheduler: goals of a workspace not read: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return changed;
}
