/**
 * ADR 0090 — starting a plan's runs: by a person, on its schedule, or when new documents arrive.
 *
 * A scheduled or arrival run is the same run a person starts: it gathers, prepares, and waits for a person before anything leaves
 * the workspace. A plan whose last run is still waiting or running does not start another on its own: RT10 queues the trigger
 * (`goals/event-queue.ts`) and starts it once that run has finished. Automatic runs can be paused
 * per workflow. Each slot of a schedule fires once; arrivals are noticed by comparing the newest document with the last one seen.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asPipeline, dueSlot, slotsSince, type AnyBoundPlan } from '@xo/understanding';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { engineDir, engineRunner, serially } from '../constructed/engine.js';
import { currentSources } from './workspace-view.js';
import type { CapabilityUse } from '@xo/capability-registry';
import { capabilityRuntime } from '../capabilities/operations.js';
import { randomBytes } from 'node:crypto';
import { planOperations, writeFocus, writeRunEvent, type PlanContext, type RunEvent, type RunFocus } from './operations.js';
import { planGuard } from '../constructed/approval-binding.js';
import { writeRetry, type RetryRecord } from '../constructed/run-control.js';
import { StartRefusedError } from '../workflow-controls/service.js';
import { isHeld } from '../side-by-side/hold.js';

export interface PlanWorkflowRef {
  readonly workflowId: string;
  readonly component: WorkflowComponent;
  readonly trace: {
    readonly kind: string;
    readonly plan?: AnyBoundPlan;
    readonly capabilities?: { readonly uses: readonly CapabilityUse[] };
  };
  /** ADR 0143: a letter of a whole job; a run of it always names the people it is for. */
  readonly part?: { readonly jobId: string };
  /** G6: a newer version took this workflow's place; it starts no run (a retry finishes what a run it started approved). */
  readonly replacedBy?: { readonly workflowId: string };
}

export type RunTrigger = 'person' | 'schedule' | 'new_documents' | 'application_event' | 'webhook' | 'retry';

export interface TriggerState {
  readonly paused?: boolean;
  readonly lastSlot?: string;
  /** The newest document (its arrival time) when the plan last looked. */
  readonly lastSeenAt?: string;
  readonly lastFiredAt?: string;
  readonly lastOutcome?: string;
  readonly lastRunId?: string;
  /** G15: when the scheduler first saw this plan (no slot before it is ever run). */
  readonly watchingSince?: string;
  /** G15: the slots passed while nothing was running, and what was done about them. */
  readonly missed?: { readonly at: string; readonly slots: number; readonly ran?: string; readonly skipped: readonly string[] };
}

const dir = (c: PlanContext, workflowId: string) =>
  engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`);

export async function readTriggerState(c: PlanContext, workflowId: string): Promise<TriggerState | undefined> {
  try {
    return JSON.parse(await readFile(join(dir(c, workflowId), 'triggers.json'), 'utf8')) as TriggerState;
  } catch {
    return undefined;
  }
}
export async function writeTriggerState(c: PlanContext, workflowId: string, s: TriggerState): Promise<void> {
  await mkdir(dir(c, workflowId), { recursive: true });
  await writeFile(join(dir(c, workflowId), 'triggers.json'), JSON.stringify(s));
}

export async function recentRuns(
  c: PlanContext,
  workflowId: string,
  limit = 20,
): Promise<{ runId: string; at: string; trigger: RunTrigger; by: string; retryOf?: string }[]> {
  const out: { runId: string; at: string; trigger: RunTrigger; by: string; retryOf?: string }[] = [];
  for (const l of (await readFile(join(dir(c, workflowId), 'runs.jsonl'), 'utf8').catch(() => '')).split('\n')) {
    if (l.trim() === '') continue;
    try {
      out.push(JSON.parse(l) as { runId: string; at: string; trigger: RunTrigger; by: string; retryOf?: string });
    } catch {
      // a torn last line (the process ended while writing it) is left out
    }
  }
  return out.slice(-limit).reverse();
}

export async function planRunner(c: PlanContext, wf: PlanWorkflowRef, reviewer?: { id: string }) {
  // ADR 0092: the plan's capability steps, each declared integration its own connector; RT12: a cancel stops the changes not started
  let journal: { cancelRequest?(runId: string): Promise<unknown> } | undefined;
  const caps = capabilityRuntime(c, wf.workflowId, wf.trace.capabilities?.uses ?? [], {
    ...(c.endpoints?.egress !== undefined ? { egress: c.endpoints.egress } : {}),
    cancelRequested: async (runId) => (await journal?.cancelRequest?.(runId)) !== undefined,
  });
  const engine = await engineRunner(
    { workspace: c.workspace, dataConfig: c.dataConfig, env: c.env },
    {
      scope: `constructed/${wf.workflowId}`,
      definitionId: wf.workflowId,
      component: wf.component,
      operations: { ...planOperations(c, wf.workflowId, wf.trace.plan!), ...caps.xo },
      connectors: caps.connectors,
      ...(reviewer !== undefined ? { reviewer } : {}),
      // ADR 0097: the send and each change go on only while they are what a person approved
      guard: planGuard(c, wf.workflowId, asPipeline(wf.trace.plan!).destination),
    },
  );
  journal = engine.store;
  return engine.runner;
}

/** Starts a run of a plan and records who or what started it. */
export async function startPlanRun(
  c: PlanContext,
  wf: PlanWorkflowRef,
  trigger: RunTrigger,
  asOf: string,
  focus?: RunFocus,
  /** ADR 0097: a retry of an earlier run, over only what failed in it. */
  retry?: Omit<RetryRecord, 'runId' | 'at' | 'by'>,
  /** G9: the event that started it; its fields are the run's inputs (`{event.<field>}`) and shown in its record. */
  event?: RunEvent,
) {
  if (wf.replacedBy !== undefined && trigger !== 'retry')
    throw new StartRefusedError(
      'replaced',
      `this workflow was replaced by a changed version (${wf.replacedBy.workflowId}); its runs start there`,
    );
  if (wf.part !== undefined && focus === undefined && trigger !== 'retry')
    throw new StartRefusedError(
      'part_of_whole_job',
      'these letters belong to a whole job: they go to the people who are due there, when they are due',
    );
  // ADR 0124: compared with the way it is done today, and nobody has let it take over yet
  if (trigger !== 'retry' && (await isHeld(c, wf.workflowId)))
    throw new StartRefusedError(
      'side_by_side',
      'this workflow is being compared with how it is done today, so it starts nothing for real until somebody lets it take over (Work, Side by side)',
    );
  const runner = await planRunner(c, wf);
  // the run's id is chosen first: a focused run is told its rows (ADR 0094), and a retry what to run again, under it
  const runId = `run_${randomBytes(16).toString('hex')}`;
  if (focus !== undefined) await writeFocus(c, wf.workflowId, runId, focus);
  if (event !== undefined) await writeRunEvent(c, wf.workflowId, runId, event);
  if (retry !== undefined)
    await writeRetry({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, wf.workflowId, {
      ...retry,
      runId,
      at: new Date().toISOString(),
      by: c.by,
    });
  // ADR 0097: listed before it starts, so a run whose process ends during its first steps is still shown (and recovered)
  await recordRun(c, wf.workflowId, {
    runId,
    at: new Date().toISOString(),
    trigger,
    by: c.by,
    ...(focus !== undefined ? { focus: focus.because } : {}),
    ...(retry !== undefined ? { retryOf: retry.of } : {}),
  });
  const r = await serially(`cwf:${wf.workflowId}`, () => runner.start({ inputs: { asOf }, runId }));
  return { runner, runId: r.runId, state: r.state };
}

/** A line of the workflow's run list: which run, when, what started it and who. */
export async function recordRun(
  c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>,
  workflowId: string,
  line: { runId: string; at: string; trigger: RunTrigger; by: string; focus?: string; retryOf?: string },
): Promise<void> {
  const d = engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`);
  await mkdir(d, { recursive: true });
  await appendFile(join(d, 'runs.jsonl'), `${JSON.stringify(line)}\n`);
}

/**
 * Whether a plan is due to run on its own now, and why. The first look only records where things stand (no run fires for a slot
 * or documents that were already there when the plan was set up).
 */
/** G15: how far back a missed slot is still run (the scheduler's own rule for hand-written workflows). */
export const MISSED_SLOT_WINDOW_MS = 24 * 3_600_000;

export async function duePlan(
  c: PlanContext,
  wf: PlanWorkflowRef,
  now: Date,
  missedSlots: 'run_latest' | 'skip' = 'run_latest',
): Promise<{ due?: RunTrigger; next: TriggerState }> {
  const plan = asPipeline(wf.trace.plan!);
  const t = plan.triggers;
  const prev = await readTriggerState(c, wf.workflowId);
  const slot = t?.schedule !== undefined ? dueSlot(t.schedule, now) : undefined;
  const newest =
    t?.onNew === true
      ? (await currentSources(c.workspace, c.dataConfig)).reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '')
      : undefined;
  const seen = newest !== undefined ? { lastSeenAt: newest } : {};
  if (prev === undefined) return { next: { ...(slot !== undefined ? { lastSlot: slot } : {}), ...seen, watchingSince: now.toISOString() } };
  if (prev.paused === true) return { next: prev };
  if (t?.schedule !== undefined) {
    // G15: every slot passed since the last one fired (or since XO first watched this plan), newest first
    const since = prev.lastSlot ?? undefined;
    const from = prev.watchingSince !== undefined ? Date.parse(prev.watchingSince) : undefined;
    const passed =
      since !== undefined || from !== undefined
        ? slotsSince(t.schedule, now, since ?? '').filter((x) => from === undefined || x.at.getTime() >= from)
        : slot !== undefined
          ? [{ key: slot, at: now }]
          : [];
    const latest = passed[0];
    if (latest !== undefined) {
      // the newest slot is due now if it is today's current slot; an older one was missed while nothing was running
      const current = latest.key === slot;
      const older = passed.slice(current ? 1 : 0);
      const recent = now.getTime() - latest.at.getTime() <= MISSED_SLOT_WINDOW_MS;
      const runIt = current || (missedSlots === 'run_latest' && recent);
      const skipped = (runIt ? older.filter((x) => x.key !== latest.key) : older).map((x) => x.key);
      const missed =
        skipped.length > 0 || !current
          ? {
              missed: {
                at: now.toISOString(),
                slots: older.length,
                ...(runIt && !current ? { ran: latest.key } : {}),
                skipped: skipped.slice(0, 50),
              },
            }
          : {};
      if (runIt) return { due: 'schedule', next: { ...prev, lastSlot: latest.key, ...seen, ...missed } };
      return {
        next: {
          ...prev,
          lastSlot: latest.key,
          ...seen,
          ...missed,
          lastOutcome: `skipped: missed ${older.length} slot${older.length === 1 ? '' : 's'} while XO was not running (${
            missedSlots === 'skip' ? 'missed slots are not run here' : 'the latest ended more than 24 hours ago'
          })`,
        },
      };
    }
  }
  if (newest !== undefined && newest !== '' && newest > (prev.lastSeenAt ?? ''))
    return { due: 'new_documents', next: { ...prev, lastSeenAt: newest } };
  return { next: prev };
}

/**
 * G4 — a dry run: what a run of this plan would do now, exactly, before anyone approves it. The plan runs in the runtime's preview
 * (approvals count as given, waits as passed, every call that would change anything is journaled with its exact arguments and
 * not made), in the design's own dry-run journal (kept, as the record of what was shown). It answers every row, every email as
 * drafted, every change prepared for each row and every call it would make; and, in words, exactly what it cannot show (a step
 * whose result needs a model the dry run could not ask, a wait for an outside event, rows a read could not reach).
 */
export interface DryRun {
  readonly dryRunId: string;
  readonly state: string;
  readonly asOf: string;
  readonly rows: {
    readonly headers: readonly string[];
    readonly items: readonly Readonly<Record<string, string>>[];
    readonly total: number;
  };
  readonly messages: readonly {
    readonly to: readonly string[];
    readonly subject: string;
    readonly body: string;
    readonly attachments: readonly string[];
  }[];
  readonly notDrafted: readonly { readonly label: string; readonly why: string }[];
  readonly alreadySent: number;
  readonly alert?: { readonly subject: string; readonly body: string };
  readonly changes: readonly { readonly use: string; readonly label: string; readonly inputs: Readonly<Record<string, string>> }[];
  readonly leftOut: readonly { readonly use: string; readonly label: string; readonly why: string }[];
  readonly wouldCall: readonly {
    readonly step: string;
    readonly connector: string;
    readonly operation: string;
    readonly sideEffect: string;
  }[];
  readonly cannotPreview: readonly string[];
}

const DRY_ROWS = 5000;

/** `wf.workflowId` names the design's dry-run journal (`dry_<design>`), never a real workflow's. */
export async function dryRunPlan(c: PlanContext, wf: PlanWorkflowRef, asOf: string): Promise<DryRun> {
  if (!/^dry_[0-9a-f]{24}$/.test(wf.workflowId)) throw new Error('a dry run writes only to a dry-run journal');
  const { readBatch } = await import('./operations.js');
  const { readCapabilityRun } = await import('../capabilities/operations.js');
  const ctx = { workspace: c.workspace, dataConfig: c.dataConfig, env: c.env };
  const caps = capabilityRuntime(c, wf.workflowId, wf.trace.capabilities?.uses ?? [], {
    ...(c.endpoints?.egress !== undefined ? { egress: c.endpoints.egress } : {}),
  });
  const { runner, store } = await engineRunner(ctx, {
    scope: `constructed/${wf.workflowId}`,
    definitionId: wf.workflowId,
    component: wf.component,
    operations: { ...planOperations(c, wf.workflowId, wf.trace.plan!), ...caps.xo },
    connectors: caps.connectors,
    guard: planGuard(c, wf.workflowId, asPipeline(wf.trace.plan!).destination),
    preview: true,
  });
  const runId = `run_${randomBytes(16).toString('hex')}`;
  const r = await runner.start({ inputs: { asOf }, runId });
  const journal = await store.read(runId);
  const b = await readBatch(c, wf.workflowId, runId);
  const capRun = await readCapabilityRun(c, wf.workflowId, runId).catch(() => undefined);
  const cannot: string[] = [];
  for (const e of journal) {
    const m = e.data['message'];
    if ((e.data['code'] === 'PREVIEW_NOT_EXACT' || e.type === 'run_finished') && typeof m === 'string' && !cannot.includes(m))
      cannot.push(m);
  }
  if (r.state === 'escalated' && r.escalation !== undefined && !cannot.includes(r.escalation.reason)) cannot.push(r.escalation.reason);
  const batch = b?.batch;
  if (batch?.judged?.noModel === true)
    cannot.push(`${batch.judged.asked} row(s) need the model's judgment, and no model was reachable for the dry run`);
  else if ((batch?.judged?.unanswered ?? 0) > 0) cannot.push(`${batch!.judged!.unanswered} row(s) the model did not answer in the dry run`);
  for (const [use, x] of Object.entries(capRun?.reads ?? {}))
    if (x.failed > 0)
      cannot.push(`“${use}”: ${x.failed} row(s) could not be read from the outside system, so what follows for them is not shown`);
  if (batch === undefined) cannot.push('the plan stopped before it gathered its rows');
  const items = batch?.items ?? [];
  return {
    dryRunId: runId,
    state: r.state,
    asOf,
    rows: { headers: batch?.headers ?? [], items: items.slice(0, DRY_ROWS).map((it) => ({ ...it.values })), total: items.length },
    messages: (b?.drafts ?? batch?.messages ?? []).map((m) => ({
      to: m.to,
      subject: m.subject,
      body: m.body,
      attachments: m.attachments.map((a) => a.name),
    })),
    notDrafted: batch?.notDrafted ?? [],
    alreadySent: b?.alreadySent?.length ?? 0,
    ...(batch?.alert !== undefined ? { alert: { subject: batch.alert.subject, body: batch.alert.body } } : {}),
    changes: (capRun?.prepared ?? []).map((p) => ({ use: p.use, label: p.label, inputs: p.inputs })),
    leftOut: (capRun?.left ?? []).map((l) => ({ use: l.use, label: l.label, why: l.why })),
    wouldCall: journal
      .filter((e) => e.type === 'shadow_action')
      .map((e) => ({
        step: String(e.data['step']),
        connector: String(e.data['connector']),
        operation: String(e.data['operation']),
        sideEffect: String(e.data['sideEffect']),
      })),
    cannotPreview: cannot,
  };
}
