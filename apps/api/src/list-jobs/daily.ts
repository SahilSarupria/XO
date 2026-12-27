/** ADR 0140 — files that came since, of a shape that is always done the same way: looked for by the scheduler, a minute or two apart. */
import { readdir } from 'node:fs/promises';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { Where } from '../ways/service.js';
import { allRecipes, recipesDue } from './service.js';

const last = new Map<string, number>();
const EVERY_MS = 2 * 60_000;

export async function listsDue(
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
  if (!force && now.getTime() - (last.get(root) ?? 0) < EVERY_MS) return 0;
  last.set(root, now.getTime());
  let done = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c: Where = { workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env };
    try {
      if ((await allRecipes(c)).length === 0) continue;
      const controls = await new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id).getControls();
      if (controls.paused) continue;
      for (const x of await recipesDue(c, now)) {
        done++;
        await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
          event: 'list_recipe.ran',
          actor: { identityId: 'list-work', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'list_recipe', id: x.recipe.recipeId },
          detail: { jobId: x.job.jobId, kept: x.job.used?.how === 'here' },
        });
      }
    } catch (e) {
      // one workspace that cannot be read does not stop the others
      deps.log?.(`scheduler: lists of a workspace not looked at: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return done;
}
