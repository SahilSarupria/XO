/** ADR 0147 — answers that came are put into their lists, by the clock: every two minutes, and only where something came. */
import { readdir } from 'node:fs/promises';
import { stateOf } from '@xo/gather';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { worldFor } from '../whole-jobs/service.js';
import type { Where } from '../ways/service.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { fillIn } from './fill.js';
import { allGatherings, type Gathering } from './store.js';

const last = new Map<string, number>();
const EVERY_MS = 2 * 60_000;
/** After it is over, answers are still put back for a while: a newer copy of the list may come without them. */
const AFTER_DAYS = 14;
const done = new Map<string, string>();

const lately = (g: Gathering, now: Date): boolean => {
  const end = g.ended ?? `${g.closes}T23:59:59Z`;
  return Date.parse(end) + AFTER_DAYS * 86_400_000 > now.getTime();
};
/** The answers that can stand in a list, and when the last of them came. */
const markOf = (g: Gathering): string => {
  const all = g.people.flatMap((p) =>
    p.pieces.flatMap((x) => (p.answers[x.id] !== undefined && stateOf(p, x.id) === 'in' ? [p.answers[x.id]!.at] : [])),
  );
  return `${all.length}|${all.sort().at(-1) ?? ''}|${g.fill}`;
};

export async function gatheringsDue(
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
  let filled = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c: Where = { workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env };
    try {
      const all = (await allGatherings(c)).filter((g) => lately(g, now) && !markOf(g).startsWith('0|'));
      if (all.length === 0) continue;
      const controls = await new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id).getControls();
      if (controls.paused) continue;
      const { currentSources } = await import('../finished/service.js');
      const files = [...(await currentSources(c)).values()]
        .map((x) => x.record.sourceId)
        .sort()
        .join();
      for (const g of all) {
        const k = `${id}/${g.gatherId}`;
        const mark = `${markOf(g)}|${files}`;
        if (done.get(k) === mark) continue;
        const next = await fillIn(c, g, worldFor(c, g.by), now);
        done.set(k, mark);
        const cells = (next.filled?.cells ?? 0) - (g.filled?.cells ?? 0);
        if (cells <= 0) continue;
        filled += cells;
        await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
          event: 'gathering.filled',
          actor: { identityId: 'gatherings', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'gathering', id: g.gatherId },
          detail: { cells },
        });
      }
    } catch (e) {
      // one workspace that cannot be read does not stop the others
      deps.log?.(`scheduler: answers of a workspace not put into lists: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return filled;
}
