/**
 * ADR 0128 — moving over: every piece of work that is still done in an assistant or by hand, where each of them stands, and what would
 * be lost if a subscription ended today. People put their own work on the list, in their own words; where it stands is worked out from
 * what XO does, and is said by nobody.
 *
 *   moving/list.json    the pieces of work, the subscriptions, and what each person says is still over there (counts, never what it is)
 */
import { randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recentRuns } from '../goals/runs.js';
import {
  constructedWorkflowsStore,
  planContextOf,
  type ConstructedEngineDeps,
  type ConstructedWorkflow,
} from '../routes/constructed-workflow-routes.js';
import { flowNow, listSides, standingOf } from '../side-by-side/service.js';
import { readDoc, updateDoc } from '../state/json-doc.js';
import { terms } from '../team-memory/lines.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const PLACES = ['claude', 'chatgpt', 'other', 'hand'] as const;
export type Place = (typeof PLACES)[number];
export const EVERY = ['day', 'week', 'two_weeks', 'month', 'quarter', 'year', 'now_and_then'] as const;
export type Every = (typeof EVERY)[number];
export const MOVING_LIMITS = { pieces: 300, atOnce: 30, plans: 40, words: 300, why: 300, name: 80 } as const;

export interface Piece {
  readonly pieceId: string;
  /** What is asked for, as the person who does it says it. */
  readonly words: string;
  readonly where: Place;
  /** The name of another assistant or program. */
  readonly app?: string;
  /** Whose work it is. */
  readonly person: string;
  readonly at: string;
  readonly every?: Every;
  /** How long it takes each time, by the person's own account. */
  readonly minutes?: number;
  /** Set where the person says which of XO's workflows does this. */
  readonly workflowId?: string;
  /** Workflows that only look like it. */
  readonly not?: readonly string[];
  /** It stays where it is, and why. */
  readonly stays?: { readonly why?: string; readonly by: string; readonly at: string };
  /** The last day it was asked for over there, by the person's own download. */
  readonly asked?: { readonly last: string; readonly seen: string };
  readonly letGo?: { readonly by: string; readonly at: string };
}
/** A subscription this business pays for. */
export interface Plan {
  readonly planId: string;
  readonly where: Exclude<Place, 'hand'>;
  readonly name: string;
  readonly seats?: number;
  /** What is paid each time it renews, for all of it. */
  readonly price?: { readonly amount: number; readonly currency: string };
  readonly renews: string;
  readonly every: 'month' | 'year';
  /** How many days before that somebody has to say so. */
  readonly notice: number;
  readonly by: string;
  readonly at: string;
}
/** What one person still has over there, counted in their own browser. */
export interface Left {
  readonly person: string;
  readonly where: Exclude<Place, 'hand'>;
  /** The newest day in the download it was counted in. */
  readonly newest: string;
  readonly at: string;
  /** Documents the assistant made that are in no download, only linked to, and are not kept here. */
  readonly links: number;
  /** Documents, lines and instructions that were in it and were not brought. */
  readonly documents: number;
  readonly lines: number;
  readonly howTos: number;
}
interface ListDoc {
  readonly schema: 'xo.moving.v1';
  readonly pieces: readonly Piece[];
  readonly plans: readonly Plan[];
  readonly left: readonly Left[];
}
const KEY = 'moving/list.json';
const EMPTY: ListDoc = { schema: 'xo.moving.v1', pieces: [], plans: [], left: [] };
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const newId = (p: string) => `${p}_${randomBytes(10).toString('hex')}`;
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
export const readList = async (c: Where): Promise<ListDoc> => (await readDoc<ListDoc>(store(c), KEY)) ?? EMPTY;
const change = async (c: Where, compute: (d: ListDoc) => ListDoc): Promise<ListDoc> =>
  (await updateDoc<ListDoc>(store(c), c.workspace.workspaceId, KEY, (cur) => compute(cur ?? EMPTY)))!;

/** Two ways of saying the same work: most of what the shorter one says, the other says too. */
export function alike(a: string, b: string): boolean {
  const [x, y] = [new Set(terms(a)), new Set(terms(b))];
  const [few, many] = x.size <= y.size ? [x, y] : [y, x];
  const shared = [...few].filter((t) => many.has(t)).length;
  return few.size >= 2 && shared >= 2 && shared / few.size >= 0.75;
}
export interface NewPiece {
  readonly words: string;
  readonly where: Place;
  readonly app?: string;
  readonly every?: Every;
  readonly minutes?: number;
  readonly asked?: { readonly last: string; readonly seen: string };
}
/** Puts work on the list. What the same person has on it already is brought up to date instead. */
export async function addPieces(
  c: Where,
  news: readonly NewPiece[],
  person: string,
  now = new Date(),
): Promise<{ added: number; here: number }> {
  let [added, here] = [0, 0];
  await change(c, (d) => {
    const pieces = [...d.pieces];
    [added, here] = [0, 0];
    for (const n of news) {
      const at = pieces.findIndex((p) => p.person === person && p.where === n.where && p.app === n.app && alike(p.words, n.words));
      if (at >= 0) {
        here++;
        pieces[at] = {
          ...pieces[at]!,
          ...(n.every !== undefined ? { every: n.every } : {}),
          ...(n.asked !== undefined ? { asked: n.asked } : {}),
        };
        continue;
      }
      if (pieces.length >= MOVING_LIMITS.pieces) return refuse(`the list holds up to ${MOVING_LIMITS.pieces} pieces of work`, 'full');
      pieces.push({ pieceId: newId('mv'), person, at: now.toISOString(), ...n });
      added++;
    }
    return { ...d, pieces };
  });
  return { added, here };
}
export interface PieceChange {
  readonly words?: string;
  readonly every?: Every | null;
  readonly minutes?: number | null;
  readonly stays?: { readonly why?: string } | null;
  readonly letGo?: boolean;
  readonly workflowId?: string | null;
  /** This workflow only looks like it. */
  readonly not?: string;
}
export async function changePiece(c: Where, id: string, i: PieceChange, by: string, now = new Date()): Promise<Piece> {
  let out: Piece | undefined;
  await change(c, (d) => {
    const cur = d.pieces.find((p) => p.pieceId === id);
    if (cur === undefined) throw new NotFoundError('no such piece of work');
    const { every, minutes, stays, letGo, workflowId, ...rest } = cur;
    const at = now.toISOString();
    const keep = <T>(said: T | null | undefined, was: T | undefined): T | undefined => (said === undefined ? was : (said ?? undefined));
    const next = {
      every: keep(i.every, every),
      minutes: keep(i.minutes, minutes),
      workflowId: i.not !== undefined && i.not === workflowId ? undefined : keep(i.workflowId, workflowId),
      stays:
        i.stays === undefined
          ? stays
          : i.stays === null
            ? undefined
            : { ...(i.stays.why !== undefined ? { why: i.stays.why } : {}), by, at },
      letGo: i.letGo === undefined ? letGo : i.letGo ? { by, at } : undefined,
    };
    out = {
      ...rest,
      ...(i.words !== undefined ? { words: i.words } : {}),
      ...(i.not !== undefined ? { not: [...new Set([...(cur.not ?? []), i.not])].slice(-20) } : {}),
      ...(next.every !== undefined ? { every: next.every } : {}),
      ...(next.minutes !== undefined ? { minutes: next.minutes } : {}),
      ...(next.workflowId !== undefined ? { workflowId: next.workflowId } : {}),
      ...(next.stays !== undefined ? { stays: next.stays } : {}),
      ...(next.letGo !== undefined ? { letGo: next.letGo } : {}),
    };
    return { ...d, pieces: d.pieces.map((p) => (p.pieceId === id ? out! : p)) };
  });
  return out!;
}
export const takeOffList = (c: Where, id: string): Promise<ListDoc> =>
  change(c, (d) => {
    if (!d.pieces.some((p) => p.pieceId === id)) throw new NotFoundError('no such piece of work');
    return { ...d, pieces: d.pieces.filter((p) => p.pieceId !== id) };
  });

export type NewPlan = Omit<Plan, 'planId' | 'by' | 'at'>;
export async function keepPlan(c: Where, i: NewPlan, by: string, id?: string, now = new Date()): Promise<Plan> {
  const plan: Plan = { ...i, planId: id ?? newId('sb'), by, at: now.toISOString() };
  await change(c, (d) => {
    if (id !== undefined && !d.plans.some((p) => p.planId === id)) throw new NotFoundError('no such subscription');
    if (id === undefined && d.plans.length >= MOVING_LIMITS.plans)
      return refuse(`up to ${MOVING_LIMITS.plans} subscriptions are kept`, 'full');
    return { ...d, plans: id === undefined ? [...d.plans, plan] : d.plans.map((p) => (p.planId === id ? plan : p)) };
  });
  return plan;
}
export const endPlan = (c: Where, id: string): Promise<ListDoc> =>
  change(c, (d) => {
    if (!d.plans.some((p) => p.planId === id)) throw new NotFoundError('no such subscription');
    return { ...d, plans: d.plans.filter((p) => p.planId !== id) };
  });
/** What a person's own browser counted in their own download; and the days their work on the list was last asked for there. */
export async function sayLeft(
  c: Where,
  i: Omit<Left, 'person' | 'at'> & { readonly asked: readonly { readonly pieceId: string; readonly last: string }[] },
  person: string,
  now = new Date(),
): Promise<void> {
  const { asked, ...counts } = i;
  await change(c, (d) => ({
    ...d,
    left: [...d.left.filter((l) => l.person !== person || l.where !== i.where), { ...counts, person, at: now.toISOString() }].slice(-2000),
    pieces: d.pieces.map((p) => {
      if (p.person !== person || p.where !== i.where) return p;
      const a = asked.find((x) => x.pieceId === p.pieceId);
      // not in it at all: whatever was known before still holds, up to the day the download goes to
      const last = a?.last ?? p.asked?.last;
      return last === undefined ? p : { ...p, asked: { last, seen: i.newest } };
    }),
  }));
}

// ---- where each stands ---------------------------------------------------------------------------------------------------------------

/**
 *   there      nothing here does it yet
 *   set_up     a workflow is made for it and has not run
 *   compared   it is held against the way it is done now (ADR 0124)
 *   here       XO does it
 *   let_go     and it is not asked for over there any more
 *   stays      a person said it stays where it is
 */
export type State = 'there' | 'set_up' | 'compared' | 'here' | 'let_go' | 'stays';
export interface Standing {
  readonly piece: Piece;
  readonly state: State;
  readonly workflow?: { readonly workflowId: string; readonly name: string; readonly since?: string; readonly guessed: boolean };
  readonly right?: { readonly inARow: number; readonly need: number };
  /** Times a month, by how often it comes back. */
  readonly perMonth: number;
}
const PER_MONTH: Readonly<Record<Every, number>> = {
  day: 21,
  week: 4.3,
  two_weeks: 2.2,
  month: 1,
  quarter: 1 / 3,
  year: 1 / 12,
  now_and_then: 0.5,
};
/** Said of nobody's minutes: work whose length nobody gave counts as a quarter of an hour when it is put in order. */
const USUAL = 15;
export const minutesAMonth = (s: Standing): number => s.perMonth * (s.piece.minutes ?? USUAL);

/** The workflow whose goal says most of what the piece of work says. */
function looksLike(p: Piece, flows: readonly ConstructedWorkflow[]): ConstructedWorkflow | undefined {
  const asked = new Set(terms(p.words));
  if (asked.size < 2) return undefined;
  return flows
    .filter((w) => p.not?.includes(w.workflowId) !== true)
    .map((w) => {
      const has = new Set(terms(`${w.name} ${w.goal.slice(0, 2000)}`));
      const shared = [...asked].filter((t) => has.has(t)).length;
      return { w, shared, score: shared / asked.size };
    })
    .filter((x) => x.shared >= 2 && x.score >= 0.6)
    .sort((a, b) => b.score - a.score || b.shared - a.shared)[0]?.w;
}
export async function standings(engine: ConstructedEngineDeps, c: Where, me: string, list?: ListDoc): Promise<Standing[]> {
  const d = list ?? (await readList(c));
  if (d.pieces.length === 0) return [];
  const flows = await constructedWorkflowsStore(c.workspace, c.dataConfig).list();
  const live = flows.filter((w) => w.replacedBy === undefined);
  const sides = await listSides(c);
  const ctx = planContextOf(engine, c.workspace, me);
  const known = new Map<string, Omit<Standing, 'piece' | 'perMonth'>>();
  const of = async (w: ConstructedWorkflow): Promise<Omit<Standing, 'piece' | 'perMonth'>> => {
    const have = known.get(w.workflowId);
    if (have !== undefined) return have;
    const side = sides.find((s) => s.ended === undefined && flowNow(s, flows)?.workflowId === w.workflowId);
    const took = sides.find((s) => s.ended?.how === 'took_over' && flowNow(s, flows)?.workflowId === w.workflowId);
    const st = side !== undefined ? standingOf(side, w) : undefined;
    const runs = await recentRuns(ctx, w.workflowId, 100).catch(() => []);
    const since = took?.ended?.at ?? runs.at(-1)?.at;
    const out = {
      state: side !== undefined ? ('compared' as const) : since !== undefined ? ('here' as const) : ('set_up' as const),
      workflow: { workflowId: w.workflowId, name: w.name, ...(since !== undefined ? { since } : {}), guessed: false },
      ...(side !== undefined && st !== undefined ? { right: { inARow: st.inARow, need: side.need } } : {}),
    };
    known.set(w.workflowId, out);
    return out;
  };
  return Promise.all(
    d.pieces.map(async (piece): Promise<Standing> => {
      const perMonth = PER_MONTH[piece.every ?? 'now_and_then'];
      const said = piece.workflowId !== undefined ? flowHere(piece.workflowId, flows, live) : undefined;
      const w = said ?? looksLike(piece, live);
      const at = w === undefined ? { state: 'there' as const } : await of(w);
      const workflow = 'workflow' in at && at.workflow !== undefined ? { ...at.workflow, guessed: said === undefined } : undefined;
      const since = workflow?.since?.slice(0, 10);
      // XO does it, and a download that goes further than that day does not ask for it after it
      const quiet =
        at.state === 'here' && since !== undefined && piece.asked !== undefined && piece.asked.seen > since && piece.asked.last <= since;
      const state: State = piece.stays !== undefined ? 'stays' : piece.letGo !== undefined || quiet ? 'let_go' : at.state;
      return { piece, perMonth, ...at, ...(workflow !== undefined ? { workflow } : {}), state };
    }),
  );
}
/** A workflow by its id, or the one that took its place. */
function flowHere(
  id: string,
  flows: readonly ConstructedWorkflow[],
  live: readonly ConstructedWorkflow[],
): ConstructedWorkflow | undefined {
  let w = flows.find((x) => x.workflowId === id);
  for (let i = 0; i < 50 && w?.replacedBy !== undefined; i++) w = flows.find((x) => x.workflowId === w!.replacedBy!.workflowId);
  return live.find((x) => x.workflowId === w?.workflowId);
}
/** What to do next with each, the most time first: what nothing here does yet, unless something is nearly through. */
export function nextOf(all: readonly Standing[]): Standing | undefined {
  const by = (a: Standing, b: Standing) => minutesAMonth(b) - minutesAMonth(a) || a.piece.at.localeCompare(b.piece.at);
  const near = all
    .filter((s) => s.state === 'compared' && s.right !== undefined && s.right.inARow > 0)
    .sort((a, b) => b.right!.inARow / b.right!.need - a.right!.inARow / a.right!.need)[0];
  return (
    near ??
    all.filter((s) => s.state === 'set_up').sort(by)[0] ??
    all.filter((s) => s.state === 'there' && s.piece.where !== 'hand').sort(by)[0] ??
    all.filter((s) => s.state === 'there').sort(by)[0]
  );
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** The next day it renews, from today on. */
export function renewsOn(p: Pick<Plan, 'renews' | 'every'>, today: string): string {
  const [y, m, day] = p.renews.split('-').map(Number) as [number, number, number];
  for (let k = 0; k < 1200; k++) {
    const months = m - 1 + (p.every === 'year' ? 12 * k : k);
    const last = new Date(Date.UTC(y, months + 1, 0)).getUTCDate();
    const at = iso(new Date(Date.UTC(y, months, Math.min(day, last))));
    if (at >= today) return at;
  }
  return p.renews;
}
export interface PlanStanding {
  readonly plan: Plan;
  readonly renews: string;
  /** The last day to say so. */
  readonly decideBy: string;
  readonly days: number;
  /** Work on the list that is still done there, whoever does it, and work that stays there. */
  readonly still: number;
  readonly stays: number;
  readonly moved: number;
  readonly left: { readonly links: number; readonly documents: number; readonly lines: number; readonly howTos: number };
  /** People whose own download was counted. */
  readonly counted: number;
  /** Near enough to be told about it. */
  readonly soon: boolean;
}
export function planStandings(d: ListDoc, all: readonly Standing[], now = new Date()): PlanStanding[] {
  const today = iso(now);
  return d.plans
    .map((plan) => {
      const mine = (p: Piece) =>
        p.where === plan.where && (plan.where !== 'other' || (p.app ?? '').toLowerCase() === plan.name.toLowerCase());
      const here = all.filter((s) => mine(s.piece));
      const left = d.left.filter((l) => l.where === plan.where && plan.where !== 'other');
      const renews = renewsOn(plan, today);
      const decideBy = iso(new Date(Date.parse(renews) - plan.notice * 86_400_000));
      const days = Math.round((Date.parse(decideBy) - Date.parse(today)) / 86_400_000);
      const sum = (k: 'links' | 'documents' | 'lines' | 'howTos') => left.reduce((n, l) => n + l[k], 0);
      return {
        plan,
        renews,
        decideBy,
        days,
        still: here.filter((s) => s.state !== 'let_go' && s.state !== 'stays').length,
        stays: here.filter((s) => s.state === 'stays').length,
        moved: here.filter((s) => s.state === 'let_go').length,
        left: { links: sum('links'), documents: sum('documents'), lines: sum('lines'), howTos: sum('howTos') },
        counted: left.length,
        soon: days <= (plan.every === 'year' ? 45 : 7),
      };
    })
    .sort((a, b) => a.decideBy.localeCompare(b.decideBy));
}
/** For the morning's brief and Home: subscriptions to decide about soon. */
export async function movingFor(engine: ConstructedEngineDeps, c: Where, me: string, now = new Date()): Promise<PlanStanding[]> {
  const d = await readList(c);
  return d.plans.length === 0
    ? []
    : planStandings(d, await standings(engine, c, me, d), now).filter((p) => p.soon && p.plan.every !== 'month');
}
/** The same without where the work stands, for a page that is opened often. */
export const renewingSoon = async (c: Where, now = new Date()): Promise<{ readonly name: string; readonly decideBy: string }[]> =>
  planStandings(await readList(c), [], now)
    .filter((p) => p.soon && p.plan.every !== 'month')
    .map((p) => ({ name: p.plan.name, decideBy: p.decideBy }));
