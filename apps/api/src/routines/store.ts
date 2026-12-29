/**
 * ADR 0168 to 0171 — the routines of a workspace, and what was done of them.
 *
 *   routines/<rt_…>.json                 one routine: its steps, when it comes round, and what people raised
 *   routine-runs/<rt_…>/<YYYY-MM>.json   everything that was gone through in a month, with the steps as they stood then
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Run, Step, When } from '@xo/routines';
import { NotFoundError } from '@xo/errors';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';

export const ROUTINES = { kept: 200, past: 20, matters: 200, runs: 900, hands: 20, files: 4, bytes: 15 * 1024 * 1024, back: 62 } as const;
export const DO_PUBLIC_PREFIX = '/do/';

/** Something somebody wants others to know, and what came of it. */
export interface Matter {
  readonly id: string;
  readonly at: string;
  readonly day: string;
  readonly runId: string;
  readonly who?: string;
  /** The step it was said at, and its words then. */
  readonly step?: string;
  readonly about?: string;
  readonly text: string;
  /** What it showed: "8.1 °C, should be below 5 °C". */
  readonly shown?: string;
  readonly answer?: { readonly at: string; readonly by: string; readonly text: string };
  /** Nothing has to come of it. */
  readonly settled?: { readonly at: string; readonly by: string };
}
export interface KeptRun extends Run {
  /** Who lent a hand, each with the mark their page carries in place of their name. */
  readonly hands?: Readonly<Record<string, string>>;
}
export interface KeptRoutine {
  readonly schema: 'xo.routine.v1';
  readonly routineId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  readonly name: string;
  /** Nobody said what it is called. */
  readonly unnamed?: true;
  readonly steps: readonly Step[];
  /** Goes up with every change to the steps, so that a day is read with the steps it had. */
  readonly version: number;
  readonly when: When;
  /** It comes round, and nobody said which day: "once a week". */
  readonly often?: string;
  /** Nobody said when: a person is asked. */
  readonly whenever?: true;
  readonly who?: string;
  readonly needs?: string;
  readonly left: readonly string[];
  /** A list was asked for and no steps were named: ideas are offered. */
  readonly wanted?: true;
  /** What is still offered of them; they are on no list. */
  readonly ideas?: readonly Step[];
  readonly ideasByModel?: true;
  readonly handed?: string;
  /** People here go through it: the page is open. */
  readonly kept?: { readonly at: string; readonly by: string; readonly day: string };
  readonly ended?: { readonly at: string; readonly by: string };
  readonly secret: string;
  readonly matters: readonly Matter[];
  /** Suggestions that were turned down. */
  readonly no: readonly string[];
  readonly past: readonly {
    readonly at: string;
    readonly was: Pick<KeptRoutine, 'steps' | 'when' | 'name' | 'unnamed' | 'often' | 'whenever' | 'who'>;
  }[];
  readonly seen?: string;
}
export interface Month {
  readonly schema: 'xo.routine-runs.v1';
  readonly routineId: string;
  readonly month: string;
  readonly steps: Readonly<Record<string, readonly Step[]>>;
  readonly runs: readonly KeptRun[];
}
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newRoutineId = (): string => `rt_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
const ID = /^rt_[0-9a-f]{20}$/;
export const routineKey = (id: string): string => {
  if (!ID.test(id)) throw new NotFoundError('there is no such routine');
  return `routines/${id}.json`;
};
export async function getRoutine(c: Where, id: string): Promise<KeptRoutine> {
  const r = await readDoc<KeptRoutine>(state(c), routineKey(id));
  if (r === undefined) throw new NotFoundError('there is no such routine');
  return r;
}
export const allRoutines = async (c: Where): Promise<KeptRoutine[]> =>
  (await listDocs<KeptRoutine>(state(c), 'routines')).sort((a, b) => b.changed.localeCompare(a.changed));
export async function changeRoutine(c: Where, id: string, f: (r: KeptRoutine) => KeptRoutine | Promise<KeptRoutine>): Promise<KeptRoutine> {
  const r = await updateDoc<KeptRoutine>(state(c), c.workspace.workspaceId, routineKey(id), async (now) => {
    if (now === undefined) throw new NotFoundError('there is no such routine');
    return f(now);
  });
  return r!;
}
export async function keepRoutine(c: Where, r: KeptRoutine): Promise<KeptRoutine> {
  await updateDoc<KeptRoutine>(state(c), c.workspace.workspaceId, routineKey(r.routineId), () => r);
  // those nobody kept make room, the oldest first
  const loose = (await allRoutines(c)).filter((x) => x.kept === undefined && x.routineId !== r.routineId);
  for (const x of loose.slice(ROUTINES.kept)) await state(c).delete(routineKey(x.routineId));
  return r;
}

// ---- what was done ---------------------------------------------------------------------------------------------------------------------------

export const newRunId = (day: string): string => `u${day.slice(0, 4)}${day.slice(5, 7)}${randomBytes(6).toString('hex')}`;
export const isRunId = (v: string): boolean => /^u\d{6}[0-9a-f]{12}$/.test(v);
const monthOfRun = (id: string): string => `${id.slice(1, 5)}-${id.slice(5, 7)}`;
const monthKey = (id: string, month: string): string => {
  if (!ID.test(id) || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new NotFoundError('there is no such routine');
  return `routine-runs/${id}/${month}.json`;
};
export const readMonth = (c: Where, id: string, month: string): Promise<Month | undefined> => readDoc<Month>(state(c), monthKey(id, month));
export async function changeMonth(
  c: Where,
  r: KeptRoutine,
  month: string,
  f: (runs: readonly KeptRun[]) => readonly KeptRun[],
): Promise<Month> {
  const m = await updateDoc<Month>(state(c), c.workspace.workspaceId, monthKey(r.routineId, month), (now) => {
    const runs = f(now?.runs ?? []);
    return {
      schema: 'xo.routine-runs.v1',
      routineId: r.routineId,
      month,
      steps: { ...now?.steps, ...(now?.steps[r.version] === undefined ? { [r.version]: r.steps } : {}) },
      runs: runs.slice(-ROUTINES.runs),
    };
  });
  return m!;
}
/** The months from one day to another, the newest last. */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  for (let i = 0; i < 60; i++) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > to.slice(0, 7)) break;
    out.push(k);
    if (++m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}
export interface Done {
  readonly runs: readonly KeptRun[];
  /** The steps a run was gone through with. */
  readonly stepsOf: (r: Pick<Run, 'version'> & { readonly id: string }) => readonly Step[];
}
export async function runsBetween(c: Where, r: KeptRoutine, from: string, to: string): Promise<Done> {
  const all: KeptRun[] = [];
  const steps = new Map<string, readonly Step[]>();
  for (const m of monthsOf(from, to)) {
    const d = await readMonth(c, r.routineId, m);
    if (d === undefined) continue;
    for (const [v, s] of Object.entries(d.steps)) steps.set(v, s);
    all.push(...d.runs.filter((x) => x.day >= from && x.day <= to));
  }
  return { runs: all, stepsOf: (x) => steps.get(String(x.version)) ?? r.steps };
}
export async function getRun(
  c: Where,
  r: KeptRoutine,
  id: string,
): Promise<{ readonly run: KeptRun; readonly steps: readonly Step[] } | undefined> {
  if (!isRunId(id)) return undefined;
  const d = await readMonth(c, r.routineId, monthOfRun(id));
  const run = d?.runs.find((x) => x.id === id);
  return run === undefined ? undefined : { run, steps: d!.steps[run.version] ?? r.steps };
}
export async function changeRun(c: Where, r: KeptRoutine, id: string, f: (x: KeptRun) => KeptRun): Promise<KeptRun> {
  let got: KeptRun | undefined;
  await changeMonth(c, r, monthOfRun(id), (runs) =>
    runs.map((x) => {
      if (x.id !== id) return x;
      got = f(x);
      return got;
    }),
  );
  if (got === undefined) throw new NotFoundError('there is no such run');
  return got;
}
export async function forgetRuns(c: Where, id: string): Promise<void> {
  if (!ID.test(id)) return;
  const keys = await state(c).list(`routine-runs/${id}/`);
  if (keys.ok) for (const k of keys.value) await state(c).delete(k);
}
/** Every month of every routine in which something was gone through to its end: one finished piece of work each. */
export async function monthsUsed(c: Where): Promise<readonly { readonly at: string }[]> {
  const keys = await state(c).list('routine-runs/');
  if (!keys.ok) return [];
  const out: { at: string }[] = [];
  for (const k of keys.value) {
    const d = await readDoc<Month>(state(c), k);
    const first = d?.runs.flatMap((x) => (x.done !== undefined && x.closed === undefined ? [x.done] : [])).sort()[0];
    if (first !== undefined) out.push({ at: first });
  }
  return out;
}

// ---- the link --------------------------------------------------------------------------------------------------------------------------------

const mac = (r: Pick<KeptRoutine, 'routineId' | 'secret'>, run: string): string =>
  createHmac('sha256', r.secret).update(`${r.routineId}.${run}`).digest('base64url');
/** The page of a routine, or of one run of it: for one new colleague, say. */
export const pathFor = (c: Where, r: Pick<KeptRoutine, 'routineId' | 'secret'>, run = 'all'): string =>
  `${DO_PUBLIC_PREFIX}${c.workspace.workspaceId}.${r.routineId}.${run}.${mac(r, run)}`;
export interface Opened {
  readonly c: Where;
  readonly r: KeptRoutine;
  /** The only run this link opens. */
  readonly run?: string;
}
/** What a link opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openRoutine(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', routineId = '', run = '', given = '', ...rest] = token.split('.');
  if (rest.length > 0 || !ID.test(routineId) || (run !== 'all' && !isRunId(run)) || !/^[A-Za-z0-9_-]{43}$/.test(given)) return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const r = await readDoc<KeptRoutine>(state(c), routineKey(routineId));
  if (r === undefined) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(r, run))];
  if (a.length !== b.length || !timingSafeEqual(a, b) || r.ended !== undefined || r.kept === undefined) return undefined;
  return { c, r, ...(run !== 'all' ? { run } : {}) };
}
