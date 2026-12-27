/**
 * ADR 0142, 0143 — the letters of a whole job go the way every email of XO goes: a workflow of the one engine, drafted, read and approved by a
 * person, sent by the governed adapter. Each step that writes is one workflow; each time it is due it runs over exactly the people who are due.
 */
import { randomBytes } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import { rowsOfWant, type Message } from '@xo/ways';
import { keyColumn, titleOf, wantOf, type Missed, type Plan, type Stop } from '@xo/whole-job';
import type { PlanWorkspace } from '@xo/understanding';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { lowerGoalPlan } from '../constructed/engine.js';
import { estimatePlan } from '../goals/estimate.js';
import { GOAL_KIND_WORDS } from '@xo/understanding';
import { kindsOfDesign, releaseFor } from '../goals/goal-release.js';
import { focusWorkspace, messageEvents, readBatch, repliedTo, writeSending, type PlanContext } from '../goals/operations.js';
import { planGoal } from '../goals/planner.js';
import { planRunner, startPlanRun } from '../goals/runs.js';
import {
  constructedWorkflowsStore,
  designs,
  digestOf,
  type ConstructedWorkflow,
  type WorkflowDesign,
} from '../routes/constructed-workflow-routes.js';
import { layoutOfWant, noteChosen, wayProposal, type Where } from '../ways/service.js';
import { enforceStartChecks } from '../workflow-controls/emergency-stops.js';
import { columnsBeside } from './beside.js';

export const contextOf = (c: Where, by: string): PlanContext =>
  ({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env, by }) as PlanContext;

/** One step that writes, as a workflow: planned, measured on today's people, kept and approved by whoever starts the job. */
export async function letterWorkflow(
  c: Where,
  ws: PlanWorkspace,
  plan: Plan,
  s: Stop,
  message: Message,
  o: { readonly jobId: string; readonly by: string; readonly timezone: string; readonly sendFrom?: string; readonly now: Date },
): Promise<ConstructedWorkflow> {
  const today = o.now.toISOString().slice(0, 10);
  const want = { ...wantOf(plan, 'reach'), where: [], when: { kind: 'now' as const } };
  const { top: _top, ...all } = want;
  // what it would do is measured on those the line is for, so that what is kept with it says as many as there are
  const d = ws.datasets.find((x) => x.id === plan.about)!;
  const key = keyColumn(d)?.header;
  const rows = key === undefined ? undefined : await rowsOfWant(wantOf(plan), ws, today);
  const mine = rows?.items.map((x) => (key === undefined ? '' : (x.values[key] ?? '').trim())) ?? [];
  // each one's own page stands in the letter as a column that is only there while it is written (ADR 0146)
  const added = await columnsBeside(c, plan, mine);
  const values = added === undefined ? mine : mine.filter((v) => (added[0]?.values[v] ?? '') !== '');
  const now =
    key === undefined || values.length === 0
      ? ws
      : focusWorkspace(ws, { column: key, values, because: '', ...(added !== undefined ? { added } : {}) });
  const goal = `${plan.name}: ${titleOf(s, plan).toLowerCase()}`.slice(0, 480);
  const proposal = { ...wayProposal(c, ws, all, { message }).proposal, name: goal.slice(0, 80) };
  const planned = await planGoal({
    workspace: c.workspace,
    dataConfig: c.dataConfig,
    env: c.env,
    goal,
    ws: now,
    timezone: o.timezone,
    given: proposal,
    asOf: today,
  });
  const x = planned.designs[0];
  if (x === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `XO cannot write these letters yet: ${planned.gap?.why ?? 'there is nobody to write to'}. ${planned.gap?.next ?? ''}`.trim(),
      {
        context: { reason: 'no_letters' },
      },
    );
  const component = lowerGoalPlan({ drafts: true, sends: true, report: false });
  const at = o.now.toISOString();
  const designId = `wd_${randomBytes(12).toString('hex')}`;
  const base: WorkflowDesign = {
    designId,
    goal,
    name: x.plan.name,
    component,
    digest: digestOf(component, x.plan),
    trace: {
      kind: 'plan',
      steps: x.steps,
      // who has no address, and whose rows go in one email, is on the card the job was started from
      evidence: [...x.evidence, ...x.warnings, 'a step of a whole job: it runs over the people who are due, and for nobody else'],
      warnings: [],
      notBuilt: x.notBuilt,
      plan: x.plan,
      origin: 'person',
      way: { act: 'reach', layout: layoutOfWant(all, ws) },
      dropped: x.dropped,
      preview: x.preview,
      table: {
        headers: x.batch.headers.slice(0, 8),
        rows: x.batch.items.slice(0, 5).map((it) => x.batch.headers.slice(0, 8).map((h) => (it.values[h] ?? '').slice(0, 120))),
        total: x.batch.items.length,
      },
      estimate: estimatePlan({ plan: x.plan, batch: x.batch }),
    },
    createdAt: at,
    createdBy: o.by,
  };
  const release = releaseFor(kindsOfDesign(base.trace), c.env);
  if (!release.approvable)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `this instance releases a kind of goal only after it passes its own test of real goals, and ${release.kinds
        .filter((k) => !k.released)
        .map((k) => `${GOAL_KIND_WORDS[k.kind]} has not (${k.why})`)
        .join('; ')}: it cannot be started here yet`,
    );
  const design = { ...base, trace: { ...base.trace, release } };
  const workflowId = `cwf_${randomBytes(12).toString('hex')}`;
  const store = designs(c.workspace, c.dataConfig);
  await store.put(designId, design);
  await store.approve(designId, { workflowId, at, by: o.by });
  const wf: ConstructedWorkflow = {
    workflowId,
    designId,
    goal,
    name: design.name,
    component,
    digest: design.digest,
    trace: design.trace,
    approvedAt: at,
    approvedBy: o.by,
    warningsAcknowledged: 0,
    part: { jobId: o.jobId, stop: s.id },
  };
  await constructedWorkflowsStore(c.workspace, c.dataConfig).put(workflowId, wf);
  if (o.sendFrom !== undefined)
    await writeSending(contextOf(c, o.by), workflowId, { state: 'on', credentialId: o.sendFrom, changedBy: o.by, changedAt: at });
  await noteChosen(c, { act: 'reach', layout: design.trace.way!.layout, workflowId }, o.by, o.now).catch(() => undefined);
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event: 'workflow_design.approved',
    actor: { identityId: o.by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'constructed-workflow', id: workflowId },
    detail: { designId, kind: 'plan', wholeJob: o.jobId, sending: o.sendFrom !== undefined },
  });
  return wf;
}

/** Drafts the letters for exactly these people; the run then waits for a person's yes. */
export async function startLetters(
  c: Where,
  workflowId: string,
  o: {
    readonly by: string;
    readonly column: string;
    readonly values: readonly string[];
    readonly because: string;
    readonly occasion: string;
    readonly byItself: boolean;
    readonly now: Date;
    /** The gathering these letters are about: each gets the way to their own page, and what is still missing from them. */
    readonly gather?: string;
    /** The plan each gets their own part of (ADR 0150). */
    readonly board?: string;
  },
): Promise<
  | {
      readonly runId: string;
      /** How many emails wait: fewer than people where some have no address or share one. */ readonly emails: number;
    }
  | { readonly held: string }
> {
  const wf = await constructedWorkflowsStore(c.workspace, c.dataConfig).get(workflowId);
  const added = await columnsBeside(c, o, o.values);
  try {
    await enforceStartChecks(c.dataConfig.dataRootDir, c.workspace.workspaceId, wf);
    const r = await startPlanRun(contextOf(c, o.by), wf, o.byItself ? 'schedule' : 'person', o.now.toISOString().slice(0, 10), {
      column: o.column,
      values: o.values,
      because: o.because,
      occasion: o.occasion,
      ...(added !== undefined ? { added } : {}),
    });
    const b = await readBatch(contextOf(c, o.by), workflowId, r.runId);
    return { runId: r.runId, emails: b?.batch.messages.length ?? 0 };
  } catch (e) {
    // a stop, or a full day of sending: it is tried again, and said meanwhile
    if (e instanceof XoError) return { held: e.message.slice(0, 200) };
    throw e;
  }
}
const OVER = new Set(['completed', 'failed', 'cancelled', 'escalated']);

/** What became of a run: still waiting, or for each person by the value they are known by. */
export async function lettersOf(
  c: Where,
  workflowId: string,
  runId: string,
  column: string,
): Promise<{
  readonly state: 'waiting' | 'over' | 'lost';
  readonly reached: ReadonlySet<string>;
  readonly missed: ReadonlyMap<string, Missed>;
}> {
  const none = { reached: new Set<string>(), missed: new Map<string, Missed>() };
  const ctx = contextOf(c, 'whole-jobs');
  const wf = await constructedWorkflowsStore(c.workspace, c.dataConfig)
    .get(workflowId)
    .catch(() => undefined);
  if (wf === undefined) return { state: 'lost', ...none };
  const st = await (await planRunner(ctx, wf)).status(runId).catch(() => undefined);
  if (st === undefined) return { state: 'lost', ...none };
  if (!OVER.has(st.state)) return { state: 'waiting', ...none };
  const b = await readBatch(ctx, workflowId, runId);
  if (b === undefined) return { state: 'lost', ...none };
  const events = await messageEvents(ctx, workflowId);
  const reached = new Set<string>();
  const missed = new Map<string, Missed>();
  const keyOf = (i: number) => (b.batch.items[i]?.values[column] ?? '').trim();
  const drafted = new Set<string>();
  for (const x of b.drafts ?? []) {
    const mine = events.filter((e) => e.draftId === x.draftId && e.type !== 'drafted');
    const how: Missed | undefined = mine.some((e) => e.type === 'bounced')
      ? 'came_back'
      : mine.some((e) => e.type === 'sent')
        ? undefined
        : mine.length === 0
          ? 'said_no'
          : 'not_sent';
    for (const i of x.records) {
      const k = keyOf(i);
      drafted.add(k);
      if (how === undefined) reached.add(k);
      else missed.set(k, how);
    }
  }
  b.batch.items.forEach((it, i) => {
    const k = keyOf(i);
    if (k === '' || drafted.has(k) || reached.has(k)) return;
    // the very same email went before: it reached them then
    if (it.to.length > 0 && (b.alreadySent ?? []).some((y) => y.label === it.label && !y.inDoubt)) reached.add(k);
    else missed.set(k, it.to.length === 0 ? 'no_address' : 'not_sent');
  });
  return { state: 'over', reached, missed };
}
export async function cancelLetters(c: Where, workflowId: string, runId: string, reason: string): Promise<void> {
  const ctx = contextOf(c, 'whole-jobs');
  const wf = await constructedWorkflowsStore(c.workspace, c.dataConfig)
    .get(workflowId)
    .catch(() => undefined);
  if (wf === undefined) return;
  const runner = await planRunner(ctx, wf);
  await runner.cancel(runId, { by: 'whole-jobs', reason }).catch(() => undefined);
}
/** Who has answered one of these letters, by the value they are known by: a reply that came into a connected mailbox. */
export async function answeredIn(
  c: Where,
  runs: readonly { readonly workflowId: string; readonly runId: string }[],
  column: string,
  since: string,
): Promise<ReadonlySet<string>> {
  const ctx = contextOf(c, 'whole-jobs');
  const whose = new Map<string, string[]>();
  for (const workflowId of new Set(runs.map((r) => r.workflowId))) {
    const events = await messageEvents(ctx, workflowId);
    for (const r of runs.filter((x) => x.workflowId === workflowId)) {
      const b = await readBatch(ctx, workflowId, r.runId);
      for (const d of b?.drafts ?? []) {
        const sent = events.find((e) => e.type === 'sent' && e.draftId === d.draftId);
        if (sent?.type !== 'sent' || sent.messageId === '') continue;
        whose.set(
          sent.messageId,
          d.records.map((i) => (b!.batch.items[i]?.values[column] ?? '').trim()),
        );
      }
    }
  }
  const back = await repliedTo(ctx, new Set(whose.keys()), since);
  return new Set([...back].flatMap((id) => whose.get(id) ?? []));
}
