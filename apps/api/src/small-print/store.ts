/**
 * ADR 0176 to 0178 — the papers others sent that a workspace holds on to.
 *
 *   prints/<sp_…>.json   one paper: its text, what was read from it, what a person put right, and what is done
 */
import { randomBytes } from 'node:crypto';
import { NotFoundError } from '@xo/errors';
import { readBlocks, type Point, type Print, type Turned } from '@xo/small-print';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';

export const PRINTS = { loose: 60, kept: 1_000, text: 300_000, blocks: 1_500 } as const;
export interface KeptPrint {
  readonly schema: 'xo.print.v1';
  readonly printId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  /** What it is called here. */
  readonly name: string;
  readonly text: string;
  readonly file?: string;
  readonly sourceId?: string;
  /** Read by the server's OCR: letters may be wrong. */
  readonly ocr?: true;
  /** The text was cut: it was longer than is read. */
  readonly cut?: true;
  readonly print: Print;
  /** How long its paragraphs were when it was read: a name that was taken out since moves every place behind it. */
  readonly size: number;
  /** What a model of the workspace pointed at; every one stands in the paper. */
  readonly more: readonly Point[];
  readonly turned: Turned;
  /** What was seen to, and by whom. */
  readonly done: Readonly<Record<string, { readonly at: string; readonly by: string }>>;
  /** An assistant handed it over; a person takes it up. */
  readonly handed?: string;
  readonly kept?: { readonly at: string; readonly by: string };
  readonly ended?: { readonly at: string; readonly by: string };
  /** The version it came after. */
  readonly against?: string;
  /** A newer version is kept in its place. */
  readonly replaced?: string;
}
const state = (c: Pick<Where, 'workspace' | 'dataConfig'>) => workspaceStateStore(c.workspace, c.dataConfig);
export const newPrintId = (): string => `sp_${randomBytes(10).toString('hex')}`;
const ID = /^sp_[0-9a-f]{20}$/;
const key = (id: string): string => {
  if (!ID.test(id)) throw new NotFoundError('there is no such paper');
  return `prints/${id}.json`;
};
export async function getPrint(c: Pick<Where, 'workspace' | 'dataConfig'>, id: string): Promise<KeptPrint> {
  const r = await readDoc<KeptPrint>(state(c), key(id));
  if (r === undefined) throw new NotFoundError('there is no such paper');
  return sound(r);
}
export const sizeOf = (p: Pick<Print, 'blocks'>): number => p.blocks.reduce((n, b) => n + b.text.length + 1, 0);
/** Words in it were rewritten (somebody asked to be left out): it is read once more, so that every place is where it is said to be. */
function sound(r: KeptPrint): KeptPrint {
  if (sizeOf(r.print) === r.size) return r;
  const p = r.print;
  const print = readBlocks(p.blocks, {
    today: r.at.slice(0, 10),
    ours: p.parties.us.name !== undefined ? [p.parties.us.name] : [],
    turned: r.turned,
  });
  return { ...r, print: { ...print, name: p.name }, size: sizeOf(print), more: [] };
}
export const allPrints = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<KeptPrint[]> =>
  (await listDocs<KeptPrint>(state(c), 'prints')).map(sound).sort((a, b) => b.changed.localeCompare(a.changed));
/** Kept, and it still counts. */
export const inForce = (r: KeptPrint): boolean => r.kept !== undefined && r.ended === undefined && r.replaced === undefined;
export async function changePrint(
  c: Pick<Where, 'workspace' | 'dataConfig'>,
  id: string,
  f: (r: KeptPrint) => KeptPrint,
): Promise<KeptPrint> {
  const r = await updateDoc<KeptPrint>(state(c), c.workspace.workspaceId, key(id), (now) => {
    if (now === undefined) throw new NotFoundError('there is no such paper');
    return f(sound(now));
  });
  return r!;
}
export async function putPrint(c: Where, r: KeptPrint): Promise<KeptPrint> {
  await updateDoc<KeptPrint>(state(c), c.workspace.workspaceId, key(r.printId), () => r);
  // those nobody kept make room, the oldest first; one that is held against another stays with it
  const all = await allPrints(c);
  const needed = new Set(all.flatMap((x) => (x.against !== undefined ? [x.against] : [])));
  const loose = all.filter((x) => x.kept === undefined && x.printId !== r.printId && !needed.has(x.printId));
  for (const x of loose.slice(PRINTS.loose)) await state(c).delete(key(x.printId));
  return r;
}
export async function dropPrint(c: Pick<Where, 'workspace' | 'dataConfig'>, id: string): Promise<void> {
  await getPrint(c, id);
  await state(c).delete(key(id));
}
/** Every paper somebody kept: one finished piece of work, on the day it was kept. */
export const printsKept = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<readonly { readonly at: string }[]> =>
  (await allPrints(c)).flatMap((r) => (r.kept === undefined ? [] : [{ at: r.kept.at }]));
