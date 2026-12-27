/** ADR 0145 — papers that came since, of a make a table goes on with: looked for by the scheduler, a minute or two apart. */
import { readdir } from 'node:fs/promises';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { Where } from '../ways/service.js';
import { papersHelper } from './model.js';
import { papersDue } from './service.js';
import { allTables } from './store.js';

const last = new Map<string, number>();
const EVERY_MS = 2 * 60_000;

export async function papersCome(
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
  let came = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c: Where = { workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env };
    try {
      const tables = await allTables(c);
      if (!tables.some((t) => t.every !== undefined)) continue;
      const controls = await new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id).getControls();
      if (controls.paused) continue;
      for (const x of await papersDue(c, tables, papersHelper(c.env), now)) {
        came += x.added;
        await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
          event: 'papers.came',
          actor: { identityId: 'papers', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'paper_table', id: x.table.tableId },
          detail: { papers: x.added },
        });
      }
    } catch (e) {
      // one workspace that cannot be read does not stop the others
      deps.log?.(`scheduler: papers of a workspace not looked at: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return came;
}
