/**
 * ADR 0082 — one engine. Every workflow XO runs goes through the canonical runtime (ADR 0011: Workflow IR and
 * `@xo/workflow-runtime`), whether its definition was compiled from procedure documents (generated workflows) or constructed by
 * XO from the workspace's own documents and knowledge (blueprint extensions, ledgers, approvals, procedures).
 *
 * This is the host for the second origin. It gives a constructed definition the same things a generated one has: a journal of
 * every step (resumable, idempotent effects), signed approval decisions verified by the engine, emergency stops that hold a run
 * before its next step or call, and one internal connector, `xo`, whose operations are what XO does itself:
 *
 *   run_extension   (write)         bring a blueprint extension up to date with its new documents (ADR 0079)
 *   draft_chasers   (write)         draft a chaser for each overdue case that has an address (ADR 0071)
 *   send_chasers    (irreversible)  send exactly the drafts a person approved, through the governed sending path (ADR 0076)
 *   record_decision (write)         record an approval's outcome in the workflow's decision register
 *
 * The operations are injected by the caller, so this module knows nothing of the routes that implement them.
 */
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { ConnectorError, ConnectorHost, MapVault, type Connector, type Json } from '@xo/connectors';
import { validateWorkflowComponent, type WorkflowComponent } from '@xo/workflow-ir';
import {
  LeaseAuthority,
  LeaseError,
  LeasedRunStore,
  RunStore,
  StaticReviewerRegistry,
  WorkflowRunner,
  signDecision,
  type ApprovalRequest,
  type RunResult as EngineResult,
} from '@xo/workflow-runtime';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { EmergencyStops } from '../workflow-controls/emergency-stops.js';
import { emitEvent } from '../events/outbound.js';
import { withWorkspaceProtection } from '../protection/data-protection.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const XO_CONNECTOR = 'xo';
export type XoOperation =
  | 'run_extension'
  | 'draft_chasers'
  | 'send_chasers'
  | 'plan_wait'
  | 'record_decision'
  | 'gather_records'
  | 'draft_messages'
  | 'send_messages'
  | 'send_alert'
  | 'file_documents'
  | 'write_report'
  | 'prepare_effects'
  | 'invoke_capability'
  | 'decide'
  | 'judge'
  | 'settle_judgment'
  | 'follow_up_when'
  | 'draft_reminders'
  | 'send_reminders';
export const XO_OPERATIONS: Readonly<Record<XoOperation, 'read' | 'write' | 'irreversible'>> = {
  run_extension: 'write',
  draft_chasers: 'write',
  send_chasers: 'irreversible',
  record_decision: 'write',
  // ADR 0089: the steps of a plan XO built from a goal
  gather_records: 'read',
  draft_messages: 'write',
  send_messages: 'irreversible',
  send_alert: 'irreversible',
  file_documents: 'write',
  write_report: 'write',
  // ADR 0092: capability steps. Preparing writes only the run's own record; what XO itself sends (mail, a destination) for a
  // capability is irreversible
  prepare_effects: 'read',
  invoke_capability: 'irreversible',
  // ADR 0093: an installed XO's decision over each row; it changes nothing but the run's own columns
  decide: 'read',
  // ADR 0094: an installed XO's model-run capability over each row, with its knowledge, on the workspace's model
  judge: 'read',
  // X9: a judgment a person confirms: their confirmed answers become the run's columns (its own record; nothing leaves). A read,
  // as preparing is: it writes only the run's own record, so an authority ceiling (worked out later, by preparing) is not asked
  // before it; it still asks the guard first, since it acts on a person's confirmation (ACTS_ON_A_DECISION)
  settle_judgment: 'read',
  // G2e: when a plan's wait before sending ends (read: it works out a moment, changes nothing)
  plan_wait: 'read',
  // RT11: when the wait for replies ends; the reminders to those who did not reply (drafted, then sent once approved)
  follow_up_when: 'read',
  draft_reminders: 'write',
  send_reminders: 'irreversible',
};

export type XoImplementation = Partial<
  Record<
    XoOperation,
    (
      args: Readonly<Record<string, unknown>>,
      ctx: { readonly runId: string; readonly stepId: string; readonly idempotencyKey?: string },
    ) => Promise<Json>
  >
>;

/** A failure of an operation, kept so the caller can answer with the original error (a 412 stays a 412). */
export class OperationFailure extends ConnectorError {
  constructor(readonly original: unknown) {
    super('FAILED', original instanceof Error ? original.message : String(original), 'none');
  }
}

function xoConnector(impl: XoImplementation): Connector {
  const operations: Record<string, Connector['operations'][string]> = {};
  for (const [name, sideEffect] of Object.entries(XO_OPERATIONS) as [XoOperation, 'read' | 'write' | 'irreversible'][]) {
    const f = impl[name];
    if (f === undefined) continue;
    operations[name] = {
      sideEffect,
      // every operation dedupes by its key: run_extension by the documents it has processed, the others by draft or decision id
      idempotency: 'supports_key',
      execute: async (args, ctx) => {
        try {
          return await f(args as Record<string, unknown>, {
            runId: ctx.runId,
            stepId: ctx.stepId,
            ...(ctx.idempotencyKey !== undefined ? { idempotencyKey: ctx.idempotencyKey } : {}),
          });
        } catch (e) {
          throw new OperationFailure(e);
        }
      },
    };
  }
  return { kind: 'http', operations };
}

/** Checks a constructed component against the Workflow IR rules; throws with the problems when it breaks one. */
export function checkComponent(c: WorkflowComponent): WorkflowComponent {
  const errors = validateWorkflowComponent(c).issues.filter((i) => i.severity === 'error');
  if (errors.length > 0)
    throw new Error(
      `a constructed workflow breaks the Workflow IR rules: ${errors.map((e) => `${e.code}: ${e.message}${'path' in e ? ` at ${String((e as { path?: unknown }).path)}` : ''}`).join('; ')}`,
    );
  return c;
}

export interface EngineContext {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Where a constructed definition's runs are journaled: `<data>/<workspace>/engine/<scope>/runs`. */
export const engineDir = (ctx: EngineContext, scope: string): string =>
  join(ctx.dataConfig.dataRootDir, ctx.workspace.workspaceId, 'engine', scope);

const locks = new Map<string, Promise<unknown>>();
/** One driver at a time per journal in this process (the generated-run host adds cross-process leases; see ADR 0082). */
export async function serially<T>(key: string, f: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(f, f);
  locks.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}

/** This process, as the owner of the leases its runners take (ADR 0097). */
export const ENGINE_OWNER = `api-${hostname()
  .replace(/[^A-Za-z0-9_.-]/g, '_')
  .slice(0, 40)}-${process.pid}-${randomBytes(3).toString('hex')}`;
/** How long a lease lasts without a heartbeat (the runner renews it every third of this while it drives the run). */
export const LEASE_TTL_MS = 60_000;

/** The lease authority of one constructed definition's journal: a run is driven by one runner at a time, across processes. */
export const leaseAuthority = (dir: string, store: RunStore): LeaseAuthority =>
  new LeaseAuthority(join(dir, 'leases'), store, Date.now, { crossProcess: {} });

/**
 * The runner for a constructed definition: its journal, the `xo` connector, signed approvals and emergency stops.
 *
 * ADR 0097: every write to a run holds that run's lease (fencing tokens, arbitrated across processes by a lock file), exactly as a
 * generated run's does. So a cancel, a decision, a start and the recovery of an interrupted run never drive the same run twice, in
 * one process or several: whoever does not hold the lease records what it wants (a cancel request) or waits for it (a decision).
 */
export async function engineRunner(
  ctx: EngineContext,
  i: {
    readonly scope: string;
    readonly definitionId: string;
    readonly component: WorkflowComponent;
    readonly operations: XoImplementation;
    /** The person deciding an approval in this request (their decision is signed with the workspace's approval key). */
    readonly reviewer?: { readonly id: string };
    readonly onApproval?: (r: ApprovalRequest) => void | Promise<void>;
    /** ADR 0092: the declared integrations a plan's capability steps call, each its own connector (so a stop can name it). */
    readonly connectors?: Readonly<Record<string, Connector>>;
    /**
     * ADR 0097: asked before every call that writes or cannot be undone; a reason refuses the call before anything is sent (the
     * step fails with that reason, and nothing is repeated).
     */
    readonly guard?: (call: GuardedCall) => Promise<string | undefined>;
    /** G4: a dry run (the runtime's preview): approvals count as given, waits as passed, and no call that changes anything is made. */
    readonly preview?: boolean;
  },
): Promise<{ runner: WorkflowRunner; store: RunStore; authority: LeaseAuthority }> {
  const dir = engineDir(ctx, i.scope);
  await mkdir(dir, { recursive: true });
  const store = new RunStore(join(dir, 'runs'));
  const authority = leaseAuthority(dir, store);
  const leased = new LeasedRunStore(authority, store);
  // one lease owner per runner: two requests in one process exclude each other exactly as two processes do
  const owner = `${ENGINE_OWNER}-${randomBytes(4).toString('hex')}`;
  // the signing key is read only when a person is deciding in this request: a run with no approval never needs it
  const keys = i.reviewer !== undefined ? await approvalKeyring(ctx.dataConfig.dataRootDir, ctx.env) : undefined;
  const stops = await EmergencyStops.load(ctx.dataConfig.dataRootDir, ctx.workspace.workspaceId);
  const ops = Object.keys(i.operations);
  const extra = i.connectors ?? {};
  const implementations: Record<string, Connector> = { [XO_CONNECTOR]: xoConnector(i.operations), ...extra };
  const connectors = new ConnectorHost({
    component: i.component,
    policy: {
      connectors: {
        [XO_CONNECTOR]: { grant: ops },
        ...Object.fromEntries(Object.entries(extra).map(([id, c]) => [id, { grant: Object.keys(c.operations) }])),
      },
    },
    implementations:
      i.guard !== undefined
        ? Object.fromEntries(Object.entries(implementations).map(([id, c]) => [id, guarded(id, c, i.guard!)]))
        : implementations,
    vault: new MapVault({}),
  });
  const where = { dataRootDir: ctx.dataConfig.dataRootDir, workspaceId: ctx.workspace.workspaceId };
  const steps = stepConcurrency(ctx.env);
  const runner = new WorkflowRunner({
    component: i.component,
    workflowId: i.component.workflows[0]!.id,
    // G2d: a host may hold every run to fewer steps at once than a plan allows (XO_STEP_CONCURRENCY; 1 on a small host)
    ...(steps !== undefined ? { maxStepConcurrency: steps } : {}),
    ...(i.preview === true
      ? {
          preview: true,
          // G4: a dry run reads (its rows, outside reads, decisions, judgments) and drafts into its own record; nothing else is made
          previewRuns: (c: { connector: string; operation: string; sideEffect: string }) =>
            c.sideEffect === 'read' || c.sideEffect === 'none' || (c.connector === 'xo' && c.operation === 'draft_messages'),
        }
      : {}),
    store: leased,
    lease: {
      client: authority,
      owner,
      ttlMs: LEASE_TTL_MS,
      attach: (id, token) => leased.attach(id, owner, token),
      detach: (id) => leased.detach(id),
    },
    connectors,
    // an emergency stop on the instance, this definition or the `xo` connector holds the run before its next step or call
    hold: async (call) => (await stops.checkNow({ definitionId: i.definitionId, ...(call ?? {}) })) !== undefined,
    approvals: {
      reviewers: new StaticReviewerRegistry(
        i.reviewer !== undefined && keys !== undefined
          ? [{ id: i.reviewer.id, roles: ['reviewer'], publicKeyPem: keys.active.publicKeyPem }]
          : [],
      ),
      // D4: a run reaching an approval is published (`approval.requested`), then handed to the caller's sink if any
      sink: async (r: ApprovalRequest) => {
        await emitEvent(where, {
          type: 'approval.requested',
          key: `approval:${r.approvalId}`,
          data: { workflowId: i.definitionId, runId: r.runId, approvalId: r.approvalId, step: r.step },
        }).catch(() => undefined);
        await i.onApproval?.(r);
      },
    },
  });
  publishRunEnds(runner, where, i.definitionId);
  protectRunner(runner, ctx);
  return { runner, store, authority };
}

/**
 * A10: whatever drives a run (a request, the scheduler, a webhook, an application's event, recovery after a restart) does it in
 * the workspace's protection context, so the run's model calls are checked against the workspace's own values before they leave.
 */
function protectRunner(runner: WorkflowRunner, ctx: { workspace: WorkspaceRecord; dataConfig: WorkspaceDataConfig }): void {
  for (const k of ['start', 'resume', 'decideApproval', 'cancel', 'tick'] as const) {
    const f = (runner[k] as (...a: unknown[]) => Promise<unknown>).bind(runner);
    (runner as unknown as Record<string, unknown>)[k] = (...a: unknown[]) =>
      withWorkspaceProtection(ctx.workspace, ctx.dataConfig, () => f(...a));
  }
}

const ENDED = new Set(['completed', 'failed', 'escalated', 'cancelled', 'compensated']);

/**
 * D4: whatever drives a run (a start, a resume, a decision, a timer tick, a cancel) and leaves it in an end state publishes
 * `run.finished` once (the key is the run: a run seen ended twice is one event).
 */
function publishRunEnds(runner: WorkflowRunner, where: { dataRootDir: string; workspaceId: string }, workflowId: string): void {
  const note = async (r: { runId: string; state: string } | undefined): Promise<void> => {
    if (r === undefined || !ENDED.has(r.state)) return;
    await emitEvent(where, {
      type: 'run.finished',
      key: `finished:${r.runId}`,
      data: { workflowId, runId: r.runId, state: r.state },
    }).catch(() => undefined);
  };
  const wrap = <K extends 'resume' | 'decideApproval' | 'cancel'>(k: K): void => {
    const f = (runner[k] as (...a: unknown[]) => Promise<{ runId: string; state: string }>).bind(runner);
    (runner as unknown as Record<string, unknown>)[k] = async (...a: unknown[]) => {
      const r = await f(...a);
      await note(r);
      return r;
    };
  };
  // `run.started` before the run takes its first step, so it comes before anything the run itself produces
  const start = runner.start.bind(runner);
  runner.start = async (req) => {
    if (req.runId !== undefined)
      await emitEvent(where, { type: 'run.started', key: `started:${req.runId}`, data: { workflowId, runId: req.runId } }).catch(
        () => undefined,
      );
    const r = await start(req);
    await note(r);
    return r;
  };
  wrap('resume');
  wrap('decideApproval');
  wrap('cancel');
  const tick = runner.tick.bind(runner);
  runner.tick = async () => {
    const rs = await tick();
    for (const r of rs) await note(r);
    return rs;
  };
}

/** A call a guard is asked about (ADR 0097). */
export interface GuardedCall {
  readonly runId: string;
  readonly stepId: string;
  readonly connector: string;
  readonly operation: string;
}

/** Operations that change only the run's own record, yet act on a person's decision: they ask the guard as writes do. */
const ACTS_ON_A_DECISION: ReadonlySet<string> = new Set(['settle_judgment']);

/** A connector whose writes and irreversible operations ask the guard first; a refusal provably sent nothing. */
function guarded(id: string, c: Connector, guard: (call: GuardedCall) => Promise<string | undefined>): Connector {
  const operations: Record<string, Connector['operations'][string]> = {};
  for (const [name, op] of Object.entries(c.operations))
    operations[name] =
      op.sideEffect === 'read' && !ACTS_ON_A_DECISION.has(name)
        ? op
        : {
            ...op,
            execute: async (args, ctx) => {
              const refuse = await guard({ runId: ctx.runId, stepId: ctx.stepId, connector: id, operation: name });
              // DENIED is a final refusal (never retried), and `none` records that the call was not sent
              if (refuse !== undefined) throw new ConnectorError('DENIED', refuse, 'none');
              return op.execute(args, ctx);
            },
          };
  return { ...c, operations };
}

/** Runs `f`, waiting for a run's lease while another runner holds it for a moment (a timer, a decision, a recovery). */
export async function whenFree<T>(f: () => Promise<T>, attempts = 100, pauseMs = 100): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await f();
    } catch (e) {
      if (!(e instanceof LeaseError && e.code === 'HELD') || n >= attempts) throw e;
      await new Promise((res) => setTimeout(res, pauseMs));
    }
  }
}

/** Signs a person's decision on a pending approval with the workspace's approval key and hands it to the engine. */
export async function decide(
  ctx: EngineContext,
  runner: WorkflowRunner,
  d: {
    readonly runId: string;
    readonly approvalId: string;
    readonly reviewerId: string;
    readonly action: 'approve' | 'reject';
    readonly comment?: string;
    /** ADR 0097: the digest of what the person was shown; signed and journaled with the decision. */
    readonly subject?: string;
  },
): Promise<EngineResult> {
  const request = (await runner.listApprovals()).find((a) => a.runId === d.runId && a.approvalId === d.approvalId);
  if (request === undefined) throw new Error(`no pending approval ${d.approvalId} on run ${d.runId}`);
  const keys = await approvalKeyring(ctx.dataConfig.dataRootDir, ctx.env);
  const signed = signDecision(keys.active.privateKeyPem, {
    v: 1,
    approvalId: d.approvalId,
    runId: d.runId,
    step: request.step,
    action: d.action,
    edits: {},
    reviewerId: d.reviewerId,
    at: new Date().toISOString(),
    ...(d.comment !== undefined ? { comment: d.comment } : {}),
    ...(d.subject !== undefined ? { subject: d.subject } : {}),
  });
  // the run may be busy for a moment (a timer, another decision, a recovery): wait for its lease rather than fail
  return whenFree(() => runner.decideApproval(d.runId, signed));
}

const BASE = {
  formatVersion: '1.0',
  semanticsVersion: '1.0',
} as const;
const connectorDecl = (ops: readonly XoOperation[]) => ({
  id: XO_CONNECTOR,
  kind: 'http' as const,
  operations: ops.map((name) => ({ name, sideEffect: XO_OPERATIONS[name] })),
});
const DAY = 86_400_000;

/** A blueprint extension's run as a Workflow IR definition: one step that brings it up to date (ADR 0082, decision 2). */
export function lowerExtension(extensionId: string): WorkflowComponent {
  return checkComponent({
    ...BASE,
    connectors: [connectorDecl(['run_extension'])],
    workflows: [
      {
        id: 'extension',
        version: '1.0.0',
        description: 'Bring the extension up to date with its new documents',
        triggers: [{ id: 'api', kind: 'api' }],
        inputs: { asOf: { type: 'string', required: true } },
        steps: [
          {
            id: 'run',
            type: 'act',
            determinism: 'deterministic',
            timeoutMs: 15 * 60_000,
            connector: XO_CONNECTOR,
            operation: 'run_extension',
            sideEffect: 'write',
            idempotencyKey: 'run:{{run.id}}',
            inputs: { extensionId: { const: extensionId }, asOf: { from: 'input.asOf' } },
            outputs: { read: { type: 'integer' }, recorded: { type: 'integer' }, matched: { type: 'integer' }, status: { type: 'string' } },
          },
        ],
        result: { read: { from: 'steps.run.read' }, recorded: { from: 'steps.run.recorded' }, status: { from: 'steps.run.status' } },
        maxConcurrency: 1,
        runTimeoutMs: 20 * 60_000,
        cancellation: { onCancel: 'abandon' },
      },
    ],
  } as unknown as WorkflowComponent);
}

/** One band of an approval workflow: amounts it covers, and who approves them (none: no approval needed). */
export interface ApprovalBand {
  readonly id: string;
  readonly above?: number;
  readonly upTo?: number;
  readonly approver?: string;
}

/**
 * An approval workflow (ADR 0082, decision 4): for each request, the rule that covers its amount decides whether a person must
 * approve it; a request no rule covers goes to a person (escalated), never through. Every outcome is recorded in the register.
 */
export function lowerApproval(i: {
  readonly bands: readonly ApprovalBand[];
  readonly register: string;
  readonly maxItems: number;
}): WorkflowComponent {
  const cond = (b: ApprovalBand) =>
    [b.above !== undefined ? `amount > ${b.above}` : '', b.upTo !== undefined ? `amount <= ${b.upTo}` : '']
      .filter((x) => x !== '')
      .join(' && ') || 'amount >= 0';
  // the most senior band first: the first rule that matches decides
  const ordered = [...i.bands].sort((a, b) => (b.above ?? -Infinity) - (a.above ?? -Infinity));
  return checkComponent({
    ...BASE,
    connectors: [connectorDecl(['record_decision'])],
    workflows: [
      {
        id: 'approval',
        version: '1.0.0',
        description: 'Route each request to the person the rules name, and record the outcome',
        triggers: [{ id: 'api', kind: 'api' }],
        inputs: { requests: { type: 'json', required: true, maxBytes: 1_000_000 } },
        forEach: { over: 'requests', maxItems: i.maxItems, concurrency: 4 },
        steps: [
          {
            id: 'route',
            type: 'decide',
            determinism: 'deterministic',
            timeoutMs: 1000,
            inputs: { amount: { from: 'item.amount' } },
            method: {
              kind: 'rules',
              rules: ordered.map((b) => ({
                id: b.id,
                when: cond(b),
                set: { route: b.approver !== undefined ? 'approve' : 'through', approver: b.approver ?? 'no approval needed', rule: b.id },
              })),
              onNoMatch: 'escalate',
            },
            outputs: {
              route: { type: 'enum', enum: ['approve', 'through'] },
              approver: { type: 'string' },
              rule: { type: 'string' },
            },
          },
          {
            id: 'gate',
            type: 'approve',
            determinism: 'human',
            needs: ['route'],
            runIf: "route == 'approve'",
            timeoutMs: 7 * DAY,
            roles: ['reviewer'],
            onTimeout: 'escalate',
            onError: 'escalate',
            summary: 'Approve request {{item.id}} for {{item.amount}}? The rules say: {{steps.route.approver}}.',
            inputs: {
              route: { from: 'steps.route.route' },
              approver: { from: 'steps.route.approver' },
              id: { from: 'item.id' },
              amount: { from: 'item.amount' },
              // K9: who asked and their team, so the rule's words ("the team lead", "their manager") reach the right person
              requester: { from: 'item.requester', optional: true },
              team: { from: 'item.team', optional: true },
            },
            evidence: ['approver', 'id', 'amount'],
            outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
          },
          {
            id: 'record',
            type: 'act',
            determinism: 'deterministic',
            needs: ['route', 'gate'],
            timeoutMs: 30_000,
            connector: XO_CONNECTOR,
            operation: 'record_decision',
            sideEffect: 'write',
            idempotencyKey: 'decision:{{item.id}}',
            inputs: {
              register: { const: i.register },
              id: { from: 'item.id' },
              amount: { from: 'item.amount' },
              route: { from: 'steps.route.route' },
              rule: { from: 'steps.route.rule' },
              approver: { from: 'steps.route.approver' },
              decision: { from: 'steps.gate.decision', optional: true },
            },
            outputs: { outcome: { type: 'string' } },
          },
        ],
        result: { outcome: { from: 'steps.record.outcome', optional: true } },
        maxConcurrency: 4,
        runTimeoutMs: 7 * DAY,
        cancellation: { onCancel: 'abandon' },
        requiresFeatures: ['approve', 'for_each', 'rules'],
      },
    ],
  } as unknown as WorkflowComponent);
}

export type ProcedureStepSpec =
  | { readonly op: 'run' }
  | { readonly op: 'draft_chasers' }
  | { readonly op: 'approve'; readonly summary: string }
  | { readonly op: 'send_chasers' }
  | { readonly op: 'escalate'; readonly target: string; readonly reason: string };

/**
 * A multi-step procedure (ADR 0082, decision 5) over one extension: its steps in order, each needing the one before. A send takes
 * exactly the drafts of the same run, and only once the approval before it says approved.
 */
export function lowerProcedure(i: { readonly extensionId: string; readonly steps: readonly ProcedureStepSpec[] }): WorkflowComponent {
  const ops = new Set<XoOperation>();
  const steps: Record<string, unknown>[] = [];
  let prev: string | undefined;
  let approveId: string | undefined;
  let draftId: string | undefined;
  for (const [n, s] of i.steps.entries()) {
    const id = `${s.op}_${n + 1}`;
    const needs = prev !== undefined ? { needs: [prev] } : {};
    if (s.op === 'run') {
      ops.add('run_extension');
      steps.push({
        id,
        type: 'act',
        determinism: 'deterministic',
        ...needs,
        timeoutMs: 15 * 60_000,
        connector: XO_CONNECTOR,
        operation: 'run_extension',
        sideEffect: 'write',
        idempotencyKey: 'run:{{run.id}}',
        inputs: { extensionId: { const: i.extensionId }, asOf: { from: 'input.asOf' } },
        outputs: { read: { type: 'integer' }, recorded: { type: 'integer' }, matched: { type: 'integer' }, status: { type: 'string' } },
      });
    } else if (s.op === 'draft_chasers') {
      ops.add('draft_chasers');
      draftId = id;
      steps.push({
        id,
        type: 'act',
        determinism: 'deterministic',
        ...needs,
        timeoutMs: 5 * 60_000,
        connector: XO_CONNECTOR,
        operation: 'draft_chasers',
        sideEffect: 'write',
        idempotencyKey: 'draft:{{run.id}}',
        inputs: { extensionId: { const: i.extensionId } },
        outputs: { drafts: { type: 'json' }, count: { type: 'integer' }, summary: { type: 'string' } },
      });
    } else if (s.op === 'approve') {
      approveId = id;
      steps.push({
        id,
        type: 'approve',
        determinism: 'human',
        ...needs,
        timeoutMs: 7 * DAY,
        roles: ['reviewer'],
        onTimeout: 'escalate',
        onError: 'escalate',
        summary: draftId !== undefined ? `${s.summary} {{steps.${draftId}.summary}}` : s.summary,
        ...(draftId !== undefined
          ? { inputs: { summary: { from: `steps.${draftId}.summary` }, count: { from: `steps.${draftId}.count` } }, evidence: ['summary'] }
          : {}),
        outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
      });
    } else if (s.op === 'send_chasers') {
      if (approveId === undefined || draftId === undefined) throw new Error('a send needs a draft and an approval before it');
      ops.add('send_chasers');
      steps.push({
        id,
        type: 'act',
        determinism: 'deterministic',
        ...needs,
        runIf: "decision == 'approved'",
        timeoutMs: 10 * 60_000,
        connector: XO_CONNECTOR,
        operation: 'send_chasers',
        sideEffect: 'irreversible',
        idempotencyKey: 'send:{{run.id}}',
        inputs: {
          extensionId: { const: i.extensionId },
          drafts: { from: `steps.${draftId}.drafts` },
          decision: { from: `steps.${approveId}.decision` },
        },
        outputs: { sent: { type: 'integer' }, outcomes: { type: 'json' } },
      });
    } else {
      steps.push({
        id,
        type: 'escalate',
        determinism: 'human',
        ...needs,
        timeoutMs: 1000,
        target: s.target,
        reason: s.reason,
      });
    }
    prev = id;
  }
  const features = i.steps.some((s) => s.op === 'approve') ? ['approve'] : [];
  return checkComponent({
    ...BASE,
    connectors: [connectorDecl([...ops])],
    workflows: [
      {
        id: 'procedure',
        version: '1.0.0',
        description: 'A procedure XO built from the goal’s own steps',
        triggers: [{ id: 'api', kind: 'api' }],
        inputs: { asOf: { type: 'string', required: true } },
        steps,
        maxConcurrency: 1,
        runTimeoutMs: 7 * DAY,
        cancellation: { onCancel: 'abandon' },
        ...(features.length > 0 ? { requiresFeatures: features } : {}),
      },
    ],
  } as unknown as WorkflowComponent);
}

/**
 * ADR 0089 — a plan XO built from a goal, as a Workflow IR definition. Each run reads the records again, drafts what the plan
 * drafts, and, when the plan sends, waits for a person to approve exactly those drafts before anything goes. The plan itself (its
 * lists, conditions, file matching and wording) is data the operations read from the approved workflow, pinned with it by digest.
 */
/**
 * G2d: steps of one run of a goal's plan at a time: branches that do not depend on each other (reads of different columns, and
 * after an approval, each change and the send) run together, up to this many.
 */
export const PLAN_CONCURRENCY = 4;

/** `XO_STEP_CONCURRENCY`: at most this many steps of one run at a time on this host (1–16); unset, each plan's own number. */
export function stepConcurrency(env: Readonly<Record<string, string | undefined>>): number | undefined {
  const raw = env['XO_STEP_CONCURRENCY'];
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : undefined;
}

/** The shape of a plan from a goal, as `lowerGoalPlan` takes it: one place, so a design and its edits lower the same way. */
export function goalPlanShape(p: {
  readonly message?: { readonly send: boolean };
  readonly destination?: unknown;
  readonly report?: unknown;
  readonly alert?: unknown;
  readonly filing?: { readonly drive?: unknown };
  readonly wait?: unknown;
  readonly followUp?: unknown;
}) {
  return {
    drafts: p.message !== undefined || p.destination !== undefined,
    sends: p.message?.send === true || p.destination !== undefined,
    report: p.report !== undefined,
    alert: p.alert !== undefined,
    filing: p.filing !== undefined,
    filingOut: p.filing?.drive !== undefined,
    wait: p.wait !== undefined,
    followUp: p.followUp !== undefined,
  };
}

export function lowerGoalPlan(i: {
  /** Something is prepared to leave the workspace (emails, or rows for a destination). */
  readonly drafts: boolean;
  /** …and is sent after a person approves it. */
  readonly sends: boolean;
  readonly report: boolean;
  readonly alert?: boolean;
  readonly filing?: boolean;
  /**
   * G2g: the documents go into a person's own drive: prepared with the drafts, filed only after the one approval (it covers them),
   * each read back.
   */
  readonly filingOut?: boolean;
  /** G2e: after the approval, wait (until the moment `plan_wait` works out) before sending. */
  readonly wait?: boolean;
  /** RT11: after sending, wait for replies, then remind those who did not reply (after a person approves the reminders). */
  readonly followUp?: boolean;
  /** ADR 0092: capability steps: reads that add columns, then changes a person approves together with everything else. */
  readonly capabilities?: LoweredCapabilities;
}): WorkflowComponent {
  const ops: XoOperation[] = ['gather_records'];
  const caps = i.capabilities ?? { reads: [], effects: [] };
  const effects = caps.effects.length > 0;
  const act = (
    id: string,
    operation: XoOperation,
    sideEffect: 'read' | 'write' | 'irreversible',
    needs: string[],
    outputs: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    type: 'act',
    determinism: 'deterministic',
    ...(needs.length > 0 ? { needs } : {}),
    timeoutMs: 30 * 60_000,
    connector: XO_CONNECTOR,
    operation,
    sideEffect,
    ...(sideEffect !== 'read' ? { idempotencyKey: `${id}:{{run.id}}` } : {}),
    inputs: { records: { from: 'steps.gather.records' } },
    outputs,
    ...extra,
  });
  const steps: Record<string, unknown>[] = [
    {
      ...act('gather', 'gather_records', 'read', [], { records: { type: 'integer' }, summary: { type: 'string' } }),
      inputs: { asOf: { from: 'input.asOf' } },
    },
  ];
  // reads first: each adds columns to the run's rows, through its own system's connector (no approval: nothing changes). G2d: a
  // read waits only for the reads whose columns it reads (for a judgment a person confirms, for its settling, when its columns
  // are written); reads that do not depend on each other run at the same time
  const endOf = new Map(caps.reads.map((r) => [r.id, r.confirm === true ? `settle_${r.use}` : r.id]));
  for (const r of caps.reads) {
    if (r.connector === XO_CONNECTOR) ops.push(r.operation as XoOperation);
    const after = (r.after ?? []).map((a) => endOf.get(a)).filter((a): a is string => a !== undefined);
    steps.push({
      id: r.id,
      type: 'act',
      determinism: 'deterministic',
      needs: after.length > 0 ? after : ['gather'],
      timeoutMs: 30 * 60_000,
      connector: r.connector,
      operation: r.operation,
      sideEffect: 'read',
      inputs: { use: { const: r.use }, records: { from: 'steps.gather.records' } },
      outputs: { read: { type: 'integer' }, ...(r.confirm === true ? { drafted: { type: 'integer' } } : {}), summary: { type: 'string' } },
      onError: 'escalate',
    });
    if (r.confirm === true) {
      // X9: a person confirms (or changes) what the model drafted before anything after this step uses it; with nothing drafted
      // there is nothing to confirm, and settling says why each row has no answer
      ops.push('settle_judgment');
      steps.push({
        id: `confirm_${r.use}`,
        type: 'approve',
        determinism: 'human',
        needs: [r.id],
        runIf: 'drafted > 0',
        timeoutMs: 7 * DAY,
        roles: ['reviewer'],
        onTimeout: 'escalate',
        onError: 'escalate',
        summary: `Confirm these answers? {{steps.${r.id}.summary}}`,
        inputs: { summary: { from: `steps.${r.id}.summary` }, drafted: { from: `steps.${r.id}.drafted` } },
        evidence: ['summary'],
        outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
      });
      steps.push({
        id: `settle_${r.use}`,
        type: 'act',
        determinism: 'deterministic',
        needs: [r.id, `confirm_${r.use}`],
        join: 'any',
        timeoutMs: 30 * 60_000,
        connector: XO_CONNECTOR,
        operation: 'settle_judgment',
        sideEffect: 'read',
        idempotencyKey: `settle_${r.use}:{{run.id}}`,
        inputs: { use: { const: r.use }, decision: { from: `steps.confirm_${r.use}.decision`, optional: true } },
        outputs: { read: { type: 'integer' }, summary: { type: 'string' } },
        onError: 'escalate',
      });
    }
  }
  // what comes after the reads waits for every one of them (each one's end: its settling, for a confirmed judgment)
  const afterReads = caps.reads.length > 0 ? caps.reads.map((r) => endOf.get(r.id)!) : ['gather'];
  // G2d: an authority ceiling is known only once preparing has worked out the money, and the runner refuses any write before it is
  // known (fail closed); so with a ceiling, the writes that would run beside preparing wait for it
  const writesAfter = caps.effects.some((e) => e.ceiling !== undefined) ? ['prepare'] : afterReads;
  if (effects) {
    ops.push('prepare_effects', 'invoke_capability');
    steps.push({
      ...act('prepare', 'prepare_effects', 'read', afterReads, {
        count: { type: 'integer' },
        summary: { type: 'string' },
        ...Object.fromEntries(caps.effects.filter((e) => e.ceiling !== undefined).map((e) => [`money_${e.use}`, { type: 'number' }])),
      }),
      inputs: { records: { from: 'steps.gather.records' } },
    });
  }
  // G2g: documents for a person's drive are prepared with the drafts (the same step), and approved with them
  const out = i.filing === true && i.filingOut === true;
  const sending = i.drafts && i.sends;
  if (i.drafts || out) {
    ops.push('draft_messages');
    steps.push(
      act('draft', 'draft_messages', 'write', writesAfter, {
        count: { type: 'integer' },
        summary: { type: 'string' },
        ...(out ? { files: { type: 'integer' }, filing: { type: 'string' } } : {}),
      }),
    );
  }
  const approving = sending || effects || out;
  if (approving) {
    const asks = [
      ...(sending ? [{ when: 'count > 0', say: 'Send these? {{steps.draft.summary}}' }] : []),
      ...(out ? [{ when: 'files > 0', say: 'File these? {{steps.draft.filing}}' }] : []),
      ...(effects ? [{ when: 'effects > 0', say: 'Do these? {{steps.prepare.summary}}' }] : []),
    ];
    steps.push({
      id: 'approve',
      type: 'approve',
      determinism: 'human',
      needs: [...(sending || out ? ['draft'] : []), ...(effects ? ['prepare'] : [])],
      runIf: asks.map((a) => a.when).join(' || '),
      timeoutMs: 7 * DAY,
      roles: ['reviewer'],
      onTimeout: 'escalate',
      onError: 'escalate',
      summary: asks.map((a) => a.say).join(' '),
      inputs: {
        ...(sending ? { summary: { from: 'steps.draft.summary' }, count: { from: 'steps.draft.count' } } : {}),
        ...(out ? { filing: { from: 'steps.draft.filing' }, files: { from: 'steps.draft.files' } } : {}),
        ...(effects ? { changes: { from: 'steps.prepare.summary' }, effects: { from: 'steps.prepare.count' } } : {}),
      },
      evidence: [...(sending ? ['summary'] : []), ...(out ? ['filing'] : []), ...(effects ? ['changes'] : [])],
      outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
    });
  }
  // G2e: the wait before sending: a moment worked out once the person approves (journaled), then a timer until it
  const waits = i.wait === true && i.drafts && i.sends;
  if (waits) {
    ops.push('plan_wait');
    steps.push({
      ...act(
        'when',
        'plan_wait',
        'read',
        ['approve'],
        { until: { type: 'string' }, summary: { type: 'string' } },
        {
          join: 'any',
          runIf: "decision == 'approved'",
        },
      ),
      inputs: { decision: { from: 'steps.approve.decision', optional: true } },
    });
    steps.push({
      id: 'later',
      type: 'wait',
      determinism: 'deterministic',
      needs: ['when'],
      // skipped with `when` when nothing was approved
      join: 'any',
      runIf: "decision == 'approved'",
      timeoutMs: 7 * DAY,
      inputs: { until: { from: 'steps.when.until', optional: true }, decision: { from: 'steps.approve.decision', optional: true } },
      for: { kind: 'timer', delayMs: 7 * DAY, untilInput: 'until' },
      onTimeout: 'escalate',
    });
  }
  if (i.drafts && i.sends) {
    ops.push('send_messages');
    steps.push({
      ...act(
        'send',
        'send_messages',
        'irreversible',
        waits ? ['later'] : ['approve'],
        { sent: { type: 'integer' }, summary: { type: 'string' } },
        {
          // a run with nothing to send skips the approval, and the send with it
          join: 'any',
          runIf: "decision == 'approved'",
        },
      ),
      inputs: { decision: { from: 'steps.approve.decision', optional: true } },
    });
  }
  // RT11: after the send, a wait for replies (a moment fixed when the emails went), then reminders to those who did not reply,
  // which a person approves like any email
  if (i.followUp === true && i.drafts && i.sends) {
    ops.push('follow_up_when', 'draft_reminders', 'send_reminders');
    steps.push({
      ...act(
        'follow_when',
        'follow_up_when',
        'read',
        ['send'],
        { until: { type: 'string' }, summary: { type: 'string' } },
        { join: 'any' },
      ),
      inputs: { decision: { from: 'steps.approve.decision', optional: true } },
    });
    steps.push({
      id: 'replies',
      type: 'wait',
      determinism: 'deterministic',
      needs: ['follow_when'],
      timeoutMs: 15 * DAY,
      inputs: { until: { from: 'steps.follow_when.until' } },
      for: { kind: 'timer', delayMs: 15 * DAY, untilInput: 'until' },
      onTimeout: 'escalate',
    });
    steps.push({
      ...act(
        'remind_draft',
        'draft_reminders',
        'write',
        ['replies'],
        { count: { type: 'integer' }, summary: { type: 'string' } },
        { join: 'any' },
      ),
      inputs: { decision: { from: 'steps.approve.decision', optional: true } },
    });
    steps.push({
      id: 'remind_approve',
      type: 'approve',
      determinism: 'human',
      needs: ['remind_draft'],
      join: 'any',
      runIf: 'count > 0',
      timeoutMs: 7 * DAY,
      roles: ['reviewer'],
      onTimeout: 'escalate',
      onError: 'escalate',
      summary: 'Send these reminders? {{steps.remind_draft.summary}}',
      inputs: {
        summary: { from: 'steps.remind_draft.summary' },
        count: { from: 'steps.remind_draft.count' },
      },
      evidence: ['summary'],
      outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
    });
    steps.push({
      ...act(
        'remind_send',
        'send_reminders',
        'irreversible',
        ['remind_approve'],
        { sent: { type: 'integer' }, summary: { type: 'string' } },
        { join: 'any', runIf: "decision == 'approved'" },
      ),
      inputs: { decision: { from: 'steps.remind_approve.decision', optional: true } },
    });
  }
  // each change after the one approval, independent of the others; a failure or an unknown outcome goes to a person
  const compensations: Record<string, unknown>[] = [];
  for (const e of caps.effects) {
    const id = `do_${e.use}`;
    steps.push({
      id,
      type: 'act',
      determinism: 'deterministic',
      needs: ['approve'],
      join: 'any',
      runIf: "decision == 'approved'",
      timeoutMs: 30 * 60_000,
      connector: e.connector,
      operation: e.operation,
      sideEffect: e.sideEffect,
      idempotencyKey: `${id}:{{run.id}}`,
      inputs: { use: { const: e.use }, decision: { from: 'steps.approve.decision', optional: true } },
      outputs: { done: { type: 'integer' }, failed: { type: 'integer' }, unknown: { type: 'integer' }, summary: { type: 'string' } },
      onError: 'escalate',
      ...(e.undo !== undefined ? { compensatedBy: `undo_${e.use}` } : {}),
    });
    if (e.undo !== undefined)
      compensations.push({
        id: `undo_${e.use}`,
        type: 'compensate',
        determinism: 'deterministic',
        compensates: id,
        timeoutMs: 30 * 60_000,
        connector: e.connector,
        operation: e.undo,
        sideEffect: 'write',
        idempotencyKey: `undo_${e.use}:{{run.id}}`,
        inputs: { use: { const: e.use } },
      });
  }
  if (effects) {
    steps.push({
      id: 'recover',
      type: 'escalate',
      determinism: 'human',
      needs: caps.effects.map((e) => `do_${e.use}`),
      join: 'any',
      runIf: caps.effects.map((e) => `f_${e.use} > 0 || k_${e.use} > 0`).join(' || '),
      timeoutMs: 1000,
      inputs: Object.fromEntries(
        caps.effects.flatMap((e) => [
          [`f_${e.use}`, { from: `steps.do_${e.use}.failed`, optional: true }],
          [`k_${e.use}`, { from: `steps.do_${e.use}.unknown`, optional: true }],
        ]),
      ),
      target: 'reviewer',
      reason: 'Some changes failed, or XO cannot tell whether they happened; nothing was tried again. Check them in the other system.',
    });
    steps.push(...compensations);
  }
  if (i.alert === true) {
    ops.push('send_alert');
    steps.push(act('alert', 'send_alert', 'irreversible', writesAfter, { outcome: { type: 'string' } }));
  }
  if (i.filing === true) {
    ops.push('file_documents');
    if (out)
      // G2g: only what the person approved leaves for the drive; a run with nothing to file skips the approval, and this with it
      steps.push({
        ...act(
          'file',
          'file_documents',
          'write',
          ['approve'],
          { filed: { type: 'integer' }, summary: { type: 'string' } },
          { join: 'any', runIf: "decision == 'approved'" },
        ),
        inputs: { decision: { from: 'steps.approve.decision', optional: true } },
      });
    else steps.push(act('file', 'file_documents', 'write', writesAfter, { filed: { type: 'integer' } }));
  }
  if (i.report) {
    ops.push('write_report');
    // the run's own table, kept with it: a cancel keeps it (RT12), it is not a change to undo
    steps.push(
      act(
        'report',
        'write_report',
        'write',
        i.drafts || out ? ['draft'] : writesAfter,
        { rows: { type: 'integer' } },
        { keepOnCancel: true },
      ),
    );
  }
  const capConnectors = new Map<string, { name: string; sideEffect: 'read' | 'write' | 'irreversible' }[]>();
  const declare = (connector: string, name: string, sideEffect: 'read' | 'write' | 'irreversible') => {
    if (connector === XO_CONNECTOR) return;
    const list = capConnectors.get(connector) ?? [];
    if (!list.some((x) => x.name === name)) list.push({ name, sideEffect });
    capConnectors.set(connector, list);
  };
  for (const r of caps.reads) declare(r.connector, r.operation, 'read');
  for (const e of caps.effects) {
    declare(e.connector, e.operation, e.sideEffect);
    if (e.undo !== undefined) declare(e.connector, e.undo, 'write');
  }
  const ceilings = caps.effects
    .filter((e) => e.ceiling !== undefined)
    .map((e) => ({ value: { from: `steps.prepare.money_${e.use}` }, max: e.ceiling!, onExceed: 'escalate' }));
  // X9: a judgment a person confirms has its own approval, and its settling joins over a confirmation that may be skipped
  const confirming = caps.reads.some((r) => r.confirm === true);
  const features = [
    ...(approving || confirming ? ['approve'] : []),
    ...(sending || effects || confirming || out ? ['join_any'] : []),
    ...(compensations.length > 0 ? ['compensation'] : []),
    ...(ceilings.length > 0 ? ['authority_ceilings'] : []),
    ...(waits || (i.followUp === true && i.drafts && i.sends) ? ['wait_timer', 'wait_until'] : []),
  ];
  return checkComponent({
    ...BASE,
    connectors: [
      connectorDecl([...new Set(ops)]),
      ...[...capConnectors].map(([id, operations]) => ({ id, kind: 'http' as const, operations })),
    ],
    workflows: [
      {
        id: 'plan',
        version: '1.0.0',
        description: 'A workflow XO built from a goal',
        triggers: [{ id: 'api', kind: 'api' }],
        inputs: { asOf: { type: 'string', required: true } },
        steps,
        result: {
          records: { from: 'steps.gather.records' },
          ...(i.drafts ? { drafted: { from: 'steps.draft.count' } } : {}),
          ...(i.drafts && i.sends
            ? { sent: { from: 'steps.send.sent', optional: true }, outcome: { from: 'steps.send.summary', optional: true } }
            : {}),
          ...(i.alert === true ? { alert: { from: 'steps.alert.outcome' } } : {}),
          ...(i.filing === true ? { filed: { from: 'steps.file.filed', ...(out ? { optional: true } : {}) } } : {}),
        },
        maxConcurrency: PLAN_CONCURRENCY,
        runTimeoutMs: 7 * DAY,
        // a run a person cancels undoes what can be undone; otherwise it is abandoned, never half-undone
        cancellation: { onCancel: compensations.length > 0 ? 'compensate' : 'abandon' },
        ...(ceilings.length > 0 ? { authority: { ceilings } } : {}),
        ...(features.length > 0 ? { requiresFeatures: features } : {}),
      },
    ],
  } as unknown as WorkflowComponent);
}

/** ADR 0092: a plan's capability steps as the lowering needs them (connector and operation per step). */
export interface LoweredCapabilities {
  readonly reads: readonly {
    readonly id: string;
    readonly use: string;
    readonly connector: string;
    readonly operation: string;
    /** X9: the model drafts each row's answer and a person confirms the drafts before any later step uses them. */
    readonly confirm?: boolean;
    /** G2d: the reads (by step id) whose columns this one reads; it waits for those only, and runs at the same time as the rest. */
    readonly after?: readonly string[];
  }[];
  readonly effects: readonly {
    readonly use: string;
    readonly connector: string;
    readonly operation: string;
    readonly sideEffect: 'write' | 'irreversible';
    /** The undo's operation on the same connector, when the change can be undone there. */
    readonly undo?: string;
    /** The most one run may move, for a change that moves money. */
    readonly ceiling?: number;
  }[];
}
