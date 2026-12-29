/**
 * ADR 0089 — the workspace as the goal planner sees it: the lists in its documents (datasets, read the same way construction
 * reads them) and every current file, with the folder it came from when that is known, and its text on demand.
 */
import { join } from 'node:path';
import { cachedScanned, mayBeScanned, readScanned } from './scanned-text.js';
import { dirname } from 'node:path/posix';
import { groupDatasets, ORGANISATION_LIMITS, type PlanFile, type PlanWorkspace } from '@xo/understanding';
import { documentInputOf } from '../document-fields/input.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { listsUpToDate } from '../tracks/list.js';
import { pileListsUpToDate } from '../voices/list.js';
import { documentsOf } from '../understanding/construct-design.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

const LISTS = new Set(['.xlsx', '.xlsb', '.csv', '.json']);

export function folderOf(r: SourceRecord): string | undefined {
  if (r.filedIn !== undefined) return r.filedIn.folder;
  const o = r.origin;
  if (o?.kind === 'upload' || o?.kind === 'gathered') return o.folder;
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

/**
 * ADR 0133: a list that is brought again under the same name, in the same folder or from the same place of a connected one, is the list as
 * it is now. The one before stays a document, and its rows are worked on no more: somebody who paid since is not written to. Other
 * documents are kept side by side, because two called "scan.pdf" are two scans.
 */
export function withoutReplaced(all: readonly SourceRecord[]): SourceRecord[] {
  const byId = new Map(all.map((r) => [r.sourceId, r]));
  const seriesOf = (r: SourceRecord): string => {
    // ADR 0139: a list XO put right stands in the place of the file it came from
    if (r.origin?.kind === 'list-work' && r.origin.series !== undefined) {
      // ADR 0174: what is kept track of here is a list of its own, whatever file has the same name
      if (r.origin.series.startsWith('c:') || r.origin.series.startsWith('t:')) return r.origin.series;
      const from = byId.get(r.origin.sourceId);
      if (from !== undefined && from !== r) return seriesOf(from);
    }
    return r.origin?.kind === 'connection'
      ? `c:${r.origin.connectionId}:${r.origin.itemKey}`
      : `f:${folderOf(r)?.toLowerCase() ?? ''}:${r.originalFilename.trim().toLowerCase()}`;
  };
  const newest = new Map<string, SourceRecord>();
  for (const r of all) {
    if (!LISTS.has(r.extension)) continue;
    const have = newest.get(seriesOf(r));
    if (have === undefined || r.createdAt >= have.createdAt) newest.set(seriesOf(r), r);
  }
  return all.filter((r) => !LISTS.has(r.extension) || newest.get(seriesOf(r)) === r);
}

/** The planner's view of a workspace: its lists, its files, and a reader of a file's text (each file read at most once). */
export async function planWorkspace(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  sources?: readonly SourceRecord[],
): Promise<PlanWorkspace> {
  // ADR 0174: what is kept track of here is a list too, as it stands now
  if (sources === undefined) {
    await listsUpToDate({ workspace: w, dataConfig: dc });
    await pileListsUpToDate({ workspace: w, dataConfig: dc });
  }
  const current = withoutReplaced(sources ?? (await currentSources(w, dc)));
  // lists live in spreadsheets mostly; other documents may hold a table too. K17: every spreadsheet up to the organisation model's
  // bound on lists, the latest 40 other documents, and every file up to its bound on files
  const tabular = current.filter((r) => LISTS.has(r.extension)).slice(-ORGANISATION_LIMITS.lists);
  // a table in a paper somebody outside sent (ADR 0147) is no list of this business
  const others = current.filter((r) => !LISTS.has(r.extension) && r.extension !== '.eml' && r.origin?.kind !== 'gathered').slice(-40);
  const { docs } = await documentsOf(w, dc, [...others, ...tabular], {
    sources: others.length + tabular.length,
    tables: Math.max(400, ORGANISATION_LIMITS.lists * 2),
  });
  const store = new FsSourceStore(workspaceSourcesStore(w, dc));
  const files: PlanFile[] = current
    .filter((r) => r.extension !== '.eml')
    .slice(-ORGANISATION_LIMITS.filesForOwners)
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
  const textOf = (id: string, opts: { readonly recognise?: boolean } = {}): Promise<string | undefined> => {
    const recognise = opts.recognise !== false;
    const at = `${recognise ? 'r' : 't'}:${id}`;
    let t = texts.get(at);
    if (t === undefined) {
      const r = current.find((x) => x.sourceId === id);
      t = (async () => {
        if (r === undefined || r.byteSize > 20 * 1024 * 1024) return undefined;
        const bytes = await store.getContent(id);
        if (!bytes.ok) return undefined;
        let text: string | undefined;
        try {
          const input = documentInputOf(r.extension, bytes.value, r.originalFilename);
          text = 'problem' in input ? undefined : input.text;
        } catch {
          text = undefined;
        }
        // G2h: a scan or a photo has no text layer: the instance's OCR reads it (once; kept by content hash). K1: without
        // recognising, only what an earlier reading found
        if ((text === undefined || text.trim() === '') && mayBeScanned(r.extension)) {
          const cacheDir = join(dc.dataRootDir, w.workspaceId, 'document-text');
          const scanned = recognise
            ? await readScanned(cacheDir, { extension: r.extension, name: r.originalFilename }, bytes.value, dc.extraction)
            : await cachedScanned(cacheDir, bytes.value);
          if (scanned !== undefined) return scanned.text;
        }
        return text;
      })();
      texts.set(at, t);
    }
    return t;
  };
  return { datasets: withOwnIds(groupDatasets(docs), current), files, textOf };
}
/** A list that got a column more is still the list that pictures, watches and jobs were set up on: it keeps its id. */
function withOwnIds(datasets: PlanWorkspace['datasets'], sources: readonly SourceRecord[]): PlanWorkspace['datasets'] {
  const as = new Map(
    sources.flatMap((r) => (r.origin?.kind === 'list-work' && r.origin.as !== undefined ? [[r.sourceId, r.origin.as] as const] : [])),
  );
  if (as.size === 0) return datasets;
  const taken = new Set(datasets.map((d) => d.id));
  return datasets.map((d) => {
    const id = d.documents.flatMap((x) => as.get(x.sourceId) ?? [])[0];
    if (id === undefined || id === d.id || taken.has(id)) return d;
    taken.add(id);
    return { ...d, id };
  });
}
