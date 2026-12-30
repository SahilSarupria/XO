import { PassThrough } from 'node:stream';
import { scrubResponseBody } from '../protection/quote-scrub.js';
import { repinned, upgradeReports, type WorkflowUpgrade } from '../capabilities/upgrade.js';
import { readCapabilityRun, readExplanations, runTogether, writeDraftChange, type DraftChange } from '../capabilities/operations.js';
import { installedContent, installedPackages } from '../capabilities/packages.js';
import { listPolicies } from '../organisation/policies.js';
import { agreeWithRun, correctDrafts, overrideRow, xoQuality } from '../learning/xo-quality.js';
import { recordCorrection, type XoCorrection } from '../learning/xo-corrections.js';
import { answerOfColumns, answersOf } from '../authoring/next-version.js';
import { decisionLedger } from '../learning/decisions.js';
import { roleOf } from '../workspace/workspace.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import {
  addVote,
  assign,
  assignmentOf,
  DEFAULT_POLICY,
  mayDecide,
  parsePolicy,
  readPolicy,
  votesOf,
  writePolicy,
} from '../approvals/approval-policy.js';
import { averageDocChars, estimatePlan, type DesignEstimate } from '../goals/estimate.js';
import { workspaceModelPrice } from '../goals/design-edit.js';
/**
 * ADR 0082 — workflows XO constructs on the canonical engine: approval workflows (who approves what, from approved knowledge and
 * the goal, applied to the workspace's requests) and multi-step procedures (the goal's own steps over an installed extension).
 *
 *   POST /workspaces/:ws/workflow-designs                          { goal }        designs, each with its evidence and warnings
 *   POST /workspaces/:ws/workflow-designs/:designId/approve        { digest, acknowledgeWarnings? }   installs it
 *   GET  /workspaces/:ws/constructed-workflows                                     the installed ones
 *   POST /workspaces/:ws/constructed-workflows/:id/runs            { asOf? }        starts a run
 *   GET  /workspaces/:ws/constructed-workflows/:id/runs/:runId                     where it stands, and what waits for a person
 *   POST /workspaces/:ws/constructed-workflows/:id/runs/:runId/approvals/:approvalId   { action, comment? }   a signed decision
 *   GET  /workspaces/:ws/constructed-workflows/:id/decisions                       the approval workflow's register
 *
 * ADR 0089 adds plans XO builds from any goal, out of the steps it runs itself (read a list, bring columns in, keep what the goal
 * says, find each record's files, draft one email each, approve, send, keep a table):
 *
 *   GET  /workspaces/:ws/constructed-workflows/:id/runs/:runId/messages        each email of a run and what happened to it
 *   GET  /workspaces/:ws/constructed-workflows/:id/runs/:runId/report          the run's table (CSV)
 *   GET  /workspaces/:ws/constructed-workflows/:id/sending                     whether it sends, and through which connection
 *   PUT  /workspaces/:ws/constructed-workflows/:id/sending       { state, credentialId? }
 *   POST /workspaces/:ws/workflow-designs/:designId/wording      { subject, body }   the same plan with other wording (a new design)
 *
 * A design is data, checked against the Workflow IR rules before it is shown. Approving pins it by digest; what the data or the
 * knowledge could not settle must be acknowledged. Nothing is sent without an approval step a person decided, and only what that
 * step showed is sent.
 */
import { enqueueEvent, queuedEvents, takeNextEvent } from '../goals/event-queue.js';
import { enforceStartChecks, readStops } from '../workflow-controls/emergency-stops.js';
import { registerDesignEditRoutes, workflowChangedBy } from './design-edit-routes.js';
import { StartRefusedError } from '../workflow-controls/service.js';
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { parseTrees, type DecisionTree } from '@xo/capability-layer';
import { caseViews, draftChaser, ledgerState } from '@xo/ledger';
import { LocalFsBlobStore } from '@xo/storage';
import {
  amountNumber,
  approvalRulesIn,
  asksForApproval,
  asksForProcedure,
  constructApproval,
  constructProcedure,
  groupDatasets,
  layoutSimilarity,
  type ApprovalRule,
} from '@xo/understanding';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { ApprovalError, explainRun, itemRunId, type ApprovalRequest } from '@xo/workflow-runtime';
import type { Json } from '@xo/connectors';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import {
  decide,
  engineDir,
  engineRunner,
  lowerApproval,
  lowerProcedure,
  serially,
  type ProcedureStepSpec,
  type XoImplementation,
} from '../constructed/engine.js';
import { extensionStore, type ExtensionRecord } from '../extensions/extensions.js';
import type { Router } from '../http/router.js';
import { json, StreamBody, type ApiRequest } from '../http/types.js';
import { sendChasers, type SendContext } from '../ledgers/sending.js';
import { executableClaims } from '../learning/learned-corrections.js';
import { JsonRecordStore } from '../pre-execution/record-store.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { documentsOf } from '../understanding/construct-design.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { runExtension } from './composition-routes.js';
import { kindsOfDesign, releaseFor } from '../goals/goal-release.js';
import { ledgerStore } from './ledger-routes.js';
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import {
  asPipeline,
  executePlan,
  GOAL_KIND_WORDS,
  parseTemplate,
  scheduleWords,
  type AnyBoundPlan,
  type DesignRelease,
  type BoundPlan,
  type GoalTerms,
  type PlanChange,
  type PlanMessage,
  type RowChanges,
} from '@xo/understanding';
import { guessListNames, learnFromApprovedPlan, workspaceOrganisation } from '../organisation/organisation.js';
import { headerOf, type CapabilityUse } from '@xo/capability-registry';
import { workspaceCapabilities } from '../capabilities/means.js';
import { capabilityPlanFor, rowShapeOf } from '../capabilities/plan.js';
import { proposeNeeds } from '../capabilities/propose.js';
import { capabilityRuntime, lowerCapabilities } from '../capabilities/operations.js';
import { addDestination, listDestinations, removeDestination } from '../goals/destinations.js';
import { planMembers } from '../goals/members.js';
import { goalOutcome } from '../goals/outcome.js';
import { dryRunPlan, readTriggerState, recentRuns, recordRun, startPlanRun, writeTriggerState, type RunTrigger } from '../goals/runs.js';
import { planDelivery, planRetryOf } from '../goals/retry.js';
import {
  RUN_REF,
  TERMINAL,
  batchRetryItems,
  failureOf,
  itemCounts,
  readInterruptions,
  readRetry,
  retriesOf,
  writeRetry,
} from '../constructed/run-control.js';
import { classifyGoal, isProse, type ClassifyInput, type GoalClassification } from '../capabilities/classify.js';
import { observeGap } from '../capabilities/xo-proposals.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { goalPlanShape, lowerGoalPlan } from '../constructed/engine.js';
import { filingDrives } from '../source-connections/drive-filing.js';
import { planGoal } from '../goals/planner.js';
import {
  planOperations,
  readBatch as readBatchOf,
  readRunEvent,
  readSending,
  reportFile,
  runMessages,
  writeSending,
  type PlanContext,
} from '../goals/operations.js';
import { planWorkspace } from '../goals/workspace-view.js';
import { draftsDigest, planGuard, preparedDigest, shownDigest, useOfConfirm } from '../constructed/approval-binding.js';
import { routeApprovalsByDirectory, routingNoteOf } from '../approvals/directory-routing.js';

export type ConstructedKind = 'approval' | 'procedure' | 'plan';

export interface DesignTrace {
  readonly kind: ConstructedKind;
  readonly steps: readonly string[];
  readonly evidence: readonly string[];
  readonly warnings: readonly string[];
  readonly notBuilt: readonly string[];
  /** Approval: the requests' layout and columns, read again at every run. */
  readonly requests?: {
    readonly label: string;
    readonly keys: readonly string[];
    readonly key: string;
    readonly amount: string;
    readonly requester?: string;
    /** K9: the column naming each request's team. */
    readonly team?: string;
  };
  readonly extensionId?: string;
  /** Plan (ADR 0089): the bound plan the operations run, who proposed it, what was dropped and examples of what it drafts. */
  readonly plan?: AnyBoundPlan;
  readonly origin?: 'goal' | 'model';
  readonly dropped?: readonly string[];
  readonly preview?: readonly PlanMessage[];
  /** Plans (ADR 0090): the first rows it would work on today, and the alert it would send. */
  readonly table?: { readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly total: number };
  readonly alertPreview?: { readonly subject: string; readonly body: string };
  readonly modelNote?: string;
  /** ADR 0091: what the goal's words named in the plan; approving it teaches the words XO did not know. */
  readonly understood?: GoalTerms;
  /**
   * ADR 0092: the plan's capability steps (reads that add columns, changes for the rows their condition picks), and what XO
   * could not do and why. The steps' inputs and conditions are pinned with the design by its digest.
   */
  /** G5: what one run will cost and save, read from today's rows, with its assumptions. */
  readonly estimate?: DesignEstimate;
  readonly capabilities?: {
    readonly uses: readonly CapabilityUse[];
    readonly gaps: readonly {
      readonly clause: string;
      readonly capability?: string;
      readonly why: string;
      readonly alternative?: string;
    }[];
    readonly proposed: readonly { readonly clause: string; readonly why: string }[];
    /** G2d: the reads that run at the same time (none waits for another), as groups of use ids. */
    readonly together?: readonly (readonly string[])[];
  };
  /**
   * ADR 0095: whether this goal is a job for an installed XO, a workflow alone, or needs judgment no installed XO gives; the
   * factors it rests on, in words; and, when it is the last, the proposal (never more than a proposal) that records the gap.
   */
  readonly classification?: GoalClassification & { readonly proposalId?: string; readonly proposalStage?: string; readonly seen?: number };
  /** G2j: the kinds of goal it is, whether each is released in this instance, and whether it may be approved. */
  readonly release?: DesignRelease;
}

export interface WorkflowDesign {
  readonly designId: string;
  readonly goal: string;
  readonly name: string;
  readonly component: WorkflowComponent;
  readonly digest: string;
  readonly trace: DesignTrace;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly approved?: { readonly workflowId: string; readonly at: string; readonly by: string };
  /** G6: this design is an earlier one changed (in words, or in the editor), and what that changed. */
  readonly edit?: DesignEdit;
}

export interface DesignEdit {
  /** The design it changes. */
  readonly from: string;
  readonly at: string;
  readonly by: string;
  /** The person's words, when the change was asked for in words. */
  readonly instruction?: string;
  /** Who read the change: XO's reading of the words, the workspace's model (checked by XO), or the editor's fields. */
  readonly read: 'words' | 'model' | 'editor';
  /** What each part of the request was read as. */
  readonly understood: readonly string[];
  readonly changes: readonly PlanChange[];
  readonly rows: RowChanges;
  /** The workflow in use that approving this replaces, when the change began from one. */
  readonly replaces?: string;
}

export interface ConstructedWorkflow {
  readonly workflowId: string;
  readonly designId: string;
  readonly goal: string;
  readonly name: string;
  readonly component: WorkflowComponent;
  readonly digest: string;
  readonly trace: DesignTrace;
  readonly approvedAt: string;
  readonly approvedBy: string;
  readonly warningsAcknowledged: number;
  /** X10: the XO versions this workflow was moved to, by whom, after seeing what changed (the report's digest). */
  readonly upgrades?: readonly {
    readonly at: string;
    readonly by: string;
    readonly package: string;
    readonly from: string;
    readonly to: string;
    readonly report: string;
  }[];
  /** G6: the workflow this one replaced when its changed design was approved. */
  readonly replaces?: string;
  /** G6: the workflow that replaced this one; it no longer starts runs (runs it had started finish). */
  readonly replacedBy?: WorkflowReplacement;
}

export interface WorkflowReplacement {
  readonly workflowId: string;
  readonly designId: string;
  readonly at: string;
  readonly by: string;
}

/** A design's digest: its component, and for a plan the plan its operations run, so approving pins both. */
export const digestOf = (c: WorkflowComponent, plan?: AnyBoundPlan, capabilities?: DesignTrace['capabilities']): string =>
  createHash('sha256')
    .update(
      plan === undefined
        ? JSON.stringify(c)
        : JSON.stringify(
            capabilities === undefined || capabilities.uses.length === 0
              ? { component: c, plan }
              : { component: c, plan, uses: capabilities.uses },
          ),
    )
    .digest('hex');
/**
 * Designs are written once. Their approval is kept beside them, written exclusively: a design is approved at most once, even by
 * two people at the same moment, and every read says whether (and as which workflow) it was.
 */
class WorkflowDesignStore {
  private readonly records: JsonRecordStore<WorkflowDesign>;
  constructor(private readonly dir: string) {
    this.records = new JsonRecordStore<WorkflowDesign>(
      new LocalFsBlobStore(join(dir, 'workflow-designs')),
      /^wd_[0-9a-f]{24}$/,
      'workflow design',
    );
  }
  put(id: string, d: WorkflowDesign): Promise<void> {
    return this.records.put(id, d);
  }
  async get(id: string): Promise<WorkflowDesign> {
    const d = await this.records.get(id);
    const approved = await readFile(this.approvalFile(id), 'utf8')
      .then((t) => JSON.parse(t) as NonNullable<WorkflowDesign['approved']>)
      .catch(() => undefined);
    return approved !== undefined ? { ...d, approved } : d;
  }
  private approvalFile(id: string): string {
    if (!/^wd_[0-9a-f]{24}$/.test(id)) throw new NotFoundError(`workflow design "${id}"`);
    return join(this.dir, 'workflow-design-approvals', `${id}.json`);
  }
  /** Claims the design's one approval; refused when it was approved already. */
  async approve(id: string, approved: NonNullable<WorkflowDesign['approved']>): Promise<void> {
    await this.records.get(id);
    const f = this.approvalFile(id);
    await mkdir(join(f, '..'), { recursive: true });
    try {
      await writeFile(f, JSON.stringify(approved), { flag: 'wx' });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const was = (await this.get(id)).approved;
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `this design was approved as ${was?.workflowId ?? 'a workflow'}`);
    }
  }
  /** Gives the claim back when installing the workflow it named failed. */
  async withdrawApproval(id: string): Promise<void> {
    await rm(this.approvalFile(id), { force: true });
  }
}
export const designs = (w: WorkspaceRecord, c: WorkspaceDataConfig) => new WorkflowDesignStore(join(c.dataRootDir, w.workspaceId));
type WorkflowUpgradeEntry = NonNullable<ConstructedWorkflow['upgrades']>[number];

/**
 * A constructed workflow is written once, as approved, and never edited. X10: an upgrade a person approved to a new XO version is
 * kept beside it, and applied whenever the workflow is read: its pins move to the new version, its history says who moved it and
 * after which report, and its digest is of what now runs.
 */
class ConstructedWorkflowStore {
  private readonly records: JsonRecordStore<ConstructedWorkflow>;
  constructor(private readonly dir: string) {
    this.records = new JsonRecordStore<ConstructedWorkflow>(
      new LocalFsBlobStore(join(dir, 'constructed-workflows')),
      /^cwf_[0-9a-f]{24}$/,
      'constructed workflow',
    );
  }
  put(id: string, wf: ConstructedWorkflow): Promise<void> {
    return this.records.put(id, wf);
  }
  async get(id: string): Promise<ConstructedWorkflow> {
    return this.applied(await this.records.get(id));
  }
  async list(): Promise<readonly ConstructedWorkflow[]> {
    return Promise.all((await this.records.list()).map((wf) => this.applied(wf)));
  }
  private upgradesFile(id: string): string {
    if (!/^cwf_[0-9a-f]{24}$/.test(id)) throw new NotFoundError(`constructed workflow "${id}"`);
    return join(this.dir, 'constructed-workflow-upgrades', `${id}.json`);
  }
  /** Records an upgrade the person approved; the next read runs on it. */
  async upgrade(id: string, entry: WorkflowUpgradeEntry): Promise<ConstructedWorkflow> {
    await this.records.get(id);
    const f = this.upgradesFile(id);
    const had = await this.upgradesOf(id);
    await mkdir(join(f, '..'), { recursive: true });
    const tmp = `${f}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify([...had, entry]));
    await rename(tmp, f);
    return this.get(id);
  }
  private async upgradesOf(id: string): Promise<WorkflowUpgradeEntry[]> {
    return readFile(this.upgradesFile(id), 'utf8')
      .then((t) => JSON.parse(t) as WorkflowUpgradeEntry[])
      .catch(() => []);
  }
  private async applied(wf: ConstructedWorkflow): Promise<ConstructedWorkflow> {
    const ups = await this.upgradesOf(wf.workflowId);
    const replacedBy = await this.replacementOf(wf.workflowId);
    const withReplacement = (x: ConstructedWorkflow) => (replacedBy !== undefined ? { ...x, replacedBy } : x);
    if (ups.length === 0) return withReplacement(wf);
    let moved = wf;
    for (const u of ups) moved = repinned(moved, u.package, u.to);
    return withReplacement({ ...moved, digest: digestOf(moved.component, moved.trace.plan, moved.trace.capabilities), upgrades: ups });
  }
  private replacementFile(id: string): string {
    if (!/^cwf_[0-9a-f]{24}$/.test(id)) throw new NotFoundError(`constructed workflow "${id}"`);
    return join(this.dir, 'constructed-workflow-replacements', `${id}.json`);
  }
  private async replacementOf(id: string): Promise<WorkflowReplacement | undefined> {
    return readFile(this.replacementFile(id), 'utf8')
      .then((t) => JSON.parse(t) as WorkflowReplacement)
      .catch(() => undefined);
  }
  /**
   * G6: records that `id` is replaced. Written once (exclusively): a second replacement of the same workflow is refused, so two
   * changed versions approved at once cannot both take its place.
   */
  async replace(id: string, by: WorkflowReplacement): Promise<void> {
    await this.records.get(id);
    const f = this.replacementFile(id);
    await mkdir(join(f, '..'), { recursive: true });
    try {
      await writeFile(f, JSON.stringify(by), { flag: 'wx' });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
        const was = await this.replacementOf(id);
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the workflow this changes was replaced by ${was?.workflowId ?? 'a newer version'}: change the version in use`,
        );
      }
      throw e;
    }
  }
  /** G6: the version in use of a workflow: itself, or the last of the versions that replaced it. */
  async current(id: string): Promise<ConstructedWorkflow> {
    let wf = await this.get(id);
    for (let hops = 0; wf.replacedBy !== undefined && hops < 100; hops++) {
      const next = await this.get(wf.replacedBy.workflowId).catch(() => undefined);
      if (next === undefined) break;
      wf = next;
    }
    return wf;
  }
}
export const constructedWorkflowsStore = (w: WorkspaceRecord, c: WorkspaceDataConfig) =>
  new ConstructedWorkflowStore(join(c.dataRootDir, w.workspaceId));

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
/** G6: a replaced version's settings are no longer used; its changed version's are. */
const refuseReplaced = (wf: ConstructedWorkflow): void => {
  if (wf.replacedBy !== undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `this workflow was replaced by a changed version (${wf.replacedBy.workflowId}): its settings are changed there`,
    );
};
const today = () => new Date().toISOString().slice(0, 10);

/** A goal that sends something to people is a plan with an approval in it, not a workflow of who approves what. */
const MESSAGE_WORDS = /\b(?:send|sends|sending|e-?mail\w*|mail|share|forward|distribute|deliver|notify|remind\w*)\b/i;
const LEDGER_WORDS = /\b(?:chase\w*|chasers?|overdue|outstanding|owed|owing|dues?|follow[- ]?ups?|reconcil\w*)\b/i;
const sharesWords = (goal: string, e: ExtensionRecord): boolean => {
  const words = new Set(
    goal
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((x) => x.length >= 4),
  );
  return `${e.blueprint.goal} ${e.blueprint.name}`
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((x) => x.length >= 5 && words.has(x));
};

/** The extension a procedure works on: the installed one whose goal and name share the most words with the procedure's goal. */
function extensionFor(goal: string, exts: readonly ExtensionRecord[], needsFollowUp: boolean): ExtensionRecord | undefined {
  const words = new Set(
    goal
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((x) => x.length >= 4),
  );
  const score = (e: ExtensionRecord) =>
    `${e.blueprint.goal} ${e.blueprint.name} ${e.blueprint.goalWords.join(' ')}`
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((x) => x.length >= 4 && words.has(x)).length;
  return [...exts]
    .filter((e) => !needsFollowUp || e.blueprint.ledger.followUp !== undefined)
    .sort((a, b) => score(b) - score(a) || b.approvedAt.localeCompare(a.approvedAt))[0];
}

/** What XO does itself, for one constructed workflow's runs. */
function operations(deps: ConstructedEngineDeps, w: WorkspaceRecord, wf: ConstructedWorkflow, by: string): XoImplementation {
  const { dataConfig, env, audit, endpoints } = deps;
  const ctx = { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}), by };
  const ledgerOf = async (extensionId: string) => {
    const ext = await extensionStore(w, dataConfig).get(extensionId);
    if (ext === undefined) throw new NotFoundError('the extension this workflow works on is no longer installed');
    const store = ledgerStore(w, dataConfig);
    const d = await store.get(ext.ledgerId);
    if (d === undefined) throw new NotFoundError('the extension’s ledger is gone');
    return { store, d };
  };
  const plan =
    wf.trace.kind === 'plan' && wf.trace.plan !== undefined ? planOperations(planContextOf(deps, w, by), wf.workflowId, wf.trace.plan) : {};
  return {
    ...plan,
    run_extension: async (args) => {
      const r = await runExtension(ctx, String(args['extensionId']), typeof args['asOf'] === 'string' ? args['asOf'] : today());
      return { read: r.read, recorded: r.recorded, matched: r.matched, status: r.coverage.status };
    },
    draft_chasers: async (args) => {
      const { store, d } = await ledgerOf(String(args['extensionId']));
      const followUp = d.followUp;
      if (followUp === undefined) throw new Error('this ledger has no follow-up policy: nothing is chased');
      const at = new Date().toISOString();
      const drafted: { caseId: string; draftId: string; party: string; to: number }[] = [];
      const skipped: { party: string; why: string }[] = [];
      await store.appendCases(d.ledgerId, (ledger, cases) => {
        const st = ledgerState(ledger, d.policy, at.slice(0, 10));
        const events = [];
        for (const c of caseViews(cases, st, followUp, at.slice(0, 10))) {
          if (c.status === 'resolved') continue;
          // a draft already waiting for approval is the one to approve: never a second for the same case
          const waiting = c.drafts.find((x) => c.awaitingApproval.includes(x.draftId));
          if (waiting !== undefined) {
            drafted.push({ caseId: c.caseId, draftId: waiting.draftId, party: c.party, to: waiting.to.length });
            continue;
          }
          const r = draftChaser(c, st, followUp, d.policy.currency, at);
          if ('problem' in r) skipped.push({ party: c.party, why: r.problem });
          else {
            events.push(r);
            drafted.push({ caseId: c.caseId, draftId: r.draftId, party: c.party, to: r.to.length });
          }
        }
        return { events, result: undefined };
      });
      const summary =
        drafted.length === 0
          ? 'No chaser was drafted.'
          : `${drafted.length} chaser${drafted.length === 1 ? '' : 's'}: ${drafted.map((x) => `${x.party} (${x.to} recipient${x.to === 1 ? '' : 's'})`).join(', ')}.`;
      return {
        drafts: drafted.map((x) => ({ caseId: x.caseId, draftId: x.draftId })) as unknown as Json,
        count: drafted.length,
        summary: `${summary}${skipped.length > 0 ? ` Not drafted: ${skipped.map((x) => `${x.party} (${x.why})`).join('; ')}.` : ''}`,
      };
    },
    send_chasers: async (args) => {
      // the engine runs this only after the approval step said approved; checked again here, and only the drafts it showed
      if (args['decision'] !== 'approved') throw new Error('nothing is sent without an approval');
      const drafts = Array.isArray(args['drafts']) ? (args['drafts'] as { caseId: string; draftId: string }[]) : [];
      if (drafts.length === 0) return { sent: 0, outcomes: [] };
      const { store, d } = await ledgerOf(String(args['extensionId']));
      if (d.sending?.state !== 'on')
        return {
          sent: 0,
          outcomes: drafts.map((x) => ({ draftId: x.draftId, outcome: 'stopped', why: 'sending is switched off for this ledger' })),
        };
      const outcomes = await sendChasers(
        { ...ctx, ...(endpoints !== undefined ? { endpoints } : {}) },
        store,
        d.ledgerId,
        drafts.slice(0, 100),
      );
      return { sent: outcomes.filter((o) => o.outcome === 'sent').length, outcomes: outcomes as unknown as Json };
    },
    record_decision: async (args) => {
      const file = join(engineDir({ workspace: w, dataConfig, env }, `constructed/${wf.workflowId}`), 'decisions.jsonl');
      const id = String(args['id']);
      const existing = (await readFile(file, 'utf8').catch(() => ''))
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => JSON.parse(l) as { id: string; outcome: string })
        .find((x) => x.id === id);
      if (existing !== undefined) return { outcome: existing.outcome };
      const outcome =
        args['route'] === 'through'
          ? 'through: no approval needed under the rule'
          : args['decision'] === 'approved'
            ? 'approved'
            : 'rejected';
      await appendFile(
        file,
        `${JSON.stringify({
          id,
          amount: args['amount'],
          rule: args['rule'],
          approver: args['approver'],
          outcome,
          at: new Date().toISOString(),
        })}\n`,
      );
      return { outcome };
    },
  };
}

/** What a constructed workflow's runs need from the instance. */
export interface ConstructedEngineDeps {
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditService;
  readonly endpoints?: SendContext['endpoints'];
  readonly providerFor?: ProviderFactory;
}

export const planContextOf = (deps: ConstructedEngineDeps, w: WorkspaceRecord, by: string): PlanContext => ({
  workspace: w,
  dataConfig: deps.dataConfig,
  env: deps.env,
  ...(deps.audit !== undefined ? { audit: deps.audit } : {}),
  by,
  ...(deps.endpoints !== undefined ? { endpoints: deps.endpoints } : {}),
  ...(deps.providerFor !== undefined ? { providerFor: deps.providerFor } : {}),
});

/** One reason items were set aside, with how many and the first fifty. */
export interface SetAsideGroup {
  readonly reason: string;
  readonly kind: 'row' | 'message' | 'change';
  readonly count: number;
  readonly items: readonly {
    workflowId: string;
    name: string;
    runId: string;
    at: string;
    label: string;
    kind: 'row' | 'message' | 'change';
  }[];
}

/**
 * V7: every item a run of a workflow built from a goal set aside over the last `days` (a row it did not write to, a message that
 * bounced or failed, a change another system refused), grouped by why. The exceptions queue and the daily brief (A9) read this.
 */
export async function setAsideFor(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  by: string,
  days: number,
  now: Date = new Date(),
): Promise<{ since: string; total: number; groups: SetAsideGroup[] }> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  type SetAside = { workflowId: string; name: string; runId: string; at: string; label: string; kind: 'row' | 'message' | 'change' };
  const groups = new Map<string, { reason: string; kind: SetAside['kind']; count: number; items: SetAside[] }>();
  const add = (reason: string, item: SetAside) => {
    const key = `${item.kind}\u0000${reason}`;
    const g = groups.get(key) ?? { reason, kind: item.kind, count: 0, items: [] };
    g.count++;
    if (g.items.length < 50) g.items.push(item);
    groups.set(key, g);
  };
  const FAILED = new Set(['failed', 'bounced', 'uncertain', 'in_doubt']);
  const WORDS: Readonly<Record<string, string>> = {
    failed: 'the send failed',
    bounced: 'the message bounced',
    uncertain: 'XO cannot tell whether it was sent',
    in_doubt: 'XO cannot tell whether it was sent',
  };
  for (const wf of (await constructedWorkflowsStore(w, deps.dataConfig).list()).slice(0, 200)) {
    const recent = (await recentRuns(planContextOf(deps, w, by), wf.workflowId).catch(() => [])).filter((r) => r.at >= since).slice(0, 20);
    for (const r of recent) {
      const m = await runMessages(planContextOf(deps, w, by), wf.workflowId, r.runId).catch(() => undefined);
      if (m === undefined) continue;
      const base = { workflowId: wf.workflowId, name: wf.name, runId: r.runId, at: r.at };
      for (const n of m.notDrafted) add(n.why, { ...base, label: n.label, kind: 'row' });
      for (const d of m.drafts)
        if (FAILED.has(d.status)) add(('why' in d && d.why) || WORDS[d.status]!, { ...base, label: d.label, kind: 'message' });
      for (const c of m.calls)
        if (FAILED.has(c.status) || c.status === 'refused')
          add(('why' in c && c.why) || WORDS[c.status] || 'the other system refused it', { ...base, label: c.label, kind: 'change' });
      // G2g: a document that was not filed into the drive, or that XO cannot tell was filed as sent
      for (const f of m.filing?.files ?? [])
        if (f.status === 'failed' || f.status === 'unknown' || f.status === 'in_doubt')
          add(f.why ?? (f.status === 'failed' ? 'it was not filed into the drive' : 'XO cannot tell it was filed into the drive as sent'), {
            ...base,
            label: `${f.folder}/${f.name}`,
            kind: 'change',
          });
    }
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  return { since, total: list.reduce((n, g) => n + g.count, 0), groups: list };
}

/**
 * V9: the approvals one person may decide now in a workspace, with who has each and when it is due: theirs first, then the soonest
 * due, then the oldest. The tasks route and the daily brief (A9) read the same list.
 */
export async function tasksFor(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  me: string,
  now: Date = new Date(),
): Promise<Record<string, unknown>[]> {
  const admin = roleOf(w, me) === 'admin';
  const tasks: Record<string, unknown>[] = [];
  for (const wf of await constructedWorkflowsStore(w, deps.dataConfig).list()) {
    const engine = await constructedEngine(deps, w, wf, me, { id: me });
    const pending = await engine.runner.listApprovals();
    if (pending.length === 0) continue;
    const policy = await readPolicy(w, deps.dataConfig, wf.workflowId);
    const runs = await recentRuns(planContextOf(deps, w, me), wf.workflowId, 500);
    for (const a of pending) {
      const assigned = await assignmentOf(w, deps.dataConfig, wf.workflowId, a.runId, a.approvalId);
      const starter = runs.find((x) => x.runId === a.runId)?.by;
      if (!mayDecide(policy, { id: me, admin }, starter, assigned).ok) continue;
      const dueAt =
        policy?.dueHours !== undefined ? new Date(Date.parse(a.requestedAt) + policy.dueHours * 3_600_000).toISOString() : undefined;
      tasks.push({
        kind: 'approval',
        workflowId: wf.workflowId,
        workflow: wf.name,
        runId: a.runId,
        approvalId: a.approvalId,
        summary: a.summary,
        requestedAt: a.requestedAt,
        ...(dueAt !== undefined ? { dueAt, overdue: dueAt < now.toISOString() } : {}),
        ...(assigned !== undefined
          ? {
              assignedTo: assigned.to,
              escalated: assigned.why === 'escalated',
              ...(assigned.why === 'directory' ? { byDirectory: true } : {}),
            }
          : {}),
        ...(await routingNoteOf(deps.dataConfig, w, wf.workflowId, a.runId, a.approvalId).then((n) =>
          n?.unresolved !== undefined ? { routing: n.unresolved } : {},
        )),
        mine: assigned?.to === me,
      });
    }
  }
  // assigned to me first, then by due time (none last), then oldest first
  tasks.sort(
    (x, y) =>
      Number(y['mine']) - Number(x['mine']) ||
      String(x['dueAt'] ?? '9999').localeCompare(String(y['dueAt'] ?? '9999')) ||
      String(x['requestedAt']).localeCompare(String(y['requestedAt'])),
  );
  return tasks;
}

/**
 * The engine for one constructed workflow: its runner (every operation XO does for it, its capability connectors, leases, signed
 * approvals and emergency stops), its journal and its leases. ADR 0097: a plan's sends and changes after an approval are bound to
 * the digest the person approved. The routes and the scheduler's recovery of interrupted runs build it the same way.
 */
export async function constructedEngine(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  wf: ConstructedWorkflow,
  by: string,
  reviewer?: { id: string },
) {
  const pc = planContextOf(deps, w, by);
  // ADR 0092: a plan's capability steps, each declared integration its own connector; RT12: a cancel stops the changes not started
  let journal: { cancelRequest?(runId: string): Promise<unknown> } | undefined;
  const caps = capabilityRuntime(pc, wf.workflowId, wf.trace.capabilities?.uses ?? [], {
    ...(deps.endpoints?.egress !== undefined ? { egress: deps.endpoints.egress } : {}),
    cancelRequested: async (runId) => (await journal?.cancelRequest?.(runId)) !== undefined,
  });
  const plan = wf.trace.kind === 'plan' && wf.trace.plan !== undefined ? asPipeline(wf.trace.plan) : undefined;
  const engine = await engineRunner(
    { workspace: w, dataConfig: deps.dataConfig, env: deps.env },
    {
      scope: `constructed/${wf.workflowId}`,
      definitionId: wf.workflowId,
      component: wf.component,
      operations: { ...operations(deps, w, wf, by), ...caps.xo },
      connectors: caps.connectors,
      ...(reviewer !== undefined ? { reviewer } : {}),
      ...(plan !== undefined
        ? { guard: planGuard(pc, wf.workflowId, plan.destination, { filingOut: plan.filing?.drive !== undefined }) }
        : {}),
    },
  );
  journal = engine.store;
  return engine;
}

export function registerConstructedWorkflowRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
  endpoints?: SendContext['endpoints'],
  options: { readonly providerFactory?: ProviderFactory; readonly residency?: ResidencyPolicy } = {},
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  // the model that may help plan from a goal (ADR 0089): the same governed access as chat and Ask (ADR 0087)
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const planContext = (w: WorkspaceRecord, by: string): PlanContext => ({
    workspace: w,
    dataConfig,
    env,
    ...(audit !== undefined ? { audit } : {}),
    by,
    ...(endpoints !== undefined ? { endpoints } : {}),
    providerFor,
  });
  const body = async (req: ApiRequest) => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null) bad('the body must be an object');
    return b.value;
  };
  /** A body that may be absent (an empty POST): an empty object then. */
  const optionalBody = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) return {};
    if (b.value === null || b.value === undefined) return {};
    if (typeof b.value !== 'object' || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };

  // G6: a design changed in words or in the editor, as a new design that needs approval again
  registerDesignEditRoutes(router, { workspaceStore, dataConfig, env, providerFor });

  const engineDeps: ConstructedEngineDeps = {
    dataConfig,
    env,
    ...(audit !== undefined ? { audit } : {}),
    ...(endpoints !== undefined ? { endpoints } : {}),
    providerFor,
  };
  const engineFor = (w: WorkspaceRecord, wf: ConstructedWorkflow, by: string, reviewer?: { id: string }) =>
    constructedEngine(engineDeps, w, wf, by, reviewer);
  const runnerFor = async (w: WorkspaceRecord, wf: ConstructedWorkflow, by: string, reviewer?: { id: string }) =>
    (await engineFor(w, wf, by, reviewer)).runner;
  const engineCtx = (w: WorkspaceRecord) => ({ workspace: w, dataConfig, env });
  const planOf = (wf: ConstructedWorkflow) =>
    wf.trace.kind === 'plan' && wf.trace.plan !== undefined ? asPipeline(wf.trace.plan) : undefined;
  /** ADR 0097: what the person deciding `a` is shown, as one digest (for a plan, with everything its run prepared to send). */
  const digestShown = async (w: WorkspaceRecord, wf: ConstructedWorkflow, a: ApprovalRequest) => {
    // X9: a confirmation covers its own judgment's drafts and the person's changes to them
    const confirming = useOfConfirm(a.step);
    if (confirming !== undefined) return shownDigest(a, await draftsDigest(planContext(w, ''), wf.workflowId, a.runId, confirming));
    const plan = planOf(wf);
    return shownDigest(
      a,
      plan !== undefined ? await preparedDigest(planContext(w, ''), wf.workflowId, a.runId, plan.destination) : undefined,
    );
  };

  /** The requests an approval workflow's register has decided (a retry and a new run leave them out). */
  const decidedIds = async (w: WorkspaceRecord, wf: ConstructedWorkflow): Promise<Set<string>> =>
    new Set(
      (await readFile(join(engineDir(engineCtx(w), `constructed/${wf.workflowId}`), 'decisions.jsonl'), 'utf8').catch(() => ''))
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => {
          try {
            return (JSON.parse(l) as { id: string }).id;
          } catch {
            return '';
          }
        }),
    );

  /**
   * Starts a run of an approval or procedure workflow under an id chosen first, listed (with who started it, and what it retries)
   * before it starts, so a run whose process ends during its first steps is still shown and recovered (ADR 0097).
   */
  const startOther = async (
    w: WorkspaceRecord,
    wf: ConstructedWorkflow,
    by: string,
    inputs: Record<string, unknown>,
    trigger: RunTrigger,
    retry?: { readonly of: string; readonly items: readonly number[] },
  ) => {
    const runId = `run_${randomBytes(16).toString('hex')}`;
    const at = new Date().toISOString();
    if (retry !== undefined) await writeRetry(engineCtx(w), wf.workflowId, { runId, of: retry.of, items: retry.items, at, by });
    await recordRun(engineCtx(w), wf.workflowId, { runId, at, trigger, by, ...(retry !== undefined ? { retryOf: retry.of } : {}) });
    const runner = await runnerFor(w, wf, by);
    const r = await serially(`cwf:${wf.workflowId}`, () => runner.start({ inputs, runId }));
    return { runId: r.runId, state: r.state };
  };

  /**
   * Where a run stands: its state and outputs, what waits for a person (each with the digest of what they are shown), and, ADR
   * 0097, a cancel asked for, an interruption XO recovered it from, why it failed, how a batch's items ended, and what it retries.
   * With `detail`, also its retries and how much of it a retry would run again.
   */
  const view = async (
    w: WorkspaceRecord,
    wf: ConstructedWorkflow,
    engine: Awaited<ReturnType<typeof engineFor>>,
    runId: string,
    detail = false,
  ) => {
    const { runner, store } = engine;
    const status = await runner.status(runId);
    // a forEach run's items are runs of their own, named from the parent and the index
    const mine = new Set([runId, ...Array.from({ length: 500 }, (_, i) => itemRunId(runId, i))]);
    const pending = (await runner.listApprovals()).filter((a) => mine.has(a.runId));
    const ectx = engineCtx(w);
    const interrupted = (await readInterruptions(ectx, wf.workflowId)).get(runId);
    const retry = await readRetry(ectx, wf.workflowId, runId);
    // G9: the event that started it, with its fields (the run's inputs)
    const startedBy = detail && planOf(wf) !== undefined ? await readRunEvent(planContext(w, ''), wf.workflowId, runId) : undefined;
    const finished = TERMINAL.has(status.state);
    const entries = status.state === 'failed' || (detail && finished && wf.trace.kind === 'approval') ? await store.read(runId) : [];
    const failure = status.state === 'failed' ? failureOf(entries) : undefined;
    const items = itemCounts(status.outputs);
    const delivery = finished && planOf(wf) !== undefined ? await planDelivery(planContext(w, ''), wf.workflowId, runId) : undefined;
    let retriable: number | undefined;
    if (detail && finished) {
      const plan = planOf(wf);
      if (plan !== undefined) retriable = (await planRetryOf(planContext(w, ''), wf.workflowId, runId)).count;
      else if (wf.trace.kind === 'approval') {
        const started = entries.find((e) => e.type === 'run_started');
        retriable = batchRetryItems(
          {
            state: status.state,
            inputs: (started?.data['inputs'] ?? {}) as Record<string, unknown>,
            ...(status.outputs !== undefined ? { result: status.outputs } : {}),
          },
          'requests',
        ).length;
      }
    }
    // G2e: a run waiting for time (a plan's wait before sending) says until when
    let waitingUntil: string | undefined;
    if (status.state === 'waiting' && pending.length === 0) {
      const waits = (await store.read(runId)).filter((e) => e.type === 'wait_started' || e.type === 'step_succeeded');
      const open = waits.filter(
        (e) =>
          e.type === 'wait_started' &&
          !waits.some((x) => x.type === 'step_succeeded' && x.seq > e.seq && x.data['step'] === e.data['step']),
      );
      const until = open.at(-1)?.data['until'];
      if (typeof until === 'number') waitingUntil = new Date(until).toISOString();
    }
    // G13: once it has finished, the outcome against the goal itself, and what to do next
    const outcome =
      detail && finished && planOf(wf) !== undefined ? await goalOutcome(planContext(w, ''), wf, runId).catch(() => undefined) : undefined;
    return {
      runId,
      state: status.state,
      ...(outcome !== undefined ? { outcome } : {}),
      ...(waitingUntil !== undefined ? { waitingUntil } : {}),
      ...(startedBy !== undefined ? { event: startedBy } : {}),
      ...(status.outputs !== undefined ? { outputs: status.outputs } : {}),
      ...(status.escalation !== undefined ? { escalation: { code: status.escalation.code, reason: status.escalation.reason } } : {}),
      waitingFor: await Promise.all(
        pending.map(async (a) => ({
          runId: a.runId,
          approvalId: a.approvalId,
          step: a.step,
          summary: a.summary,
          digest: await digestShown(w, wf, a),
        })),
      ),
      ...(status.cancellation !== undefined
        ? {
            cancellation: {
              by: status.cancellation.by,
              at: status.cancellation.requestedAt,
              ...(status.cancellation.reason !== undefined ? { reason: status.cancellation.reason } : {}),
              applied: status.cancellation.applied,
            },
          }
        : {}),
      ...(interrupted !== undefined
        ? {
            interrupted: {
              at: interrupted.at,
              steps: interrupted.steps,
              lastActivityAt: interrupted.lastActivityAt,
              ...(interrupted.outcome !== undefined ? { outcome: interrupted.outcome } : {}),
              ...(interrupted.reason !== undefined ? { reason: interrupted.reason } : {}),
            },
          }
        : {}),
      ...(failure !== undefined ? { failure } : {}),
      ...(items !== undefined ? { items } : {}),
      ...(delivery !== undefined ? { delivery } : {}),
      ...(retry !== undefined ? { retryOf: retry.of } : {}),
      ...(detail ? { retries: await retriesOf(ectx, wf.workflowId, runId) } : {}),
      ...(retriable !== undefined ? { retriable } : {}),
    };
  };

  router.post('/workspaces/:workspaceId/workflow-designs', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'design a workflow' });
    const b = await body(req);
    const goal = b['goal'];
    if (typeof goal !== 'string' || goal.trim().length < 3 || goal.length > 500) bad('"goal" says what to set up, in a sentence');
    const g = goal as string;
    const by = callerIdentityId(req);
    const out: WorkflowDesign[] = [];
    const procedure = constructProcedure(g);
    const sendsOrChases = procedure.steps.some((s) => s.op === 'draft_chasers' || s.op === 'send_chasers');
    // a procedure over a ledger is for goals about what is owed and chasing it, or that name an installed workflow's own words;
    // any other goal is planned from XO's steps (ADR 0089)
    const exts = asksForProcedure(g) ? await extensionStore(w, dataConfig).list() : [];
    const aboutLedger = LEDGER_WORDS.test(g);
    const ext0 = asksForProcedure(g) ? extensionFor(g, exts, sendsOrChases) : undefined;
    const procedureFits = ext0 !== undefined && (aboutLedger || sharesWords(g, ext0));
    if (asksForProcedure(g) && (sendsOrChases || !asksForApproval(g)) && (procedureFits || aboutLedger)) {
      const ext = ext0;
      if (ext === undefined)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `this procedure works on records XO already keeps, and no installed workflow ${sendsOrChases ? 'has a ledger with follow-up' : 'fits'}. Set that up first (POST …/compositions, for example “keep track of what is owed and chase what is overdue”), then ask again.`,
        );
      const steps: ProcedureStepSpec[] = procedure.steps.map((s) =>
        s.op === 'approve'
          ? { op: 'approve', summary: 'Approve before XO goes on.' }
          : s.op === 'escalate'
            ? { op: 'escalate', target: s.target ?? 'the workspace’s reviewers', reason: s.from }
            : { op: s.op },
      );
      const component = lowerProcedure({ extensionId: ext!.extensionId, steps });
      const words: Record<string, string> = {
        run: `bring “${ext!.blueprint.name}” up to date with its new documents`,
        draft_chasers: 'draft a chaser for each overdue case that has an address',
        approve: 'a person approves what comes next, seeing exactly what it is',
        send_chasers: 'send exactly the approved chasers, only to the addresses in them',
        escalate: 'hand it to a person',
      };
      out.push({
        designId: `wd_${randomBytes(12).toString('hex')}`,
        goal: g,
        name: `Procedure: ${procedure.steps.map((s) => s.op.replace('_', ' ')).join(', then ')}`,
        component,
        digest: digestOf(component),
        trace: {
          kind: 'procedure',
          steps: procedure.steps.map(
            (s) =>
              `${words[s.op]}${s.op === 'escalate' && s.target !== undefined ? ` (${s.target})` : ''} — ${s.added === true ? s.from : `from “${s.from}”`}`,
          ),
          evidence: [`works on “${ext!.blueprint.name}” (${ext!.extensionId}), the installed workflow that fits the goal best`],
          warnings: procedure.warnings,
          notBuilt: procedure.notBuilt.map((c) => `“${c}”: XO has no operation for it`),
          extensionId: ext!.extensionId,
        },
        createdAt: new Date().toISOString(),
        createdBy: by,
      });
    } else if (asksForApproval(g) && (approvalRulesIn(g, '').length > 0 || !MESSAGE_WORDS.test(g))) {
      const rules: ApprovalRule[] = [...approvalRulesIn(g, `the goal says “${g.trim().slice(0, 160)}”`)];
      for (const c of await executableClaims(w, dataConfig, (c) => /\b(?:approv|sign[- ]?off|authori[sz])/i.test(c.text)).catch(() => []))
        rules.push(...approvalRulesIn(c.text, `approved knowledge ${c.id}`));
      const sources = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
      const current = sources.ok ? sources.value.filter((r) => r.retired === undefined) : [];
      const { docs } = await documentsOf(w, dataConfig, current);
      const r = constructApproval(docs, rules, g);
      if (r.outcome !== 'composed')
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `XO cannot build this approval workflow yet: ${r.why}. ${r.next}`);
      const p = r.plan;
      const header = (k: string) => p.requests.profile.columns.find((c) => c.key === k)?.header ?? k;
      const component = lowerApproval({
        bands: p.rules.map((x, i) => ({
          id: `rule_${i + 1}`,
          ...(x.above !== undefined ? { above: x.above } : {}),
          ...(x.upTo !== undefined ? { upTo: x.upTo } : {}),
          ...(x.approver !== undefined ? { approver: x.approver } : {}),
        })),
        register: 'decisions',
        maxItems: 500,
      });
      out.push({
        designId: `wd_${randomBytes(12).toString('hex')}`,
        goal: g,
        name: `Approval of ${p.requests.label.toLowerCase()}`,
        component,
        digest: digestOf(component),
        trace: {
          kind: 'approval',
          steps: [
            `for each request in ${p.requests.label}, the rule that covers its “${header(p.amount)}” decides`,
            'a request a rule sends to a person waits for a reviewer’s signed decision',
            'a request no rule covers is handed to a person, never let through',
            'every outcome is recorded in the decision register',
          ],
          evidence: p.evidence,
          warnings: [
            ...p.warnings,
            ...p.rules
              .filter((x) => x.approver !== undefined)
              .slice(0, 1)
              .map(
                () =>
                  'in XO, a person with the reviewer role decides each approval; the approver the rules name is shown on every step, so give that role to that person',
              ),
          ],
          notBuilt: [],
          requests: {
            label: p.requests.label,
            keys: [...p.requests.fingerprint.keys],
            key: p.key,
            amount: p.amount,
            ...(p.requester !== undefined ? { requester: p.requester } : {}),
            ...(p.team !== undefined ? { team: p.team } : {}),
          },
        },
        createdAt: new Date().toISOString(),
        createdBy: by,
      });
    }
    if (out.length === 0) {
      // ADR 0089: any other goal is planned from the steps XO runs itself, with the workspace's model when it may help
      const sources = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
      const base = await planWorkspace(w, dataConfig, sources.ok ? sources.value.filter((r) => r.retired === undefined) : []);
      const members = await planMembers(w, by);
      // ADR 0091: goals are read through what XO understands about the organisation; lists no name or person names are first
      // named by the workspace's model from their headers (once per layout), when a model is reachable
      let organisation = (await workspaceOrganisation(w, dataConfig, { ws: { ...base, members }, members })).model;
      if (organisation.entityTypes.some((e) => e.nameUninformative)) {
        const named = await guessListNames({ workspace: w, dataConfig, env, providerFor }, organisation);
        if (named > 0) organisation = (await workspaceOrganisation(w, dataConfig, { ws: { ...base, members }, members })).model;
      }
      const ws = {
        ...base,
        members,
        organisation,
        destinations: (await listDestinations({ workspace: w, dataConfig, env })).map((d) => ({
          id: d.destinationId,
          name: d.name,
          kind: d.kind,
        })),
        // G2g: the drives a sign-in may file documents into
        drives: (await filingDrives({ workspace: w, dataConfig }).catch(() => [])).map((d) => ({
          id: d.credentialId,
          name: d.name,
          provider: d.provider,
        })),
      };
      const tz = typeof b['timezone'] === 'string' && b['timezone'].length <= 64 ? b['timezone'] : 'UTC';
      let timezone = 'UTC';
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        timezone = tz;
      } catch {
        timezone = 'UTC';
      }
      const planned = await planGoal({ workspace: w, dataConfig, env, providerFor, goal: g, ws, timezone });
      // G5: the workspace's model's price, when the instance knows it
      const modelPrice = await workspaceModelPrice(w, dataConfig, env);
      // ADR 0092: what the goal needs beyond XO's own steps, and the means this workspace may use for it
      const { means, resolved } = await workspaceCapabilities({ workspace: w, dataConfig, env }, by);
      if (planned.designs.length === 0)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `XO could not plan this yet: ${planned.gap?.why ?? 'nothing in the workspace fits the goal'}. ${planned.gap?.next ?? ''}`.trim(),
        );
      // ADR 0093: clauses worded unlike anything XO reads are proposed by the workspace's model, once per goal, and checked
      const first = planned.designs[0]!;
      const reading = await proposeNeeds(
        { workspace: w, dataConfig, env, providerFor },
        { goal: g, rows: rowShapeOf(first.plan, first.batch.headers, organisation), means, resolved },
      );
      for (const designed of planned.designs) {
        const cp = capabilityPlanFor({
          goal: g,
          plan: designed.plan,
          headers: designed.batch.headers,
          ...(organisation !== undefined ? { org: organisation } : {}),
          means,
          resolved,
          needs: reading.needs,
        });
        // emails only to the rows a condition picks replace the plan's own email to every row
        const conditional = cp.uses.some((u) => u.capability === 'communication.email.send' && u.when !== undefined);
        const withoutMessage = (plan: BoundPlan): BoundPlan => {
          const { message: _m, ...rest } = plan;
          return rest;
        };
        const p =
          conditional && designed.plan.message !== undefined
            ? { ...designed, plan: withoutMessage(designed.plan), preview: [] as PlanMessage[] }
            : designed;
        const covered = (line: string) =>
          (/changing records/i.test(line) && cp.uses.some((u) => u.capability.startsWith('records.'))) ||
          (/payments/i.test(line) && cp.uses.some((u) => u.capability.startsWith('finance.'))) ||
          (/text messages/i.test(line) && cp.uses.some((u) => u.capability === 'communication.text.send')) ||
          (/signature/i.test(line) && cp.uses.some((u) => u.capability === 'documents.signature.request'));
        const lowered = await lowerCapabilities({ workspace: w, dataConfig, env }, cp.uses);
        const component = lowerGoalPlan({ ...goalPlanShape(p.plan), capabilities: lowered });
        const capabilities: NonNullable<DesignTrace['capabilities']> = {
          uses: cp.uses,
          gaps: cp.gaps.map((x) => ({
            clause: x.need.clause,
            ...(x.capability !== undefined ? { capability: x.capability } : {}),
            why: x.why,
            ...(x.alternative !== undefined ? { alternative: x.alternative } : {}),
          })),
          proposed: cp.proposed.map((x) => ({ clause: x.need.clause, why: x.why })),
          ...(runTogether(cp.uses).length > 0 ? { together: runTogether(cp.uses) } : {}),
        };
        // G5: what a run will cost and save, before anyone approves it
        const docChars = p.plan.stages.some((x) => x.op === 'judge' && x.files) ? await averageDocChars(ws, p.batch) : undefined;
        const estimate = estimatePlan({
          plan: p.plan,
          batch: p.batch,
          uses: cp.uses,
          ...(modelPrice !== undefined ? { price: modelPrice } : {}),
          ...(docChars !== undefined ? { docChars } : {}),
        });
        // ADR 0095: is this a job for an XO? read from the design itself, not from the goal's words
        const designId = `wd_${randomBytes(12).toString('hex')}`;
        const bound = p.plan as Partial<BoundPlan>;
        const classified = classifyGoal({
          uses: cp.uses,
          gaps: capabilities.gaps,
          stages: (bound.stages ?? []) as ClassifyInput['stages'],
          recurs: bound.triggers?.schedule !== undefined || bound.triggers?.onNew === true,
          changes:
            cp.uses.some((u) => u.kind === 'effect') ||
            bound.message?.send === true ||
            bound.destination !== undefined ||
            bound.alert !== undefined,
          uncovered: capabilities.proposed.map((x) => x.clause),
          columns: p.batch.headers.map((h) => ({ header: h, prose: isProse(p.batch.items.slice(0, 50).map((it) => it.values[h] ?? '')) })),
        });
        const proposal = await observeGap({ workspace: w, dataConfig }, classified, { designId, goal: g }, by);
        const classification = {
          ...classified,
          ...(proposal !== undefined
            ? { proposalId: proposal.proposalId, proposalStage: proposal.stage, seen: proposal.seenIn.length }
            : {}),
        };
        out.push({
          designId,
          goal: g,
          name: p.plan.name,
          component,
          digest: digestOf(component, p.plan, capabilities),
          trace: {
            kind: 'plan',
            estimate,
            steps: [
              ...p.steps,
              ...cp.uses.map(
                (u) =>
                  `${u.kind === 'read' ? 'Read' : 'Do'}: ${u.title} through ${u.means.name}${u.when !== undefined ? `, for rows where “${u.when.column}” is ${u.when.is}` : ''}`,
              ),
            ],
            evidence: [
              ...cp.said,
              ...reading.refused.map((x) => `“${x.clause}”: the workspace’s model proposed a reading XO did not keep (${x.why})`),
              ...(conditional && designed.plan.message !== undefined
                ? ['the email to every row is replaced by emails only to the rows each condition picks']
                : []),
              ...p.evidence,
              p.origin === 'model'
                ? 'the workspace’s model read the goal and proposed these steps; XO checked each one against the documents'
                : 'read from the goal’s own words',
            ],
            warnings: p.warnings,
            notBuilt: [
              ...p.notBuilt.filter((x) => !covered(x)),
              ...capabilities.gaps.map(
                (x) =>
                  `“${x.clause}”: ${x.why}${x.alternative !== undefined ? ` (XO can ${x.alternative.charAt(0).toLowerCase()}${x.alternative.slice(1)} instead)` : ''}`,
              ),
              ...capabilities.proposed.map((x) => x.why),
            ],
            plan: p.plan,
            ...(cp.uses.length > 0 || cp.gaps.length > 0 || cp.proposed.length > 0 ? { capabilities } : {}),
            origin: p.origin,
            dropped: p.dropped,
            preview: p.preview,
            table: {
              headers: p.batch.headers.slice(0, 8),
              rows: p.batch.items.slice(0, 5).map((it) => p.batch.headers.slice(0, 8).map((h) => (it.values[h] ?? '').slice(0, 120))),
              total: p.batch.items.length,
            },
            ...(p.batch.alert !== undefined
              ? { alertPreview: { subject: p.batch.alert.subject, body: p.batch.alert.body.slice(0, 2000) } }
              : {}),
            ...(planned.modelNote !== undefined ? { modelNote: planned.modelNote } : {}),
            ...(p.understood !== undefined ? { understood: p.understood } : {}),
            classification,
          },
          createdAt: new Date().toISOString(),
          createdBy: by,
        });
      }
    }
    // G2j: each design says which kinds of goal it is and whether they are released here
    const proposed = out.map((d) => ({ ...d, trace: { ...d.trace, release: releaseFor(kindsOfDesign(d.trace), env) } }));
    for (const d of proposed) await designs(w, dataConfig).put(d.designId, d);
    await recordAudit(req, w, dataConfig, {
      event: 'workflow_design.proposed',
      result: 'succeeded',
      target: { kind: 'workflow-design', id: proposed[0]!.designId },
      detail: {
        designs: proposed.length,
        kind: proposed[0]!.trace.kind,
        warnings: proposed[0]!.trace.warnings.length,
        unreleased: proposed[0]!.trace.release.kinds.filter((k) => !k.released).length,
      },
    });
    return json(201, { designs: proposed });
  });

  /**
   * G4: a dry run of a design, before approval: every row it would work on now, every email exactly as drafted, every change it
   * would make for each row and every call it would place; nothing is sent, changed or called. What it cannot show is listed.
   */
  router.post('/workspaces/:workspaceId/workflow-designs/:designId/dry-run', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'dry-run a workflow design' });
    const d = await designs(w, dataConfig).get(req.params['designId'] ?? '');
    const today = new Date().toISOString().slice(0, 10);
    if (d.trace.kind !== 'plan' || d.trace.plan === undefined)
      return json(200, {
        dryRun: {
          state: 'not_run',
          asOf: today,
          cannotPreview: [
            'this kind of design reads its requests when it runs (an approval flow or a ledger); its first run shows them, and nothing leaves before a person approves',
          ],
        },
      });
    const by = callerIdentityId(req);
    const r = await serially(`dry:${d.designId}`, () =>
      dryRunPlan(planContext(w, by), { workflowId: `dry_${d.designId.slice(3)}`, component: d.component, trace: d.trace as never }, today),
    );
    await recordAudit(req, w, dataConfig, {
      event: 'workflow_design.dry_run',
      result: 'succeeded',
      target: { kind: 'workflow-design', id: d.designId },
      detail: {
        rows: r.rows.total,
        messages: r.messages.length,
        changes: r.changes.length,
        calls: r.wouldCall.length,
        notShown: r.cannotPreview.length,
      },
    });
    return json(200, { dryRun: r });
  });

  router.post('/workspaces/:workspaceId/workflow-designs/:designId/approve', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'approve a constructed workflow' });
    const d = await designs(w, dataConfig).get(req.params['designId'] ?? '');
    const b = await body(req);
    if (b['digest'] !== d.digest) bad('"digest" must be the digest of the design you reviewed');
    if (d.approved !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, `this design was approved as ${d.approved.workflowId}`);
    if (d.trace.warnings.length > 0 && b['acknowledgeWarnings'] !== true)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `this design has points to check: ${d.trace.warnings.join('; ')}. Check them, then approve with acknowledgeWarnings: true`,
      );
    // G2j: a kind of goal not yet released is refused here when the instance enforces its release gate (read now, not when designed)
    const release = releaseFor(kindsOfDesign(d.trace), env);
    if (!release.approvable) {
      const held = release.kinds.filter((k) => !k.released);
      await recordAudit(req, w, dataConfig, {
        event: 'workflow_design.release_refused',
        result: 'denied',
        target: { kind: 'workflow-design', id: d.designId },
        detail: { kinds: held.length },
      });
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `this instance releases a kind of goal only after it passes its own test of real goals, and ${held
          .map((k) => `${GOAL_KIND_WORDS[k.kind]} has not (${k.why})`)
          .join('; ')}: it cannot be approved here yet`,
      );
    }
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const store = constructedWorkflowsStore(w, dataConfig);
    // G6: a changed version of a workflow in use takes its place: approved once, over the version still in use, never past a stop
    const replaces = d.edit !== undefined ? await workflowChangedBy(w, dataConfig, d) : undefined;
    const workflowId = `cwf_${randomBytes(12).toString('hex')}`;
    const install = async () => {
      if (replaces !== undefined) {
        const old = await store.get(replaces);
        if (old.replacedBy !== undefined)
          throw new XoError(
            ErrorCode.PRECONDITION_FAILED,
            `the workflow this changes was replaced by ${old.replacedBy.workflowId} since: change the version in use`,
          );
        const stopped = (await readStops(dataConfig.dataRootDir, w.workspaceId)).find(
          (x) => x.scope === 'workflow' && x.target === replaces,
        );
        if (stopped !== undefined)
          throw new XoError(
            ErrorCode.PRECONDITION_FAILED,
            'an emergency stop holds the workflow this replaces: lift it first, so the changed version does not start past it',
          );
      }
      // the design's one approval is claimed first: a second approval at the same moment is refused, never installed twice
      await designs(w, dataConfig).approve(d.designId, { workflowId, at, by });
      if (replaces !== undefined)
        await store.replace(replaces, { workflowId, designId: d.designId, at, by }).catch(async (e: unknown) => {
          await designs(w, dataConfig).withdrawApproval(d.designId);
          throw e;
        });
      const wf: ConstructedWorkflow = {
        workflowId,
        designId: d.designId,
        goal: d.goal,
        name: d.name,
        component: d.component,
        digest: d.digest,
        trace: { ...d.trace, release },
        approvedAt: at,
        approvedBy: by,
        warningsAcknowledged: d.trace.warnings.length,
        ...(replaces !== undefined ? { replaces } : {}),
      };
      await store.put(wf.workflowId, wf);
      if (replaces !== undefined) {
        // what the person set on the workflow in use carries over: paused or not, its sending connection, the documents it has
        // already seen, and the events waiting for it
        const ctx = planContext(w, by);
        const triggers = await readTriggerState(ctx, replaces);
        if (triggers !== undefined)
          await writeTriggerState(ctx, workflowId, {
            ...(triggers.paused === true ? { paused: true } : {}),
            ...(triggers.lastSlot !== undefined ? { lastSlot: triggers.lastSlot } : {}),
            ...(triggers.lastSeenAt !== undefined ? { lastSeenAt: triggers.lastSeenAt } : {}),
            watchingSince: at,
          });
        const sending = await readSending(ctx, replaces);
        if (sending !== undefined) await writeSending(ctx, workflowId, sending);
        let moved = 0;
        for (let e = await takeNextEvent(ctx, replaces); e !== undefined; e = await takeNextEvent(ctx, replaces)) {
          const { id: _id, at: _at, ...event } = e;
          const q = await enqueueEvent(ctx, workflowId, event);
          if (q.queued) moved++;
        }
        await recordAudit(req, w, dataConfig, {
          event: 'constructed_workflow.replaced',
          result: 'succeeded',
          target: { kind: 'constructed-workflow', id: replaces },
          detail: { by: workflowId, designId: d.designId, eventsMoved: moved },
        });
      }
      return wf;
    };
    const wf = replaces !== undefined ? await serially(`replace:${w.workspaceId}:${replaces}`, install) : await install();
    await recordAudit(req, w, dataConfig, {
      event: 'workflow_design.approved',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { designId: d.designId, kind: d.trace.kind, warningsAcknowledged: wf.warningsAcknowledged },
    });
    // ADR 0091: the words the goal used for what the plan reads and attaches are now the organisation's, said by the approver
    if (d.trace.understood !== undefined) {
      const principal = requirePrincipal(req);
      const learned = await learnFromApprovedPlan(
        w,
        dataConfig,
        { id: principal.id, kind: principal.kind },
        { terms: d.trace.understood, workflowId: wf.workflowId },
      ).catch((e: unknown) => {
        process.stderr.write(`[xo-api] learning words from ${wf.workflowId} failed: ${e instanceof Error ? e.message : String(e)}\n`);
        return [] as string[];
      });
      if (learned.length > 0)
        await recordAudit(req, w, dataConfig, {
          event: 'organisation.learned',
          result: 'succeeded',
          target: { kind: 'constructed-workflow', id: wf.workflowId },
          detail: { statements: learned.length },
        });
    }
    return json(201, { workflow: wf });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { workflows: await constructedWorkflowsStore(w, dataConfig).list() });
  });

  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'run a constructed workflow' });
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const b = await body(req);
    const asOf = typeof b['asOf'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b['asOf']) ? b['asOf'] : today();
    const by = callerIdentityId(req);
    let inputs: Record<string, unknown>;
    if (wf.trace.kind === 'approval') {
      // the requests: every row of the documents with the requests' layout, less those the register has already decided
      const rq = wf.trace.requests!;
      const listed = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
      const { docs } = await documentsOf(w, dataConfig, listed.ok ? listed.value.filter((r) => r.retired === undefined) : []);
      const ds = groupDatasets(docs).filter((d) => layoutSimilarity(d.fingerprint.keys, rq.keys) >= 0.8);
      const decided = await decidedIds(w, wf);
      const items = new Map<string, Record<string, unknown>>();
      for (const d of ds) {
        const ids = d.values[rq.key] ?? [];
        const amounts = d.values[rq.amount] ?? [];
        const who = rq.requester !== undefined ? (d.values[rq.requester] ?? []) : [];
        const teams = rq.team !== undefined ? (d.values[rq.team] ?? []) : [];
        ids.forEach((id, i) => {
          const v = id.value.trim();
          const a = amountNumber(amounts[i]?.value ?? '');
          if (v === '' || decided.has(v) || items.has(v)) return;
          // a request with no amount is still a request: no rule can be applied to it, so it goes to a person. RT17: its amount is
          // null (no number), which the rules refuse to compare and the engine holds for a person; a stand-in number such as -1
          // would be compared as one and pass under the lowest band unapproved
          const team = teams[i]?.value.trim();
          items.set(v, {
            id: v,
            amount: a ?? null,
            ...(who[i] !== undefined ? { requester: who[i]!.value } : {}),
            ...(team !== undefined && team !== '' ? { team } : {}),
          });
        });
      }
      if (items.size === 0) return json(200, { run: null, why: 'there are no requests XO has not decided yet' });
      inputs = { requests: [...items.values()].slice(0, 500) };
    } else inputs = { asOf };
    // G14: a stop on it or what it calls, or no sending connection with room left today, refuses the start before a run exists
    try {
      await enforceStartChecks(dataConfig.dataRootDir, w.workspaceId, wf);
    } catch (e) {
      if (e instanceof StartRefusedError)
        await recordAudit(req, w, dataConfig, {
          event: 'constructed_workflow.start_refused',
          result: 'denied',
          target: { kind: 'constructed-workflow', id: wf.workflowId },
          detail: { reason: e.reason },
        });
      throw e;
    }
    // every run is recorded with who started it (ADR 0090), before it starts (ADR 0097), like the ones a schedule starts
    const r =
      wf.trace.kind === 'plan' && wf.trace.plan !== undefined
        ? await startPlanRun(planContext(w, by), wf, 'person', asOf)
        : await startOther(w, wf, by, inputs, 'person');
    const engine = await engineFor(w, wf, by);
    // K9: each waiting approval goes to the person its rule means, when the workspace's directory can tell (a batch's approvals are
    // its items' own runs; never fails the start)
    if (wf.trace.kind === 'approval')
      await routeApprovalsByDirectory(dataConfig, w, wf.workflowId, await engine.runner.listApprovals()).catch(() => undefined);
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.run_started',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: {
        runId: r.runId,
        state: r.state,
        ...(wf.trace.kind === 'approval' ? { requests: (inputs['requests'] as unknown[]).length } : {}),
      },
    });
    return json(201, { run: await view(w, wf, engine, r.runId, true) });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const engine = await engineFor(w, wf, callerIdentityId(req));
    const runId = req.params['runId'] ?? '';
    if (!RUN_REF.test(runId)) throw new NotFoundError('no such run');
    try {
      await engine.runner.status(runId);
    } catch {
      throw new NotFoundError('no such run');
    }
    return json(200, { run: await view(w, wf, engine, runId, true) });
  });

  // A1: a run's progress as server-sent events: its state each time it changes (reading, deciding, waiting for approval, done),
  // for up to five minutes; a client reconnects for more
  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/events', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const engine = await engineFor(w, wf, callerIdentityId(req));
    const runId = req.params['runId'] ?? '';
    if (!RUN_REF.test(runId)) throw new NotFoundError('no such run');
    try {
      await engine.runner.status(runId);
    } catch {
      throw new NotFoundError('no such run');
    }
    const out = new PassThrough();
    let closed = false;
    out.on('close', () => {
      closed = true;
    });
    void (async () => {
      const until = Date.now() + 5 * 60_000;
      let last = '';
      try {
        while (!closed && Date.now() < until) {
          const v = (await view(w, wf, engine, runId, false)) as { state?: string } & Record<string, unknown>;
          const now = JSON.stringify(v);
          if (now !== last) {
            last = now;
            out.write(`event: run\ndata: ${JSON.stringify(scrubResponseBody(v))}\n\n`);
          }
          if (v.state === 'completed' || v.state === 'failed' || v.state === 'cancelled') break;
          await new Promise((r) => setTimeout(r, 1000));
        }
      } catch {
        out.write(`event: error\ndata: ${JSON.stringify({ message: 'the run could not be read' })}\n\n`);
      } finally {
        out.end();
      }
    })();
    return {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
      body: new StreamBody(out),
    };
  });

  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/approvals/:approvalId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'decide a step of a constructed workflow' });
    await requireRecentAuthentication(req, w, dataConfig, 'decide a step of a constructed workflow');
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const b = await body(req);
    const action = b['action'];
    if (action !== 'approve' && action !== 'reject') bad('"action" is approve or reject');
    // ADR 0097: a decision names what the person was shown; anything else is not what they decided
    const digest = b['digest'];
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))
      bad('"digest" is the digest of what you were shown: the run’s waitingFor gives it with each approval');
    const reviewerId = callerIdentityId(req);
    const engine = await engineFor(w, wf, reviewerId, { id: reviewerId });
    const runId = req.params['runId'] ?? '';
    const approvalId = req.params['approvalId'] ?? '';
    const request = (await engine.runner.listApprovals()).find((a) => a.runId === runId && a.approvalId === approvalId);
    if (request === undefined) throw new NotFoundError(`no pending approval ${approvalId} on run ${runId}`);
    if ((await digestShown(w, wf, request)) !== digest) {
      await recordAudit(req, w, dataConfig, {
        event: 'constructed_workflow.decision_refused',
        result: 'denied',
        target: { kind: 'constructed-workflow', id: wf.workflowId },
        detail: { runId, action: action as string, why: 'changed_since_shown' },
      });
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'what this approval covers has changed since you looked (a draft, a recipient, a file, the sending account or a prepared change); nothing was decided. Open the run again and decide on what it shows now',
      );
    }
    // V2: who may decide, and how many must approve
    const policy = await readPolicy(w, dataConfig, wf.workflowId);
    const assigned = await assignmentOf(w, dataConfig, wf.workflowId, runId, approvalId);
    const starter = (await recentRuns(planContext(w, reviewerId), wf.workflowId, 500)).find((x) => x.runId === runId)?.by;
    const allowed = mayDecide(policy, { id: reviewerId, admin: roleOf(w, reviewerId) === 'admin' }, starter, assigned);
    if (!allowed.ok) {
      await recordAudit(req, w, dataConfig, {
        event: 'constructed_workflow.decision_refused',
        result: 'denied',
        target: { kind: 'constructed-workflow', id: wf.workflowId },
        detail: { runId, action: action as string, why: allowed.reason },
      });
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, allowed.why, { context: { reason: allowed.reason } });
    }
    const quorum = policy?.quorum ?? 1;
    if (action === 'approve' && quorum > 1) {
      const votes = (await votesOf(w, dataConfig, wf.workflowId, runId, approvalId)).filter((v) => v.digest === digest);
      if (votes.some((v) => v.by === reviewerId))
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'you have already approved this; another person must approve it too', {
          context: { reason: 'already_voted' },
        });
      await addVote(w, dataConfig, wf.workflowId, runId, approvalId, {
        by: reviewerId,
        digest: digest as string,
        at: new Date().toISOString(),
      });
      const have = votes.length + 1;
      if (have < quorum) {
        await recordAudit(req, w, dataConfig, {
          event: 'constructed_workflow.vote_recorded',
          result: 'succeeded',
          target: { kind: 'constructed-workflow', id: wf.workflowId },
          detail: { runId, have, need: quorum },
        });
        return json(202, {
          run: await view(w, wf, engine, runId, true),
          votes: { have, need: quorum, by: [...votes.map((v) => v.by), reviewerId] },
        });
      }
    }
    let r;
    try {
      r = await serially(`cwf:${wf.workflowId}`, () =>
        decide({ workspace: w, dataConfig, env }, engine.runner, {
          runId,
          approvalId,
          reviewerId,
          action: action as 'approve' | 'reject',
          subject: digest as string,
          ...(typeof b['comment'] === 'string' ? { comment: b['comment'].slice(0, 2000) } : {}),
        }),
      );
    } catch (e) {
      if (e instanceof Error && /no pending approval/.test(e.message)) throw new NotFoundError(e.message);
      if (e instanceof ApprovalError && e.code === 'ALREADY_DECIDED') throw new XoError(ErrorCode.PRECONDITION_FAILED, e.message);
      throw e;
    }
    // X9: confirming drafted answers with some changed corrects those drafts; X11: approving agrees with the rest the run carried
    const confirming = useOfConfirm(request.step);
    if (action === 'approve' && confirming !== undefined) {
      const caps = await readCapabilityRun(planContext(w, reviewerId), wf.workflowId, runId);
      const drafted = caps.drafted?.[confirming] ?? {};
      const changed = Object.entries(caps.changes?.[confirming] ?? {})
        .filter(([k, ch]) => drafted[k] !== undefined && drafted[k]!.verdict !== ch.verdict)
        .map(([k]) => Number(k));
      await correctDrafts(w, dataConfig, runId, confirming, changed, new Date().toISOString()).catch(() => 0);
    }
    if (action === 'approve') await agreeWithRun(w, dataConfig, runId, new Date().toISOString()).catch(() => 0);
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.decided',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { runId, action: action as string, state: r.state },
    });
    // the decision may be on one item of a batch: the view is of the run the item belongs to
    const parent = (await engine.runner.status(runId).catch(() => undefined)) !== undefined ? runId : r.runId;
    return json(200, { run: await view(w, wf, engine, parent, true) });
  });

  // X9: the answers a model drafted for a person to confirm, on each step that needs one, with the person's changes so far
  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/drafts', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runId = req.params['runId'] ?? '';
    if (!/^run_[0-9a-f]{8,64}$/.test(runId)) bad('a run id');
    const c = planContext(w, callerIdentityId(req));
    const batch = await readBatchOf(c, wf.workflowId, runId).catch(() => undefined);
    if (batch === undefined) throw new NotFoundError(`no run ${runId} of this workflow`);
    const caps = await readCapabilityRun(c, wf.workflowId, runId);
    const engine = await engineFor(w, wf, callerIdentityId(req));
    const pending = (await engine.runner.listApprovals()).filter((a) => a.runId === runId);
    const uses = (wf.trace.capabilities?.uses ?? []).filter((u) => caps.drafted?.[u.id] !== undefined);
    return json(200, {
      runId,
      drafts: uses.map((u) => {
        const drafted = caps.drafted?.[u.id] ?? {};
        const changes = caps.changes?.[u.id] ?? {};
        const waiting = pending.find((a) => useOfConfirm(a.step) === u.id);
        const settled = caps.settled?.[u.id];
        return {
          use: u.id,
          step: u.title,
          xo: `${u.means.package?.name ?? ''}@${u.means.package?.version ?? ''}`,
          waiting: waiting !== undefined,
          ...(settled !== undefined ? { settled } : {}),
          rows: Object.entries(drafted)
            .map(([k, d]) => ({
              row: Number(k),
              label: batch.batch.items[Number(k)]?.label ?? `row ${Number(k) + 1}`,
              draft: { verdict: d.verdict, answer: d.answer, basis: d.basis, by: d.by },
              facts: d.facts,
              ...(changes[k] !== undefined ? { change: changes[k] } : {}),
            }))
            .sort((a, b) => a.row - b.row),
        };
      }),
    });
  });

  // X9: a person changes one drafted answer before confirming the drafts (or puts the draft back); only while they wait for one
  router.put('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/drafts/:use/rows/:row', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'change a drafted answer' });
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runId = req.params['runId'] ?? '';
    const use = req.params['use'] ?? '';
    const row = Number(req.params['row']);
    if (!/^run_[0-9a-f]{8,64}$/.test(runId) || !Number.isInteger(row) || row < 0 || row > 100_000 || !/^[A-Za-z0-9_-]{1,80}$/.test(use))
      bad('a run id, a step and a row number');
    const b = await body(req);
    const verdict = b['verdict'];
    const note = b['note'];
    if (verdict !== 'yes' && verdict !== 'no' && verdict !== 'unsure') bad('"verdict" is yes, no or unsure');
    if (note !== undefined && (typeof note !== 'string' || note.length > 1000)) bad('"note" says why, in at most 1,000 characters');
    const by = callerIdentityId(req);
    const engine = await engineFor(w, wf, by);
    const waiting = (await engine.runner.listApprovals()).some((a) => a.runId === runId && useOfConfirm(a.step) === use);
    if (!waiting)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'these drafts are not waiting for a person: they were confirmed, not confirmed, or never drafted',
      );
    const c = planContext(w, by);
    const draft = (await readCapabilityRun(c, wf.workflowId, runId)).drafted?.[use]?.[String(row)];
    if (draft === undefined) throw new NotFoundError(`no drafted answer on row ${row} for this step`);
    const text = typeof note === 'string' && note.trim() !== '' ? note.trim() : undefined;
    // the draft as it was, with no note, is no change
    const change: DraftChange | undefined =
      verdict === draft.verdict && text === undefined
        ? undefined
        : { verdict: verdict as DraftChange['verdict'], ...(text !== undefined ? { note: text } : {}), by, at: new Date().toISOString() };
    await serially(`cwf:${wf.workflowId}`, () => writeDraftChange(c, wf.workflowId, runId, use, row, change));
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.draft_changed',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { runId, use, row, from: draft.verdict, to: change?.verdict ?? draft.verdict, restored: change === undefined },
    });
    return json(200, { runId, use, row, draft: { verdict: draft.verdict }, ...(change !== undefined ? { change } : {}) });
  });

  // X11: a person overrides what an XO decided on one row of a run (its quality counts it); the run's own columns are not changed
  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/rows/:row/override', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'override an XO decision' });
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runId = req.params['runId'] ?? '';
    const row = Number(req.params['row']);
    if (!/^run_[0-9a-f]{8,64}$/.test(runId) || !Number.isInteger(row) || row < 0 || row > 100_000) bad('a run id and a row number');
    // X8: optionally, what the outcome should have been (and why), kept as a correction a next version is proposed from
    const b = await optionalBody(req);
    const outcome = b['outcome'];
    const note = b['note'];
    const step = b['use'];
    if (outcome !== undefined && (typeof outcome !== 'string' || outcome.trim() === '' || outcome.length > 200))
      bad('"outcome" is what the XO should have decided (at most 200 characters)');
    if (note !== undefined && (typeof note !== 'string' || note.length > 1000)) bad('"note" says why, in at most 1,000 characters');
    if (step !== undefined && typeof step !== 'string') bad('"use" names the step of the workflow that decided');
    const at = new Date().toISOString();
    let correction: XoCorrection | undefined;
    if (typeof outcome === 'string') {
      const c = planContext(w, callerIdentityId(req));
      const lines = (await readExplanations(c, wf.workflowId, runId, { from: row, limit: 1 })).filter(
        (l) => step === undefined || l.use === step,
      );
      if (lines.length === 0) throw new NotFoundError(`no XO decision on row ${row} of run ${runId}`);
      if (lines.length > 1)
        bad(`row ${row} was decided by ${lines.length} steps (${lines.map((l) => l.use).join(', ')}): "use" names the one corrected`);
      const line = lines[0]!;
      const use = (wf.trace.capabilities?.uses ?? []).find((u) => u.id === line.use);
      const ref = use?.means.package;
      const at_ = line.xo.lastIndexOf('@');
      const [name, version] = [line.xo.slice(0, at_), line.xo.slice(at_ + 1)];
      const content = ref !== undefined ? await installedContent({ workspace: w, dataConfig }, name, version) : undefined;
      const tree = (parseTrees(content?.trees) ?? []).find((t) => t.id === ref?.tree);
      if (ref === undefined || tree === undefined)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `${line.xo} is no longer installed here: its decision cannot be corrected`);
      // only the XO's own decision is corrected: a row its safety rules or the organisation's rules withheld, or that it could not
      // decide, is not a correction of its expertise (those rules are changed where they are written)
      if (!line.decided)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the XO did not decide row ${row} (${line.withheld ?? 'withheld'}): only a decision it made can be corrected`,
        );
      const outcomes = answersOf(tree);
      const shouldBe = outcome.trim();
      if (!outcomes.includes(shouldBe))
        bad(`“${shouldBe}” is not an answer this decision gives: one of ${outcomes.map((o) => `“${o}”`).join(', ')}`);
      const was = answerOfColumns(tree, line.answer);
      if (was === shouldBe) bad(`the XO decided “${was}” on this row: there is nothing to correct`);
      const byHeader = new Map(tree.inputs.map((i) => [headerOf(i.name), i.name]));
      const facts = Object.fromEntries(
        Object.entries(line.facts).flatMap(([h, v]) => (byHeader.has(h) && v !== '' ? [[byHeader.get(h)!, v]] : [])),
      );
      correction = await recordCorrection(w, dataConfig, {
        package: name,
        version,
        treeId: tree.id,
        workflowId: wf.workflowId,
        runId,
        row,
        facts,
        was,
        shouldBe,
        ...(typeof note === 'string' && note.trim() !== '' ? { note: note.trim() } : {}),
        by: callerIdentityId(req),
        at,
      });
    }
    const n = await overrideRow(w, dataConfig, runId, row, at);
    if (n === 0 && correction === undefined) throw new NotFoundError(`no XO decision on row ${row} of run ${runId}`);
    await recordAudit(req, w, dataConfig, {
      event: 'xo.decision_overridden',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: {
        runId,
        row,
        decisions: n,
        ...(correction !== undefined ? { correction: correction.correctionId, xo: `${correction.package}@${correction.version}` } : {}),
      },
    });
    return json(200, {
      overridden: n,
      runId,
      row,
      ...(correction !== undefined
        ? {
            correction: {
              correctionId: correction.correctionId,
              xo: `${correction.package}@${correction.version}`,
              was: correction.was,
              shouldBe: correction.shouldBe,
            },
          }
        : {}),
    });
  });

  // X10: what moving this workflow to the newest installed version of each XO it decides with changes, and the move itself
  const upgradesFor = async (w: WorkspaceRecord, wf: ConstructedWorkflow, by: string) => {
    const newest = await installedPackages({ workspace: w, dataConfig });
    const policies = await listPolicies(w, dataConfig);
    const out: WorkflowUpgrade[] = [];
    for (const pkg of newest) {
      out.push(...(await upgradeReports({ workspace: w, dataConfig, env, by }, pkg, [wf], policies)));
    }
    return out;
  };
  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/upgrade', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    return json(200, { workflowId: wf.workflowId, upgrades: await upgradesFor(w, wf, callerIdentityId(req)) });
  });
  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/upgrade', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'upgrade a workflow to a new XO version' });
    const store = constructedWorkflowsStore(w, dataConfig);
    const wf = await store.get(req.params['workflowId'] ?? '');
    const b = await body(req);
    const by = callerIdentityId(req);
    const report = (await upgradesFor(w, wf, by)).find((r) => r.package === b['package']);
    if (report === undefined) throw new NotFoundError(`this workflow has no upgrade of “${String(b['package'])}” waiting`);
    if (b['digest'] !== report.digest)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'what this upgrade changes is not what you looked at; look at it again (GET …/upgrade)',
      );
    if (!report.canUpgrade)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `the new version cannot stand in: ${report.uses.flatMap((u) => u.blockers).join('; ')}; design the workflow again from its goal`,
      );
    const next = await store.upgrade(wf.workflowId, {
      at: new Date().toISOString(),
      by,
      package: report.package,
      from: report.from,
      to: report.to,
      report: report.digest,
    });
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.upgraded',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: {
        package: report.package,
        from: report.from,
        to: report.to,
        changed: report.uses.reduce((n, u) => n + (u.dryRun?.changed ?? 0), 0),
      },
    });
    return json(200, { workflowId: wf.workflowId, package: report.package, from: report.from, to: report.to, digest: next.digest });
  });

  // RT17 (R1): what every step of a run did, as its verified journal records it: the strategy its declaration fixed (type,
  // determinism, how a decision decided), attempts, rules fired, the model that answered a model step, each connector call's
  // request and response digests and idempotency key, who decided an approval, and why a step stopped. A batch's items are runs
  // of their own: the parent lists them, and each is read the same way.
  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/steps', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runId = req.params['runId'] ?? '';
    if (!RUN_REF.test(runId)) throw new NotFoundError('no such run');
    const { store, runner } = await engineFor(w, wf, callerIdentityId(req));
    const def = wf.component.workflows[0];
    if (def === undefined) throw new NotFoundError('no such run');
    let run: Awaited<ReturnType<typeof explainRun>>;
    try {
      run = await explainRun(store, def, runId);
    } catch (e) {
      if (e instanceof Error && e.name === 'JournalCorruptError')
        throw new XoError(ErrorCode.SERIALIZATION_INTEGRITY_FAILED, `this run's journal does not verify: ${e.message}`);
      throw new NotFoundError('no such run');
    }
    const started = (await store.read(runId)).find((e) => e.type === 'run_started');
    const fanout = (started?.data['fanout'] as { count?: unknown } | undefined)?.count;
    const items: { index: number; runId: string; state: string }[] = [];
    if (typeof fanout === 'number')
      for (let i = 0; i < Math.min(fanout, 1000); i++) {
        const id = itemRunId(runId, i);
        const state = await runner.status(id).then(
          (st) => st.state as string,
          () => 'not started',
        );
        items.push({ index: i, runId: id, state });
      }
    return json(200, { run, ...(typeof fanout === 'number' ? { items } : {}) });
  });

  // V3: every decision and every row left out of a run, in plain words, with what it went by
  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/explain', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runId = req.params['runId'] ?? '';
    if (!/^run_[0-9a-f]{8,64}$/.test(runId)) bad('a run id');
    const num = (name: string, d: number, max: number) => {
      const v = req.query.get(name);
      const n = v === null ? d : Number(v);
      if (!Number.isInteger(n) || n < 0 || n > max) bad(`"${name}" is a whole number up to ${max}`);
      return n;
    };
    const row = req.query.get('row');
    const from = row !== null ? num('row', 0, 200_000) : num('from', 0, 200_000);
    const limit = row !== null ? 1 : Math.max(1, num('limit', 100, 1000));
    const c = planContext(w, callerIdentityId(req));
    const batch = await readBatchOf(c, wf.workflowId, runId).catch(() => undefined);
    if (batch === undefined) throw new NotFoundError(`no run ${runId} of this workflow`);
    const run = await readCapabilityRun(c, wf.workflowId, runId);
    const lines = await readExplanations(c, wf.workflowId, runId, { from, limit });
    const rows = new Map<number, Record<string, unknown>>();
    const item = (k: number) => {
      let r = rows.get(k);
      if (r === undefined) {
        const it = batch.batch.items[k];
        r = {
          row: k,
          label: it?.label ?? `row ${k + 1}`,
          decisions: [] as unknown[],
          // what the row came from: its attached files, by id (open them with GET /workspaces/:id/sources/:sourceId)
          evidence: { files: (it?.files ?? []).map((f) => ({ sourceId: f.sourceId, name: f.name })) },
        };
        rows.set(k, r);
      }
      return r;
    };
    // X8: for each step that decided, the answers its decision gives (what a correction may say instead), and each row's in words
    const treesBy = new Map<string, DecisionTree | undefined>();
    const treeFor = async (e: (typeof lines)[number]): Promise<DecisionTree | undefined> => {
      const key = `${e.use} ${e.xo}`;
      if (!treesBy.has(key)) {
        const ref = (wf.trace.capabilities?.uses ?? []).find((u) => u.id === e.use)?.means.package;
        const at_ = e.xo.lastIndexOf('@');
        const content =
          ref !== undefined ? await installedContent({ workspace: w, dataConfig }, e.xo.slice(0, at_), e.xo.slice(at_ + 1)) : undefined;
        treesBy.set(
          key,
          (parseTrees(content?.trees) ?? []).find((t) => t.id === ref?.tree),
        );
      }
      return treesBy.get(key);
    };
    const answers: Record<string, string[]> = {};
    for (const e of lines) {
      const t = await treeFor(e);
      if (t !== undefined) answers[e.use] ??= answersOf(t);
      (item(e.row)['decisions'] as unknown[]).push(t !== undefined && e.decided ? { ...e, said: answerOfColumns(t, e.answer) } : e);
    }
    // rows left out of a change, each with its reason
    const left = (run.left ?? []).filter((l) => {
      const k = batch.batch.items.findIndex((i) => i.label === l.label);
      return k >= from && k < from + limit;
    });
    for (const l of left) {
      const k = batch.batch.items.findIndex((i) => i.label === l.label);
      const r = item(k);
      r['leftOut'] = [...((r['leftOut'] as unknown[]) ?? []), { step: l.use, why: l.why }];
    }
    return json(200, {
      runId,
      rows: [...rows.values()].sort((a, b) => (a['row'] as number) - (b['row'] as number)),
      answers,
      total: batch.batch.items.length,
      ...(row === null && from + limit < batch.batch.items.length ? { next: from + limit } : {}),
    });
  });

  // V9: the caller's tasks: every approval they may decide now, with who has it and when it is due, soonest first
  router.get('/workspaces/:workspaceId/tasks', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { tasks: await tasksFor(engineDeps, w, callerIdentityId(req)) });
  });

  // X11: each XO's quality in production
  router.get('/workspaces/:workspaceId/xo-quality', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see how XOs do' });
    const days = Math.min(Math.max(Number(req.query.get('days') ?? 30) || 30, 1), 365);
    const { records } = await decisionLedger(w, dataConfig).read();
    return json(200, { days, xos: xoQuality(records, new Date(), days) });
  });

  // V2: a workflow's approval policy (a quorum, who may decide, not the starter, a due time and who it escalates to)
  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/approval-policy', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    return json(200, { policy: (await readPolicy(w, dataConfig, wf.workflowId)) ?? DEFAULT_POLICY });
  });
  router.put('/workspaces/:workspaceId/constructed-workflows/:workflowId/approval-policy', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'set who approves a workflow' });
    await requireRecentAuthentication(req, w, dataConfig, 'set who approves a workflow');
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const policy = parsePolicy(await body(req), callerIdentityId(req));
    const members = new Set([w.identityId, ...(w.members ?? []).map((m) => m.identityId)]);
    for (const id of [...(policy.approvers ?? []), ...(policy.escalateTo !== undefined ? [policy.escalateTo] : [])])
      if (!members.has(id)) bad(`“${id}” is not a member of this workspace`);
    await writePolicy(w, dataConfig, wf.workflowId, policy);
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.approval_policy_set',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: {
        quorum: policy.quorum,
        approvers: policy.approvers?.length ?? 0,
        dueHours: policy.dueHours ?? 0,
        notStarter: policy.notStarter === true,
      },
    });
    return json(200, { policy });
  });
  // V2: an approval handed to one person, who is told; only they (or an admin) decide it then
  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/approvals/:approvalId/assign', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'hand an approval to someone' });
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runId = req.params['runId'] ?? '';
    const approvalId = req.params['approvalId'] ?? '';
    const to = (await body(req))['to'];
    if (typeof to !== 'string' || ![w.identityId, ...(w.members ?? []).map((m) => m.identityId)].includes(to))
      bad('"to" is a member of this workspace');
    const by = callerIdentityId(req);
    const runner = await runnerFor(w, wf, by);
    if (!(await runner.listApprovals()).some((a) => a.runId === runId && a.approvalId === approvalId))
      throw new NotFoundError(`no pending approval ${approvalId} on run ${runId}`);
    const current = await assignmentOf(w, dataConfig, wf.workflowId, runId, approvalId);
    if (current !== undefined && current.to !== by && roleOf(w, by) !== 'admin')
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only the person it is assigned to, or an admin, may hand it on');
    await assign(w, dataConfig, wf.workflowId, runId, approvalId, {
      to: to as string,
      by,
      at: new Date().toISOString(),
      why: 'reassigned',
    });
    await openWorkspaceAuditLog(w, dataConfig).append({
      event: 'approval.delegated',
      actor: { identityId: by, kind: 'user' },
      result: 'succeeded',
      target: { kind: 'run', id: runId },
      detail: { to: to as string, approvalId, workflowId: wf.workflowId },
    });
    return json(200, { assignedTo: to, runId, approvalId });
  });

  /**
   * ADR 0097: cancels a run through the engine (ADR 0024). The request is recorded first; the run stops before its next step or
   * call; what completed stands; a call in flight becomes an unknown outcome for a person; a plan whose changes can be undone
   * undoes them. A run another request or process is driving applies it at its next checkpoint. A repeat changes nothing.
   */
  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/cancel', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'cancel a workflow run' });
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const b = await optionalBody(req);
    const reason = b['reason'];
    if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) bad('"reason" is at most 500 characters');
    const runId = req.params['runId'] ?? '';
    if (!RUN_REF.test(runId)) throw new NotFoundError('no such run');
    const by = callerIdentityId(req);
    const engine = await engineFor(w, wf, by);
    const before = await engine.runner.status(runId).catch(() => undefined);
    if (before === undefined) throw new NotFoundError('no such run');
    if (TERMINAL.has(before.state))
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `this run has already ended (${before.state}); there is nothing to cancel`);
    const r = await engine.runner.cancel(runId, {
      by,
      ...(typeof reason === 'string' && reason.trim() !== '' ? { reason: reason.trim() } : {}),
    });
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.run_cancelled',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { runId, state: r.state, recorded: r.recorded, applied: r.cancellation?.applied === true },
    });
    return json(200, { run: await view(w, wf, engine, runId, true), cancelRecorded: r.recorded });
  });

  /**
   * ADR 0097: runs again only what failed in a finished run, as a new run of the same workflow with its own approval: a batch's
   * failed, cancelled or never-started items (less any decided since); a plan's emails, rows and changes that were refused or not
   * sent (never one that went, or is in doubt). A procedure is run again as a whole ("run it now"): each of its steps dedupes.
   */
  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/retry', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'run a constructed workflow' });
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    if (wf.trace.kind === 'procedure')
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'a procedure is run again as a whole: run it now, and each step takes up what is still open',
      );
    const runId = req.params['runId'] ?? '';
    if (!RUN_REF.test(runId)) throw new NotFoundError('no such run');
    const by = callerIdentityId(req);
    const engine = await engineFor(w, wf, by);
    const before = await engine.runner.status(runId).catch(() => undefined);
    if (before === undefined) throw new NotFoundError('no such run');
    if (!TERMINAL.has(before.state))
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `only a finished run can be retried; this one is ${before.state}`);
    for (const other of await retriesOf(engineCtx(w), wf.workflowId, runId)) {
      const st = await engine.runner.status(other).catch(() => undefined);
      if (st !== undefined && !TERMINAL.has(st.state))
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a retry of this run is still open: finish or cancel it first');
    }
    let started: { runId: string; state: string };
    let count: number;
    if (wf.trace.kind === 'plan' && wf.trace.plan !== undefined) {
      const pc = planContext(w, by);
      const { count: n, ...retry } = await planRetryOf(pc, wf.workflowId, runId);
      if (n === 0)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'nothing in this run failed in a way XO can try again (what went stays sent; what is in doubt needs a person to check first)',
        );
      const asOf = (await readBatchOf(pc, wf.workflowId, runId))?.asOf ?? today();
      started = await startPlanRun(pc, wf, 'retry', asOf, undefined, retry);
      count = n;
    } else {
      const entries = await engine.store.read(runId);
      const inputs = (entries.find((e) => e.type === 'run_started')?.data['inputs'] ?? {}) as Record<string, unknown>;
      const decided = await decidedIds(w, wf);
      const again = batchRetryItems(
        { state: before.state, inputs, ...(before.outputs !== undefined ? { result: before.outputs } : {}) },
        'requests',
      ).filter((x) => !decided.has(String((x.item as { id?: unknown }).id ?? '')));
      if (again.length === 0)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'no item of this run failed or was left undone, or each has been decided since');
      started = await startOther(w, wf, by, { requests: again.map((x) => x.item) }, 'retry', {
        of: runId,
        items: again.map((x) => x.index),
      });
      count = again.length;
    }
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.run_retried',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { runId: started.runId, retryOf: runId, count, state: started.state },
    });
    return json(201, { run: await view(w, wf, await engineFor(w, wf, by), started.runId, true) });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/decisions', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const dir = engineDir({ workspace: w, dataConfig, env }, `constructed/${wf.workflowId}`);
    await mkdir(dir, { recursive: true });
    const decisions = (await readFile(join(dir, 'decisions.jsonl'), 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    return json(200, { decisions });
  });

  // ---- ADR 0089: plans built from a goal ----
  const planWorkflow = async (req: ApiRequest, permission: 'read' | 'author', action?: string) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, permission, dataConfig, action !== undefined ? { action } : undefined);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    if (wf.trace.kind !== 'plan' || wf.trace.plan === undefined)
      throw new NotFoundError('this workflow does not draft emails or keep tables');
    return { w, wf };
  };

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/messages', async (req) => {
    const { w, wf } = await planWorkflow(req, 'read');
    const m = await runMessages(planContext(w, callerIdentityId(req)), wf.workflowId, req.params['runId'] ?? '').catch(() => undefined);
    if (m === undefined) throw new NotFoundError('no such run, or it has not gathered its records yet');
    return json(200, { messages: m, sending: (await readSending(planContext(w, ''), wf.workflowId)) ?? { state: 'off' } });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/report', async (req) => {
    const { w, wf } = await planWorkflow(req, 'read');
    let csv: Buffer;
    try {
      csv = await readFile(reportFile(planContext(w, ''), wf.workflowId, req.params['runId'] ?? ''));
    } catch {
      throw new NotFoundError('this run has no table');
    }
    const name = `${
      wf.name
        .replace(/[^A-Za-z0-9 _-]+/g, '')
        .trim()
        .slice(0, 60) || 'table'
    }.csv`;
    return {
      status: 200,
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` },
      body: csv,
    };
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/sending', async (req) => {
    const { w, wf } = await planWorkflow(req, 'read');
    return json(200, { sending: (await readSending(planContext(w, ''), wf.workflowId)) ?? { state: 'off' } });
  });

  // Sending: off until a manager (recently signed in) switches it on and names the email connection; anyone who may run the
  // workflow can switch it off, at once (a batch stops at its next email).
  router.put('/workspaces/:workspaceId/constructed-workflows/:workflowId/sending', async (req) => {
    const { w, wf } = await planWorkflow(req, 'author', 'switch a workflow’s sending off');
    refuseReplaced(wf);
    const b = await body(req);
    const state = b['state'];
    if (state !== 'on' && state !== 'off') bad('"state" is on or off');
    const credentialId = b['credentialId'];
    if (state === 'on') {
      await requirePermission(req, w, 'manage', dataConfig, { action: 'switch a workflow’s sending on' });
      await requireRecentAuthentication(req, w, dataConfig, 'switch a workflow’s sending on');
      if (typeof credentialId !== 'string' || !/^crd_[0-9a-f]{24}$/.test(credentialId))
        bad('"credentialId" names the email connection the emails are sent through');
      const p = wf.trace.plan !== undefined ? asPipeline(wf.trace.plan) : undefined;
      if (p?.message?.send !== true && p?.alert === undefined)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this workflow sends no email');
    }
    const ctx = planContext(w, callerIdentityId(req));
    const before = await readSending(ctx, wf.workflowId);
    const sending = {
      state: state as 'on' | 'off',
      ...(state === 'on'
        ? { credentialId: credentialId as string }
        : before?.credentialId !== undefined
          ? { credentialId: before.credentialId }
          : {}),
      changedBy: callerIdentityId(req),
      changedAt: new Date().toISOString(),
    };
    await writeSending(ctx, wf.workflowId, sending);
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.sending_changed',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { state: state as string },
    });
    return json(200, { sending });
  });

  // Other wording for a plan's emails: the same plan, a new design with its own digest (the one reviewed is the one approved).
  router.post('/workspaces/:workspaceId/workflow-designs/:designId/wording', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'change a workflow design' });
    const d = await designs(w, dataConfig).get(req.params['designId'] ?? '');
    const plan = d.trace.plan !== undefined ? asPipeline(d.trace.plan) : undefined;
    if (d.trace.kind !== 'plan' || plan?.message === undefined) bad('this design drafts no email');
    if (d.approved !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, `this design was approved as ${d.approved.workflowId}`);
    const b = await body(req);
    const subject = b['subject'];
    const text = b['body'];
    if (typeof subject !== 'string' || subject.trim() === '' || subject.length > 200)
      bad('"subject" is the email’s subject, up to 200 characters');
    if (typeof text !== 'string' || text.trim() === '' || text.length > 5000) bad('"body" is the email’s wording, up to 5,000 characters');
    const ws = await planWorkspace(w, dataConfig);
    const known = new Set(
      (await executePlan(plan!, ws, today()).then((x) => ('problem' in x ? [] : x.headers))).map((h) => h.toLowerCase()),
    );
    // G7: a template is checked as a whole: its conditions close, its formats exist, and every column it names is in the records
    const parsed = [parseTemplate(subject as string), parseTemplate(text as string)];
    for (const t of parsed) if (!t.ok) bad(`the wording cannot be read: ${t.problem}`);
    const unknown = parsed
      .flatMap((t) => (t.ok ? t.fields : []))
      .filter((h) => h !== 'today' && h !== 'count' && !/^event\.[\w.-]+$/i.test(h) && !known.has(h.toLowerCase()));
    if (unknown.length > 0)
      bad(
        `the records have no column ${unknown.map((h) => `“${h}”`).join(', ')}: use the column names in braces exactly as the list writes them`,
      );
    const next: BoundPlan = {
      ...plan!,
      message: { ...plan!.message!, subject: (subject as string).trim(), body: (text as string).trim() },
    };
    const batch = await executePlan(next, ws, today());
    const revised: WorkflowDesign = {
      ...d,
      designId: `wd_${randomBytes(12).toString('hex')}`,
      digest: digestOf(d.component, next, d.trace.capabilities),
      trace: { ...d.trace, plan: next, preview: 'problem' in batch ? [] : batch.messages.slice(0, 3) },
      createdAt: new Date().toISOString(),
      createdBy: callerIdentityId(req),
    };
    await designs(w, dataConfig).put(revised.designId, revised);
    await recordAudit(req, w, dataConfig, {
      event: 'workflow_design.revised',
      result: 'succeeded',
      target: { kind: 'workflow-design', id: revised.designId },
      detail: { from: d.designId },
    });
    return json(201, { design: revised });
  });

  // ---- ADR 0090: runs, triggers and destinations of plans ----
  // ADR 0095: every run of a workflow built from a goal that waits for a person, across the workspace, so Home and the Inbox
  // show them beside every other approval (they were only visible on the workflow's own card)
  router.get('/workspaces/:workspaceId/constructed-runs/waiting', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const by = callerIdentityId(req);
    const waiting: {
      workflowId: string;
      name: string;
      runId: string;
      approvalId: string;
      at: string;
      summary: string;
      digest: string;
      parentRunId: string;
    }[] = [];
    for (const wf of (await constructedWorkflowsStore(w, dataConfig).list()).slice(0, 200)) {
      const recent = await recentRuns(planContext(w, by), wf.workflowId).catch(() => []);
      if (recent.length === 0) continue;
      const engine = await engineFor(w, wf, by).catch(() => undefined);
      if (engine === undefined) continue;
      for (const r of recent.slice(0, 20)) {
        try {
          const v = await view(w, wf, engine, r.runId);
          for (const a of v.waitingFor)
            waiting.push({
              workflowId: wf.workflowId,
              name: wf.name,
              runId: a.runId,
              approvalId: a.approvalId,
              at: r.at,
              summary: a.summary,
              digest: a.digest,
              parentRunId: r.runId,
            });
        } catch {
          // a run the engine no longer knows is left out
        }
      }
    }
    waiting.sort((a, b) => b.at.localeCompare(a.at));
    return json(200, { waiting: waiting.slice(0, 100) });
  });

  // V7: every item a run of a workflow built from a goal set aside (a row it did not write to, a message that bounced or failed, a
  // change another system refused), grouped by why, over the last `days` (default 30, at most 90)
  router.get('/workspaces/:workspaceId/exceptions', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const days = Math.min(90, Math.max(1, Number.parseInt(req.query.get('days') ?? '30', 10) || 30));
    const r = await setAsideFor(engineDeps, w, callerIdentityId(req), days);
    return json(200, { since: r.since, days, total: r.total, groups: r.groups }, { 'cache-control': 'no-store' });
  });

  // G10: the latest runs of every workflow built from a goal, newest first, so Home and Activity read one list, not one per workflow
  router.get('/workspaces/:workspaceId/constructed-runs/recent', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const by = callerIdentityId(req);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.get('limit') ?? '50', 10) || 50));
    const runs: { workflowId: string; name: string; runId: string; at: string; trigger: string; state: string; waiting: number }[] = [];
    for (const wf of (await constructedWorkflowsStore(w, dataConfig).list()).slice(0, 200)) {
      const recent = await recentRuns(planContext(w, by), wf.workflowId).catch(() => []);
      if (recent.length === 0) continue;
      const engine = await engineFor(w, wf, by).catch(() => undefined);
      if (engine === undefined) continue;
      for (const r of recent.slice(0, 10)) {
        try {
          const v = await view(w, wf, engine, r.runId);
          runs.push({
            workflowId: wf.workflowId,
            name: wf.name,
            runId: r.runId,
            at: r.at,
            trigger: r.trigger,
            state: v.state,
            waiting: v.waitingFor.length,
          });
        } catch {
          // a run the engine no longer knows is left out
        }
      }
    }
    runs.sort((a, b) => b.at.localeCompare(a.at));
    return json(200, { runs: runs.slice(0, limit) });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs', async (req) => {
    const { w, wf } = await planWorkflow(req, 'read');
    const by = callerIdentityId(req);
    const engine = await engineFor(w, wf, by);
    const runs = [];
    for (const r of await recentRuns(planContext(w, by), wf.workflowId)) {
      try {
        runs.push({ ...(await view(w, wf, engine, r.runId)), at: r.at, trigger: r.trigger });
      } catch {
        // a run the engine no longer knows is left out
      }
    }
    return json(200, { runs });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/triggers', async (req) => {
    const { w, wf } = await planWorkflow(req, 'read');
    const p = asPipeline(wf.trace.plan!);
    const state = await readTriggerState(planContext(w, ''), wf.workflowId);
    return json(200, {
      triggers: {
        ...(p.triggers?.schedule !== undefined ? { schedule: p.triggers.schedule, words: scheduleWords(p.triggers.schedule) } : {}),
        onNew: p.triggers?.onNew === true,
        paused: state?.paused === true,
        ...(state?.lastFiredAt !== undefined ? { lastFiredAt: state.lastFiredAt } : {}),
        ...(state?.lastOutcome !== undefined ? { lastOutcome: state.lastOutcome } : {}),
        // G15: the slots that passed while XO was not running, and which one (if any) ran late
        ...(state?.missed !== undefined ? { missed: state.missed } : {}),
        missedSlotPolicy: env['XO_SCHEDULE_MISSED_SLOTS'] === 'skip' ? 'skip' : 'run_latest',
        // RT10: what is waiting for the current run to finish, oldest first (what started each and when; never its content)
        queued: (await queuedEvents(planContext(w, ''), wf.workflowId)).map((e) => ({
          trigger: e.trigger,
          at: e.at,
          ...(e.event !== undefined ? { event: e.event } : {}),
        })),
      },
    });
  });

  // Automatic runs paused or resumed (a person can always run it); the schedule itself is part of the approved plan.
  router.put('/workspaces/:workspaceId/constructed-workflows/:workflowId/triggers', async (req) => {
    const { w, wf } = await planWorkflow(req, 'author', 'pause or resume a workflow’s automatic runs');
    refuseReplaced(wf);
    const b = await body(req);
    if (typeof b['paused'] !== 'boolean') bad('"paused" is true or false');
    const ctx = planContext(w, callerIdentityId(req));
    const state = (await readTriggerState(ctx, wf.workflowId)) ?? {};
    await writeTriggerState(ctx, wf.workflowId, { ...state, paused: b['paused'] as boolean });
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.triggers_changed',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { paused: b['paused'] as boolean },
    });
    return json(200, { paused: b['paused'] });
  });

  router.get('/workspaces/:workspaceId/destinations', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { destinations: await listDestinations({ workspace: w, dataConfig, env }) });
  });

  // A manager (recently signed in) names a place outside XO rows may be sent to. Its address is kept sealed and never shown again.
  router.post('/workspaces/:workspaceId/destinations', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'add a destination' });
    await requireRecentAuthentication(req, w, dataConfig, 'add a destination');
    const b = await body(req);
    const name = typeof b['name'] === 'string' ? b['name'].trim() : '';
    if (name.length < 2 || name.length > 60) bad('"name" is what people call it, 2 to 60 characters');
    const kind = b['kind'];
    if (kind !== 'webhook' && kind !== 'chat') bad('"kind" is webhook (rows as JSON) or chat (a message per row to a chat channel)');
    if (typeof b['url'] !== 'string' || b['url'].length > 2000) bad('"url" is the https address rows are sent to');
    const d = await addDestination(
      { workspace: w, dataConfig, env },
      {
        name,
        kind: kind as 'webhook' | 'chat',
        url: b['url'] as string,
        by: callerIdentityId(req),
        allowPrivate: endpoints?.egress?.allowPrivateNetwork === true,
      },
    );
    await recordAudit(req, w, dataConfig, {
      event: 'destination.added',
      result: 'succeeded',
      target: { kind: 'destination', id: d.destinationId },
      detail: { kind: d.kind },
    });
    return json(201, { destination: d });
  });

  router.delete('/workspaces/:workspaceId/destinations/:destinationId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'remove a destination' });
    const id = req.params['destinationId'] ?? '';
    if (!(await removeDestination({ workspace: w, dataConfig, env }, id))) throw new NotFoundError('no such destination');
    await recordAudit(req, w, dataConfig, {
      event: 'destination.removed',
      result: 'succeeded',
      target: { kind: 'destination', id },
      detail: {},
    });
    return json(200, { removed: id });
  });
}
