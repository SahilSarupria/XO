/**
 * ADR 0152 to 0155 — the plans of a workspace that lead to a day.
 *
 *   roads/<rd_…>.json     the steps as they stand, what they were before, who was written to, and what people said on their own pages
 *
 * Nothing here is worked out ahead: how much time is left is counted anew each time somebody looks.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NotFoundError } from '@xo/errors';
import type { Road, RoadRead } from '@xo/roads';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';

export const ROADS = { kept: 200, past: 12, rounds: 60, news: 60 } as const;
export const STEPS_PUBLIC_PREFIX = '/steps/';

export interface News {
  readonly at: string;
  readonly who: string;
  readonly step: string;
  readonly did: 'done' | 'ok' | 'until' | 'stuck' | 'undone';
  readonly until?: string;
  readonly why?: string;
}
/** One time people were written to: asked how far they are, or told their steps. */
export interface Round {
  readonly no: number;
  readonly at: string;
  readonly by: string;
  readonly jobId?: string;
  /** The rows of their list. */
  readonly to: readonly string[];
  readonly steps: Readonly<Record<string, readonly string[]>>;
  readonly pages: Readonly<Record<string, string>>;
}
export interface KeptRoad extends Road {
  readonly schema: 'xo.road.v1';
  readonly roadId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  /** What it was read from, or asked for with. */
  readonly asked: string;
  readonly how: 'brought' | 'said' | 'again';
  readonly guessed: RoadRead['guessed'];
  readonly skipped: readonly string[];
  readonly unknown: readonly string[];
  readonly unused: readonly string[];
  /** A model suggested the steps, or read what the program could not. */
  readonly byModel?: true;
  /** The assistant that handed it over; it waits for a person to take it up. */
  readonly handed?: string;
  /** A person here says that this is the plan. */
  readonly used?: { readonly at: string; readonly by: string };
  readonly ended?: { readonly at: string; readonly by: string };
  readonly past: readonly { readonly at: string; readonly road: Road }[];
  /** The key the links of its people are made with. */
  readonly secret: string;
  readonly rounds: readonly Round[];
  readonly news: readonly News[];
  /** News up to then has been seen. */
  readonly seen?: string;
  /** The plan it was made from. */
  readonly from?: string;
}
export const roadOf = (r: Road): Road => ({
  name: r.name,
  ...(r.day !== undefined ? { day: r.day } : {}),
  ...(r.before === true ? { before: true as const } : {}),
  start: r.start,
  work: r.work,
  closed: r.closed,
  steps: r.steps,
});
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newRoadId = (): string => `rd_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
export const roadKey = (id: string): string => {
  if (!/^rd_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('there is no such plan');
  return `roads/${id}.json`;
};
export async function getRoad(c: Where, id: string): Promise<KeptRoad> {
  const r = await readDoc<KeptRoad>(state(c), roadKey(id));
  if (r === undefined) throw new NotFoundError('there is no such plan');
  return r;
}
export const allRoads = async (c: Where): Promise<KeptRoad[]> =>
  (await listDocs<KeptRoad>(state(c), 'roads')).sort((a, b) => b.changed.localeCompare(a.changed));
export async function changeRoad(c: Where, id: string, f: (r: KeptRoad) => KeptRoad | Promise<KeptRoad>): Promise<KeptRoad> {
  const r = await updateDoc<KeptRoad>(state(c), c.workspace.workspaceId, roadKey(id), async (now) => {
    if (now === undefined) throw new NotFoundError('there is no such plan');
    return f(now);
  });
  return r!;
}
export async function keepRoad(c: Where, r: KeptRoad): Promise<KeptRoad> {
  await updateDoc<KeptRoad>(state(c), c.workspace.workspaceId, roadKey(r.roadId), () => r);
  // plans nobody took up make room, the oldest first
  const all = await allRoads(c);
  for (const x of all.slice(ROADS.kept).filter((y) => y.used === undefined && y.rounds.length === 0 && y.roadId !== r.roadId))
    await state(c).delete(roadKey(x.roadId));
  return r;
}

// ---- links ----------------------------------------------------------------------------------------------------------------------------------

/** Somebody of a plan, by what they are called there. */
export const personKey = (name: string): string => `p${createHash('sha256').update(name.trim().toLowerCase()).digest('hex').slice(0, 16)}`;
const mac = (r: Pick<KeptRoad, 'roadId' | 'secret'>, person: string): string =>
  createHmac('sha256', r.secret).update(`${r.roadId}.${person}`).digest('base64url');
export const pathFor = (c: Where, r: Pick<KeptRoad, 'roadId' | 'secret'>, name: string): string =>
  `${STEPS_PUBLIC_PREFIX}${c.workspace.workspaceId}.${r.roadId}.${personKey(name)}.${mac(r, personKey(name))}`;
export interface Opened {
  readonly c: Where;
  readonly r: KeptRoad;
  readonly who: string;
}
/** What a link opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openSteps(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', roadId = '', person = '', given = '', ...rest] = token.split('.');
  if (rest.length > 0 || !/^rd_[0-9a-f]{20}$/.test(roadId) || !/^p[0-9a-f]{16}$/.test(person) || !/^[A-Za-z0-9_-]{43}$/.test(given))
    return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const r = await readDoc<KeptRoad>(state(c), roadKey(roadId));
  if (r === undefined) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(r, person))];
  if (a.length !== b.length || !timingSafeEqual(a, b) || r.ended !== undefined) return undefined;
  const who = [...new Set(r.steps.flatMap((s) => s.who))].find((n) => personKey(n) === person);
  return who === undefined ? undefined : { c, r, who };
}
