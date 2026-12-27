/**
 * ADR 0144, 0145 — what is kept of papers turned into a table: which papers, which columns, and what a person put right. What was read is
 * read again from the papers whenever it is needed, and the words of a paper are never kept beside it.
 *
 *   papers/<pp_…>.json     one table: its papers, its columns, its rows, what was settled, whether it goes on
 *   paper-places.json      where a value stands on papers of one make, as somebody showed it once: for everybody here
 */
import { randomBytes } from 'node:crypto';
import { extname } from 'node:path';
import { placedWords, type PlacedPaper } from '@xo/compiler';
import { NotFoundError } from '@xo/errors';
import type { Doubt, Kind, Spot, Taught, Want } from '@xo/papers';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceSourcesStore, workspaceStateStore } from '../workspace/workspace-context.js';
import type { Where } from '../ways/service.js';

export const PAPER_FILES: ReadonlySet<string> = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
export const PAPER_LIMITS = { drop: 40, papers: 500, tables: 120, rows: 5000, places: 600, bytes: 30 * 1024 * 1024 } as const;

export interface CellKept {
  readonly value: string | number;
  readonly text: string;
  readonly kind: Kind;
  readonly spot?: Spot;
  readonly label?: string;
  readonly currency?: string;
  readonly doubt?: Doubt;
  readonly others?: readonly { readonly value: string | number; readonly text: string; readonly spot: Spot; readonly label: string }[];
  /** Said by a person here, or found by the workspace's model and checked against the paper. */
  readonly by?: 'person' | 'model';
}
export interface PaperKept {
  readonly sourceId: string;
  readonly name: string;
  readonly digest: string;
  readonly state: 'waiting' | 'read' | 'unread';
  readonly why?: 'scan' | 'file' | 'nothing';
  readonly pages?: number;
  /** Longer than is read at once: only its first pages were. */
  readonly cut?: true;
  readonly from?: 'text' | 'picture';
  readonly at: string;
  /** What it is laid out with, as prints. */
  readonly make?: readonly string[];
  /** It is another paper of this table once more. */
  readonly twice?: string;
  /** It came by itself, and its person has not looked yet. */
  readonly fresh?: true;
}
export interface RowKept {
  readonly paper: string;
  readonly line?: number;
  readonly cells: readonly (CellKept | null)[];
}
export interface PaperTable {
  readonly schema: 'xo.papers.v1';
  readonly tableId: string;
  readonly name: string;
  readonly asked: string;
  readonly by: string;
  readonly at: string;
  readonly lines: boolean;
  readonly sum: boolean;
  /** Columns somebody asked for; without them XO suggests. */
  readonly wants?: readonly Want[];
  /** Words of the request that were no column. */
  readonly left?: readonly string[];
  readonly columns: readonly { readonly title: string; readonly kind: Kind | 'any'; readonly want?: Want }[];
  readonly papers: readonly PaperKept[];
  readonly rows: readonly RowKept[];
  /** What a person settled, by paper and column: it holds however often the papers are read again. */
  readonly settled: Readonly<Record<string, CellKept | null>>;
  /** What the workspace's model found where the words beside a value did not settle it, by paper and column: always to be looked at. */
  readonly helped?: Readonly<Record<string, CellKept>>;
  /** What it was asked, found or not: nothing is asked twice. */
  readonly tried?: readonly string[];
  /** Other piles that were in the same drop. */
  readonly also?: readonly string[];
  /** A table this one looks like, that it could go into. */
  readonly like?: string;
  readonly every?: { readonly at: string; readonly seen: readonly string[] };
  readonly kept?: { readonly sourceId: string; readonly at: string };
  readonly used?: { readonly at: string; readonly how: 'file' | 'here' };
}

export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const sourcesOf = (c: Where) => new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
const TABLE = /^pp_[0-9a-f]{20}$/;
export const newTableId = () => `pp_${randomBytes(10).toString('hex')}`;
export const tableKey = (id: string): string => {
  if (!TABLE.test(id)) throw new NotFoundError('no such table of papers');
  return `papers/${id}.json`;
};
export async function getTable(c: Where, id: string, by: string): Promise<PaperTable> {
  const t = await readDoc<PaperTable>(state(c), tableKey(id));
  if (t === undefined || t.by !== by) throw new NotFoundError('no such table of papers');
  return t;
}
export const allTables = async (c: Where): Promise<PaperTable[]> => listDocs<PaperTable>(state(c), 'papers');
export const tablesOf = async (c: Where, by: string): Promise<PaperTable[]> =>
  (await allTables(c)).filter((t) => t.by === by).sort((a, b) => b.at.localeCompare(a.at));

const PLACES = 'paper-places.json';
interface Places {
  readonly schema: 'xo.paper-places.v1';
  /** `forAll`: shown by somebody who may set work up here; what anybody else shows holds for their own papers. */
  readonly places: readonly (Taught & { readonly by: string; readonly at: string; readonly forAll: boolean })[];
}
/** The places this person showed, the last first, and then those shown for everybody here. */
export async function placesHere(c: Where, by: string): Promise<readonly Taught[]> {
  const all = [...((await readDoc<Places>(state(c), PLACES))?.places ?? [])].reverse();
  return [...all.filter((p) => p.by === by), ...all.filter((p) => p.by !== by && p.forAll)];
}
export const keepPlace = (
  c: Where,
  t: Taught,
  by: string,
  forAll: boolean,
  same: (a: readonly string[], b: readonly string[]) => boolean,
) =>
  updateDoc<Places>(state(c), c.workspace.workspaceId, PLACES, (now) => ({
    schema: 'xo.paper-places.v1',
    places: [
      // the last word on a make and a column is the one that holds, for whom it may
      ...(now?.places ?? []).filter((p) => p.column !== t.column || (p.by !== by && !(forAll && p.forAll)) || !same(p.frame, t.frame)),
      { ...t, by, at: new Date().toISOString(), forAll },
    ].slice(-PAPER_LIMITS.places),
  }));

/** A paper's words, by what its bytes are: read once in this process, however often it is looked at; never written down. */
const read = new Map<string, Promise<PlacedPaper | undefined>>();
export const isPaper = (r: Pick<SourceRecord, 'extension'>): boolean => PAPER_FILES.has(r.extension.toLowerCase());
export async function wordsOf(
  c: Where,
  r: { readonly sourceId: string; readonly name: string; readonly digest: string },
): Promise<PlacedPaper | undefined> {
  // a paper that was deleted or erased here is not read any more, whatever this process still knows
  if (!(await sourcesOf(c).get(r.sourceId)).ok) return undefined;
  const have = read.get(r.digest);
  if (have !== undefined) return have;
  const p = (async () => {
    const bytes = await sourcesOf(c).getContent(r.sourceId);
    if (!bytes.ok || bytes.value.length > PAPER_LIMITS.bytes) return undefined;
    try {
      return await placedWords(extname(r.name).toLowerCase(), bytes.value, {
        pictures: c.dataConfig.extraction?.ocr?.mode !== 'off',
        heic: c.dataConfig.extraction?.readHeic !== false,
      });
    } catch {
      return undefined;
    }
  })();
  read.set(r.digest, p);
  if (read.size > 600) read.delete(read.keys().next().value!);
  const out = await p;
  // what could not be read may be readable later: the engine can be put in, the time can have run out
  if (out === undefined) read.delete(r.digest);
  return out;
}
