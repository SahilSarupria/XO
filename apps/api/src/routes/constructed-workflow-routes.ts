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
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { runExtension } from './composition-routes.js';
import { ledgerStore } from './ledger-routes.js';

export type ConstructedKind = 'approval' | 'procedure';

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

const digestOf = (c: WorkflowComponent): string => createHash('sha256').update(JSON.stringify(c)).digest('hex');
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
): void {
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
    return {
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

  const runnerFor = async (w: WorkspaceRecord, wf: ConstructedWorkflow, by: string, reviewer?: { id: string }) =>
    (
      await engineRunner(
        { workspace: w, dataConfig, env },
        {
          scope: `constructed/${wf.workflowId}`,
          definitionId: wf.workflowId,
          component: wf.component,
          operations: operations(w, wf, by),
          ...(reviewer !== undefined ? { reviewer } : {}),
        },
      )
    ).runner;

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
    if (asksForProcedure(g) && (sendsOrChases || !asksForApproval(g))) {
      const exts = await extensionStore(w, dataConfig).list();
      const ext = extensionFor(g, exts, sendsOrChases);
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
    } else if (asksForApproval(g)) {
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
    if (out.length === 0)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'XO builds approval workflows (“route requests for approval”) and procedures of several steps (“reconcile, chase what is overdue, let me approve, then send”) here. Comparisons and ledgers are set up through compositions.',
      );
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
    const runner = await runnerFor(w, wf, by);
    const r = await serially(`cwf:${wf.workflowId}`, () => runner.start({ inputs }));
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
}
