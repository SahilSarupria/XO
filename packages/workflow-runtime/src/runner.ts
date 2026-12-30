import type { JobQueue } from './job-queue.js';
import type { DecisionTree } from '@xo/capability-layer';
import { ConnectorError, type ConnectorHost, type Json } from '@xo/connectors';
import {
  DETERMINISTIC_HOST,
  approvalIdentity,
  backoffDelayMs,
  canonicalJson,
  compensationPlan,
  evaluateDecide,
  externalIdempotencyKey,
  hasSideEffects,
  negotiateWorkflows,
  parseRef,
  readySteps,
  renderIdempotencyKey,
  sha256Hex,
  type ActStep,
  type CompensateStep,
  type FieldSpec,
  type ModelTask,
  type RunState,
  type ReviewerRole,
  type Scalar,
  type Step,
  type StepState,
  type WorkflowComponent,
  type WorkflowDef,
  type WorkflowHostSupport,
} from '@xo/workflow-ir';
import { CircuitBreakers, Semaphore } from './breaker.js';
import {
  ApprovalError,
  StaticReviewerRegistry,
  verifyDecision,
  type ApprovalRequest,
  type ApprovalSink,
  type Reviewer,
  type ReviewerRegistry,
  type SignedDecision,
} from './approvals.js';
import type { CancelRequest, JournalEntry, RunStoreLike } from './journal.js';
import { BLOCKING_EFFECT_STATES, effectsOf, type EffectView } from './effects.js';
import { LeaseError, type LeaseClient } from './lease.js';
import { ExtractionMemo, type UsageCaps } from './limits.js';
import { evaluateExpression, type Scope } from '@xo/capability-layer';
import { isExtractionRefusal } from './extraction-refusal.js';
import type { RateLimiters } from './ratelimit.js';
import type { DeadLetterStore } from './deadletter.js';
import type { EventInbox, EventScalar } from './events.js';

/** What this runner implements. `approve` needs `approvals` options and `wait_event` needs an `events` inbox; workflows needing them are refused whole. */
export const RUNNER_FEATURES = [
  'approve',
  'wait_timer',
  'wait_until',
  'wait_event',
  'for_each',
  'compensation',
  'model_extract',
  'model_step',
  'join_any',
  'skip_on_error',
  'subworkflow',
  'lookup',
  'rules',
  'authority_ceilings',
] as const;

export interface Extractor {
  extract(req: {
    readonly instruction: string;
    readonly text?: string;
    readonly fields: Readonly<Record<string, FieldSpec>>;
    readonly grounding: 'none' | 'quote_required';
    /** The step's model-call budget; an extractor must never make more calls than this (and must report the true count). */
    readonly maxModelCalls?: number;
  }): Promise<{ readonly facts: Readonly<Record<string, Scalar>>; readonly modelCalls: number }>;
}

/**
 * ADR 0055 — the host that runs a governed model step. It chooses the model, applies the workspace's residency, leak guard,
 * tokenisation and budgets, and returns typed values. It never acts. A refusal is thrown as `ModelStepRefused` (the run
 * escalates with its code); the runner re-checks every value against the declared outputs whatever the host returns.
 */
export interface ModelStepHost {
  run(req: {
    readonly runId: string;
    readonly workflowId: string;
    readonly step: string;
    readonly task: ModelTask;
    readonly instruction: string;
    readonly inputs: Readonly<Record<string, unknown>>;
    readonly outputs: Readonly<Record<string, FieldSpec>>;
    readonly restore: readonly string[];
    /** The step's model-call budget; the host must never make more calls and must report the true count. */
    readonly maxModelCalls: number;
    /** Untrusted until the engine checks each value against the step's declared outputs. */
  }): Promise<{
    readonly values: Readonly<Record<string, unknown>>;
    readonly modelCalls: number;
    /** RT17 (R1): the model that answered (provider and the model id it reported), journaled with the step's outputs. */
    readonly model?: { readonly provider: string; readonly model: string };
  }>;
}

export interface Escalation {
  readonly runId: string;
  readonly workflow: string;
  readonly step: string | null;
  readonly code: string;
  readonly reason: string;
  readonly target?: string;
  readonly lane?: string;
  /** Completed side effects that could not be undone (no compensation declared). */
  readonly uncompensated?: readonly string[];
}

export interface RunnerOptions {
  /** Operator decisions that shape this run's safety (for example how connector child processes are confined). Written into every run_started entry; no secrets. */
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly component: WorkflowComponent;
  readonly workflowId: string;
  readonly store: RunStoreLike;
  /**
   * Run ownership. When set, every start/resume/decision first acquires the run's lease, heartbeats while driving, and releases after.
   * `attach/detach` bind the fencing token to the store you passed (a LeasedRunStore, or the remote store from @xo/sdk).
   */
  readonly lease?: {
    readonly client: LeaseClient;
    readonly owner: string;
    readonly ttlMs: number;
    /** 0 disables the timer (tests drive heartbeats by hand). Default ttlMs/3. */
    readonly heartbeatEveryMs?: number;
    readonly attach: (runId: string, token: number) => void;
    readonly detach: (runId: string) => void;
  };
  readonly connectors: ConnectorHost;
  /** Upper bound on `forEach.concurrency` for this process (a low-resource host sets 1). The workflow's own value is honoured only up to this. */
  readonly maxItemConcurrency?: number;
  /**
   * G2d: upper bound on a workflow's `maxConcurrency` (steps of one run at a time) for this process (a low-resource host sets 1).
   * The workflow's own value is honoured only up to this.
   */
  readonly maxStepConcurrency?: number;
  /**
   * RT6: a batch's items are put on this queue instead of being driven here, so workers in other processes (sharing the store,
   * with leases) drive them. The batch waits, and is brought up to date as its items end.
   */
  readonly queue?: JobQueue;
  readonly trees?: ReadonlyMap<string, DecisionTree>;
  readonly extractor?: Extractor;
  /** ADR 0055: runs `model` steps. Without it, a workflow with a model step is refused at construction. */
  readonly modelSteps?: ModelStepHost;
  readonly dryRun?: boolean;
  /** Checked before every step start; true escalates the run without executing anything further. */
  readonly killSwitch?: () => boolean;
  /**
   * RX-1a: an emergency stop that HOLDS work instead of ending it. Checked before every step and before every item of a batch, and
   * for an `act` step with its connector and operation. True leaves the run where it is (nothing more starts, nothing is journaled,
   * nothing escalates); the next resume or tick after the hold is released carries on. A call already in flight finishes.
   */
  /** RT9: `runId` names the run (the root run for a batch item), so a hold can depend on what that run was admitted with. */
  readonly hold?: (call?: { readonly connector: string; readonly operation: string }, runId?: string) => boolean | Promise<boolean>;
  readonly onEscalate?: (e: Escalation) => void | Promise<void>;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly breakers?: CircuitBreakers;
  /** Max concurrent calls per connector. Default 4. */
  readonly connectorConcurrency?: number;
  /** Required to run workflows with approve steps. */
  /** Shadow mode: decide everything, execute NO connector call; each would-be action is journaled as `shadow_action`. */
  readonly shadow?: boolean;
  /**
   * UW-8 (ADR 0046) preview: shadow mode in which an approval step counts as approved with no edits and a timer wait as elapsed (both
   * journaled), so every would-be call, with its exact arguments, is journaled. A step whose result needs a model, or a wait for an
   * outside event, escalates (`PREVIEW_NOT_EXACT`): what such an item would send cannot be shown exactly. Nothing is ever sent.
   */
  readonly preview?: boolean;
  /**
   * G4: in preview, the calls the host makes for real because they change nothing outside the run's own record (a read, a draft
   * kept with the run). Every other call is journaled as a `shadow_action` and not made. Absent: every call is shadowed.
   */
  readonly previewRuns?: (call: { readonly connector: string; readonly operation: string; readonly sideEffect: string }) => boolean;
  readonly caps?: UsageCaps;
  /** Directory for extraction memoization. Identical normalized cases reuse validated facts instead of calling the model. */
  readonly memoDir?: string;
  readonly approvals?: {
    readonly reviewers: ReviewerRegistry;
    readonly sink?: ApprovalSink;
    /**
     * UW-8 (ADR 0046): asked when an approval step is reached. The host may present a decision a person ALREADY made for exactly this
     * step (a batch approval over a preview that included it), with that person's reviewer entry. The runner verifies it like any
     * decision (signature, role, approval id, run, step, expiry) and journals it as `approval_presigned`; anything else (undefined, or a
     * decision that does not verify) leaves the step waiting for a person as before. Never a way to approve without a person.
     */
    readonly presigned?: (
      request: ApprovalRequest,
    ) => Promise<{ readonly decision: SignedDecision; readonly reviewer: Reviewer } | undefined>;
  };
  /** Per-connector call-rate limits (token bucket). A call that would have to wait longer than its step timeout fails RATE_LIMITED (retryable). */
  readonly rateLimits?: RateLimiters;
  /** Every step that ends failed or escalated is also written here (never instead of failing/escalating). */
  readonly deadLetters?: DeadLetterStore;
  /** Where inbound events for `wait` steps of kind `event` are buffered and claimed. Without it, workflows that wait on events are refused at construction. */
  readonly events?: EventInbox;
}

export interface RunResult {
  readonly runId: string;
  readonly state: RunState;
  readonly outputs?: Readonly<Record<string, unknown>>;
  readonly escalation?: Escalation;
  /** ADR 0024: a cancel was requested. `applied` once the run has acted on it (its journal holds `cancel_recorded`). */
  readonly cancellation?: CancelRequest & { readonly applied: boolean };
  readonly accepted: boolean;
}

/** Thrown by `cancel` when this runner's store cannot record a cancel request. */
export class CancelUnsupportedError extends Error {
  constructor() {
    super('this run store cannot record a cancel request');
    this.name = 'CancelUnsupportedError';
  }
}

export class RunInputError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`invalid run input: ${problems.join('; ')}`);
    this.name = 'RunInputError';
  }
}

interface StepRec {
  state: StepState;
  attempt: number;
  outputs?: Record<string, unknown>;
  callOutcome?: { ok: boolean; data?: Json; code?: string };
  /** An external call was journalled as about to happen. Cleared only by an outcome or by proof that nothing was sent. */
  callIntent?: { requestHash?: string; key?: string; ts: string };
  waitUntil?: number;
  /** A `wait` step parked on an inbound event. `deadline` is epoch ms; reaching it applies the step's onTimeout. */
  eventWait?: { name: string; correlation: string; deadline: number };
  approval?: { request: ApprovalRequest; deadline: number };
  /** RT13: a `call` step parked on its child run (which waits for a person, a date or an event). */
  callChild?: string;
  modelCalls: number;
  rulesFired?: string[];
}
interface RunRec {
  runId: string;
  state: RunState;
  inputs: Record<string, unknown>;
  startedAt: number;
  dryRun: boolean;
  shadow: boolean;
  preview: boolean;
  steps: Map<string, StepRec>;
  order: string[];
  result?: Record<string, unknown>;
  escalation?: Escalation;
  /** forEach item runs only: which item this run is, and the parent run that fanned it out. */
  index?: number;
  item?: Record<string, unknown>;
  parent?: string;
  /** RT13: a called child's parent is a run of another workflow: which one, so the parent is brought up to date by its own runner. */
  parentWorkflow?: string;
  /** forEach parent runs only. */
  fanout?: { over: string; count: number };
  /** The cancel this run has acted on (journal `cancel_recorded`). */
  cancel?: CancelRequest;
}

/** Identity of a forEach item run. Deterministic, so a parent that crashed mid-fan-out finds the same children again; long enough that two parents never collide. */
/** G-6: the child run of a call step; derived, so a replayed or resumed parent finds the same child. */
export function callRunId(parentRunId: string, stepId: string): string {
  return `call_${sha256Hex(`${parentRunId}:${stepId}`).slice(0, 40)}`;
}

export function itemRunId(parentRunId: string, index: number): string {
  return `fe_${sha256Hex(`${parentRunId}:${index}`).slice(0, 40)}`;
}

const TERMINAL_STATES: readonly RunState[] = ['completed', 'failed', 'escalated', 'cancelled', 'compensated'];
const isTerminal = (s: RunState): boolean => TERMINAL_STATES.includes(s);

const TRANSIENT = new Set(['FAILED', 'TIMEOUT', 'CIRCUIT_OPEN', 'RATE_LIMITED']);
/** Bounded wait: a hung model call must not hang a run. (The underlying request cannot be cancelled through `Extractor`; it is abandoned, and its late result is ignored.) */
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  // a late rejection from the abandoned call must not become an unhandled rejection
  p.catch(() => undefined);
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

const sleepReal = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Another runner holds the run's lease, or another operation of this runner is driving it: it is being looked at right now. */
function busyElsewhere(e: unknown): boolean {
  return (e instanceof LeaseError && e.code === 'HELD') || (e instanceof Error && /already being driven/.test(e.message));
}

export function replayRun(entries: readonly JournalEntry[], wf: WorkflowDef, runId: string): RunRec | undefined {
  let rec: RunRec | undefined;
  const step = (id: string): StepRec => {
    let s = rec?.steps.get(id);
    if (s === undefined) {
      s = { state: 'pending', attempt: 0, modelCalls: 0 };
      rec?.steps.set(id, s);
    }
    return s;
  };
  for (const e of entries) {
    // Journal entries are written only by this module; the shapes below are the ones appended in this file.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = e.data as Record<string, any>;
    if (e.type === 'run_started') {
      rec = {
        runId,
        state: 'running',
        inputs: d['inputs'],
        startedAt: d['startedAtMs'],
        dryRun: d['dryRun'] === true,
        shadow: d['shadow'] === true || d['preview'] === true,
        preview: d['preview'] === true,
        steps: new Map(),
        order: [],
        ...(typeof d['index'] === 'number' ? { index: d['index'] } : {}),
        ...(typeof d['item'] === 'object' && d['item'] !== null ? { item: d['item'] } : {}),
        ...(typeof d['parent'] === 'string' ? { parent: d['parent'] } : {}),
        ...(typeof d['parentWorkflow'] === 'string' ? { parentWorkflow: d['parentWorkflow'] } : {}),
        ...(typeof d['fanout'] === 'object' && d['fanout'] !== null ? { fanout: d['fanout'] } : {}),
      };
      for (const s of wf.steps) rec.steps.set(s.id, { state: 'pending', attempt: 0, modelCalls: 0 });
      continue;
    }
    if (rec === undefined) continue;
    switch (e.type) {
      case 'step_started': {
        const s = step(d['step']);
        s.state = 'running';
        s.attempt = d['attempt'];
        break;
      }
      case 'call_intent':
        step(d['step']).callIntent = {
          ts: e.ts,
          ...(d['requestHash'] !== undefined ? { requestHash: d['requestHash'] } : {}),
          ...(d['key'] !== undefined ? { key: d['key'] } : {}),
        };
        break;
      case 'call_not_sent': {
        // the failure provably happened before anything reached the destination: the pending intent no longer means "may have taken effect"
        const s = step(d['step']);
        delete s.callIntent;
        break;
      }
      case 'call_outcome':
        step(d['step']).callOutcome = { ok: d['ok'], data: d['data'], code: d['code'] };
        break;
      case 'step_succeeded': {
        const s = step(d['step']);
        s.state = 'succeeded';
        s.outputs = d['outputs'];
        s.modelCalls = d['modelCalls'] ?? 0;
        if (d['rulesFired'] !== undefined) s.rulesFired = d['rulesFired'];
        rec.order.push(d['step']);
        break;
      }
      case 'step_skipped':
        step(d['step']).state = 'skipped';
        break;
      case 'step_failed':
        step(d['step']).state = 'failed';
        break;
      case 'wait_started': {
        const s = step(d['step']);
        s.state = 'waiting';
        s.waitUntil = d['until'];
        break;
      }
      case 'event_wait_started': {
        const s = step(d['step']);
        s.state = 'waiting';
        s.eventWait = { name: d['name'], correlation: d['correlation'], deadline: d['deadline'] };
        break;
      }
      case 'child_wait_started': {
        const s = step(d['step']);
        s.state = 'waiting';
        s.callChild = d['child'];
        break;
      }
      case 'approval_requested': {
        const s = step(d['step']);
        s.state = 'waiting';
        s.approval = { request: d['request'], deadline: Date.parse(d['request'].expiresAt) };
        break;
      }
      case 'approval_decided': {
        const s = step(d['step']);
        s.state = 'succeeded';
        s.outputs = d['outputs'];
        rec.order.push(d['step']);
        break;
      }
      case 'step_cancelled':
        step(d['step']).state = 'cancelled';
        break;
      case 'escalation':
        rec.escalation = d as unknown as Escalation;
        break;
      case 'cancel_recorded':
        rec.cancel = {
          requestedAt: d['requestedAt'],
          by: d['by'],
          ...(typeof d['reason'] === 'string' ? { reason: d['reason'] } : {}),
        };
        break;
      case 'run_state':
        rec.state = d['state'];
        break;
      case 'run_finished':
        rec.state = d['state'];
        rec.result = d['result'];
        break;
    }
  }
  if (rec !== undefined) for (const s of rec.steps.values()) if (s.state === 'running') s.state = 'pending'; // crashed mid-step: re-run (external calls reuse their key)
  return rec;
}

function typeProblem(name: string, spec: FieldSpec & { required?: boolean }, v: unknown): string | undefined {
  if (v === undefined) return spec.required === true ? `${name} is required` : undefined;
  if (v === null) return spec.nullable === true ? undefined : `${name} must not be null`;
  switch (spec.type) {
    case 'string':
      return typeof v === 'string' && (spec.maxBytes === undefined || Buffer.byteLength(v) <= spec.maxBytes)
        ? undefined
        : `${name} must be a string within its size limit`;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? undefined : `${name} must be a finite number`;
    case 'integer':
      return Number.isInteger(v) ? undefined : `${name} must be an integer`;
    case 'boolean':
      return typeof v === 'boolean' ? undefined : `${name} must be a boolean`;
    case 'enum':
      return typeof v === 'string' && (spec.enum ?? []).includes(v) ? undefined : `${name} must be one of ${(spec.enum ?? []).join(', ')}`;
    case 'json':
      return Buffer.byteLength(JSON.stringify(v)) <= (spec.maxBytes ?? 0) ? undefined : `${name} exceeds its maxBytes`;
  }
}

export class WorkflowRunner {
  private readonly wf: WorkflowDef;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly breakers: CircuitBreakers;
  private readonly sems = new Map<string, Semaphore>();
  private readonly active = new Set<string>();

  constructor(private readonly o: RunnerOptions) {
    const wf = o.component.workflows.find((w) => w.id === o.workflowId);
    if (wf === undefined) throw new Error(`workflow "${o.workflowId}" is not in this component`);
    const support: WorkflowHostSupport = {
      ...DETERMINISTIC_HOST,
      features: [...RUNNER_FEATURES].filter(
        (f) =>
          (f !== 'model_extract' || o.extractor !== undefined) &&
          (f !== 'model_step' || o.modelSteps !== undefined) &&
          (f !== 'approve' || o.approvals !== undefined) &&
          (f !== 'wait_event' || o.events !== undefined),
      ),
      modelCapabilities: o.extractor !== undefined || o.modelSteps !== undefined ? ['structured_output'] : [],
    };
    const neg = negotiateWorkflows({ ...o.component, workflows: [wf] }, support);
    if (neg.refused.length > 0) throw new Error(`workflow "${wf.id}" cannot run on this runner: ${neg.refused[0]?.reasons.join('; ')}`);
    this.wf = wf;
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? sleepReal;
    this.random = o.random ?? Math.random;
    this.breakers = o.breakers ?? new CircuitBreakers(5, 30_000, this.now);
  }

  /** Accepts a run at most once per runId (or per dedupeKey) and drives it. Re-sending an accepted run returns its state without re-executing. */
  async start(req: {
    readonly inputs: Record<string, unknown>;
    readonly runId?: string;
    readonly dedupeKey?: string;
    readonly triggerId?: string;
    /** RT13: set by a `call` step for its child run: the parent run and its workflow, so the parent resumes when the child ends. */
    readonly parent?: { readonly runId: string; readonly workflow: string };
  }): Promise<RunResult> {
    const problems: string[] = [];
    for (const [k, spec] of Object.entries(this.wf.inputs)) {
      const p = typeProblem(k, spec, req.inputs[k]);
      if (p !== undefined) problems.push(p);
    }
    for (const k of Object.keys(req.inputs)) if (!(k in this.wf.inputs)) problems.push(`unknown input "${k}"`);
    const fe = this.wf.forEach;
    if (fe !== undefined) problems.push(...this.forEachProblems(fe, req.inputs[fe.over]));
    if (problems.length > 0) throw new RunInputError(problems);
    const runId =
      req.runId ??
      (req.dedupeKey !== undefined
        ? `run_${sha256Hex(canonicalJson({ w: this.wf.id, d: req.dedupeKey })).slice(0, 32)}`
        : `run_${sha256Hex(`${this.wf.id}:${this.now()}:${this.random()}`).slice(0, 32)}`);
    const created = await this.o.store.create(runId);
    // ADR 0011 (spike defect): a run directory with no durable first entry (a crash between acceptance and `run_started`) is not
    // a run yet. A start with the same id recovers it instead of reporting an unknown run forever.
    if (!created && (await this.o.store.read(runId)).length > 0) return { ...(await this.status(runId)), accepted: false };
    return this.driving(runId, async () => {
      // Inside the lease: if another start won the race and wrote the first entry, this is that run, not a new one.
      if (!created && (await this.o.store.read(runId)).length > 0) return { ...(await this.status(runId)), accepted: false };
      await this.o.store.append(runId, 'run_started', {
        workflow: this.wf.id,
        version: this.wf.version,
        inputs: req.inputs,
        triggerId: req.triggerId ?? null,
        dryRun: this.o.dryRun === true,
        shadow: this.o.shadow === true || this.o.preview === true,
        ...(this.o.preview === true ? { preview: true } : {}),
        startedAtMs: this.now(),
        ...(this.o.environment !== undefined ? { environment: this.o.environment } : {}),
        ...(fe !== undefined ? { fanout: { over: fe.over, count: (req.inputs[fe.over] as unknown[]).length } } : {}),
        ...(req.parent !== undefined ? { parent: req.parent.runId, parentWorkflow: req.parent.workflow } : {}),
      });
      return { ...(await this.drive(runId)), accepted: true };
    });
  }

  /** Continues a run from its journal: after a crash, after a timer elapses, or after a kill-switch is cleared. */
  async resume(runId: string): Promise<RunResult> {
    return this.driving(runId, async () => ({ ...(await this.drive(runId)), accepted: false }));
  }

  /**
   * RT6: something this run waits on changed (one of its items, or a run it called, ended). Leaves a note, then looks at the run
   * now. When it is being looked at right then (another runner holds it, or another operation of this one drives it), the look is
   * left to that one: the note makes it look again once it is done, so the change is never missed. Returns the run's state, or
   * undefined when the look was left to whoever holds it.
   */
  async bringUpToDate(runId: string): Promise<RunResult | undefined> {
    await this.o.store.nudge?.(runId);
    try {
      return await this.resume(runId);
    } catch (e) {
      if (busyElsewhere(e)) return undefined;
      throw e;
    }
  }

  /** RT6: whether notes are left that the run has not been looked at since (`bringUpToDate`). */
  async needsALook(runId: string): Promise<boolean> {
    return ((await this.o.store.nudges?.(runId)) ?? []).length > 0;
  }

  /**
   * RT6: a drive of the run under its lease. It takes the notes that were left before it began (what they announce, it sees),
   * then looks again while notes are left: those were left while it looked, by someone who found it busy. Only drives take notes;
   * an operation that does not look at what the run waits on (a reconciliation) leaves them for the next drive.
   */
  private async driving<T extends Omit<RunResult, 'accepted'> & { readonly accepted?: boolean }>(
    runId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const { store } = this.o;
    const r = await this.withLease(runId, async () => {
      const seen = (await store.nudges?.(runId)) ?? [];
      const out = await fn();
      if (seen.length > 0) await store.clearNudges?.(runId, seen);
      return out;
    });
    // looked at again: what it is now, not what the first look left it as
    return (await this.lookAgain(runId))
      ? ({ ...(await this.status(runId)), ...(r.accepted !== undefined ? { accepted: r.accepted } : {}) } as T)
      : r;
  }

  /** Whether it looked at the run again. */
  private async lookAgain(runId: string): Promise<boolean> {
    const { store } = this.o;
    if (store.nudges === undefined) return false;
    let looked = false;
    // each turn takes the notes it saw; notes left after that come from changes made while it looked. It stops as soon as a look
    // finds none, so it lasts only as long as what the run waits on keeps changing.
    while ((await store.nudges(runId)).length > 0) {
      try {
        await this.withLease(runId, async () => {
          const seen = (await store.nudges?.(runId)) ?? [];
          await this.drive(runId);
          if (seen.length > 0) await store.clearNudges?.(runId, seen);
        });
        looked = true;
      } catch (e) {
        if (busyElsewhere(e)) return looked; // whoever is looking at it now looks again when done
        throw e;
      }
    }
    return looked;
  }

  /**
   * Holds the run's lease around `fn`. Losing it (heartbeat refused, or a fenced write refused) stops the runner: it throws LeaseError('LOST')
   * and must not retry; reconcile by reading status from the authoritative journal.
   */
  /** Leases this runner holds, with how many of its own operations are inside them (a lease is released by the last). */
  private readonly held = new Map<string, { token: number; holders: number }>();

  private async withLease<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const l = this.o.lease;
    if (l === undefined) return fn();
    const mine = this.held.get(runId);
    if (mine !== undefined) {
      // Another operation of this runner already holds the run: share it, never release it from under that operation.
      mine.holders++;
      try {
        return await fn();
      } finally {
        mine.holders--;
      }
    }
    const lease = await l.client.acquire(runId, l.owner, l.ttlMs);
    const entry = { token: lease.token, holders: 1 };
    this.held.set(runId, entry);
    l.attach(runId, lease.token);
    let lost: LeaseError | undefined;
    const every = l.heartbeatEveryMs ?? Math.floor(l.ttlMs / 3);
    const timer =
      every > 0
        ? setInterval(() => {
            l.client.heartbeat(runId, l.owner, lease.token, l.ttlMs).catch((e: unknown) => {
              lost = e instanceof LeaseError ? e : new LeaseError('LOST', (e as Error).message);
            });
          }, every)
        : undefined;
    timer?.unref();
    try {
      const r = await fn();
      if (lost !== undefined) throw lost;
      return r;
    } finally {
      entry.holders--;
      // Operations that joined this lease finish before it is given up.
      while (entry.holders > 0) await new Promise((res) => setTimeout(res, 5));
      this.held.delete(runId);
      if (timer !== undefined) clearInterval(timer);
      l.detach(runId);
      await l.client.release(runId, l.owner, lease.token).catch(() => undefined);
    }
  }

  async status(runId: string): Promise<Omit<RunResult, 'accepted'>> {
    const rec = replayRun(await this.o.store.read(runId), this.wf, runId);
    if (rec === undefined) throw new Error(`unknown run ${runId}`);
    const requested = rec.cancel ?? (await this.requestedCancel(runId, rec));
    return {
      runId,
      state: rec.state,
      ...(rec.result !== undefined ? { outputs: rec.result } : {}),
      ...(rec.escalation !== undefined ? { escalation: rec.escalation } : {}),
      ...(requested !== undefined ? { cancellation: { ...requested, applied: rec.cancel !== undefined } } : {}),
    };
  }

  /**
   * ADR 0024 — cancels a run (or a whole forEach batch). The request is recorded durably first (`RunStoreLike.requestCancel`, first
   * writer wins, so a repeat is harmless and returns the same record). From that moment no dispatch starts: the runner driving the run
   * checks before every step and every external call, and an item run also obeys its batch's request. Then, unless another runner is
   * driving it (that runner applies it at its next checkpoint), this runner applies it now:
   *  - steps not yet run, and waits (timers, approvals, events), are cancelled;
   *  - completed steps stand;
   *  - a call that was journalled as sent but has no recorded outcome becomes `outcome_unknown` (`effect_unknown`) and the run
   *    escalates to a person: it is never reported as cancelled, never repeated and never undone automatically;
   *  - otherwise `cancellation.onCancel` decides: `abandon` ends the run `cancelled`; `compensate` undoes completed reversible writes
   *    (the only calls made after a cancel) and ends `compensated`, or escalates when something cannot be undone.
   * A batch keeps every settled item as it is, cancels the rest, and never starts an item after the request.
   */
  async cancel(
    runId: string,
    req: { readonly by: string; readonly reason?: string },
  ): Promise<Omit<RunResult, 'accepted'> & { readonly recorded: boolean }> {
    const store = this.o.store;
    if (store.requestCancel === undefined) throw new CancelUnsupportedError();
    const rec = replayRun(await store.read(runId), this.wf, runId);
    if (rec === undefined) throw new Error(`unknown run ${runId}`);
    const { request, recorded } = await store.requestCancel(runId, {
      requestedAt: new Date(this.now()).toISOString(),
      by: req.by,
      ...(req.reason !== undefined ? { reason: req.reason } : {}),
    });
    if (isTerminal(rec.state)) return { ...(await this.status(runId)), recorded };
    // This runner is driving it right now: that drive applies the request at its next checkpoint.
    if (this.active.has(runId)) return { ...(await this.status(runId)), recorded };
    try {
      await this.driving(runId, () => this.drive(runId));
    } catch (e) {
      if (!(e instanceof LeaseError && e.code === 'HELD')) throw e;
      // Another runner owns the run: the request is on record and it will act on it before its next step or call.
    }
    const after = await this.status(runId);
    return after.cancellation !== undefined ? { ...after, recorded } : { ...after, cancellation: { ...request, applied: false }, recorded };
  }

  /** The run's external calls, one row per step, in the one effect vocabulary (ADR 0033). */
  async effects(runId: string): Promise<EffectView[]> {
    return effectsOf(await this.o.store.read(runId));
  }

  /**
   * A person records what happened to a call whose outcome is unknown (UW-7, UAC-8). The decision is journalled; NOTHING is sent,
   * re-sent or undone, whatever the decision. `unresolved` records that someone looked and could not tell; the call stays blocking.
   * The host decides who may reconcile (review role, recent sign-in) before calling this, and mints `by` from the principal.
   */
  async recordReconciliation(
    runId: string,
    step: string,
    r: {
      readonly decision: 'confirmed_success' | 'confirmed_failure_no_effect' | 'unresolved';
      readonly by: string;
      readonly reason: string;
      readonly evidenceExamined?: string;
    },
  ): Promise<EffectView> {
    if (!['confirmed_success', 'confirmed_failure_no_effect', 'unresolved'].includes(r.decision))
      throw new Error('decision must be confirmed_success, confirmed_failure_no_effect or unresolved');
    if (r.reason.trim().length === 0) throw new Error('a reconciliation needs a reason');
    return this.withLease(runId, async () => {
      const current = effectsOf(await this.o.store.read(runId)).find((e) => e.step === step);
      if (current === undefined) throw new Error(`step "${step}" of run ${runId} made no external call`);
      if (!BLOCKING_EFFECT_STATES.includes(current.state))
        throw new Error(`the call of step "${step}" is ${current.state}; only an unknown outcome can be reconciled`);
      await this.o.store.append(runId, 'effect_reconciled', {
        step,
        decision: r.decision,
        by: r.by,
        reason: r.reason.slice(0, 1000),
        ...(r.evidenceExamined !== undefined ? { evidenceExamined: r.evidenceExamined.slice(0, 1000) } : {}),
        ...(current.key !== undefined ? { key: current.key } : {}),
      });
      return effectsOf(await this.o.store.read(runId)).find((e) => e.step === step) as EffectView;
    });
  }

  /** The cancel request this run must obey: its own, or its batch's. Read fresh: another process may have written it a moment ago. */
  private async requestedCancel(runId: string, rec: Pick<RunRec, 'parent'>): Promise<CancelRequest | undefined> {
    const read = this.o.store.cancelRequest;
    if (read === undefined) return undefined;
    return (await read.call(this.o.store, runId)) ?? (rec.parent !== undefined ? await read.call(this.o.store, rec.parent) : undefined);
  }

  private hasOpenWork(rec: RunRec): boolean {
    return [...rec.steps].some(
      ([id, sr]) => this.wf.steps.find((x) => x.id === id)?.type !== 'compensate' && !['succeeded', 'skipped'].includes(sr.state),
    );
  }

  /** Acts on a cancel request (see `cancel`). Idempotent: a crash part-way through is finished by the next drive. */
  private async applyCancel(runId: string, request: CancelRequest): Promise<Omit<RunResult, 'accepted'>> {
    const { store } = this.o;
    let rec = replayRun(await store.read(runId), this.wf, runId) as RunRec;
    if (isTerminal(rec.state)) return this.status(runId);
    if (rec.cancel === undefined)
      await store.append(runId, 'cancel_recorded', {
        requestedAt: request.requestedAt,
        by: request.by,
        ...(request.reason !== undefined ? { reason: request.reason } : {}),
      });
    rec = replayRun(await store.read(runId), this.wf, runId) as RunRec;
    const unknown: string[] = [];
    for (const [id, sr] of rec.steps) {
      if (sr.callIntent !== undefined && sr.callOutcome === undefined && sr.state !== 'succeeded') {
        const step = this.wf.steps.find((x) => x.id === id) as ActStep | CompensateStep | undefined;
        if (step === undefined || !hasSideEffects(step)) continue;
        unknown.push(id);
        const already = (await store.read(runId)).some((e) => e.type === 'effect_unknown' && e.data['step'] === id);
        if (!already)
          await store.append(runId, 'effect_unknown', {
            step: id,
            connector: step?.connector ?? null,
            operation: step?.operation ?? null,
            intentAt: sr.callIntent.ts,
            ...(sr.callIntent.key !== undefined ? { key: sr.callIntent.key } : {}),
            ...(sr.callIntent.requestHash !== undefined ? { requestHash: sr.callIntent.requestHash } : {}),
            reason: 'the run was cancelled after this call was sent and before its outcome was recorded',
          });
      }
    }
    for (const [id, sr] of rec.steps)
      if (
        ['pending', 'ready', 'running', 'waiting'].includes(sr.state) &&
        !unknown.includes(id) &&
        this.wf.steps.find((x) => x.id === id)?.type !== 'compensate'
      )
        await store.append(runId, 'step_cancelled', { step: id, reason: 'run cancelled' });
    const by = request.reason !== undefined ? ` (${request.reason})` : '';
    if (unknown.length > 0)
      return this.escalate(
        runId,
        null,
        'CANCELLED_OUTCOME_UNKNOWN',
        `the run was cancelled by ${request.by}${by} while ${unknown.join(', ')} had been sent with no recorded outcome. It may have taken effect, so it is neither repeated nor undone: a person must check the destination and record what happened`,
      );
    const settled = [...rec.order];
    if (this.wf.cancellation.onCancel === 'compensate') {
      const plan = compensationPlan(this.wf, rec.order);
      if (plan.compensate.length > 0 || plan.uncompensatable.length > 0) {
        await store.append(runId, 'run_state', { state: 'compensating' });
        for (const cid of plan.compensate) {
          const c = this.wf.steps.find((x) => x.id === cid) as CompensateStep;
          const r = await this.callConnector(runId, c, rec, true);
          await store.append(runId, 'compensation_step', { step: cid, ok: r.ok, ...(r.ok ? {} : { message: r.message }) });
          if (!r.ok)
            return this.escalate(runId, cid, 'COMPENSATION_FAILED', `undoing ${cid} after the cancel failed: ${r.message}`, {
              uncompensated: plan.uncompensatable,
            });
        }
        if (plan.uncompensatable.length > 0)
          return this.escalate(
            runId,
            null,
            'UNCOMPENSATABLE',
            `the run was cancelled and these completed steps cannot be undone: ${plan.uncompensatable.join(', ')}`,
            { uncompensated: plan.uncompensatable },
          );
        await store.append(runId, 'run_finished', {
          state: 'compensated',
          result: { cancelled: true, by: request.by, requestedAt: request.requestedAt, settled, compensated: plan.compensate },
        });
        return this.status(runId);
      }
    }
    await store.append(runId, 'run_finished', {
      state: 'cancelled',
      result: { cancelled: true, by: request.by, requestedAt: request.requestedAt, settled },
    });
    return this.status(runId);
  }

  /** Resumes every run that is waiting on a timer. Call periodically. */
  async tick(): Promise<RunResult[]> {
    const out: RunResult[] = [];
    for (const id of await this.o.store.list()) {
      const entries = await this.o.store.read(id);
      if (entries[0]?.data['workflow'] !== undefined && entries[0].data['workflow'] !== this.wf.id) continue; // another workflow's run
      const rec = replayRun(entries, this.wf, id);
      if (rec?.state !== 'waiting' && rec?.state !== 'running') continue;
      try {
        out.push(await this.resume(id));
      } catch (e) {
        if (e instanceof LeaseError && e.code === 'HELD') continue; // another runner owns it; not ours to touch
        throw e;
      }
    }
    return out;
  }

  /**
   * Stores an inbound event (deduplicated by `eventId`) and resumes this workflow's runs that are waiting for it. Returns what happened.
   * Runs of other workflows are not touched. A run that is not waiting yet will find the event, buffered, when it reaches its wait.
   */
  async deliverEvent(e: {
    readonly name: string;
    readonly correlation: string;
    readonly eventId: string;
    readonly payload: Record<string, EventScalar>;
  }): Promise<{ status: 'queued' | 'duplicate'; resumed: string[] }> {
    if (this.o.events === undefined) throw new Error('this runner has no event inbox');
    const { status } = await this.o.events.deliver(e);
    return { status, resumed: await this.notifyEvent(e.name, e.correlation) };
  }

  /** Resumes this workflow's runs waiting on `(name, correlation)`. Runs another runner owns (lease held) or this runner is already driving are left to them. */
  async notifyEvent(name: string, correlation: string): Promise<string[]> {
    const resumed: string[] = [];
    for (const id of await this.o.store.list()) {
      const entries = await this.o.store.read(id);
      if (entries[0]?.data['workflow'] !== this.wf.id) continue;
      const rec = replayRun(entries, this.wf, id);
      if (rec === undefined || isTerminal(rec.state)) continue;
      const waits = [...rec.steps.values()].some(
        (s) => s.state === 'waiting' && s.eventWait?.name === name && s.eventWait.correlation === correlation,
      );
      if (!waits) continue;
      try {
        await this.resume(id);
        resumed.push(id);
      } catch (err) {
        if (err instanceof LeaseError && err.code === 'HELD') continue;
        if (err instanceof Error && /already being driven/.test(err.message)) continue;
        throw err;
      }
      if (rec.parent !== undefined) await this.refreshParent(rec.parent, rec.parentWorkflow);
    }
    return resumed;
  }

  // ---------------------------------------------------------------------------------------------------------------

  private forEachProblems(fe: NonNullable<WorkflowDef['forEach']>, v: unknown): string[] {
    if (!Array.isArray(v)) return [`${fe.over} must be an array (forEach)`];
    if (v.length > fe.maxItems) return [`${fe.over} has ${v.length} items; this workflow allows at most ${fe.maxItems}`];
    const out: string[] = [];
    v.forEach((it, i) => {
      if (typeof it !== 'object' || it === null || Array.isArray(it)) return void out.push(`${fe.over}[${i}] must be a flat object`);
      for (const [k, x] of Object.entries(it as Record<string, unknown>))
        if (x !== null && !['string', 'number', 'boolean'].includes(typeof x))
          out.push(`${fe.over}[${i}].${k} must be a string, number, boolean or null`);
    });
    return out.slice(0, 20);
  }

  /**
   * forEach: the parent run is a coordinator. Each item is its own run (`itemRunId`) with its own journal, idempotency keys, approvals and
   * escalations; one item failing, escalating or waiting never cancels, rolls back or delays another. At most `forEach.concurrency` items are
   * driven at once. The parent is `completed` only if every item completed; `escalated` if any item needs a person; otherwise `failed`;
   * `waiting` while any item is parked on a timer or an approval. Its result lists every item's outcome: nothing is dropped.
   */
  private async driveParent(runId: string, rec: RunRec): Promise<Omit<RunResult, 'accepted'>> {
    const { store } = this.o;
    const fanout = rec.fanout as { over: string; count: number };
    const fe = this.wf.forEach as NonNullable<WorkflowDef['forEach']>;
    const items = rec.inputs[fanout.over] as Record<string, unknown>[];
    const childInputs = Object.fromEntries(Object.entries(rec.inputs).filter(([k]) => k !== fanout.over));
    const pending: number[] = [];
    for (let i = 0; i < fanout.count; i++) pending.push(i);
    let killed = false;
    let held = false;
    // ADR 0024: once the batch is asked to cancel, no further item is started (each running item obeys the same request itself).
    let cancel = rec.cancel ?? (await this.requestedCancel(runId, rec));
    // RT6: with a queue, items are created here and driven by workers; this run only waits for them and adds them up
    if (
      this.o.queue !== undefined &&
      cancel === undefined &&
      this.o.killSwitch?.() !== true &&
      (await this.o.hold?.(undefined, runId)) !== true
    ) {
      const jobs: { id: string; workflowId: string; runId: string; parent: string }[] = [];
      for (const i of pending) {
        const id = itemRunId(runId, i);
        const existing = await store.read(id).catch(() => [] as JournalEntry[]);
        const prior = existing.length > 0 ? replayRun(existing, this.wf, id) : undefined;
        if (prior !== undefined && (isTerminal(prior.state) || prior.state === 'waiting')) continue; // ended, or waits for a person or a time
        if (prior === undefined)
          await this.withLease(id, async () => {
            if ((await store.create(id)) || (await store.read(id)).length === 0)
              await store.append(id, 'run_started', {
                workflow: this.wf.id,
                version: this.wf.version,
                inputs: childInputs,
                parent: runId,
                index: i,
                item: items[i] as Record<string, unknown>,
                triggerId: null,
                dryRun: rec.dryRun,
                shadow: rec.shadow,
                ...(rec.preview ? { preview: true } : {}),
                startedAtMs: this.now(),
              });
          });
        jobs.push({ id, workflowId: this.wf.id, runId: id, parent: runId });
      }
      await this.o.queue.enqueue(jobs);
      pending.length = 0;
    }
    const worker = async (): Promise<void> => {
      for (;;) {
        if (cancel === undefined) cancel = await this.requestedCancel(runId, rec);
        if (cancel !== undefined) return;
        const i = pending.shift();
        if (i === undefined) return;
        if (this.o.killSwitch?.() === true) {
          killed = true;
          return;
        }
        if ((await this.o.hold?.(undefined, runId)) === true) {
          held = true;
          pending.unshift(i);
          return;
        }
        const id = itemRunId(runId, i);
        const existing = await store.read(id).catch(() => [] as JournalEntry[]);
        const prior = existing.length > 0 ? replayRun(existing, this.wf, id) : undefined;
        if (prior !== undefined && isTerminal(prior.state)) continue;
        await this.withLease(id, async () => {
          if (prior === undefined) {
            if ((await store.create(id)) || existing.length === 0)
              await store.append(id, 'run_started', {
                workflow: this.wf.id,
                version: this.wf.version,
                inputs: childInputs,
                parent: runId,
                index: i,
                item: items[i] as Record<string, unknown>,
                triggerId: null,
                dryRun: rec.dryRun,
                shadow: rec.shadow,
                ...(rec.preview ? { preview: true } : {}),
                startedAtMs: this.now(),
              });
          }
          await this.drive(id);
        });
      }
    };
    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(fe.concurrency, this.o.maxItemConcurrency ?? Infinity, fanout.count)) }, () => worker()),
    );
    if (killed) return this.escalate(runId, null, 'KILL_SWITCH', 'kill switch is engaged; remaining items were not started');
    // RX-1a: held, the batch stays as it is; items not started yet start on the next resume after the hold is released.
    if (held || (await this.o.hold?.(undefined, runId)) === true) {
      if (cancel === undefined) cancel = await this.requestedCancel(runId, rec);
      if (cancel === undefined) return { runId, state: rec.state };
    }
    if (cancel === undefined) cancel = await this.requestedCancel(runId, rec);
    if (cancel !== undefined) return this.cancelBatch(runId, rec, cancel);

    const outcomes = await this.itemOutcomes(runId, fanout.count);
    if (outcomes.some((o) => o.state === 'not_started' || !isTerminal(o.state as RunState))) {
      if (rec.state !== 'waiting') await store.append(runId, 'run_state', { state: 'waiting' });
      return { runId, state: 'waiting' };
    }
    const count = (s: RunState): number => outcomes.filter((o) => o.state === s).length;
    const completed = count('completed');
    const summary = {
      items: outcomes,
      completed,
      escalated: count('escalated'),
      failed: outcomes.length - completed - count('escalated'),
      // ADR 0033 (spike defect): a batch where some items completed is reported as partial, not as a plain failure.
      outcome: completed === outcomes.length ? 'all_completed' : completed > 0 ? 'partially_completed' : 'none_completed',
    };
    if (summary.escalated > 0) {
      const e: Escalation = {
        runId,
        workflow: this.wf.id,
        step: null,
        code: 'ITEMS_NEED_ATTENTION',
        reason: `${summary.escalated} of ${outcomes.length} items escalated and ${summary.failed} failed; ${summary.completed} completed. Each item stands alone: completed items stay completed`,
      };
      await store.append(runId, 'escalation', e as unknown as Record<string, unknown>);
      await store.append(runId, 'run_finished', { state: 'escalated', result: summary });
      await this.o.onEscalate?.(e);
      return { runId, state: 'escalated', outputs: summary, escalation: e };
    }
    const state: RunState = summary.failed > 0 ? 'failed' : 'completed';
    await store.append(runId, 'run_finished', { state, result: summary });
    return { runId, state, outputs: summary };
  }

  private async itemOutcomes(runId: string, count: number) {
    const outcomes: {
      index: number;
      runId: string;
      state: RunState | 'not_started';
      outputs?: unknown;
      escalation?: { code: string; step: string | null };
    }[] = [];
    for (let i = 0; i < count; i++) {
      const id = itemRunId(runId, i);
      const r = replayRun(await this.o.store.read(id).catch(() => [] as JournalEntry[]), this.wf, id);
      if (r === undefined) {
        outcomes.push({ index: i, runId: id, state: 'not_started' });
        continue;
      }
      outcomes.push({
        index: i,
        runId: id,
        state: r.state,
        ...(r.result !== undefined ? { outputs: r.result } : {}),
        ...(r.escalation !== undefined ? { escalation: { code: r.escalation.code, step: r.escalation.step } } : {}),
      });
    }
    return outcomes;
  }

  /**
   * A batch asked to cancel (ADR 0024): items already settled stand; every item still open applies the same request itself (it is
   * driven here once, under its own lease, so a parked item is cancelled too); items never started stay unstarted. An item whose
   * call was in flight escalates with its outcome unknown, so the batch then needs a person; otherwise the batch ends `cancelled`.
   */
  private async cancelBatch(runId: string, rec: RunRec, request: CancelRequest): Promise<Omit<RunResult, 'accepted'>> {
    const { store } = this.o;
    const fanout = rec.fanout as { over: string; count: number };
    if (rec.cancel === undefined)
      await store.append(runId, 'cancel_recorded', {
        requestedAt: request.requestedAt,
        by: request.by,
        ...(request.reason !== undefined ? { reason: request.reason } : {}),
      });
    for (let i = 0; i < fanout.count; i++) {
      const id = itemRunId(runId, i);
      const child = replayRun(await store.read(id).catch(() => [] as JournalEntry[]), this.wf, id);
      if (child === undefined || isTerminal(child.state)) continue;
      try {
        await this.withLease(id, () => this.drive(id));
      } catch (e) {
        if (e instanceof LeaseError && e.code === 'HELD') continue; // its driver applies the batch's request at its next checkpoint
        if (e instanceof Error && /already being driven/.test(e.message)) continue;
        throw e;
      }
    }
    const outcomes = await this.itemOutcomes(runId, fanout.count);
    const open = outcomes.filter((o) => o.state !== 'not_started' && !isTerminal(o.state as RunState));
    if (open.length > 0) {
      // Some item is still being driven elsewhere; it will stop at its next checkpoint, and the next resume finishes the batch.
      if (rec.state !== 'waiting') await store.append(runId, 'run_state', { state: 'waiting' });
      return this.status(runId);
    }
    const count = (s: string): number => outcomes.filter((o) => o.state === s).length;
    const summary = {
      cancelled: true,
      by: request.by,
      requestedAt: request.requestedAt,
      items: outcomes,
      completed: count('completed'),
      cancelledItems: count('cancelled'),
      notStarted: count('not_started'),
      escalated: count('escalated'),
      failed: count('failed') + count('compensated'),
      outcomeUnknown: outcomes.filter((o) => o.escalation?.code === 'CANCELLED_OUTCOME_UNKNOWN').length,
    };
    if (summary.escalated > 0) {
      const e: Escalation = {
        runId,
        workflow: this.wf.id,
        step: null,
        code: 'ITEMS_NEED_ATTENTION',
        reason: `the batch was cancelled by ${request.by}: ${summary.completed} completed and stand, ${summary.cancelledItems + summary.notStarted} were stopped, and ${summary.escalated} need a person (${summary.outcomeUnknown} with an outcome that is unknown)`,
      };
      await store.append(runId, 'escalation', e as unknown as Record<string, unknown>);
      await store.append(runId, 'run_finished', { state: 'escalated', result: summary });
      await this.o.onEscalate?.(e);
      return this.status(runId);
    }
    await store.append(runId, 'run_finished', { state: 'cancelled', result: summary });
    return this.status(runId);
  }

  /**
   * After an item changes outside a parent's own drive (an approval decision), bring the parent's state up to date. RT13: a called
   * child's parent is a run of another workflow, resumed by a runner of that workflow (with the same options).
   */
  private async refreshParent(parentId: string | undefined, parentWorkflow?: string): Promise<void> {
    if (parentId === undefined) return;
    const runner =
      parentWorkflow === undefined || parentWorkflow === this.wf.id ? this : new WorkflowRunner({ ...this.o, workflowId: parentWorkflow });
    // RT6: a parent someone else is looking at right now looks again when done, because of the note this leaves
    await runner.bringUpToDate(parentId);
  }

  private async drive(runId: string): Promise<Omit<RunResult, 'accepted'>> {
    if (this.active.has(runId)) throw new Error(`run ${runId} is already being driven by this runner`);
    this.active.add(runId);
    try {
      const { store } = this.o;
      let rec = replayRun(await store.read(runId), this.wf, runId);
      if (rec === undefined) throw new Error(`unknown run ${runId}`);
      const terminal = isTerminal;
      if (rec.fanout !== undefined && !terminal(rec.state)) return await this.driveParent(runId, rec);
      const reload = async (): Promise<RunRec> => (rec = replayRun(await store.read(runId), this.wf, runId) as RunRec);
      if (terminal(rec.state)) return this.summary(runId, rec);
      if (rec.state === 'waiting') await store.append(runId, 'run_state', { state: 'running' });

      for (let guard = 0; guard < 10_000; guard++) {
        rec = await reload();
        if (terminal(rec.state)) break;
        // ADR 0024: a recorded cancel request (this run's, or its batch's) is acted on before anything else happens.
        // A run whose every step has already succeeded is finished, not cancelled: its work stands and it completes.
        const cancel = rec.cancel ?? (await this.requestedCancel(runId, rec));
        if (cancel !== undefined && this.hasOpenWork(rec)) return await this.applyCancel(runId, cancel);
        if (this.o.killSwitch?.() === true) return this.escalate(runId, null, 'KILL_SWITCH', 'kill switch is engaged');
        if ((await this.o.hold?.(undefined, runId)) === true) return this.summary(runId, rec);
        if (this.now() - rec.startedAt > this.wf.runTimeoutMs)
          return this.escalate(runId, null, 'RUN_TIMEOUT', `run exceeded ${this.wf.runTimeoutMs}ms`);

        const states = new Map([...rec.steps].map(([id, s]) => [id, s.state] as const));
        // approval requests that outlived their deadline escalate; they are never approved by default
        for (const [id, s] of rec.steps)
          if (s.state === 'waiting' && s.approval !== undefined && this.now() >= s.approval.deadline) {
            await store.append(runId, 'step_failed', { step: id, code: 'APPROVAL_TIMEOUT', message: 'no decision before the deadline' });
            return this.escalate(runId, id, 'APPROVAL_TIMEOUT', `approval ${s.approval.request.approvalId} expired without a decision`);
          }
        // event waits: take a buffered/arrived event, or apply the timeout. An event is never consumed by two runs (see EventInbox.claim).
        let eventProgress = false;
        for (const [id, s] of rec.steps) {
          if (s.state !== 'waiting' || s.eventWait === undefined) continue;
          const step = this.wf.steps.find((x) => x.id === id) as Extract<Step, { type: 'wait' }>;
          const taken = await this.o.events?.claim(s.eventWait.name, s.eventWait.correlation, `${runId}::${id}`);
          if (taken !== undefined) {
            const declared = step.outputs ?? {};
            const problems = Object.entries(declared)
              .map(([k, spec]) =>
                k in taken.payload ? typeProblem(k, spec, taken.payload[k]) : spec.nullable === true ? undefined : `${k} missing`,
              )
              .filter((x) => x !== undefined);
            const payloadHash = sha256Hex(canonicalJson(taken.payload));
            await store.append(runId, 'event_received', { step: id, eventId: taken.eventId, name: taken.name, payloadHash });
            if (problems.length > 0) {
              await store.append(runId, 'step_failed', { step: id, code: 'EVENT_INVALID', message: problems.join('; ') });
              return this.escalate(
                runId,
                id,
                'EVENT_INVALID',
                `event ${taken.eventId} does not match the step's declared outputs: ${problems.join('; ')}`,
              );
            }
            const outputs = Object.fromEntries(Object.keys(declared).map((k) => [k, (taken.payload[k] ?? null) as EventScalar]));
            await store.append(runId, 'step_succeeded', { step: id, outputs, modelCalls: 0 });
            eventProgress = true;
            continue;
          }
          if (this.now() >= s.eventWait.deadline) {
            const msg = `no "${s.eventWait.name}" event arrived for this run before the deadline`;
            if (step.onTimeout === 'fail') return this.failStep(runId, step, 'EVENT_TIMEOUT', msg);
            await store.append(runId, 'step_failed', { step: id, code: 'EVENT_TIMEOUT', message: msg });
            return this.escalate(runId, id, 'EVENT_TIMEOUT', msg);
          }
        }
        if (eventProgress) continue;
        // RT13: a call parked on its child: once the child has ended, its outcome is this step's, exactly once
        let callProgress = false;
        for (const [id, s] of rec.steps) {
          if (s.state !== 'waiting' || s.callChild === undefined) continue;
          const step = this.wf.steps.find((x) => x.id === id) as Extract<Step, { type: 'call' }>;
          const child = await new WorkflowRunner({ ...this.o, workflowId: step.workflow }).status(s.callChild).catch(() => undefined);
          if (child === undefined || !isTerminal(child.state)) continue;
          const o = this.callOutcome(step, s.callChild, child);
          if (o.kind === 'ok') {
            await store.append(runId, 'step_succeeded', { step: id, outputs: o.outputs, modelCalls: 0 });
            callProgress = true;
            continue;
          }
          if (o.kind === 'fail') return this.failStep(runId, step, o.code, o.message);
          await store.append(runId, 'step_failed', {
            step: id,
            code: (o as { code: string }).code,
            message: (o as { message: string }).message,
          });
          return this.escalate(runId, id, (o as { code: string }).code, (o as { message: string }).message);
        }
        if (callProgress) continue;
        // due timers
        for (const [id, s] of rec.steps)
          if (s.state === 'waiting' && s.waitUntil !== undefined && this.now() >= s.waitUntil)
            await store.append(runId, 'step_succeeded', { step: id, outputs: {}, modelCalls: 0 });
        if ([...rec.steps.values()].some((s) => s.state === 'waiting' && s.waitUntil !== undefined && this.now() >= s.waitUntil)) continue;

        const ready = readySteps(this.wf, states);
        let progressed = false;
        const toRun: Step[] = [];
        for (const id of ready) {
          const step = this.wf.steps.find((s) => s.id === id) as Step;
          // G-6 (ADR 0056): a join over branches none of which ran is skipped with them
          if (step.join === 'any' && (step.needs ?? []).length > 0 && (step.needs ?? []).every((n) => states.get(n) === 'skipped')) {
            await store.append(runId, 'step_skipped', { step: id });
            progressed = true;
            continue;
          }
          const { values, missing } = this.resolveInputs(step, rec);
          if (step.runIf !== undefined) {
            let truthy: boolean;
            try {
              truthy = Boolean(evaluateExpression(step.runIf, values as Scope));
            } catch (e) {
              return this.failStep(runId, step, 'RUNIF_ERROR', (e as Error).message);
            }
            if (!truthy) {
              await store.append(runId, 'step_skipped', { step: id });
              progressed = true;
              continue;
            }
          }
          if (missing.length > 0) return this.failStep(runId, step, 'MISSING_INPUT', `step input(s) unavailable: ${missing.join(', ')}`);
          toRun.push(step);
        }
        if (progressed) continue;

        if (toRun.length === 0) {
          const open = [...rec.steps.entries()].filter(
            ([id, s]) => this.wf.steps.find((x) => x.id === id)?.type !== 'compensate' && !['succeeded', 'skipped'].includes(s.state),
          );
          if (open.length === 0) {
            const result = this.resolveResult(rec);
            if (result === undefined) return this.escalate(runId, null, 'RESULT_UNAVAILABLE', 'a declared result value is unavailable');
            await store.append(runId, 'run_finished', { state: 'completed', result });
            continue;
          }
          const parked = open.filter(([, s]) => s.state === 'waiting');
          if (parked.length > 0 && open.every(([, s]) => s.state === 'waiting' || s.state === 'pending')) {
            if (rec.state !== 'waiting') await store.append(runId, 'run_state', { state: 'waiting' });
            const until = Math.min(...parked.map(([, s]) => s.waitUntil ?? s.approval?.deadline ?? s.eventWait?.deadline ?? Infinity));
            if (
              this.o.sleep === undefined ||
              until === Infinity ||
              parked.some(([, s]) => s.approval !== undefined || s.eventWait !== undefined || s.callChild !== undefined)
            )
              break; // leave it to tick() / decide() / deliverEvent(), or (a call) to its child ending
            await this.sleep(Math.max(0, until - this.now()));
            continue;
          }
          break; // nothing runnable and not waiting: a dependency failed; state was already set by failStep
        }

        // RX-1a: a held connector or operation leaves its call unstarted (the run stays where it is until the hold is released).
        const runnable: Step[] = [];
        for (const st of toRun)
          if (!(
            st.type === 'act' &&
            this.o.hold !== undefined &&
            (await this.o.hold({ connector: st.connector, operation: st.operation }, runId)) === true
          ))
            runnable.push(st);
        if (runnable.length === 0) return this.summary(runId, rec);
        const batch = runnable.slice(0, Math.max(1, Math.min(this.wf.maxConcurrency, this.o.maxStepConcurrency ?? Infinity)));
        const failures = await Promise.all(batch.map((s) => this.runStep(runId, s, rec as RunRec)));
        const failed = failures.find((f) => f !== undefined);
        if (failed !== undefined) return failed;
      }
      return this.summary(runId, await reload());
    } finally {
      this.active.delete(runId);
    }
  }

  private summary(runId: string, rec: RunRec): Omit<RunResult, 'accepted'> {
    return {
      runId,
      state: rec.state,
      ...(rec.result !== undefined ? { outputs: rec.result } : {}),
      ...(rec.escalation !== undefined ? { escalation: rec.escalation } : {}),
    };
  }

  private resolveRef(from: string, rec: RunRec): { found: boolean; value?: unknown } {
    const ref = parseRef(from);
    if (ref === undefined) return { found: false };
    if (ref.kind === 'input')
      return ref.name in rec.inputs && rec.inputs[ref.name] !== undefined ? { found: true, value: rec.inputs[ref.name] } : { found: false };
    if (ref.kind === 'run') return { found: true, value: ref.name === 'id' ? rec.runId : (rec.index ?? 0) };
    if (ref.kind === 'item') {
      const v = rec.item?.[ref.name];
      return v === undefined ? { found: false } : { found: true, value: v };
    }
    if (ref.kind === 'step') {
      const s = rec.steps.get(ref.step);
      return s?.state === 'succeeded' && s.outputs !== undefined && ref.output in s.outputs
        ? { found: true, value: s.outputs[ref.output] }
        : { found: false };
    }
    return { found: false };
  }

  private resolveInputs(step: Step, rec: RunRec): { values: Record<string, unknown>; missing: string[] } {
    const values: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const [name, b] of Object.entries(step.inputs ?? {})) {
      if ('const' in b) values[name] = b.const;
      else {
        const r = this.resolveRef(b.from, rec);
        if (r.found) values[name] = r.value;
        else if (b.optional !== true) missing.push(name);
      }
    }
    return { values, missing };
  }

  private resolveResult(rec: RunRec): Record<string, unknown> | undefined {
    const out: Record<string, unknown> = {};
    for (const [name, b] of Object.entries(this.wf.result ?? {})) {
      if ('const' in b) out[name] = b.const;
      else {
        const r = this.resolveRef(b.from, rec);
        if (r.found) out[name] = r.value;
        else if (b.optional !== true) return undefined;
      }
    }
    return out;
  }

  private buildRequest(
    runId: string,
    step: Extract<Step, { type: 'approve' }>,
    values: Record<string, unknown>,
    rec: RunRec,
  ): ApprovalRequest {
    const now = this.now();
    const editable = Object.fromEntries(Object.entries(step.outputs ?? {}).filter(([k]) => k !== 'decision'));
    const dependents = this.wf.steps
      .filter((s) => (s.type === 'act' || s.type === 'compensate') && closureHas(this.wf, s.id, step.id))
      .map((s) => `${(s as ActStep).connector}.${(s as ActStep).operation} (${(s as ActStep).sideEffect}) in step ${s.id}`);
    const render = (t: string): string =>
      t.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, p: string) => {
        if (p === 'workflow.id') return this.wf.id;
        if (p === 'workflow.version') return this.wf.version;
        if (p === 'step.id') return step.id;
        const r = this.resolveRef(p, rec);
        return r.found && r.value !== null ? String(r.value) : '(unknown)';
      });
    return {
      approvalId: approvalIdentity(this.wf, step.id, { runId, index: rec.index ?? 0 }),
      runId,
      workflow: this.wf.id,
      version: this.wf.version,
      step: step.id,
      roles: step.roles,
      summary: render(step.summary),
      case: values,
      evidence: Object.fromEntries((step.evidence ?? []).map((k) => [k, values[k] ?? null])),
      trace: [...rec.steps]
        .filter(([, s]) => s.rulesFired !== undefined)
        .map(([id, s]) => ({ step: id, rulesFired: s.rulesFired as string[] })),
      proposedActions: dependents,
      allowEdit: step.allowEdit === true,
      editable,
      requestedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + step.timeoutMs).toISOString(),
    };
  }

  /** Pending approval requests across runs (for a frontend to list). Auditors and anyone else read the same data; deciding needs a signed decision. */
  async listApprovals(): Promise<ApprovalRequest[]> {
    const out: ApprovalRequest[] = [];
    for (const id of await this.o.store.list()) {
      const entries = await this.o.store.read(id);
      // RT13: a store can hold runs of several workflows (a call's child is one): each is read by its own workflow
      if (entries[0]?.data['workflow'] !== undefined && entries[0].data['workflow'] !== this.wf.id) continue;
      const rec = replayRun(entries, this.wf, id);
      if (rec === undefined) continue;
      for (const s of rec.steps.values()) if (s.state === 'waiting' && s.approval !== undefined) out.push(s.approval.request);
    }
    return out;
  }

  async getApproval(approvalId: string): Promise<ApprovalRequest | undefined> {
    return (await this.listApprovals()).find((r) => r.approvalId === approvalId);
  }

  /**
   * Applies a signed reviewer decision, then continues the run. Refusals (unknown/expired/already-decided request, unknown or revoked
   * reviewer, bad signature, role not permitted, bad edits) throw ApprovalError and change nothing. The decision is journaled with its
   * signature, so `xo explain` and audits can re-verify it later.
   */
  async decideApproval(runId: string, d: SignedDecision): Promise<RunResult> {
    if (this.o.approvals === undefined) throw new Error('this runner has no approvals configuration');
    return this.driving(runId, () => this.decideLocked(runId, d));
  }

  private async decideLocked(runId: string, d: SignedDecision): Promise<RunResult> {
    const rec = replayRun(await this.o.store.read(runId), this.wf, runId);
    if (rec === undefined) throw new ApprovalError('UNKNOWN_APPROVAL', `unknown run ${runId}`);
    const pending = [...rec.steps.entries()].find(([, s]) => s.approval?.request.approvalId === d.payload.approvalId);
    if (pending === undefined) throw new ApprovalError('UNKNOWN_APPROVAL', 'no such approval request on this run');
    const [stepId, sr] = pending;
    const cancel = rec.cancel ?? (await this.requestedCancel(runId, rec));
    if (cancel !== undefined) {
      if (!this.active.has(runId)) await this.drive(runId); // act on the request now
      throw new ApprovalError('ALREADY_DECIDED', `the run was cancelled by ${cancel.by} at ${cancel.requestedAt}; nothing is pending`);
    }
    const reviewers = this.o.approvals?.reviewers;
    if (reviewers === undefined) throw new Error('this runner has no approvals configuration');
    if (sr.state !== 'waiting') throw new ApprovalError('ALREADY_DECIDED', 'this approval was already decided or is no longer pending');
    const { role, outputs } = verifyDecision((sr.approval as { request: ApprovalRequest }).request, d, reviewers, this.now());
    await this.o.store.append(runId, 'approval_decided', {
      step: stepId,
      approvalId: d.payload.approvalId,
      reviewerId: d.payload.reviewerId,
      role,
      action: d.payload.action,
      outputs,
      payload: d.payload as unknown as Record<string, unknown>,
      signature: d.signature,
    });
    const result = { ...(await this.drive(runId)), accepted: false };
    await this.refreshParent(rec.parent, rec.parentWorkflow);
    return result;
  }

  private async escalate(
    runId: string,
    stepId: string | null,
    code: string,
    reason: string,
    extra: Partial<Escalation> = {},
  ): Promise<Omit<RunResult, 'accepted'>> {
    const e: Escalation = { runId, workflow: this.wf.id, step: stepId, code, reason, ...extra };
    if (stepId !== null) await this.deadLetter(runId, stepId, code, reason, 'escalated');
    await this.o.store.append(runId, 'escalation', e as unknown as Record<string, unknown>);
    const rec0 = replayRun(await this.o.store.read(runId), this.wf, runId) as RunRec;
    for (const [id, s] of rec0.steps)
      if (
        ['pending', 'ready', 'waiting'].includes(s.state) &&
        this.wf.steps.find((x) => x.id === id)?.type !== 'compensate' &&
        // a call sent with no recorded outcome is not "cancelled": its outcome is unknown until a person records it (ADR 0024)
        !(s.callIntent !== undefined && s.callOutcome === undefined)
      )
        await this.o.store.append(runId, 'step_cancelled', { step: id });
    await this.o.store.append(runId, 'run_state', { state: 'escalated' });
    await this.o.onEscalate?.(e);
    return { runId, state: 'escalated', escalation: e };
  }

  /** Records an unsuccessful step in the dead-letter store, if one is configured. A store that cannot persist throws: the failure is never silently unrecorded. */
  private async deadLetter(
    runId: string,
    stepId: string,
    code: string,
    message: string,
    disposition: 'failed' | 'escalated',
  ): Promise<void> {
    const store = this.o.deadLetters;
    if (store === undefined) return;
    const rec = replayRun(await this.o.store.read(runId), this.wf, runId);
    const sr = rec?.steps.get(stepId);
    await store.put({
      runId,
      workflow: this.wf.id,
      version: this.wf.version,
      step: stepId,
      code,
      message,
      attempts: sr?.attempt ?? 0,
      disposition,
      at: new Date(this.now()).toISOString(),
      ...(sr?.callIntent?.requestHash !== undefined ? { requestHash: sr.callIntent.requestHash } : {}),
    });
  }

  /**
   * G-6 (ADR 0056): runs the called workflow of this component as a child run under the same options (store, connectors and the
   * component's policy, so no grant is added), with an id derived from this run and step so a replay finds the same child. The
   * child's result fills the step's declared outputs; its escalation escalates this run; its failure fails this step.
   */
  private async callStep(runId: string, step: Extract<Step, { type: 'call' }>, values: Record<string, unknown>): Promise<StepOutcome> {
    const childId = callRunId(runId, step.id);
    const child = new WorkflowRunner({ ...this.o, workflowId: step.workflow });
    let r: Omit<RunResult, 'accepted'>;
    try {
      r = await child.start({ inputs: values, runId: childId, parent: { runId, workflow: this.wf.id } });
      if (!(r as RunResult).accepted && (r.state === 'running' || r.state === 'created')) r = await child.resume(childId);
    } catch (e) {
      return { kind: 'fail', code: 'CALL_REFUSED', message: `"${step.workflow}" refused the call: ${(e as Error).message}` };
    }
    // RT13: a child that waits (for a person's approval, a date or an event) parks this step; the child's approval goes to its
    // own approvers, and when the child ends this run resumes once with its outcome
    if (r.state === 'waiting') return { kind: 'child_wait', child: childId };
    return this.callOutcome(step, childId, r);
  }

  /** What a call step's child run ending means for the step: its result fills the step's outputs; its escalation or failure is the step's. */
  private callOutcome(step: Extract<Step, { type: 'call' }>, childId: string, r: Omit<RunResult, 'accepted'>): StepOutcome {
    if (r.state === 'completed') {
      const outputs: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(step.outputs ?? {})) {
        const v = r.outputs?.[k];
        const p = typeProblem(k, spec, v);
        if (p !== undefined) return { kind: 'escalate', code: 'CALL_OUTPUT_INVALID', message: `"${step.workflow}" result: ${p}` };
        outputs[k] = v;
      }
      return { kind: 'ok', outputs };
    }
    if (r.state === 'escalated')
      return {
        kind: 'escalate',
        code: 'CALLEE_ESCALATED',
        message: `"${step.workflow}" (run ${childId}) needs a person: ${r.escalation?.code ?? 'escalated'}${r.escalation?.reason !== undefined ? ` (${r.escalation.reason})` : ''}`,
      };
    if (r.state === 'failed') return { kind: 'fail', code: 'CALLEE_FAILED', message: `"${step.workflow}" (run ${childId}) failed` };
    return { kind: 'escalate', code: 'CALLEE_NOT_FINISHED', message: `"${step.workflow}" (run ${childId}) ended ${r.state}` };
  }

  private async failStep(runId: string, step: Step, code: string, message: string): Promise<Omit<RunResult, 'accepted'>> {
    // A connector call whose outcome is unknown (sent, no answer) may have taken effect. Compensating would undo the
    // steps before it and leave this one possibly done; failing would report nothing happened. Neither is true, so the
    // run escalates to a person, whatever the step's onError says.
    if (step.type === 'act' || step.type === 'compensate') {
      const sr = replayRun(await this.o.store.read(runId), this.wf, runId)?.steps.get(step.id);
      if (sr?.callIntent !== undefined && sr.callOutcome === undefined) {
        await this.o.store.append(runId, 'step_failed', { step: step.id, code, message });
        return this.escalate(
          runId,
          step.id,
          'EFFECT_UNKNOWN',
          `${message}. The call to ${step.connector}.${step.operation} may have taken effect, so it is neither repeated nor undone automatically: a person must check the destination${sr.callIntent.key !== undefined ? ` (idempotency key ${sr.callIntent.key})` : ''} and decide`,
        );
      }
    }
    await this.o.store.append(runId, 'step_failed', { step: step.id, code, message });
    await this.deadLetter(
      runId,
      step.id,
      code,
      message,
      (step.type === 'decide' ? 'escalate' : (step.onError ?? 'fail')) === 'escalate' ? 'escalated' : 'failed',
    );
    const policy = step.type === 'decide' ? 'escalate' : (step.onError ?? 'fail');
    if (policy === 'escalate') return this.escalate(runId, step.id, code, message);
    // G-6 (ADR 0056): a step without side effects may fail on its own branch: recorded as failed, then skipped, and the run goes on
    if (policy === 'skip') {
      await this.o.store.append(runId, 'step_skipped', { step: step.id, afterFailure: code });
      return this.drive(runId);
    }
    if (policy === 'compensate') return this.compensate(runId, step, code, message);
    const rec0 = replayRun(await this.o.store.read(runId), this.wf, runId) as RunRec;
    for (const [id, s] of rec0.steps)
      if (['pending', 'ready', 'waiting'].includes(s.state) && this.wf.steps.find((x) => x.id === id)?.type !== 'compensate')
        await this.o.store.append(runId, 'step_cancelled', { step: id });
    await this.o.store.append(runId, 'run_finished', { state: 'failed', result: { error: code, message, step: step.id } });
    return { runId, state: 'failed' };
  }

  private async compensate(runId: string, failed: Step, code: string, message: string): Promise<Omit<RunResult, 'accepted'>> {
    const { store } = this.o;
    await store.append(runId, 'run_state', { state: 'compensating' });
    const rec = replayRun(await store.read(runId), this.wf, runId) as RunRec;
    const plan = compensationPlan(this.wf, rec.order);
    for (const cid of plan.compensate) {
      const c = this.wf.steps.find((s) => s.id === cid) as CompensateStep;
      const r = await this.callConnector(runId, c, rec, true);
      await store.append(runId, 'compensation_step', { step: cid, ok: r.ok, ...(r.ok ? {} : { message: r.message }) });
      if (!r.ok)
        return this.escalate(
          runId,
          cid,
          'COMPENSATION_FAILED',
          `compensation ${cid} failed after "${failed.id}" failed (${code}): ${r.message}`,
          { uncompensated: plan.uncompensatable },
        );
    }
    if (plan.uncompensatable.length > 0)
      return this.escalate(
        runId,
        failed.id,
        'UNCOMPENSATABLE',
        `step "${failed.id}" failed (${code}: ${message}) and these completed steps cannot be undone: ${plan.uncompensatable.join(', ')}`,
        { uncompensated: plan.uncompensatable },
      );
    await store.append(runId, 'run_finished', { state: 'compensated', result: { error: code, message, step: failed.id } });
    return { runId, state: 'compensated' };
  }

  private async runStep(runId: string, step: Step, rec: RunRec): Promise<Omit<RunResult, 'accepted'> | undefined> {
    const { store } = this.o;
    const sr = rec.steps.get(step.id) as StepRec;
    const { values } = this.resolveInputs(step, rec);

    if (hasSideEffects(step) && this.wf.authority !== undefined) {
      for (const c of this.wf.authority.ceilings) {
        const v = 'const' in c.value ? c.value.const : this.resolveRef(c.value.from, rec).value;
        if (typeof v !== 'number' || !Number.isFinite(v))
          return this.escalate(runId, step.id, 'CEILING_UNKNOWN', 'authority ceiling value is unavailable; refusing to act');
        if (v > c.max) return this.escalate(runId, step.id, 'CEILING_EXCEEDED', `value ${v} exceeds the authority ceiling ${c.max}`);
      }
    }

    if (hasSideEffects(step) && !rec.shadow && !rec.dryRun && this.o.caps !== undefined) {
      try {
        if (!(await this.o.caps.consume('effects')))
          return this.escalate(runId, step.id, 'DAILY_CAP', 'the daily limit on side-effecting calls is reached');
      } catch (e) {
        return this.escalate(runId, step.id, 'CAPS_UNAVAILABLE', (e as Error).message);
      }
    }
    const maxAttempts = step.retry?.maxAttempts ?? 1;
    let lastCode = 'FAILED';
    let lastMessage = 'step failed';
    for (let attempt = sr.attempt + 1; attempt <= Math.max(maxAttempts, sr.attempt + 1); attempt++) {
      await store.append(runId, 'step_started', { step: step.id, attempt });
      const r = await this.execute(runId, step, values, rec, sr);
      if (r.kind === 'ok') {
        await store.append(runId, 'step_succeeded', {
          step: step.id,
          outputs: r.outputs,
          modelCalls: r.modelCalls ?? 0,
          ...(r.rulesFired !== undefined ? { rulesFired: r.rulesFired } : {}),
          ...(r.model !== undefined ? { model: { provider: r.model.provider, model: r.model.model } } : {}),
        });
        return undefined;
      }
      if (r.kind === 'approval') {
        await store.append(runId, 'approval_requested', { step: step.id, request: r.request as unknown as Record<string, unknown> });
        if (this.o.approvals?.sink !== undefined) {
          // Delivery is a notification, not a decision: a failure is journaled and the approval stays pending (listable, decidable), never lost or auto-resolved.
          try {
            await this.o.approvals.sink(r.request);
            await store.append(runId, 'approval_delivery', { approvalId: r.request.approvalId, ok: true });
          } catch (e) {
            await store.append(runId, 'approval_delivery', {
              approvalId: r.request.approvalId,
              ok: false,
              error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
            });
          }
        }
        return undefined;
      }
      if (r.kind === 'wait') {
        await store.append(runId, 'wait_started', { step: step.id, until: r.until });
        return undefined;
      }
      if (r.kind === 'event_wait') {
        await store.append(runId, 'event_wait_started', { step: step.id, name: r.name, correlation: r.correlation, deadline: r.deadline });
        return undefined;
      }
      if (r.kind === 'child_wait') {
        await store.append(runId, 'child_wait_started', { step: step.id, child: r.child });
        return undefined;
      }
      if (r.kind === 'escalate') {
        await store.append(runId, 'step_failed', { step: step.id, code: r.code, message: r.message });
        return this.escalate(runId, step.id, r.code, r.message, r.extra);
      }
      if (r.kind === 'cancelled') return this.applyCancel(runId, r.request);
      lastCode = r.code;
      lastMessage = r.message;
      await store.append(runId, 'attempt_failed', { step: step.id, attempt, code: r.code, message: r.message });
      if (!TRANSIENT.has(r.code) || attempt >= maxAttempts) break;
      await this.sleep(backoffDelayMs(step, attempt, this.random));
    }
    return this.failStep(runId, step, lastCode, lastMessage);
  }

  private async execute(runId: string, step: Step, values: Record<string, unknown>, rec: RunRec, sr: StepRec): Promise<StepOutcome> {
    switch (step.type) {
      case 'call':
        return this.callStep(runId, step, values);
      case 'decide': {
        const r = evaluateDecide(step, values, this.o.trees !== undefined ? { trees: this.o.trees } : {});
        return r.ok
          ? { kind: 'ok', outputs: { ...r.outputs }, rulesFired: [...r.rulesFired] }
          : { kind: 'escalate', code: `DECIDE_${r.code.toUpperCase()}`, message: r.detail };
      }
      case 'branch': {
        for (const c of step.cases) {
          try {
            if (Boolean(evaluateExpression(c.when, values as Scope))) return { kind: 'ok', outputs: { route: c.route } };
          } catch (e) {
            return { kind: 'fail', code: 'BRANCH_ERROR', message: (e as Error).message };
          }
        }
        return { kind: 'ok', outputs: { route: step.default } };
      }
      case 'extract':
        if (rec.preview)
          return {
            kind: 'escalate',
            code: 'PREVIEW_NOT_EXACT',
            message: `step "${step.id}" needs a model, so what follows cannot be previewed exactly`,
          };
        return this.extract(step, values);
      case 'model':
        if (rec.preview)
          return {
            kind: 'escalate',
            code: 'PREVIEW_NOT_EXACT',
            message: `step "${step.id}" needs a model, so what follows cannot be previewed exactly`,
          };
        return this.modelStep(runId, step, values);
      case 'wait': {
        if (step.for.kind === 'approval') {
          // the validator requires this step to (transitively) need the approve step, so reaching here means that step finished; verify rather than assume
          return rec.steps.get(step.for.step)?.state === 'succeeded'
            ? { kind: 'ok', outputs: {} }
            : { kind: 'escalate', code: 'WAIT_APPROVAL_NOT_GRANTED', message: `approval step "${step.for.step}" did not complete` };
        }
        if (step.for.kind === 'event') {
          if (rec.preview)
            return {
              kind: 'escalate',
              code: 'PREVIEW_NOT_EXACT',
              message: `step "${step.id}" waits for an outside event, so what follows cannot be previewed exactly`,
            };
          if (this.o.events === undefined)
            return { kind: 'escalate', code: 'UNSUPPORTED_WAIT', message: 'this runner has no event inbox, so it cannot wait for events' };
          const raw = rec.inputs[step.for.correlationKey];
          if (typeof raw !== 'string' && typeof raw !== 'number')
            return {
              kind: 'escalate',
              code: 'EVENT_CORRELATION_MISSING',
              message: `input "${step.for.correlationKey}" is not a usable correlation value`,
            };
          const correlation = String(raw);
          if (correlation.length < 1 || correlation.length > 256)
            return {
              kind: 'escalate',
              code: 'EVENT_CORRELATION_MISSING',
              message: `input "${step.for.correlationKey}" is not a usable correlation value`,
            };
          return { kind: 'event_wait', name: step.for.name, correlation, deadline: this.now() + step.timeoutMs };
        }
        if (rec.preview) {
          await this.o.store.append(runId, 'preview_wait', { step: step.id, delayMs: step.for.delayMs });
          return { kind: 'ok', outputs: {} };
        }
        if (sr.waitUntil !== undefined) return { kind: 'ok', outputs: {} };
        const longest = this.now() + step.for.delayMs;
        if (step.for.untilInput === undefined) return { kind: 'wait', until: longest };
        // G2e: until a moment a step worked out (a number of working days, a date); journaled, so a restart keeps it
        const raw = values[step.for.untilInput];
        const at = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
        if (!Number.isFinite(at))
          return { kind: 'escalate', code: 'WAIT_UNTIL_INVALID', message: `input "${step.for.untilInput}" is not a moment to wait until` };
        if (at <= this.now()) return { kind: 'ok', outputs: {} };
        return { kind: 'wait', until: Math.min(at, longest) };
      }
      case 'escalate': {
        const render = (t: string): string =>
          t.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, p: string) => {
            if (p === 'workflow.id') return this.wf.id;
            if (p === 'workflow.version') return this.wf.version;
            if (p === 'step.id') return step.id;
            const r = this.resolveRef(p, rec);
            return r.found && r.value !== null ? String(r.value) : '(unknown)';
          });
        return {
          kind: 'escalate',
          code: 'ESCALATE_STEP',
          message: render(step.reason),
          extra: { target: render(step.target), ...(step.lane !== undefined ? { lane: step.lane } : {}) },
        };
      }
      case 'approve': {
        const request = this.buildRequest(runId, step, values, rec);
        if (rec.preview) {
          // Previewed as approved with no edits: the outputs an approve decision gives (decision plus each editable field as null).
          await this.o.store.append(runId, 'preview_approval', { step: step.id });
          return {
            kind: 'ok',
            outputs: { ...Object.fromEntries(Object.keys(request.editable).map((k) => [k, null])), decision: 'approved' },
          };
        }
        const pre = await this.o.approvals?.presigned?.(request);
        if (pre !== undefined) {
          let verified: { role: ReviewerRole; outputs: Record<string, Scalar> } | undefined;
          try {
            verified = verifyDecision(request, pre.decision, new StaticReviewerRegistry([pre.reviewer]), this.now());
          } catch {
            verified = undefined; // not a valid decision for this step: a person decides it as usual
          }
          if (verified !== undefined && pre.decision.payload.action !== 'reject') {
            await this.o.store.append(runId, 'approval_presigned', {
              step: step.id,
              approvalId: request.approvalId,
              reviewerId: pre.decision.payload.reviewerId,
              role: verified.role,
              action: pre.decision.payload.action,
              payload: pre.decision.payload as unknown as Record<string, unknown>,
              signature: pre.decision.signature,
            });
            return { kind: 'ok', outputs: verified.outputs };
          }
        }
        return { kind: 'approval', request };
      }
      case 'act':
      case 'compensate': {
        const r = await this.callConnector(runId, step, rec, false, sr);
        if (!r.ok && r.code === 'CANCELLED' && r.cancel !== undefined) return { kind: 'cancelled', request: r.cancel };
        // an unknown outcome on a destination that cannot dedupe is for a person: never retried, never failed quietly
        if (!r.ok && r.code === 'AMBIGUOUS_EFFECT') return { kind: 'escalate', code: r.code, message: r.message };
        if (!r.ok) return { kind: 'fail', code: r.code, message: r.message };
        const data = r.data;
        const outs: Record<string, unknown> = {};
        const declared = Object.keys(step.outputs ?? {});
        if (declared.length > 0) {
          if (typeof data !== 'object' || data === null || Array.isArray(data))
            return { kind: 'fail', code: 'BAD_RESULT', message: 'connector result is not an object' };
          for (const k of declared) {
            if (!(k in data)) return { kind: 'fail', code: 'BAD_RESULT', message: `connector result lacks declared output "${k}"` };
            outs[k] = (data as Record<string, unknown>)[k];
          }
        }
        return { kind: 'ok', outputs: outs };
      }
    }
  }

  /** ADR 0055: a governed model step. The host decides how the model is reached; this re-checks what comes back. */
  private async modelStep(runId: string, step: Extract<Step, { type: 'model' }>, values: Record<string, unknown>): Promise<StepOutcome> {
    const host = this.o.modelSteps;
    if (host === undefined) return { kind: 'escalate', code: 'MODEL_STEP_UNAVAILABLE', message: 'no model step host is configured' };
    const fields = step.outputs ?? {};
    const budget = step.maxModelCalls ?? 1;
    if (this.o.caps !== undefined) {
      try {
        if (!(await this.o.caps.consume('modelCalls')))
          return { kind: 'escalate', code: 'DAILY_CAP', message: 'the daily limit on model calls is reached' };
      } catch (e) {
        return { kind: 'escalate', code: 'CAPS_UNAVAILABLE', message: (e as Error).message };
      }
    }
    try {
      const r = await withTimeout(
        host.run({
          runId,
          workflowId: this.wf.id,
          step: step.id,
          task: step.task,
          instruction: step.instruction,
          inputs: values,
          outputs: fields,
          restore: step.restore ?? [],
          maxModelCalls: budget,
        }),
        step.timeoutMs,
        `the model step exceeded its timeout (${step.timeoutMs} ms)`,
      );
      if (r.modelCalls > budget)
        return { kind: 'escalate', code: 'MODEL_CALL_BUDGET', message: 'the host exceeded the step model-call budget' };
      const problems = Object.entries(fields)
        .map(([k, spec]) => (k in r.values ? typeProblem(k, spec, r.values[k]) : spec.nullable === true ? undefined : `${k} missing`))
        .filter((p) => p !== undefined);
      if (problems.length > 0) return { kind: 'escalate', code: 'MODEL_OUTPUT_INVALID', message: problems.join('; ').slice(0, 500) };
      return {
        kind: 'ok',
        outputs: Object.fromEntries(Object.keys(fields).map((k) => [k, (r.values[k] ?? null) as Scalar])),
        modelCalls: r.modelCalls,
        ...(validModel(r.model) ? { model: { provider: r.model.provider.slice(0, 80), model: r.model.model.slice(0, 120) } } : {}),
      };
    } catch (e) {
      // an answer that cannot be trusted is a case for a person, not a retry and not a guess
      if (isExtractionRefusal(e)) return { kind: 'escalate', code: e.code, message: e.message };
      return { kind: 'fail', code: 'FAILED', message: (e as Error).message };
    }
  }

  private async extract(step: Extract<Step, { type: 'extract' }>, values: Record<string, unknown>): Promise<StepOutcome> {
    const fields = step.outputs ?? {};
    const structured = values['structured'];
    if (step.structuredFirst === true && typeof structured === 'object' && structured !== null && !Array.isArray(structured)) {
      const s = structured as Record<string, unknown>;
      const problems = Object.entries(fields)
        .map(([k, spec]) => (k in s ? typeProblem(k, { ...spec, required: true }, s[k]) : `${k} missing`))
        .filter((p) => p !== undefined);
      if (problems.length === 0)
        return { kind: 'ok', outputs: Object.fromEntries(Object.keys(fields).map((k) => [k, s[k]])), modelCalls: 0 };
    }
    const text = values['text'];
    if (this.o.extractor === undefined || typeof text !== 'string')
      return {
        kind: 'escalate',
        code: 'EXTRACTION_UNAVAILABLE',
        message: 'structured input was incomplete and no text/extractor is available to read the facts',
      };
    const memo = this.o.memoDir !== undefined ? new ExtractionMemo(this.o.memoDir) : undefined;
    const memoKey = ExtractionMemo.key(step.instruction, fields, text);
    const hit = await memo?.get(memoKey);
    if (hit !== undefined && Object.entries(fields).every(([k, spec]) => k in hit && typeProblem(k, spec, hit[k]) === undefined))
      return { kind: 'ok', outputs: Object.fromEntries(Object.keys(fields).map((k) => [k, hit[k] ?? null])), modelCalls: 0 };
    if (this.o.caps !== undefined) {
      try {
        if (!(await this.o.caps.consume('modelCalls')))
          return { kind: 'escalate', code: 'DAILY_CAP', message: 'the daily limit on model calls is reached' };
      } catch (e) {
        return { kind: 'escalate', code: 'CAPS_UNAVAILABLE', message: (e as Error).message };
      }
    }
    try {
      const r = await withTimeout(
        this.o.extractor.extract({
          instruction: step.instruction,
          text,
          fields,
          grounding: step.grounding ?? 'none',
          maxModelCalls: step.maxModelCalls ?? 1,
        }),
        step.timeoutMs,
        `extraction exceeded the step timeout (${step.timeoutMs} ms)`,
      );
      if (r.modelCalls > (step.maxModelCalls ?? 1))
        return { kind: 'escalate', code: 'MODEL_CALL_BUDGET', message: 'extractor exceeded the step model-call budget' };
      const problems = Object.entries(fields)
        .map(([k, spec]) => (k in r.facts ? typeProblem(k, spec, r.facts[k]) : spec.nullable === true ? undefined : `${k} missing`))
        .filter((p) => p !== undefined);
      if (problems.length > 0) return { kind: 'escalate', code: 'EXTRACTION_INVALID', message: problems.join('; ') };
      const facts = Object.fromEntries(Object.keys(fields).map((k) => [k, r.facts[k] ?? null]));
      await memo?.set(memoKey, facts as Record<string, Scalar>);
      return { kind: 'ok', outputs: facts, modelCalls: r.modelCalls };
    } catch (e) {
      // an answer that cannot be verified is a case for a person, not a retry and not a guess
      if (isExtractionRefusal(e)) return { kind: 'escalate', code: e.code, message: e.message };
      return { kind: 'fail', code: 'FAILED', message: (e as Error).message };
    }
  }

  /**
   * Called before a write is (re-)sent. If the journal shows an earlier attempt of THIS step whose outcome was never recorded (a crash, or a timeout),
   * that attempt may have taken effect. What happens next depends on what the destination can guarantee (see `IdempotencySupport`):
   *   none            -> escalate AMBIGUOUS_EFFECT; the write is never repeated automatically;
   *   supports_key    -> send again with the SAME key; the destination deduplicates;
   *   supports_lookup -> ask the destination first: found -> adopt its answer and do not write; confirmed absent -> write; lookup failed -> escalate.
   * Every decision is journalled so `reconcile` and `explain` can show what happened and why.
   */
  private async settlePriorAttempt(
    runId: string,
    step: ActStep | CompensateStep,
    values: Record<string, unknown>,
    key: string | undefined,
    requestHash: string,
  ): Promise<{ kind: 'clear' } | { kind: 'adopted'; data: Json } | { kind: 'ambiguous'; message: string }> {
    const { store } = this.o;
    const fresh = replayRun(await store.read(runId), this.wf, runId)?.steps.get(step.id);
    const intent = fresh?.callIntent;
    if (intent === undefined || fresh?.callOutcome !== undefined) return { kind: 'clear' };
    const cap = this.o.connectors.idempotencyOf(step.connector, step.operation);
    const where = `${step.connector}.${step.operation}`;
    const note = (type: string, data: Record<string, unknown>) =>
      store.append(runId, type, {
        step: step.id,
        connector: step.connector,
        operation: step.operation,
        mode: cap.mode,
        intentAt: intent.ts,
        ...(key !== undefined ? { key } : {}),
        requestHash,
        ...data,
      });
    const ambiguous = async (why: string): Promise<{ kind: 'ambiguous'; message: string }> => {
      const message = `an earlier attempt of ${where} (journalled ${intent.ts}) has no recorded outcome and may have taken effect; ${why}. A person must check the destination${key !== undefined ? ` (idempotency key ${key})` : ''} and decide`;
      await note('effect_ambiguous', { reason: why });
      return { kind: 'ambiguous', message };
    };
    if (cap.mode === 'none')
      return ambiguous('this destination has no duplicate protection (idempotency: none), so the write is not repeated automatically');
    if (cap.mode === 'supports_key') {
      if (key === undefined) return ambiguous('the destination dedupes on a key, but this step defines none');
      await note('effect_retry_same_key', {});
      return { kind: 'clear' };
    }
    const lookup = cap.lookup;
    if (lookup === undefined) return ambiguous('the lookup attestation is missing');
    const args: Record<string, Json> = {};
    for (const [k, v] of Object.entries(lookup.args)) {
      if (typeof v !== 'string') {
        args[k] = v;
        continue;
      }
      let missing: string | undefined;
      args[k] = v.replace(/\{(key|arg\.[A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name: string) => {
        const val = name === 'key' ? key : values[name.slice(4)];
        if (val === undefined || val === null || typeof val === 'object') {
          missing = name;
          return '';
        }
        return encodeURIComponent(String(val));
      });
      if (missing !== undefined) return ambiguous(`the lookup needs {${missing}}, which is not available`);
    }
    let found: boolean;
    let data: Json;
    try {
      const res = await this.o.connectors.call({
        connector: step.connector,
        operation: lookup.operation,
        args,
        runId,
        stepId: step.id,
        timeoutMs: step.timeoutMs,
      });
      data = res.data;
      let cur: unknown = data;
      for (const seg of lookup.foundWhen.field.split('.'))
        cur = typeof cur === 'object' && cur !== null ? (cur as Record<string, unknown>)[seg] : undefined;
      found = JSON.stringify(cur) === JSON.stringify(lookup.foundWhen.equals);
    } catch (e) {
      return ambiguous(
        `checking the destination failed (${e instanceof ConnectorError ? e.code : 'ERROR'}), so it is still unknown whether the effect exists`,
      );
    }
    await note('effect_lookup', { found });
    if (!found) return { kind: 'clear' };
    await store.append(runId, 'call_outcome', { step: step.id, ok: true, data, adopted: true, via: 'lookup', requestHash });
    return { kind: 'adopted', data };
  }

  /**
   * Journal discipline for an external call: `call_intent` is durable BEFORE the call, `call_outcome` AFTER and BEFORE the next step.
   * After a crash: outcome present => reuse it, never call again; intent without outcome => call again with the SAME key (the
   * external system dedupes if it supports idempotency; if it does not, a duplicate is possible and is documented, not hidden).
   */
  /**
   * RX-1c: a call the destination refused with "slow down" (nothing was done) is made again after the pause it asked for, through the
   * rate limiter (so other calls to it queue behind the pause too), for as long as the step's deadline allows and at most 5 times.
   * Past the deadline the step fails RATE_LIMITED, provably not sent; nothing hammers the destination.
   */
  private async callConnector(
    runId: string,
    step: ActStep | CompensateStep,
    rec: RunRec,
    isCompensation: boolean,
    sr?: StepRec,
  ): Promise<{ ok: true; data: Json } | { ok: false; code: string; message: string; cancel?: CancelRequest }> {
    const deadline = this.now() + step.timeoutMs;
    for (let tries = 1; ; tries++) {
      const r = await this.callConnectorOnce(runId, step, rec, isCompensation, sr);
      if (r.ok || r.code !== 'RATE_LIMITED' || r.retryAfterMs === undefined) return r;
      const pause = Math.max(r.retryAfterMs, 1);
      // Every later call to this destination honours the pause, whether or not this one is tried again.
      this.o.rateLimits?.backoff(step.connector, pause);
      if (tries >= 5 || this.now() + pause >= deadline)
        return { ok: false, code: 'RATE_LIMITED', message: `${r.message}; the next attempt would pass the step deadline` };
      if (this.o.rateLimits === undefined) await this.sleep(pause);
    }
  }

  private async callConnectorOnce(
    runId: string,
    step: ActStep | CompensateStep,
    rec: RunRec,
    isCompensation: boolean,
    sr?: StepRec,
  ): Promise<{ ok: true; data: Json } | { ok: false; code: string; message: string; cancel?: CancelRequest; retryAfterMs?: number }> {
    const { store } = this.o;
    if (sr?.callOutcome !== undefined)
      return sr.callOutcome.ok
        ? { ok: true, data: sr.callOutcome.data ?? null }
        : { ok: false, code: sr.callOutcome.code ?? 'FAILED', message: 'recorded failure' };
    // ADR 0024: no dispatch starts after a cancel is recorded (an undo the workflow declares for cancellation is the one exception).
    if (!isCompensation) {
      const cancel = await this.requestedCancel(runId, rec);
      if (cancel !== undefined) return { ok: false, code: 'CANCELLED', message: 'the run was cancelled before this call', cancel };
    }
    const { values } = this.resolveInputs(step, rec);
    let key: string | undefined;
    if (step.idempotencyKey !== undefined) {
      const rendered = renderIdempotencyKey(step.idempotencyKey, this.wf, step.id, (r) => {
        if (r === 'run.id') return runId;
        const f = this.resolveRef(r, rec);
        return f.found ? (f.value as Scalar) : undefined;
      });
      if (rendered === undefined)
        return { ok: false, code: 'KEY_UNRESOLVED', message: 'idempotency key could not be rendered; refusing to call' };
      key = externalIdempotencyKey(this.wf, step.id, rendered);
    }
    if (
      rec.shadow &&
      !(rec.preview && this.o.previewRuns?.({ connector: step.connector, operation: step.operation, sideEffect: step.sideEffect }) === true)
    ) {
      const declared = Object.fromEntries(Object.keys(step.outputs ?? {}).map((k) => [k, null]));
      await store.append(runId, 'shadow_action', {
        step: step.id,
        connector: step.connector,
        operation: step.operation,
        sideEffect: step.sideEffect,
        args: values as Record<string, unknown>,
      });
      await store.append(runId, 'call_outcome', { step: step.id, ok: true, data: declared, dryRun: true });
      return { ok: true, data: declared };
    }
    if (!this.breakers.allow(step.connector))
      return { ok: false, code: 'CIRCUIT_OPEN', message: `circuit open for connector "${step.connector}"` };
    const requestHash = sha256Hex(canonicalJson({ c: step.connector, o: step.operation, a: values }));
    if (hasSideEffects(step) && !rec.dryRun) {
      const settled = await this.settlePriorAttempt(runId, step, values, key, requestHash);
      if (settled.kind === 'adopted') return { ok: true, data: settled.data };
      if (settled.kind === 'ambiguous') return { ok: false, code: 'AMBIGUOUS_EFFECT', message: settled.message };
    }
    const limiter = this.o.rateLimits;
    if (limiter !== undefined && limiter.has(step.connector)) {
      const slot = limiter.reserve(step.connector);
      if (slot.waitMs > step.timeoutMs) {
        slot.cancel();
        return {
          ok: false,
          code: 'RATE_LIMITED',
          message: `connector "${step.connector}" is rate limited; the next slot is ${slot.waitMs} ms away, beyond the step timeout`,
        };
      }
      if (slot.waitMs > 0) await this.sleep(slot.waitMs); // nothing has been sent yet: waiting here cannot create a duplicate
    }
    const startedAt = this.now();
    await store.append(runId, 'call_intent', {
      step: step.id,
      connector: step.connector,
      operation: step.operation,
      requestHash,
      ...(key !== undefined ? { key } : {}),
    });
    let sem = this.sems.get(step.connector);
    if (sem === undefined) this.sems.set(step.connector, (sem = new Semaphore(this.o.connectorConcurrency ?? 4)));
    const release = await sem.acquire();
    // The last moment before sending: a cancel recorded while this call waited for its slot stops it, and the journal says it
    // was provably not sent (so it is not an unknown outcome).
    if (!isCompensation) {
      const cancel = await this.requestedCancel(runId, rec);
      if (cancel !== undefined) {
        release();
        await store.append(runId, 'call_not_sent', { step: step.id, code: 'CANCELLED' });
        return { ok: false, code: 'CANCELLED', message: 'the run was cancelled before this call was sent', cancel };
      }
    }
    let callResult: { data: Json; dryRun: boolean } | undefined;
    try {
      const res = await this.o.connectors.call({
        connector: step.connector,
        operation: step.operation,
        args: values as Record<string, Json>,
        runId,
        stepId: step.id,
        timeoutMs: step.timeoutMs,
        ...(key !== undefined ? { idempotencyKey: key } : {}),
        ...(rec.dryRun ? { dryRun: true } : {}),
      });
      this.breakers.success(step.connector);
      callResult = res;
    } catch (e) {
      const ce = e instanceof ConnectorError ? e : new ConnectorError('FAILED', (e as Error).message);
      // A "slow down" is the destination working as intended, not a fault: it does not count toward opening the circuit.
      if (TRANSIENT.has(ce.code) && ce.code !== 'RATE_LIMITED') this.breakers.failure(step.connector);
      // Permanent refusals are final and recorded. A transient failure is NOT an outcome: the destination may have acted, so the intent stays pending and
      // the next attempt must settle it (see settlePriorAttempt) before sending again. Unless the failure proves nothing was sent.
      if (!TRANSIENT.has(ce.code)) await store.append(runId, 'call_outcome', { step: step.id, ok: false, code: ce.code });
      else if (ce.effect === 'none') await store.append(runId, 'call_not_sent', { step: step.id, code: ce.code });
      return {
        ok: false,
        code: ce.code,
        message: ce.message,
        // Only a refusal that provably did nothing is retried after a pause.
        ...(ce.code === 'RATE_LIMITED' && ce.effect === 'none' ? { retryAfterMs: ce.retryAfterMs ?? 1_000 } : {}),
      };
    } finally {
      release();
    }
    // Journal failures must propagate (they are a crash, not a step failure), so this sits outside the try above.
    await store.append(runId, 'call_outcome', {
      step: step.id,
      ok: true,
      data: callResult.data,
      dryRun: callResult.dryRun,
      requestHash,
      responseHash: sha256Hex(canonicalJson(callResult.data)),
      durationMs: this.now() - startedAt,
    });
    return { ok: true, data: callResult.data };
  }
}

type StepOutcome =
  | {
      kind: 'ok';
      outputs: Record<string, unknown>;
      modelCalls?: number;
      rulesFired?: string[];
      model?: { readonly provider: string; readonly model: string };
    }
  | { kind: 'wait'; until: number }
  | { kind: 'event_wait'; name: string; correlation: string; deadline: number }
  | { kind: 'approval'; request: ApprovalRequest }
  /** RT13: the called child run waits (for a person, a date or an event); this step waits on it. */
  | { kind: 'child_wait'; child: string }
  | { kind: 'fail'; code: string; message: string }
  | { kind: 'cancelled'; request: CancelRequest }
  | { kind: 'escalate'; code: string; message: string; extra?: Partial<Escalation> };

/** A host's report of the model that answered, when it is one (anything else is not journaled). */
function validModel(m: unknown): m is { provider: string; model: string } {
  const o = m as { provider?: unknown; model?: unknown } | undefined;
  return typeof o?.provider === 'string' && o.provider !== '' && typeof o.model === 'string' && o.model !== '';
}

export { replayRun as _replayRun };

function closureHas(wf: WorkflowDef, stepId: string, target: string, seen = new Set<string>()): boolean {
  const s = wf.steps.find((x) => x.id === stepId);
  if (s === undefined || seen.has(stepId)) return false;
  seen.add(stepId);
  return (s.needs ?? []).some((n) => n === target || closureHas(wf, n, target, seen));
}
