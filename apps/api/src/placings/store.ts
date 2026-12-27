/**
 * ADR 0148 to 0151 — the plans of a workspace: who goes where and when, as it stands, with the rules it was worked out under.
 *
 *   placings/<pc_…>.json     the plan as it was said and changed, who is where, what a person here put or took by hand, and each time it
 *                            was sent to the people in it
 *
 * Who is on it is read from its list each time; the names are kept beside it, so that a plan can still be read when somebody has left.
 */
import { randomBytes } from 'node:crypto';
import { NotFoundError } from '@xo/errors';
import type { Placed, PlanSpec, ReadPlan } from '@xo/placing';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';

export const PLANS = { kept: 200, past: 12, sends: 60 } as const;

export interface Kept {
  readonly spec: PlanSpec;
  readonly placed: Placed;
  /** Put there, and taken off, by somebody here: XO moves neither. */
  readonly pins: Placed;
  readonly barred: Placed;
  /** What they said when they were asked: a column that stands beside the list for this plan alone, so that the list does not fill up with weeks. */
  readonly heard?: { readonly column: string; readonly at: string; readonly values: Readonly<Record<string, string>> };
}
export interface Sent {
  readonly no: number;
  readonly at: string;
  readonly by: string;
  readonly jobId?: string;
  /** Only those for whom something is new. */
  readonly changed?: true;
  /** Who gets a letter: the rows of their list. */
  readonly to: readonly string[];
  /** What each of them was told: the lines of the letter, and the places alone, to see later what is new. */
  readonly parts: Readonly<Record<string, readonly string[]>>;
  readonly told: Readonly<Record<string, readonly string[]>>;
  readonly news?: Readonly<Record<string, string>>;
}
export interface Placing extends Kept {
  readonly schema: 'xo.placing.v1';
  readonly placingId: string;
  readonly asked: string;
  readonly by: string;
  readonly at: string;
  readonly timezone: string;
  readonly changed: string;
  /** Everybody it has known, by their id. */
  readonly names: Readonly<Record<string, string>>;
  readonly guessed: ReadPlan['guessed'];
  readonly unknown: readonly string[];
  readonly twice: readonly string[];
  readonly doubts: readonly string[];
  readonly lists?: readonly string[];
  /** A model said the request again in words XO reads. */
  readonly byModel?: true;
  /** No other plan under these rules leaves fewer places empty: it was counted. */
  readonly best: boolean;
  /** A person here says that this is the one. */
  readonly used?: { readonly at: string; readonly by: string };
  readonly past: readonly (Kept & { readonly at: string })[];
  readonly sends: readonly Sent[];
  /** The plan before it: "the same again next week". */
  readonly after?: string;
  /** They were asked when they can, on pages of their own (ADR 0146). */
  readonly gatherId?: string;
}
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newPlacingId = (): string => `pc_${randomBytes(10).toString('hex')}`;
export const placingKey = (id: string): string => {
  if (!/^pc_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('there is no such plan');
  return `placings/${id}.json`;
};
export async function getPlacing(c: Where, id: string): Promise<Placing> {
  const p = await readDoc<Placing>(state(c), placingKey(id));
  if (p === undefined) throw new NotFoundError('there is no such plan');
  return p;
}
export const allPlacings = async (c: Where): Promise<Placing[]> =>
  (await listDocs<Placing>(state(c), 'placings')).sort((a, b) => b.changed.localeCompare(a.changed));
export async function changePlacing(c: Where, id: string, f: (p: Placing) => Placing | Promise<Placing>): Promise<Placing> {
  const p = await updateDoc<Placing>(state(c), c.workspace.workspaceId, placingKey(id), async (now) => {
    if (now === undefined) throw new NotFoundError('there is no such plan');
    return f(now);
  });
  return p!;
}
export async function keepPlacing(c: Where, p: Placing): Promise<Placing> {
  await updateDoc<Placing>(state(c), c.workspace.workspaceId, placingKey(p.placingId), () => p);
  // plans nobody took up make room, the oldest first; one that is used, or was sent, stays
  const all = await allPlacings(c);
  for (const x of all.slice(PLANS.kept).filter((y) => y.used === undefined && y.sends.length === 0 && y.placingId !== p.placingId))
    await state(c).delete(placingKey(x.placingId));
  return p;
}
