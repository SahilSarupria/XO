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
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ConnectorError, ConnectorHost, MapVault, type Connector, type Json } from '@xo/connectors';
import { validateWorkflowComponent, type WorkflowComponent } from '@xo/workflow-ir';
import {
  RunStore,
  StaticReviewerRegistry,
  WorkflowRunner,
  signDecision,
  type ApprovalRequest,
  type RunResult as EngineResult,
} from '@xo/workflow-runtime';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { EmergencyStops } from '../workflow-controls/emergency-stops.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const XO_CONNECTOR = 'xo';
export type XoOperation =
  | 'run_extension'
  | 'draft_chasers'
  | 'send_chasers'
  | 'record_decision'
  | 'gather_records'
  | 'draft_messages'
  | 'send_messages'
  | 'send_alert'
  | 'file_documents'
  | 'write_report';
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

/** The runner for a constructed definition: its journal, the `xo` connector, signed approvals and emergency stops. */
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
  },
): Promise<{ runner: WorkflowRunner; store: RunStore }> {
  const dir = engineDir(ctx, i.scope);
  await mkdir(dir, { recursive: true });
  const store = new RunStore(join(dir, 'runs'));
  // the signing key is read only when a person is deciding in this request: a run with no approval never needs it
  const keys = i.reviewer !== undefined ? await approvalKeyring(ctx.dataConfig.dataRootDir, ctx.env) : undefined;
  const stops = await EmergencyStops.load(ctx.dataConfig.dataRootDir, ctx.workspace.workspaceId);
  const ops = Object.keys(i.operations);
  const connectors = new ConnectorHost({
    component: i.component,
    policy: { connectors: { [XO_CONNECTOR]: { grant: ops } } },
    implementations: { [XO_CONNECTOR]: xoConnector(i.operations) },
    vault: new MapVault({}),
  });
  const runner = new WorkflowRunner({
    component: i.component,
    workflowId: i.component.workflows[0]!.id,
    store,
    connectors,
    // an emergency stop on the instance, this definition or the `xo` connector holds the run before its next step or call
    hold: async (call) => (await stops.checkNow({ definitionId: i.definitionId, ...(call ?? {}) })) !== undefined,
    approvals: {
      reviewers: new StaticReviewerRegistry(
        i.reviewer !== undefined && keys !== undefined
          ? [{ id: i.reviewer.id, roles: ['reviewer'], publicKeyPem: keys.active.publicKeyPem }]
          : [],
      ),
      ...(i.onApproval !== undefined ? { sink: i.onApproval } : {}),
    },
  });
  return { runner, store };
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
  });
  return runner.decideApproval(d.runId, signed);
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
export function lowerGoalPlan(i: {
  /** Something is prepared to leave the workspace (emails, or rows for a destination). */
  readonly drafts: boolean;
  /** …and is sent after a person approves it. */
  readonly sends: boolean;
  readonly report: boolean;
  readonly alert?: boolean;
  readonly filing?: boolean;
}): WorkflowComponent {
  const ops: XoOperation[] = ['gather_records'];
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
  if (i.drafts) {
    ops.push('draft_messages');
    steps.push(act('draft', 'draft_messages', 'write', ['gather'], { count: { type: 'integer' }, summary: { type: 'string' } }));
  }
  if (i.drafts && i.sends) {
    ops.push('send_messages');
    steps.push(
      {
        id: 'approve',
        type: 'approve',
        determinism: 'human',
        needs: ['draft'],
        runIf: 'count > 0',
        timeoutMs: 7 * DAY,
        roles: ['reviewer'],
        onTimeout: 'escalate',
        onError: 'escalate',
        summary: 'Send these? {{steps.draft.summary}}',
        inputs: { summary: { from: 'steps.draft.summary' }, count: { from: 'steps.draft.count' } },
        evidence: ['summary'],
        outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
      },
      {
        ...act(
          'send',
          'send_messages',
          'irreversible',
          ['approve'],
          { sent: { type: 'integer' }, summary: { type: 'string' } },
          {
            // a run with nothing to send skips the approval, and the send with it
            join: 'any',
            runIf: "decision == 'approved'",
          },
        ),
        inputs: { decision: { from: 'steps.approve.decision', optional: true } },
      },
    );
  }
  if (i.alert === true) {
    ops.push('send_alert');
    steps.push(act('alert', 'send_alert', 'irreversible', ['gather'], { outcome: { type: 'string' } }));
  }
  if (i.filing === true) {
    ops.push('file_documents');
    steps.push(act('file', 'file_documents', 'write', ['gather'], { filed: { type: 'integer' } }));
  }
  if (i.report) {
    ops.push('write_report');
    steps.push(act('report', 'write_report', 'write', [i.drafts ? 'draft' : 'gather'], { rows: { type: 'integer' } }));
  }
  return checkComponent({
    ...BASE,
    connectors: [connectorDecl(ops)],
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
          ...(i.filing === true ? { filed: { from: 'steps.file.filed' } } : {}),
        },
        maxConcurrency: 1,
        runTimeoutMs: 7 * DAY,
        cancellation: { onCancel: 'abandon' },
        ...(i.drafts && i.sends ? { requiresFeatures: ['approve', 'join_any'] } : {}),
      },
    ],
  } as unknown as WorkflowComponent);
}
