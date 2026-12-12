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
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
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
import { itemRunId } from '@xo/workflow-runtime';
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
import { json, type ApiRequest } from '../http/types.js';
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
import { ledgerStore } from './ledger-routes.js';
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import {
  asPipeline,
  executePlan,
  scheduleWords,
  type AnyBoundPlan,
  type BoundPlan,
  type GoalTerms,
  type PlanMessage,
} from '@xo/understanding';
import { guessListNames, learnFromApprovedPlan, workspaceOrganisation } from '../organisation/organisation.js';
import type { CapabilityUse } from '@xo/capability-registry';
import { workspaceCapabilities } from '../capabilities/means.js';
import { capabilityPlanFor, rowShapeOf } from '../capabilities/plan.js';
import { proposeNeeds } from '../capabilities/propose.js';
import { capabilityRuntime, lowerCapabilities } from '../capabilities/operations.js';
import { addDestination, listDestinations, removeDestination } from '../goals/destinations.js';
import { planMembers } from '../goals/members.js';
import { readTriggerState, recentRuns, startPlanRun, writeTriggerState } from '../goals/runs.js';
import { classifyGoal, isProse, type ClassifyInput, type GoalClassification } from '../capabilities/classify.js';
import { observeGap } from '../capabilities/xo-proposals.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { lowerGoalPlan } from '../constructed/engine.js';
import { planGoal } from '../goals/planner.js';
import { planOperations, readSending, reportFile, runMessages, writeSending, type PlanContext } from '../goals/operations.js';
import { planWorkspace } from '../goals/workspace-view.js';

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
  readonly capabilities?: {
    readonly uses: readonly CapabilityUse[];
    readonly gaps: readonly {
      readonly clause: string;
      readonly capability?: string;
      readonly why: string;
      readonly alternative?: string;
    }[];
    readonly proposed: readonly { readonly clause: string; readonly why: string }[];
  };
  /**
   * ADR 0095: whether this goal is a job for an installed XO, a workflow alone, or needs judgment no installed XO gives; the
   * factors it rests on, in words; and, when it is the last, the proposal (never more than a proposal) that records the gap.
   */
  readonly classification?: GoalClassification & { readonly proposalId?: string; readonly proposalStage?: string; readonly seen?: number };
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
}

/** A design's digest: its component, and for a plan the plan its operations run, so approving pins both. */
const digestOf = (c: WorkflowComponent, plan?: AnyBoundPlan, capabilities?: DesignTrace['capabilities']): string =>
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
const designs = (w: WorkspaceRecord, c: WorkspaceDataConfig) =>
  new JsonRecordStore<WorkflowDesign>(
    new LocalFsBlobStore(join(c.dataRootDir, w.workspaceId, 'workflow-designs')),
    /^wd_[0-9a-f]{24}$/,
    'workflow design',
  );
export const constructedWorkflowsStore = (w: WorkspaceRecord, c: WorkspaceDataConfig) =>
  new JsonRecordStore<ConstructedWorkflow>(
    new LocalFsBlobStore(join(c.dataRootDir, w.workspaceId, 'constructed-workflows')),
    /^cwf_[0-9a-f]{24}$/,
    'constructed workflow',
  );

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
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

  /** What XO does itself, for one constructed workflow's runs. */
  const operations = (w: WorkspaceRecord, wf: ConstructedWorkflow, by: string): XoImplementation => {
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
      wf.trace.kind === 'plan' && wf.trace.plan !== undefined ? planOperations(planContext(w, by), wf.workflowId, wf.trace.plan) : {};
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
  };

  const runnerFor = async (w: WorkspaceRecord, wf: ConstructedWorkflow, by: string, reviewer?: { id: string }) => {
    // ADR 0092: a plan's capability steps, each declared integration its own connector
    const caps = capabilityRuntime(planContext(w, by), wf.workflowId, wf.trace.capabilities?.uses ?? [], {
      ...(endpoints?.egress !== undefined ? { egress: endpoints.egress } : {}),
    });
    return (
      await engineRunner(
        { workspace: w, dataConfig, env },
        {
          scope: `constructed/${wf.workflowId}`,
          definitionId: wf.workflowId,
          component: wf.component,
          operations: { ...operations(w, wf, by), ...caps.xo },
          connectors: caps.connectors,
          ...(reviewer !== undefined ? { reviewer } : {}),
        },
      )
    ).runner;
  };

  const view = async (runner: Awaited<ReturnType<typeof runnerFor>>, runId: string) => {
    const status = await runner.status(runId);
    // a forEach run's items are runs of their own, named from the parent and the index
    const mine = new Set([runId, ...Array.from({ length: 500 }, (_, i) => itemRunId(runId, i))]);
    const pending = (await runner.listApprovals()).filter((a) => mine.has(a.runId));
    return {
      runId,
      state: status.state,
      ...(status.outputs !== undefined ? { outputs: status.outputs } : {}),
      ...(status.escalation !== undefined ? { escalation: { code: status.escalation.code, reason: status.escalation.reason } } : {}),
      waitingFor: pending.map((a) => ({ runId: a.runId, approvalId: a.approvalId, step: a.step, summary: a.summary })),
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
        const component = lowerGoalPlan({
          drafts: p.plan.message !== undefined || p.plan.destination !== undefined,
          sends: p.plan.message?.send === true || p.plan.destination !== undefined,
          report: p.plan.report !== undefined,
          alert: p.plan.alert !== undefined,
          filing: p.plan.filing !== undefined,
          capabilities: lowered,
        });
        const capabilities: NonNullable<DesignTrace['capabilities']> = {
          uses: cp.uses,
          gaps: cp.gaps.map((x) => ({
            clause: x.need.clause,
            ...(x.capability !== undefined ? { capability: x.capability } : {}),
            why: x.why,
            ...(x.alternative !== undefined ? { alternative: x.alternative } : {}),
          })),
          proposed: cp.proposed.map((x) => ({ clause: x.need.clause, why: x.why })),
        };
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
    for (const d of out) await designs(w, dataConfig).put(d.designId, d);
    await recordAudit(req, w, dataConfig, {
      event: 'workflow_design.proposed',
      result: 'succeeded',
      target: { kind: 'workflow-design', id: out[0]!.designId },
      detail: { designs: out.length, kind: out[0]!.trace.kind, warnings: out[0]!.trace.warnings.length },
    });
    return json(201, { designs: out });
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
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const wf: ConstructedWorkflow = {
      workflowId: `cwf_${randomBytes(12).toString('hex')}`,
      designId: d.designId,
      goal: d.goal,
      name: d.name,
      component: d.component,
      digest: d.digest,
      trace: d.trace,
      approvedAt: at,
      approvedBy: by,
      warningsAcknowledged: d.trace.warnings.length,
    };
    await constructedWorkflowsStore(w, dataConfig).put(wf.workflowId, wf);
    await designs(w, dataConfig).put(d.designId, { ...d, approved: { workflowId: wf.workflowId, at, by } });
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
      const decided = new Set(
        (
          await readFile(
            join(engineDir({ workspace: w, dataConfig, env }, `constructed/${wf.workflowId}`), 'decisions.jsonl'),
            'utf8',
          ).catch(() => '')
        )
          .split('\n')
          .filter((l) => l.trim() !== '')
          .map((l) => (JSON.parse(l) as { id: string }).id),
      );
      const items = new Map<string, Record<string, unknown>>();
      for (const d of ds) {
        const ids = d.values[rq.key] ?? [];
        const amounts = d.values[rq.amount] ?? [];
        const who = rq.requester !== undefined ? (d.values[rq.requester] ?? []) : [];
        ids.forEach((id, i) => {
          const v = id.value.trim();
          const a = amountNumber(amounts[i]?.value ?? '');
          if (v === '' || decided.has(v) || items.has(v)) return;
          // a request with no amount is still a request: no rule covers it, so it goes to a person
          items.set(v, { id: v, amount: a ?? -1, ...(who[i] !== undefined ? { requester: who[i]!.value } : {}) });
        });
      }
      if (items.size === 0) return json(200, { run: null, why: 'there are no requests XO has not decided yet' });
      inputs = { requests: [...items.values()].slice(0, 500) };
    } else inputs = { asOf };
    // a plan's run is recorded with who started it (ADR 0090), like the ones its schedule starts
    const r =
      wf.trace.kind === 'plan' && wf.trace.plan !== undefined
        ? await startPlanRun(planContext(w, by), wf, 'person', asOf)
        : await (async () => {
            const runner0 = await runnerFor(w, wf, by);
            return serially(`cwf:${wf.workflowId}`, () => runner0.start({ inputs }));
          })();
    const runner = await runnerFor(w, wf, by);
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
    return json(201, { run: await view(runner, r.runId) });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const runner = await runnerFor(w, wf, callerIdentityId(req));
    try {
      return json(200, { run: await view(runner, req.params['runId'] ?? '') });
    } catch {
      throw new NotFoundError('no such run');
    }
  });

  router.post('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs/:runId/approvals/:approvalId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'decide a step of a constructed workflow' });
    await requireRecentAuthentication(req, w, dataConfig, 'decide a step of a constructed workflow');
    const wf = await constructedWorkflowsStore(w, dataConfig).get(req.params['workflowId'] ?? '');
    const b = await body(req);
    const action = b['action'];
    if (action !== 'approve' && action !== 'reject') bad('"action" is approve or reject');
    const reviewerId = callerIdentityId(req);
    const runner = await runnerFor(w, wf, reviewerId, { id: reviewerId });
    const runId = req.params['runId'] ?? '';
    let r;
    try {
      r = await serially(`cwf:${wf.workflowId}`, () =>
        decide({ workspace: w, dataConfig, env }, runner, {
          runId,
          approvalId: req.params['approvalId'] ?? '',
          reviewerId,
          action: action as 'approve' | 'reject',
          ...(typeof b['comment'] === 'string' ? { comment: b['comment'].slice(0, 2000) } : {}),
        }),
      );
    } catch (e) {
      if (e instanceof Error && /no pending approval/.test(e.message)) throw new NotFoundError(e.message);
      throw e;
    }
    await recordAudit(req, w, dataConfig, {
      event: 'constructed_workflow.decided',
      result: 'succeeded',
      target: { kind: 'constructed-workflow', id: wf.workflowId },
      detail: { runId, action, state: r.state },
    });
    return json(200, { run: await view(runner, r.runId) });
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
    const unknown = [...`${subject as string} ${text as string}`.matchAll(/\{([^{}]{1,60})\}/g)]
      .map((m) => m[1]!)
      .filter((h) => h !== 'today' && !known.has(h.toLowerCase()));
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
    const waiting: { workflowId: string; name: string; runId: string; approvalId: string; at: string; summary: string }[] = [];
    for (const wf of (await constructedWorkflowsStore(w, dataConfig).list()).slice(0, 200)) {
      const recent = await recentRuns(planContext(w, by), wf.workflowId).catch(() => []);
      if (recent.length === 0) continue;
      const runner = await runnerFor(w, wf, by).catch(() => undefined);
      if (runner === undefined) continue;
      for (const r of recent.slice(0, 20)) {
        try {
          const v = await view(runner, r.runId);
          for (const a of v.waitingFor)
            waiting.push({
              workflowId: wf.workflowId,
              name: wf.name,
              runId: a.runId,
              approvalId: a.approvalId,
              at: r.at,
              summary: a.summary,
            });
        } catch {
          // a run the engine no longer knows is left out
        }
      }
    }
    waiting.sort((a, b) => b.at.localeCompare(a.at));
    return json(200, { waiting: waiting.slice(0, 100) });
  });

  router.get('/workspaces/:workspaceId/constructed-workflows/:workflowId/runs', async (req) => {
    const { w, wf } = await planWorkflow(req, 'read');
    const by = callerIdentityId(req);
    const runner = await runnerFor(w, wf, by);
    const runs = [];
    for (const r of await recentRuns(planContext(w, by), wf.workflowId)) {
      try {
        runs.push({ ...(await view(runner, r.runId)), at: r.at, trigger: r.trigger });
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
      },
    });
  });

  // Automatic runs paused or resumed (a person can always run it); the schedule itself is part of the approved plan.
  router.put('/workspaces/:workspaceId/constructed-workflows/:workflowId/triggers', async (req) => {
    const { w, wf } = await planWorkflow(req, 'author', 'pause or resume a workflow’s automatic runs');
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
