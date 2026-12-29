/**
 * ADR 0174 — what is kept track of is a list like any other for the rest of XO: pictures, watches, jobs, letters and askings work on it. It is written when somebody
 * is about to look, and only where something has changed since.
 */
import { csv } from '@xo/list-work';
import { dueField, type Line } from '@xo/tracks';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType } from '../sources/source.js';
import type { Where } from '../ways/service.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { allTracks, changeTrack, inUse, type KeptTrack } from './store.js';

type Place = Pick<Where, 'workspace' | 'dataConfig'>;
const plain = (s: string): string => s.replace(/[^\p{L}\p{N} _'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'List'; // prettier-ignore
/** The columns and rows of a tracker: `whole` for a file, with its number and since when it is where it is; for the rest of XO only what tells something of it. */
export function rowsOfTrack(
  r: KeptTrack,
  whole = false,
): { readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] } {
  const t = r.track;
  const own = new Set(t.fields.map((f) => f.name.toLowerCase()));
  const named = (s: string): string => (own.has(s.toLowerCase()) ? `${s} (list)` : s);
  const staged = t.stages.length > 0;
  const columns: readonly (readonly [string, (l: Line) => string])[] = [
    ...(whole ? [[named('No'), (l: Line) => String(l.no)] as const] : []),
    ...t.fields.map((f) => [f.unit !== undefined ? `${f.name} (${f.unit})` : f.name, (l: Line) => l.values[f.id] ?? ''] as const),
    ...(staged ? [[named('Stage'), (l: Line) => t.stages.find((s) => s.id === l.stage)?.name ?? ''] as const] : []),
    ...(staged && whole ? [[named('In it since'), (l: Line) => l.since.slice(0, 10)] as const] : []),
    [named('Added'), (l) => l.at.slice(0, 10)],
  ];
  return { head: columns.map((c) => c[0]), rows: r.lines.filter((l) => l.off !== true).map((l) => columns.map((c) => c[1](l))) };
}
const busy = new Map<string, Promise<unknown>>();
async function write(c: Place, r: KeptTrack): Promise<void> {
  const t = rowsOfTrack(r);
  if (t.rows.length === 0) return;
  const ext = '.csv';
  const s = await storeSourceBytes(
    {
      workspace: c.workspace,
      dataConfig: c.dataConfig,
      identityId: r.by,
      audit: async (entry) => {
        await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
          ...entry,
          actor: { identityId: `track:${r.trackId}`, kind: 'system' },
        });
      },
    },
    `${plain(r.track.name)}${ext}`,
    ext,
    inferMediaType(ext, undefined),
    new TextEncoder().encode(csv(t.head, t.rows)),
    {
      kind: 'list-work',
      jobId: r.trackId,
      sourceId: r.listed?.sourceId ?? r.trackId,
      series: `t:${r.trackId}`,
      as: `ds_${r.trackId.slice(3, 15)}`,
    },
  );
  const before = r.listed?.sourceId;
  await changeTrack(c, r.trackId, (x) => ({ ...x, listed: { at: r.changed, sourceId: s.sourceId } }));
  if (before !== undefined && before !== s.sourceId)
    await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).delete(before);
}
/** Brings the lists of all trackers up to date; answers whether any was written. */
export async function listsUpToDate(c: Place): Promise<boolean> {
  const stale = (await allTracks(c)).filter((r) => inUse(r) && r.lines.length > 0 && r.listed?.at !== r.changed);
  for (const r of stale) {
    const key = `${c.workspace.workspaceId}:${r.trackId}`;
    const p = (busy.get(key) ?? Promise.resolve()).then(
      () => write(c, r),
      () => write(c, r),
    );
    const mine = p.catch(() => undefined).finally(() => (busy.get(key) === mine ? busy.delete(key) : undefined));
    busy.set(key, mine);
    await p;
  }
  return stale.length > 0;
}
/** The list goes with the tracker. */
export async function dropList(c: Place, r: KeptTrack): Promise<void> {
  if (r.listed !== undefined) await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).delete(r.listed.sourceId);
}
export { dueField, plain };
