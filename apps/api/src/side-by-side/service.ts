/**
 * ADR 0124 — a piece of work XO could do, done next to the way it is done today. Each time, the person hands over the result they have;
 * XO works out its own (the runtime's preview: nothing is sent, changed or called), and only what differs is kept, never either result.
 *
 *   side-by-side/<sbs_…>.json   one comparison: the workflow, how it is done today, and every time it was held against XO
 *
 * XO does not decide that it is ready. It counts the times a person found it right, and a person lets it take over. Until then, where they
 * asked for that, the workflow starts nothing for real.
 */
import { createHash, randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import {
  compareBest,
  gridOf,
  gridsIn,
  kindOf,
  standing,
  type Compared,
  type Grid,
  type Judged,
  type Right,
  type Standing,
  type Time,
} from '@xo/side-by-side';
import { asPipeline } from '@xo/understanding';
import { engineDir, serially } from '../constructed/engine.js';
import { documentInputOf } from '../document-fields/input.js';
import { readBatch, takeAsSeen, type PlanContext } from '../goals/operations.js';
import { dryRunPlan, readTriggerState, recentRuns, writeTriggerState, type PlanWorkflowRef } from '../goals/runs.js';
import { currentSources } from '../goals/workspace-view.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const TODAY = ['claude', 'chatgpt', 'other', 'hand'] as const;
export type Today = (typeof TODAY)[number];
export const SIDE_LIMITS = { open: 50, times: 60, differences: 300, text: 500_000, file: 5 * 1024 * 1024, need: 10 } as const;

export interface KeptTime extends Time {
  readonly by: string;
  /** The assistant that handed its result over itself; absent when a person did. */
  readonly app?: string;
  /** The day the work was for. */
  readonly asOf: string;
  readonly differences: readonly (Judged & { readonly saidBy?: string; readonly saidAt?: string })[];
  readonly found: Omit<Compared, 'differences'>;
  /** What XO could not work out without doing it for real, in its own words. */
  readonly cannot?: readonly string[];
}
export interface SideBySide {
  readonly schema: 'xo.side-by-side.v1';
  readonly sideId: string;
  /** The workflow, and those that took its place since, the latest last. */
  readonly workflows: readonly string[];
  readonly today: Today;
  /** Times in a row XO has to be right before it says so. */
  readonly need: number;
  /** Nothing starts for real until it is let. */
  readonly holds: boolean;
  /** XO switched the automatic starts off when this began, and switches them on again. */
  readonly paused?: true;
  readonly by: string;
  readonly at: string;
  readonly times: readonly KeptTime[];
  readonly takenOut?: number;
  readonly ended?: {
    readonly how: 'took_over' | 'stopped';
    readonly by: string;
    readonly at: string;
    readonly inARow: number;
    /** Let before it had been right as often as was asked for. */
    readonly early?: true;
  };
}
/** What this needs to know of a workflow. */
export interface Flow extends PlanWorkflowRef {
  readonly name: string;
  readonly digest: string;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const DIR = 'side-by-side';
const keyOf = (id: string) => {
  if (!/^sbs_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such comparison');
  return `${DIR}/${id}.json`;
};
export const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const wrong = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const newId = (p: string) => `${p}_${randomBytes(10).toString('hex')}`;
const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 32);

export const listSides = async (c: Where): Promise<SideBySide[]> =>
  (await listDocs<SideBySide>(store(c), DIR)).sort((a, b) => b.at.localeCompare(a.at));
export async function getSide(c: Where, id: string): Promise<SideBySide> {
  const s = await readDoc<SideBySide>(store(c), keyOf(id));
  if (s === undefined) throw new NotFoundError('no such comparison');
  return s;
}
/** The workflow this is about now: the one it began with, or the changed version that took its place. */
export const flowNow = <F extends { readonly workflowId: string }>(s: SideBySide, flows: readonly F[]): F | undefined =>
  flows.find((f) => f.workflowId === s.workflows.at(-1));
/** A changed version took the workflow's place: what is being compared goes on with it, and counts from the start. */
export async function carryOn(c: Where, was: string, now: string): Promise<void> {
  for (const s of await listSides(c))
    if (s.workflows.at(-1) === was && s.ended === undefined)
      await change(c, s.sideId, (cur) => ({ ...cur, workflows: [...cur.workflows, now] }));
}
export const standingOf = (s: SideBySide, wf: Pick<Flow, 'digest'> | undefined): Standing => standing(s.times, wf?.digest ?? '', s.need);
export const onlyNew = (wf: PlanWorkflowRef): boolean =>
  wf.trace.plan !== undefined && asPipeline(wf.trace.plan).stages.some((x) => x.op === 'documents' && x.onlyNew === true);

export async function begin(
  c: PlanContext,
  wf: Flow,
  i: { readonly today: Today; readonly need: number; readonly holds: boolean },
  flows: readonly Flow[],
  now = new Date(),
): Promise<SideBySide> {
  if (wf.trace.kind !== 'plan' || wf.trace.plan === undefined)
    return refuse('this workflow asks what it needs when it runs, so XO cannot work it out beforehand to compare', 'not_a_plan');
  const open = (await listSides(c)).filter((s) => s.ended === undefined);
  if (open.some((s) => flowNow(s, flows)?.workflowId === wf.workflowId)) refuse('this workflow is being compared already', 'open_already');
  if (open.length >= SIDE_LIMITS.open) refuse(`up to ${SIDE_LIMITS.open} workflows are compared at once`, 'too_many');
  let paused = false;
  if (i.holds) {
    const t = (await readTriggerState(c, wf.workflowId)) ?? {};
    if (t.paused !== true) {
      await writeTriggerState(c, wf.workflowId, { ...t, paused: true });
      paused = true;
    }
  }
  const s: SideBySide = {
    schema: 'xo.side-by-side.v1',
    sideId: newId('sbs'),
    workflows: [wf.workflowId],
    today: i.today,
    need: i.need,
    holds: i.holds,
    ...(paused ? { paused: true as const } : {}),
    by: c.by,
    at: now.toISOString(),
    times: [],
  };
  await updateDoc<SideBySide>(store(c), c.workspace.workspaceId, keyOf(s.sideId), () => s);
  return s;
}

// ---- the two results --------------------------------------------------------------------------------------------------------------

/** What the person has: pasted, or a file. Read, compared, and not kept. */
export function gridsOf(i: { readonly text?: string; readonly file?: { readonly name: string; readonly bytes: Uint8Array } }): Grid[] {
  if (i.text !== undefined) return gridsIn(i.text);
  const name = i.file!.name;
  const extension = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0].toLowerCase() ?? '';
  if (['.txt', '.md', '.tsv'].includes(extension)) return gridsIn(new TextDecoder().decode(i.file!.bytes));
  const read = documentInputOf(extension, i.file!.bytes, name);
  if ('problem' in read) return refuse(read.problem, 'cannot_open');
  const tables = (read.tables ?? []).flatMap((t) => gridOf(t.rows, t.name) ?? []);
  return tables.length > 0 ? tables : gridsIn(read.text);
}
/** XO's own result, as tables: the rows it would work on, who it would write to, and what it would change. */
interface Own {
  readonly grids: readonly Grid[];
  readonly cannot: readonly string[];
}
const table = (headers: readonly string[], rows: readonly (readonly string[])[]): Grid[] => (rows.length > 0 ? [{ headers, rows }] : []);
const byUse = (
  xs: readonly { readonly use: string; readonly label: string; readonly inputs: Readonly<Record<string, string>> }[],
): Grid[] =>
  [...new Set(xs.map((x) => x.use))].flatMap((use) => {
    const of = xs.filter((x) => x.use === use);
    const names = [...new Set(of.flatMap((x) => Object.keys(x.inputs)))];
    return table(
      ['', ...names],
      of.map((x) => [x.label, ...names.map((n) => x.inputs[n] ?? '')]),
    );
  });
async function ownNow(c: PlanContext, wf: Flow, asOf: string, since: string | undefined): Promise<Own> {
  // a journal of its own, removed afterwards: what XO worked out holds everybody's rows, and only the differences are kept
  const id = `dry_${randomBytes(12).toString('hex')}`;
  try {
    if (since !== undefined && onlyNew(wf))
      await takeAsSeen(
        c,
        id,
        (await currentSources(c.workspace, c.dataConfig)).filter((r) => r.createdAt.slice(0, 10) < since).map((r) => r.sourceId),
      );
    const r = await dryRunPlan(c, { ...wf, workflowId: id }, asOf);
    return {
      grids: [
        ...table(
          r.rows.headers,
          r.rows.items.map((x) => r.rows.headers.map((h) => x[h] ?? '')),
        ),
        ...table(
          ['To', 'Subject'],
          r.messages.map((m) => [m.to.join('; '), m.subject]),
        ),
        ...byUse(r.changes),
      ],
      cannot: r.cannotPreview,
    };
  } finally {
    await rm(engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${id}`), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }
}
/** What a run did, for holding a workflow in use against the old way again. */
async function ownOfRun(c: PlanContext, wf: Flow, runId: string): Promise<Own> {
  if (!(await recentRuns(c, wf.workflowId, 200)).some((r) => r.runId === runId)) throw new NotFoundError('no such run');
  const b = await readBatch(c, wf.workflowId, runId);
  if (b === undefined) return refuse('this run’s rows are not kept any more', 'no_rows');
  return {
    grids: [
      ...table(
        b.batch.headers,
        b.batch.items.map((x) => b.batch.headers.map((h) => x.values[h] ?? '')),
      ),
      ...table(
        ['To', 'Subject'],
        b.batch.messages.map((m) => [m.to.join('; '), m.subject]),
      ),
    ],
    cannot: [],
  };
}

const NOT: Readonly<Record<'nothing' | 'columns' | 'rows', string>> = {
  nothing: 'XO found no table or list to compare',
  columns: 'nothing in the two is about the same thing: is it the result of this piece of work?',
  rows: 'no row is in both: is it the result for the same day?',
};
export async function holdAgainst(
  c: PlanContext,
  s: SideBySide,
  wf: Flow,
  i: { readonly theirs: readonly Grid[]; readonly asOf: string; readonly since?: string; readonly runId?: string; readonly app?: string },
  now = () => new Date(),
): Promise<KeptTime> {
  if (s.ended?.how === 'stopped') refuse('this comparison was stopped', 'ended');
  if (s.times.length >= SIDE_LIMITS.times) refuse(`up to ${SIDE_LIMITS.times} times are kept`, 'full');
  if (i.theirs.length === 0) refuse(NOT.nothing, 'nothing');
  const own = await serially(`sbs:${s.sideId}`, () => (i.runId !== undefined ? ownOfRun(c, wf, i.runId) : ownNow(c, wf, i.asOf, i.since)));
  if (own.grids.length === 0)
    refuse(`XO has nothing for this day to compare with${own.cannot.length > 0 ? `: ${own.cannot[0]}` : ''}`, 'xo_has_nothing');
  const r = compareBest(own.grids, i.theirs);
  if (!r.ok) return refuse(NOT[r.why], r.why);
  const { differences, ...found } = r.result;
  if (differences.length > SIDE_LIMITS.differences)
    refuse(
      `the two differ in ${differences.length} places, with ${found.rows.both} of ${found.rows.ours} rows in both: they are too far apart to go through one by one`,
      'too_far_apart',
    );
  const time: KeptTime = {
    timeId: newId('sbt'),
    at: now().toISOString(),
    design: wf.digest,
    ours: digest(own.grids),
    theirs: digest(i.theirs.map((g) => [g.headers, g.rows])),
    by: c.by,
    ...(i.app !== undefined ? { app: i.app } : {}),
    asOf: i.asOf,
    differences: differences.map((d, n) => ({ ...d, id: `d${n + 1}` })),
    found,
    ...(own.cannot.length > 0 ? { cannot: own.cannot.slice(0, 5).map((x) => x.slice(0, 300)) } : {}),
  };
  await change(c, s.sideId, (cur) => ({
    ...cur,
    times: [...cur.times, time],
  }));
  return time;
}

async function change(c: Where, id: string, next: (s: SideBySide) => SideBySide): Promise<SideBySide> {
  const s = await updateDoc<SideBySide>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such comparison');
    return next(cur);
  });
  return s!;
}
/** Who was right: in one difference (`id`), or in all of a kind (`kind`) at once. */
export interface Say {
  readonly id?: string;
  readonly kind?: string;
  readonly right: Right;
}
export async function sayWho(c: Where, id: string, timeId: string, say: readonly Say[], by: string, now = new Date()): Promise<SideBySide> {
  return change(c, id, (s) => {
    if (s.ended?.how === 'stopped') refuse('this comparison was stopped', 'ended');
    const t = s.times.find((x) => x.timeId === timeId);
    if (t === undefined) throw new NotFoundError('no such time');
    for (const x of say)
      if (!t.differences.some((d) => d.id === x.id || (x.kind !== undefined && kindOf(d) === x.kind))) wrong('no such difference');
    const differences = t.differences.map((d) => {
      const mine = [...say].reverse().find((x) => x.id === d.id || (x.kind !== undefined && kindOf(d) === x.kind));
      return mine === undefined ? d : { ...d, right: mine.right, saidBy: by, saidAt: now.toISOString() };
    });
    return { ...s, times: s.times.map((x) => (x === t ? { ...t, differences } : x)) };
  });
}
/** A time that should not count: the wrong file, the wrong day. How many were taken out stays. */
export const takeOut = (c: Where, id: string, timeId: string): Promise<SideBySide> =>
  change(c, id, (s) => {
    if (!s.times.some((t) => t.timeId === timeId)) throw new NotFoundError('no such time');
    return { ...s, times: s.times.filter((t) => t.timeId !== timeId), takenOut: (s.takenOut ?? 0) + 1 };
  });

export async function end(
  c: PlanContext,
  id: string,
  wf: Flow | undefined,
  how: 'took_over' | 'stopped',
  anyway: boolean,
  now = new Date(),
): Promise<SideBySide> {
  const s = await getSide(c, id);
  if (s.ended !== undefined) refuse('this comparison has ended', 'ended');
  const st = standingOf(s, wf);
  if (how === 'took_over') {
    if (wf === undefined) refuse('the workflow is not here any more', 'no_workflow');
    if (!st.ready && !anyway)
      refuse(
        st.toSay > 0
          ? `say first who was right in ${st.toSay === 1 ? 'one difference' : `${st.toSay} differences`}`
          : `XO has been right ${st.inARow} of ${st.need} times in a row`,
        'not_ready',
      );
  }
  const done = await change(c, id, (cur) =>
    cur.ended !== undefined
      ? refuse('this comparison has ended', 'ended')
      : {
          ...cur,
          ended: {
            how,
            by: c.by,
            at: now.toISOString(),
            inARow: st.inARow,
            ...(how === 'took_over' && !st.ready ? { early: true as const } : {}),
          },
        },
  );
  if (wf !== undefined) {
    // what came in until today was done the old way: XO begins with what comes next, and never does it a second time
    if (how === 'took_over' && s.holds && onlyNew(wf))
      await takeAsSeen(
        c,
        wf.workflowId,
        (await currentSources(c.workspace, c.dataConfig)).map((r) => r.sourceId),
      );
    // stopped, the automatic starts stay off: a person switches them on when they want XO to do it after all
    if (how === 'took_over' && s.paused === true) {
      const { paused: _p, lastSlot: _l, ...rest } = (await readTriggerState(c, wf.workflowId)) ?? {};
      const newest = (await currentSources(c.workspace, c.dataConfig)).reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '');
      await writeTriggerState(c, wf.workflowId, {
        ...rest,
        ...(newest !== '' ? { lastSeenAt: newest } : {}),
        watchingSince: now.toISOString(),
      });
    }
  }
  return done;
}
