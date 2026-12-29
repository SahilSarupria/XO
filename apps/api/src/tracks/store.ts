/**
 * ADR 0172 to 0175 — the things a workspace keeps track of.
 *
 *   tracks/<tk_…>.json   one tracker: what is known of each, what each goes through, every line with what was said of it
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Field, Line, Track } from '@xo/tracks';
import { NotFoundError } from '@xo/errors';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';

export const TRACKS = { loose: 100, past: 20, lines: 3_000, files: 4, bytes: 15 * 1024 * 1024, shown: 400 } as const;
export const WHERE_PUBLIC_PREFIX = '/where/';

export interface Photo {
  readonly sourceId: string;
  readonly name: string;
}
export interface KeptLine extends Line {
  /** It came through the open page; what whoever wrote it gave is shown to them again, and nothing else of it. */
  readonly own?: Readonly<Record<string, string>>;
  /** What they are called, where they said so. */
  readonly from?: string;
  readonly photos?: readonly Photo[];
}
/** What stood there before a change, so that it can be taken back. */
export interface Past {
  readonly at: string;
  readonly by: string;
  readonly was: readonly KeptLine[];
  /** Lines that were not there. */
  readonly made: readonly string[];
  readonly track?: Track;
}
export interface KeptTrack {
  readonly schema: 'xo.track.v1';
  readonly trackId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  readonly track: Track;
  /** Nobody named the stages: they are proposed until it is used. */
  readonly guessed?: true;
  readonly ideas: readonly (Omit<Field, 'id'> & { readonly id: string })[];
  readonly left: readonly string[];
  readonly handed?: string;
  /** Where the lines came from: "Repairs.xlsx", "a page made in an assistant". */
  readonly brought?: { readonly from: string; readonly lines: number; readonly odd: number };
  readonly kept?: { readonly at: string; readonly by: string };
  readonly ended?: { readonly at: string; readonly by: string };
  /** People from outside may add to it through its link. */
  readonly door?: { readonly at: string; readonly by: string };
  /** It was asked for so that others can add to it. */
  readonly wantsDoor?: true;
  readonly secret: string;
  readonly lines: readonly KeptLine[];
  readonly next: number;
  readonly past: readonly Past[];
  /** The list the rest of XO works on, as it was written last. */
  readonly listed?: { readonly at: string; readonly sourceId: string };
}
const state = (c: Pick<Where, 'workspace' | 'dataConfig'>) => workspaceStateStore(c.workspace, c.dataConfig);
export { state as trackState };
export const newTrackId = (): string => `tk_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
export const newLineId = (): string => `l${randomBytes(8).toString('hex')}`;
export const isLineId = (v: string): boolean => /^l[0-9a-f]{16}$/.test(v);
const ID = /^tk_[0-9a-f]{20}$/;
export const trackKey = (id: string): string => {
  if (!ID.test(id)) throw new NotFoundError('there is no such list');
  return `tracks/${id}.json`;
};
export async function getTrack(c: Where, id: string): Promise<KeptTrack> {
  const r = await readDoc<KeptTrack>(state(c), trackKey(id));
  if (r === undefined) throw new NotFoundError('there is no such list');
  return r;
}
export const allTracks = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<KeptTrack[]> =>
  (await listDocs<KeptTrack>(state(c), 'tracks')).sort((a, b) => b.changed.localeCompare(a.changed));
export const inUse = (r: KeptTrack): boolean => r.kept !== undefined && r.ended === undefined;
export async function changeTrack(
  c: Pick<Where, 'workspace' | 'dataConfig'>,
  id: string,
  f: (r: KeptTrack) => KeptTrack | Promise<KeptTrack>,
): Promise<KeptTrack> {
  const r = await updateDoc<KeptTrack>(state(c), c.workspace.workspaceId, trackKey(id), async (now) => {
    if (now === undefined) throw new NotFoundError('there is no such list');
    return f(now);
  });
  return r!;
}
export async function keepTrack(c: Where, r: KeptTrack): Promise<KeptTrack> {
  await updateDoc<KeptTrack>(state(c), c.workspace.workspaceId, trackKey(r.trackId), () => r);
  // those nobody used make room, the oldest first
  const loose = (await allTracks(c)).filter((x) => x.kept === undefined && x.trackId !== r.trackId);
  for (const x of loose.slice(TRACKS.loose)) await state(c).delete(trackKey(x.trackId));
  return r;
}
/** Every month in which something was added to a tracker or got somewhere on it: one finished piece of work for each. */
export async function monthsTracked(c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<readonly { readonly at: string }[]> {
  const out: { at: string }[] = [];
  for (const r of await allTracks(c)) {
    if (r.kept === undefined) continue;
    const months = new Map<string, string>();
    for (const l of r.lines)
      for (const m of l.marks) {
        if (m.at < r.kept.at || m.kind === 'still' || (m.kind === 'made' && m.text === 'brought')) continue;
        const k = m.at.slice(0, 7);
        if ((months.get(k) ?? '9') > m.at) months.set(k, m.at);
      }
    for (const at of months.values()) out.push({ at });
  }
  return out;
}

// ---- the links -------------------------------------------------------------------------------------------------------------------------------

const mac = (r: Pick<KeptTrack, 'trackId' | 'secret'>, what: string): string =>
  createHmac('sha256', r.secret).update(`${r.trackId}.${what}`).digest('base64url');
/** The page on which anybody adds one, or the page of one line: where it stands. */
export const pathFor = (c: Pick<Where, 'workspace'>, r: Pick<KeptTrack, 'trackId' | 'secret'>, line = 'add'): string =>
  `${WHERE_PUBLIC_PREFIX}${c.workspace.workspaceId}.${r.trackId}.${line}.${mac(r, line)}`;
export interface Opened {
  readonly c: Where;
  readonly r: KeptTrack;
  /** The only line this link shows; none on the page to add one. */
  readonly line?: KeptLine;
}
/** What a link opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openTrack(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', trackId = '', what = '', given = '', ...rest] = token.split('.');
  if (rest.length > 0 || !ID.test(trackId) || (what !== 'add' && !isLineId(what)) || !/^[A-Za-z0-9_-]{43}$/.test(given)) return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const r = await readDoc<KeptTrack>(state(c), trackKey(trackId));
  if (r === undefined) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(r, what))];
  if (a.length !== b.length || !timingSafeEqual(a, b) || !inUse(r)) return undefined;
  if (what === 'add') return r.door === undefined ? undefined : { c, r };
  const line = r.lines.find((l) => l.id === what);
  return line === undefined || line.off === true ? undefined : { c, r, line };
}
