/**
 * G13 — after a run, the outcome against the goal itself, not the run's steps: "38 of 40 clients were sent their certificate;
 * 2 bounced", and what to do next. The measure is what the plan was for:
 *
 *   emails    the rows it was for (after its conditions), how many were sent and not bounced, and for the rest why not (bounced,
 *             refused, in doubt, no address, held for a missing field, already sent earlier);
 *   changes   the changes it prepared, how many were made, failed, or are in doubt, and those left for a person;
 *   calls     the rows sent to a destination, likewise;
 *   a report  the rows it reported on, and whether it was delivered.
 *
 * The next steps are proposals, each something the person can do from here (retry what failed, fix the rows that had no address and
 * run again, check the other system for what is in doubt, put it on a schedule). Labels are the rows' own (shown to members as the
 * run view already shows them); nothing here goes to an audit log.
 */
import { asPipeline, type AnyBoundPlan } from '@xo/understanding';
import { capabilityLedger, readCapabilityRun } from '../capabilities/operations.js';
import { messageEvents, readBatch, type PlanContext } from './operations.js';
import { divergence, type DesignEstimate } from './estimate.js';
import { workspaceModelUsage } from '../plans/model-usage.js';

export interface GoalOutcome {
  readonly goal: string;
  /** One sentence: the measure the goal implies, and where it stands. */
  readonly headline: string;
  readonly measure: {
    readonly kind: 'emails' | 'changes' | 'calls' | 'report';
    /** What the goal was for, in this run. */
    readonly target: number;
    /** How many reached what the goal wanted. */
    readonly reached: number;
    readonly noun: string;
  };
  /** Why the rest did not, by reason, each with the rows' labels (at most 20 named). */
  readonly gaps: readonly { readonly reason: string; readonly count: number; readonly labels: readonly string[] }[];
  readonly complete: boolean;
  readonly next: readonly {
    readonly action: 'retry' | 'fix_and_run_again' | 'check_other_side' | 'schedule' | 'none';
    readonly say: string;
  }[];
  /** G5: the design's estimate beside what this run measured, and the largest divergence (0.3 is 30%). */
  readonly estimate?: {
    readonly estimated: EstimateFigures;
    readonly measured: EstimateFigures;
    readonly divergence: number;
    readonly within30Percent: boolean;
  };
}

export interface EstimateFigures {
  readonly emails: number;
  readonly externalCalls: number;
  readonly modelCalls: number;
  readonly modelTokens: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LIMIT = 20;

/** "Sample - clients.csv" → "clients"; a name XO cannot read falls back to "rows". */
export function nounOf(plan: AnyBoundPlan): string {
  const p = asPipeline(plan);
  const records = p.stages.find((s) => s.op === 'records') as { readonly dataset?: string; readonly label?: string } | undefined;
  const base = (records?.label ?? records?.dataset ?? '')
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/^.*[-–:]\s*/, '')
    .trim()
    .toLowerCase();
  const word = base
    .split(/[\s_]+/)
    .filter((x) => /^[a-z][a-z'-]{1,30}$/.test(x))
    .at(-1);
  return word !== undefined && word.endsWith('s') ? word : 'rows';
}

export async function goalOutcome(
  c: PlanContext,
  workflow: {
    readonly workflowId: string;
    readonly goal: string;
    readonly trace: { readonly plan?: AnyBoundPlan; readonly estimate?: DesignEstimate };
  },
  runId: string,
): Promise<GoalOutcome | undefined> {
  if (workflow.trace.plan === undefined) return undefined;
  const plan = asPipeline(workflow.trace.plan);
  const b = await readBatch(c, workflow.workflowId, runId);
  if (b === undefined) return undefined;
  const noun = nounOf(workflow.trace.plan);
  const scheduled = plan.triggers?.schedule !== undefined;
  const gaps: { reason: string; count: number; labels: string[] }[] = [];
  const gap = (reason: string, labels: readonly string[]) => {
    if (labels.length > 0) gaps.push({ reason, count: labels.length, labels: labels.slice(0, LIMIT) });
  };
  const next: { action: GoalOutcome['next'][number]['action']; say: string }[] = [];

  let kind: GoalOutcome['measure']['kind'];
  let target: number;
  let reached: number;
  let doneWords: string;

  if (plan.message !== undefined && plan.message.send) {
    kind = 'emails';
    const events = await messageEvents(c, workflow.workflowId);
    const last = (id: string) => [...events].reverse().find((e) => e.draftId === id && e.type !== 'drafted');
    const bounced = new Set(events.filter((e) => e.type === 'bounced').map((e) => e.draftId));
    const sent: string[] = [];
    const bouncedL: string[] = [];
    const refused: string[] = [];
    const doubt: string[] = [];
    const notYet: string[] = [];
    for (const d of b.drafts ?? []) {
      const e = last(d.draftId);
      if (bounced.has(d.draftId)) bouncedL.push(d.label);
      else if (e?.type === 'sent') sent.push(d.label);
      else if (e?.type === 'failed') refused.push(d.label);
      else if (e?.type === 'send_started' || e?.type === 'uncertain') doubt.push(d.label);
      else notYet.push(d.label);
    }
    const before = (b.alreadySent ?? []).filter((x) => !x.inDoubt && x.bounced !== true).map((x) => x.label);
    bouncedL.push(...(b.alreadySent ?? []).filter((x) => x.bounced === true).map((x) => x.label));
    doubt.push(...(b.alreadySent ?? []).filter((x) => x.inDoubt).map((x) => x.label));
    const noAddress = b.batch.notDrafted.filter((x) => /no address/i.test(x.why)).map((x) => x.label);
    const held = b.batch.notDrafted.filter((x) => !/no address/i.test(x.why)).map((x) => x.label);
    // the rows the goal was for: every email drafted, every row that could not get one, and those sent in an earlier run
    target = (b.drafts ?? []).length + b.batch.notDrafted.length + (b.alreadySent ?? []).length;
    reached = sent.length + before.length;
    doneWords = 'had their email';
    gap('bounced (the address did not take it)', bouncedL);
    gap('refused by the mail system (nothing was sent)', refused);
    gap('in doubt (it may have gone; check the Sent folder)', doubt);
    gap('not sent yet (waiting for approval, or sending is off)', notYet);
    gap('no address', noAddress);
    gap('held (a field the email needs is missing)', held);
    if (refused.length > 0) next.push({ action: 'retry', say: `Retry the ${plural(refused.length, 'email')} the mail system refused.` });
    if (bouncedL.length + noAddress.length + held.length > 0)
      next.push({
        action: 'fix_and_run_again',
        say: `Correct ${plural(bouncedL.length + noAddress.length + held.length, 'row')} in the source (${[
          bouncedL.length > 0 ? `${bouncedL.length} bounced` : '',
          noAddress.length > 0 ? `${noAddress.length} without an address` : '',
          held.length > 0 ? `${held.length} missing a field` : '',
        ]
          .filter((x) => x !== '')
          .join(', ')}), then run it again: only those get an email, the others are not sent twice.`,
      });
    if (doubt.length > 0)
      next.push({
        action: 'check_other_side',
        say: `Check the Sent folder for ${plural(doubt.length, 'email')} in doubt before anything is sent again.`,
      });
  } else {
    const caps = await readCapabilityRun(c, workflow.workflowId, runId);
    const prepared = caps.prepared ?? [];
    if (prepared.length > 0 || (caps.left ?? []).length > 0) {
      kind = 'changes';
      const ledger = await capabilityLedger(c, workflow.workflowId);
      const state = (id: string) => [...ledger].reverse().find((e) => e.effectId === id && e.type !== 'undone')?.type;
      // RT12: a change the run undid when a person cancelled it is not counted as made
      const undoneIds = new Set(ledger.filter((e) => e.type === 'undone' && e.runId === runId).map((e) => e.effectId));
      const cancelled = caps.cancelled !== undefined || undoneIds.size > 0;
      const made: string[] = [];
      const undone: string[] = [];
      const failed: string[] = [];
      const doubt: string[] = [];
      const waiting: string[] = [];
      for (const p of prepared) {
        const s = state(p.effectId);
        if (undoneIds.has(p.effectId)) undone.push(p.label);
        else if (s === 'done') made.push(p.label);
        else if (s === 'failed') failed.push(p.label);
        else if (s === 'started' || s === 'unknown') doubt.push(p.label);
        else waiting.push(p.label);
      }
      const refused = (caps.left ?? []).filter((x) => x.refused === true).map((x) => x.label);
      const left = (caps.left ?? []).filter((x) => x.refused !== true).map((x) => x.label);
      const asked = (caps.left ?? []).some((x) => x.asked !== undefined);
      target = prepared.length + left.length + refused.length;
      reached = made.length;
      doneWords = 'were changed';
      gap('failed in the other system (no effect)', failed);
      gap('in doubt (check the other system)', doubt);
      gap('made, then undone when the run was cancelled', undone);
      gap(cancelled ? 'not made (the run was cancelled first)' : 'not made yet (waiting for approval)', waiting);
      gap('left for a person', left);
      gap('not done, because a person said no', refused);
      if (failed.length > 0) next.push({ action: 'retry', say: `Retry the ${plural(failed.length, 'change')} that failed.` });
      if (doubt.length > 0)
        next.push({ action: 'check_other_side', say: `Look in the other system for ${plural(doubt.length, 'change')} in doubt first.` });
      if (left.length > 0)
        next.push({
          action: 'fix_and_run_again',
          say: `${plural(left.length, 'row')} need a person's decision before XO can change them.${asked ? ' Open Exceptions to decide.' : ''}`,
        });
    } else if ((b.calls ?? []).length > 0) {
      kind = 'calls';
      const events = await messageEvents(c, workflow.workflowId);
      const last = (id: string) => [...events].reverse().find((e) => e.draftId === id && e.type !== 'drafted')?.type;
      const ok: string[] = [];
      const refused: string[] = [];
      const doubt: string[] = [];
      for (const x of b.calls ?? []) {
        const t = last(x.callId);
        if (t === 'sent') ok.push(x.label);
        else if (t === 'failed') refused.push(x.label);
        else doubt.push(x.label);
      }
      target = (b.calls ?? []).length + (b.alreadyCalled ?? 0);
      reached = ok.length + (b.alreadyCalled ?? 0);
      doneWords = 'reached their destination';
      gap('refused by the destination', refused);
      gap('in doubt, or waiting for approval', doubt);
      if (refused.length > 0) next.push({ action: 'retry', say: `Retry the ${plural(refused.length, 'row')} the destination refused.` });
    } else {
      kind = 'report';
      target = b.batch.items.length;
      const delivered = b.alert === undefined || /sent|emailed|delivered/i.test(b.alert.outcome);
      reached = delivered ? target : 0;
      doneWords = delivered ? 'were reported' : 'were found but the report did not go';
      if (!delivered) next.push({ action: 'retry', say: `The report did not go (${b.alert!.outcome}); retry it.` });
    }
  }
  const complete = target > 0 && reached === target;
  if (complete && !scheduled)
    next.push({ action: 'schedule', say: 'Everything this goal asked for is done. Put it on a schedule so it keeps being done?' });
  if (next.length === 0)
    next.push({ action: 'none', say: complete ? 'Nothing is left to do for this run.' : 'Nothing XO can do from here; see why below.' });
  const rest = gaps.map((g) => `${g.count} ${g.reason.replace(/ \(.*\)$/, '')}`).join('; ');
  const headline =
    target === 0
      ? `Nothing to do: no ${noun} fitted the goal this time.`
      : kind === 'report'
        ? `${plural(target, noun.replace(/s$/, ''), noun)} ${doneWords}.`
        : `${reached} of ${plural(target, noun.replace(/s$/, ''), noun)} ${doneWords}${rest !== '' ? `; ${rest}` : ''}.`;
  // G5: the estimate made before approval, against what this run did
  let estimate: GoalOutcome['estimate'];
  const e = workflow.trace.estimate;
  if (e !== undefined) {
    const usage = (await workspaceModelUsage(c.dataConfig, c.workspace.workspaceId, b.at.slice(0, 7)).catch(() => undefined))?.byRun[runId];
    const caps = await readCapabilityRun(c, workflow.workflowId, runId);
    const readsMade = Object.values(caps.reads).reduce((n, r) => n + r.read + r.failed, 0);
    const estimated: EstimateFigures = {
      emails: e.perRun.emails,
      externalCalls: e.perRun.externalCalls.reads + e.perRun.externalCalls.changes + e.perRun.externalCalls.destinationRows,
      modelCalls: e.perRun.model.calls,
      modelTokens: e.perRun.model.inputTokens + e.perRun.model.outputTokens,
    };
    const measured: EstimateFigures = {
      emails: (b.drafts ?? []).length + (b.alreadySent ?? []).length,
      externalCalls: readsMade + (caps.prepared ?? []).length + (b.calls ?? []).length + (b.alreadyCalled ?? 0),
      modelCalls: usage?.calls ?? 0,
      modelTokens: (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0),
    };
    const d = Math.max(...(Object.keys(estimated) as (keyof EstimateFigures)[]).map((k) => divergence(estimated[k], measured[k])));
    estimate = { estimated, measured, divergence: Math.round(d * 1000) / 1000, within30Percent: d <= 0.3 };
  }
  return {
    goal: workflow.goal,
    headline,
    measure: { kind, target, reached, noun },
    gaps,
    complete,
    next,
    ...(estimate !== undefined ? { estimate } : {}),
  };
}
