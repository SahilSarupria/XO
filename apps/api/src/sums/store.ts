/**
 * ADR 0160 to 0163 — the sums of a workspace.
 *
 *   sums/<su_…>.json     the numbers with where each comes from, how the lines are made of them, what was asked for, the page for customers and who asked there
 *
 * What a sum comes to is never kept as a fact: it is worked out each time somebody looks.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NotFoundError } from '@xo/errors';
import type { Board, Sum } from '@xo/reckoning';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export const SUMS = { kept: 200, past: 20, enquiries: 300, ask: 6 } as const;
export const PRICE_PUBLIC_PREFIX = '/price/';

/** What somebody outside may set, and how far. */
export interface Asked {
  readonly id: string;
  readonly label?: string;
  readonly low?: number;
  readonly high?: number;
}
/** The page customers see: a few numbers to set, and what that would cost. How it is worked out never stands on it. */
export interface PricePage {
  readonly secret: string;
  readonly on: boolean;
  readonly at: string;
  readonly by: string;
  readonly title: string;
  readonly note?: string;
  readonly asks: readonly Asked[];
}
export interface Enquiry {
  readonly id: string;
  readonly at: string;
  readonly name: string;
  readonly contact: string;
  readonly note?: string;
  readonly given: Readonly<Record<string, number>>;
  /** What the page said it would cost, in words, and what they had set. */
  readonly answer: string;
  readonly set: readonly { readonly label: string; readonly words: string }[];
  readonly seen?: { readonly at: string; readonly by: string };
  readonly draftId?: string;
}
export interface KeptSum {
  readonly schema: 'xo.sum.v1';
  readonly sumId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  readonly asked: string;
  readonly how: 'said' | 'formulas' | 'sorted' | 'used' | 'handed';
  /** The assistant that handed it over. */
  readonly handed?: string;
  /** A model wrote the lines, and a program worked them out. */
  readonly byModel?: true;
  readonly sum: Sum;
  /** The numbers of the words as chips, for whoever wants to put them elsewhere. */
  readonly board?: Board;
  /** XO laid the numbers out by itself, and nobody said yet that this is right. */
  readonly unsure?: true;
  readonly past: readonly { readonly at: string; readonly sum: Sum; readonly board?: Board }[];
  /** Kept as a calculator of the team. */
  readonly kept?: { readonly at: string; readonly by: string };
  /** The calculator it was worked out with. */
  readonly from?: string;
  readonly page?: PricePage;
  readonly enquiries: readonly Enquiry[];
}
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newSumId = (): string => `su_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
export const sumKey = (id: string): string => {
  if (!/^su_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('there is no such sum');
  return `sums/${id}.json`;
};
export async function getSum(c: Where, id: string): Promise<KeptSum> {
  const r = await readDoc<KeptSum>(state(c), sumKey(id));
  if (r === undefined) throw new NotFoundError('there is no such sum');
  return r;
}
export const allSums = async (c: Where): Promise<KeptSum[]> =>
  (await listDocs<KeptSum>(state(c), 'sums')).sort((a, b) => b.changed.localeCompare(a.changed));
export async function changeSum(c: Where, id: string, f: (r: KeptSum) => KeptSum): Promise<KeptSum> {
  const r = await updateDoc<KeptSum>(state(c), c.workspace.workspaceId, sumKey(id), (now) => {
    if (now === undefined) throw new NotFoundError('there is no such sum');
    return f(now);
  });
  return r!;
}
export async function keepSum(c: Where, r: KeptSum): Promise<KeptSum> {
  await updateDoc<KeptSum>(state(c), c.workspace.workspaceId, sumKey(r.sumId), () => r);
  // sums nobody kept make room, the oldest first; a calculator and whoever asked there stay
  const loose = (await allSums(c)).filter((x) => x.kept === undefined && x.enquiries.length === 0 && x.sumId !== r.sumId);
  for (const x of loose.slice(SUMS.kept)) await state(c).delete(sumKey(x.sumId));
  return r;
}

// ---- the link of a page ----------------------------------------------------------------------------------------------------------------------

const mac = (id: string, secret: string): string => createHmac('sha256', secret).update(id).digest('base64url');
export const pricePath = (c: Where, r: Pick<KeptSum, 'sumId'>, secret: string): string =>
  `${PRICE_PUBLIC_PREFIX}${c.workspace.workspaceId}.${r.sumId}.${mac(r.sumId, secret)}`;
export interface Opened {
  readonly c: Where;
  readonly r: KeptSum;
  readonly page: PricePage;
}
/** What a link opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openPrice(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', sumId = '', given = '', ...rest] = token.split('.');
  if (rest.length > 0 || !/^su_[0-9a-f]{20}$/.test(sumId) || !/^[A-Za-z0-9_-]{43}$/.test(given)) return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const r = await readDoc<KeptSum>(state(c), sumKey(sumId));
  if (r?.page === undefined || !r.page.on) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(sumId, r.page.secret))];
  return a.length !== b.length || !timingSafeEqual(a, b) ? undefined : { c, r, page: r.page };
}
