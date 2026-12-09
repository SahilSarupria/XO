/**
 * ADR 0089 — the workspace as the goal planner sees it: the lists in its documents (datasets, read the same way construction
 * reads them) and every current file, with the folder it came from when that is known, and its text on demand.
 */
import { dirname } from 'node:path/posix';
import { groupDatasets, type PlanFile, type PlanWorkspace } from '@xo/understanding';
import { documentInputOf } from '../document-fields/input.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { documentsOf } from '../understanding/construct-design.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

const LISTS = new Set(['.xlsx', '.xlsb', '.csv', '.json']);

export function folderOf(r: SourceRecord): string | undefined {
  if (r.filedIn !== undefined) return r.filedIn.folder;
  const o = r.origin;
  if (o?.kind === 'upload') return o.folder;
  if (o?.kind === 'connection') {
    const d = dirname(o.itemKey.replace(/\\/g, '/'));
    return d === '.' || d === '/' ? undefined : d.replace(/^\/+/, '');
  }
  return undefined;
}

export async function currentSources(w: WorkspaceRecord, dc: WorkspaceDataConfig): Promise<SourceRecord[]> {
  const listed = await new FsSourceStore(workspaceSourcesStore(w, dc)).list();
  return listed.ok ? listed.value.filter((r) => r.retired === undefined) : [];
}

/** The planner's view of a workspace: its lists, its files, and a reader of a file's text (each file read at most once). */
export async function planWorkspace(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  sources?: readonly SourceRecord[],
): Promise<PlanWorkspace> {
  const current = sources ?? (await currentSources(w, dc));
  // lists live in spreadsheets mostly; other documents may hold a table too. Spreadsheets go last so none is left out when a
  // workspace holds many other files (the reader takes the last 200)
  const tabular = current.filter((r) => LISTS.has(r.extension));
  const others = current.filter((r) => !LISTS.has(r.extension) && r.extension !== '.eml').slice(-40);
  const { docs } = await documentsOf(w, dc, [...others, ...tabular.slice(-160)]);
  const store = new FsSourceStore(workspaceSourcesStore(w, dc));
  const files: PlanFile[] = current
    .filter((r) => r.extension !== '.eml')
    .slice(-5000)
    .map((r) => {
      const folder = folderOf(r);
      return {
        sourceId: r.sourceId,
        name: r.originalFilename,
        ...(folder !== undefined ? { folder } : {}),
        extension: r.extension,
        sha256: r.digestSha256,
        size: r.byteSize,
        mediaType: r.mediaType,
        receivedAt: r.createdAt,
      };
    });
  const texts = new Map<string, Promise<string | undefined>>();
  const textOf = (id: string): Promise<string | undefined> => {
    let t = texts.get(id);
    if (t === undefined) {
      const r = current.find((x) => x.sourceId === id);
      t = (async () => {
        if (r === undefined || r.byteSize > 20 * 1024 * 1024) return undefined;
        const bytes = await store.getContent(id);
        if (!bytes.ok) return undefined;
        try {
          const input = documentInputOf(r.extension, bytes.value, r.originalFilename);
          return 'problem' in input ? undefined : input.text;
        } catch {
          return undefined;
        }
      })();
      texts.set(id, t);
    }
    return t;
  };
  return { datasets: groupDatasets(docs), files, textOf };
}
