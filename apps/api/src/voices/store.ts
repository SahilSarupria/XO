/**
 * ADR 0180, 0181 — what people said in their own words, as a workspace holds on to it.
 *
 *   voices/<vp_…>.json   one pile: the words of each as they came, the groups that stay, what a person put right, what was done about it and who was answered
 */
import { randomBytes } from 'node:crypto';
import { NotFoundError } from '@xo/errors';
import type { Book, Voice } from '@xo/voices';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';

export const PILES = { loose: 40, kept: 200 } as const;
export interface KeptPile {
  readonly schema: 'xo.voices.v1';
  readonly pileId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  readonly name: string;
  readonly voices: readonly Voice[];
  readonly book: Book;
  /** Each time some were brought: when, by whom, how many of them were new. */
  readonly came: readonly { readonly at: string; readonly by: string; readonly people: number; readonly file?: string }[];
  /** A file that is brought again under these headings goes on with this pile; `source` is the document it was read from. */
  readonly from?: {
    readonly head?: readonly string[];
    readonly columns?: readonly string[];
    readonly source?: string;
    readonly digest?: string;
  };
  /** Who was answered, and by whom. */
  readonly answered: Readonly<Record<string, { readonly at: string; readonly by: string }>>;
  /** What must not be overlooked, and was read. */
  readonly seen: Readonly<Record<string, { readonly at: string; readonly by: string }>>;
  /** Sorting by a model of the workspace: how many things it put somewhere. */
  readonly byModel?: number;
  readonly handed?: string;
  readonly kept?: { readonly at: string; readonly by: string };
  readonly ended?: { readonly at: string; readonly by: string };
  /** The list it is for the rest of XO. */
  readonly listed?: { readonly at: string; readonly sourceId: string };
}
type Place = Pick<Where, 'workspace' | 'dataConfig'>;
const state = (c: Place) => workspaceStateStore(c.workspace, c.dataConfig);
export const newPileId = (): string => `vp_${randomBytes(10).toString('hex')}`;
const ID = /^vp_[0-9a-f]{20}$/;
const key = (id: string): string => {
  if (!ID.test(id)) throw new NotFoundError('that pile of comments');
  return `voices/${id}.json`;
};
export async function getPile(c: Place, id: string): Promise<KeptPile> {
  const r = await readDoc<KeptPile>(state(c), key(id));
  if (r === undefined) throw new NotFoundError('that pile of comments');
  return r;
}
export const allPiles = async (c: Place): Promise<KeptPile[]> =>
  (await listDocs<KeptPile>(state(c), 'voices')).sort((a, b) => b.changed.localeCompare(a.changed));
export const inUse = (r: KeptPile): boolean => r.kept !== undefined && r.ended === undefined;
export async function changePile(c: Place, id: string, f: (r: KeptPile) => KeptPile): Promise<KeptPile> {
  const r = await updateDoc<KeptPile>(state(c), c.workspace.workspaceId, key(id), (now) => {
    if (now === undefined) throw new NotFoundError('that pile of comments');
    return f(now);
  });
  return r!;
}
export async function putPile(c: Place, r: KeptPile): Promise<KeptPile> {
  await updateDoc<KeptPile>(state(c), c.workspace.workspaceId, key(r.pileId), () => r);
  // those nobody kept make room, the oldest first
  const loose = (await allPiles(c)).filter((x) => x.kept === undefined && x.pileId !== r.pileId);
  for (const x of loose.slice(PILES.loose)) await state(c).delete(key(x.pileId));
  return r;
}
export async function dropPile(c: Place, id: string): Promise<KeptPile> {
  const r = await getPile(c, id);
  await state(c).delete(key(id));
  return r;
}
/** Every month in which words were added to a pile that is kept: one finished piece of work each, however many people spoke. */
export async function monthsHeard(c: Place): Promise<readonly { readonly at: string }[]> {
  const out: { at: string }[] = [];
  for (const r of await allPiles(c)) {
    if (r.kept === undefined) continue;
    const months = new Map<string, string>();
    for (const x of r.came) {
      const at = x.at < r.kept.at ? r.kept.at : x.at;
      const k = at.slice(0, 7);
      if ((months.get(k) ?? '9') > at) months.set(k, at);
    }
    for (const at of months.values()) out.push({ at });
  }
  return out;
}
