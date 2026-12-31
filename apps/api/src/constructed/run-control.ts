/**
 * ADR 0097 — a person's control over the runs of workflows XO constructed (approvals, procedures and plans built from a goal), on
 * the one engine:
 *
 *   cancel       the engine's own cancellation (ADR 0024): recorded first, applied before the run's next step or call, completed
 *                steps stand, a call in flight becomes an unknown outcome for a person, a plan's reversible changes are undone
 *   interrupted  a run whose process ended in the middle of a step (no live lease, a step started and never finished) is found by
 *                the scheduler, recorded, and picked up again by the engine: a read is run again; a write whose destination
 *                dedupes on a key is sent again with the same key; anything that may have taken effect and cannot be checked is
 *                never repeated and goes to a person with the reason
 *   retry        only what failed: a batch's failed, cancelled or never-started items; a plan's emails, rows and changes that were
 *                refused or not sent, with nothing sent before (or in doubt) repeated; a retry is a new run of the same workflow,
 *                with its own approval
 *
 * Each file here is the workflow's own, under its engine folder; nothing in them is a value from the documents but labels.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { LeaseError, replayRun, type JournalEntry, type LeaseAuthority, type RunStore, type WorkflowRunner } from '@xo/workflow-runtime';
import { engineDir, type EngineContext } from './engine.js';

/** A run id the engine accepts (the parent of a batch; an item's run is `fe_…`). */
export const RUN_REF = /^[A-Za-z0-9_-]{1,96}$/;
export const TERMINAL = new Set(['completed', 'failed', 'escalated', 'cancelled', 'compensated']);
const dirOf = (ctx: EngineContext, workflowId: string) => engineDir(ctx, `constructed/${workflowId}`);

// ---------------------------------------------------------------------------------------------------------------------------
// Interrupted runs

/** A run XO found stopped in the middle of a step, and what became of it when the engine picked it up again. */
export interface Interruption {
  readonly runId: string;
  /** When XO found it. */
  readonly at: string;
  /** The steps it was in the middle of. */
  readonly steps: readonly string[];
  /** The journal entry it had reached (a run found again at the same place is not recorded twice). */
  readonly seq: number;
  /** When the run last wrote anything before it stopped. */
  readonly lastActivityAt: string;
  /** The state it reached once picked up again, and, when a person must look, why. */
  readonly outcome?: string;
  readonly reason?: string;
  readonly settledAt?: string;
}

const interruptionsFile = (ctx: EngineContext, workflowId: string) => join(dirOf(ctx, workflowId), 'interruptions.jsonl');

/** Every interruption of a workflow's runs, the latest record per run and place. */
export async function readInterruptions(ctx: EngineContext, workflowId: string): Promise<Map<string, Interruption>> {
  const out = new Map<string, Interruption>();
  for (const line of (await readFile(interruptionsFile(ctx, workflowId), 'utf8').catch(() => '')).split('\n')) {
    if (line.trim() === '') continue;
    try {
      const r = JSON.parse(line) as Interruption;
      const before = out.get(r.runId);
      out.set(r.runId, before !== undefined && before.seq === r.seq ? { ...before, ...r } : r);
    } catch {
      // a torn last line (the process ended while writing it) is ignored
    }
  }
  return out;
}

async function appendInterruption(ctx: EngineContext, workflowId: string, r: Interruption): Promise<void> {
  await mkdir(dirOf(ctx, workflowId), { recursive: true });
  await appendFile(interruptionsFile(ctx, workflowId), `${JSON.stringify(r)}\n`);
}

export interface RecoveredRun {
  readonly runId: string;
  /** It had stopped in the middle of a step (otherwise it was only due: a timer, an approval past its deadline). */
  readonly interrupted: boolean;
  readonly steps: readonly string[];
  readonly state: string;
  readonly reason?: string;
}

/**
 * Picks up a workflow's runs that nobody is driving: each run that is not finished, has no live lease and is not held by an
 * emergency stop is resumed by the engine under its lease. A run stopped in the middle of a step is recorded as interrupted first,
 * then with what it became. A run another runner holds (in this process or another) is left to it.
 */
export async function recoverRuns(t: {
  readonly ctx: EngineContext;
  readonly workflowId: string;
  readonly component: WorkflowComponent;
  readonly runner: WorkflowRunner;
  readonly store: RunStore;
  readonly authority: LeaseAuthority;
  /** Whether an emergency stop holds this workflow now (a held run stays where it is until the stop is released). */
  readonly held: () => Promise<boolean>;
  readonly now?: () => number;
  /** At most this many runs are resumed in one sweep (the rest are found by the next). */
  readonly limit?: number;
  /**
   * O2: owners known to have stopped. An active instance that took over from another (it holds the failover lease, so the old
   * active is gone) releases the old one's run leases at once instead of waiting for them to lapse.
   */
  readonly stoppedOwner?: (owner: string) => boolean;
}): Promise<RecoveredRun[]> {
  const now = t.now ?? Date.now;
  const wf = t.component.workflows[0]!;
  const out: RecoveredRun[] = [];
  // a held workflow stays where it is until the stop is released; nothing of it is picked up
  if (await t.held()) return out;
  const known = await readInterruptions(t.ctx, t.workflowId);
  let ids: string[];
  try {
    ids = await t.store.list();
  } catch {
    return out;
  }
  for (const runId of ids) {
    if (out.length >= (t.limit ?? 200)) break;
    // an item of a batch is driven by its batch
    if (runId.startsWith('fe_')) continue;
    let last: JournalEntry | undefined;
    let entries: JournalEntry[];
    try {
      last = (await t.store.window(runId, 1))[0];
      if (last === undefined || last.type === 'run_finished') continue;
      entries = await t.store.read(runId);
    } catch {
      // a journal that cannot be read is not guessed at; the run's own view says so
      continue;
    }
    const rec = replayRun(entries, wf, runId);
    if (rec === undefined || TERMINAL.has(rec.state)) continue;
    let lease = await t.authority.current(runId).catch(() => undefined);
    if (lease !== undefined && lease.expiresAt >= now() && t.stoppedOwner?.(lease.owner) === true) {
      await t.authority.release(runId, lease.owner, lease.token).catch(() => undefined);
      lease = await t.authority.current(runId).catch(() => undefined);
    }
    if (lease !== undefined && lease.expiresAt >= now()) continue;
    const steps = stepsInFlight(entries);
    const interrupted = steps.length > 0;
    const seq = last.seq;
    if (interrupted && known.get(runId)?.seq !== seq)
      await appendInterruption(t.ctx, t.workflowId, {
        runId,
        at: new Date(now()).toISOString(),
        steps,
        seq,
        lastActivityAt: last.ts,
      });
    let state: string;
    let reason: string | undefined;
    try {
      const r = await t.runner.resume(runId);
      state = r.state;
      reason = r.escalation?.reason;
    } catch (e) {
      // another runner took it a moment ago: it is driving it now
      if (e instanceof LeaseError) continue;
      state = 'not_resumed';
      reason = `XO could not pick it up again: ${e instanceof Error ? e.message.slice(0, 300) : 'an unknown error'}`;
    }
    if (interrupted)
      await appendInterruption(t.ctx, t.workflowId, {
        runId,
        at: known.get(runId)?.seq === seq ? known.get(runId)!.at : new Date(now()).toISOString(),
        steps,
        seq,
        lastActivityAt: last.ts,
        outcome: state,
        ...(reason !== undefined ? { reason } : {}),
        settledAt: new Date(now()).toISOString(),
      });
    out.push({ runId, interrupted, steps, state, ...(reason !== undefined ? { reason } : {}) });
  }
  return out;
}

/** Entries that end a step's attempt (it finished, failed, was skipped or cancelled, or now waits for time, an event or a person). */
const STEP_SETTLED = new Set([
  'step_succeeded',
  'step_failed',
  'step_skipped',
  'step_cancelled',
  'wait_started',
  'event_wait_started',
  'child_wait_started',
  'approval_requested',
  'preview_wait',
  'preview_approval',
]);

/**
 * The steps a run was in the middle of when its journal stops: started, and neither settled nor parked since. (The engine's replay
 * turns such a step back to pending so it runs again; the journal itself still says it was under way.)
 */
export function stepsInFlight(entries: readonly JournalEntry[]): string[] {
  const open = new Set<string>();
  for (const e of entries) {
    const step = e.data['step'];
    if (typeof step !== 'string') continue;
    if (e.type === 'step_started') open.add(step);
    else if (STEP_SETTLED.has(e.type)) open.delete(step);
  }
  return [...open];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Retries

/** A retry: a new run of the same workflow over only what failed in an earlier one. */
export interface RetryRecord {
  readonly runId: string;
  readonly of: string;
  readonly at: string;
  readonly by: string;
  /** A batch: the indices of the earlier run's items this retry runs again. */
  readonly items?: readonly number[];
  /** A plan: the earlier run's records (by index) that something failed for; the retry works on these rows only. */
  readonly rows?: readonly number[];
  /** A plan: the earlier run's emails, rows and changes this retry prepares again, and whether its alert goes again. */
  readonly drafts?: readonly string[];
  readonly calls?: readonly string[];
  readonly changes?: readonly string[];
  readonly alert?: boolean;
}

const retryFile = (ctx: EngineContext, workflowId: string, runId: string) => {
  if (!RUN_REF.test(runId)) throw new Error('not a run id');
  return join(dirOf(ctx, workflowId), 'retries', `${runId}.json`);
};

export async function writeRetry(ctx: EngineContext, workflowId: string, r: RetryRecord): Promise<void> {
  await mkdir(join(dirOf(ctx, workflowId), 'retries'), { recursive: true });
  await writeFile(retryFile(ctx, workflowId, r.runId), JSON.stringify(r));
}

export async function readRetry(ctx: EngineContext, workflowId: string, runId: string): Promise<RetryRecord | undefined> {
  try {
    return JSON.parse(await readFile(retryFile(ctx, workflowId, runId), 'utf8')) as RetryRecord;
  } catch {
    return undefined;
  }
}

/** Retries of a run, newest last (from the workflow's run list). */
export async function retriesOf(ctx: EngineContext, workflowId: string, runId: string): Promise<string[]> {
  return (await readFile(join(dirOf(ctx, workflowId), 'runs.jsonl'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      try {
        return JSON.parse(l) as { runId: string; retryOf?: string };
      } catch {
        return { runId: '' };
      }
    })
    .filter((r) => r.retryOf === runId)
    .map((r) => r.runId);
}

/** The states of a batch's items that a retry runs again: failed, cancelled, undone, or never started. */
const RETRY_ITEM = new Set(['failed', 'cancelled', 'compensated', 'not_started']);

/** A finished batch's items to run again (index and the item as the batch received it). */
export function batchRetryItems(
  rec: { readonly state: string; readonly inputs: Readonly<Record<string, unknown>>; readonly result?: Readonly<Record<string, unknown>> },
  over: string,
): { index: number; item: unknown }[] {
  const items = rec.result?.['items'];
  const all = rec.inputs[over];
  if (!Array.isArray(items) || !Array.isArray(all)) return [];
  return (items as { index: number; state: string }[])
    .filter((o) => RETRY_ITEM.has(o.state))
    .map((o) => ({ index: o.index, item: all[o.index] }))
    .filter((x) => x.item !== undefined);
}

// ---------------------------------------------------------------------------------------------------------------------------
// What a run's view adds

/** How a run's items ended, for a batch: counts by outcome, and whether some failed while others completed. */
export interface ItemCounts {
  readonly total: number;
  readonly completed: number;
  readonly failed: number;
  readonly escalated: number;
  readonly cancelled: number;
  readonly notStarted: number;
  readonly outcome?: string;
}

export function itemCounts(result: Readonly<Record<string, unknown>> | undefined): ItemCounts | undefined {
  const items = result?.['items'];
  if (!Array.isArray(items)) return undefined;
  const states = (items as { state?: unknown }[]).map((i) => String(i.state));
  const n = (s: string) => states.filter((x) => x === s).length;
  return {
    total: states.length,
    completed: n('completed'),
    failed: n('failed'),
    escalated: n('escalated'),
    cancelled: n('cancelled') + n('compensated'),
    notStarted: n('not_started'),
    ...(typeof result?.['outcome'] === 'string' ? { outcome: result['outcome'] } : {}),
  };
}

/** Why a failed run failed: the last step that failed, in the engine's words. */
export function failureOf(entries: readonly JournalEntry[]): { step: string; code: string; message: string } | undefined {
  const f = [...entries].reverse().find((e) => e.type === 'step_failed');
  if (f === undefined) return undefined;
  return { step: String(f.data['step']), code: String(f.data['code'] ?? 'FAILED'), message: String(f.data['message'] ?? '').slice(0, 500) };
}
