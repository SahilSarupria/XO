/**
 * G6 — changing a workflow design after XO built it, without building it again: in plain words ("skip the Pune branch", "send on
 * Mondays") or in the editor's fields. A change makes a new design beside the old one: its steps, today's rows, the emails it
 * would draft, its cost and its digest worked out again, and what changed said step by step and row by row. It needs approval
 * like any design; approving a change of a workflow in use replaces that workflow (see the approve route).
 *
 *   GET  /workspaces/:ws/workflow-designs/:designId          the design
 *   GET  /workspaces/:ws/workflow-designs/:designId/editor   what can be changed, and the columns a condition can be put on
 *   POST /workspaces/:ws/workflow-designs/:designId/edits    { instruction } or { changes: [...] } → a new design, and what changed
 */
import { randomBytes } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import {
  applyPlanEdits,
  asPipeline,
  executePlan,
  parsePlanEdits,
  planChanges,
  planColumns,
  planWords,
  readPlanEdit,
  rowChanges,
  stageWords,
  type BoundPlan,
  type EditContext,
  type PlanBatch,
  type PlanEdit,
  type PlanWorkspace,
} from '@xo/understanding';
import { recordAudit } from '../audit/record.js';
import type { ProviderFactory } from '../chat/model-provider.js';
import { lowerCapabilities } from '../capabilities/operations.js';
import { classifyGoal, isProse, type ClassifyInput } from '../capabilities/classify.js';
import { kindsOfDesign, releaseFor } from '../goals/goal-release.js';
import { lowerGoalPlan } from '../constructed/engine.js';
import { editsByModel, workspaceModelPrice } from '../goals/design-edit.js';
import { listDestinations } from '../goals/destinations.js';
import { averageDocChars, estimatePlan } from '../goals/estimate.js';
import { modelJudge } from '../goals/judge.js';
import { planMembers } from '../goals/members.js';
import { planWorkspace } from '../goals/workspace-view.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import {
  constructedWorkflowsStore,
  designs,
  digestOf,
  type DesignEdit,
  type DesignTrace,
  type WorkflowDesign,
} from './constructed-workflow-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const today = () => new Date().toISOString().slice(0, 10);
const MAX_INSTRUCTION = 1000;

/** The plan a design runs, or a refusal: only plans built from a goal are changed this way. */
function planOf(d: WorkflowDesign): BoundPlan {
  if (d.trace.kind !== 'plan' || d.trace.plan === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'XO changes workflows it built from a goal this way; an approval or procedure workflow is built again from its rules: ask for it with the changed goal',
    );
  return asPipeline(d.trace.plan);
}

/** The workflow in use a design's change began from: the workflow its nearest approved ancestor became, if any. */
export async function workflowChangedBy(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  d: WorkflowDesign,
): Promise<string | undefined> {
  const store = designs(w, dataConfig);
  let at: WorkflowDesign | undefined = d.edit !== undefined ? await store.get(d.edit.from).catch(() => undefined) : undefined;
  for (let hops = 0; at !== undefined && hops < 200; hops++) {
    if (at.approved !== undefined) return at.approved.workflowId;
    at = at.edit !== undefined ? await store.get(at.edit.from).catch(() => undefined) : undefined;
  }
  return undefined;
}

export function registerDesignEditRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly providerFor?: ProviderFactory;
  },
): void {
  const { workspaceStore, dataConfig, env, providerFor } = deps;
  const workspaceView = async (w: WorkspaceRecord, by: string): Promise<PlanWorkspace> => {
    const sources = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
    const base = await planWorkspace(w, dataConfig, sources.ok ? sources.value.filter((r) => r.retired === undefined) : []);
    return {
      ...base,
      members: await planMembers(w, by),
      destinations: (await listDestinations({ workspace: w, dataConfig, env })).map((d) => ({
        id: d.destinationId,
        name: d.name,
        kind: d.kind,
      })),
    };
  };
  const timezoneOf = (v: unknown): string => {
    if (typeof v !== 'string' || v.length > 64) return 'UTC';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: v });
      return v;
    } catch {
      return 'UTC';
    }
  };
  const bodyOf = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };

  router.get('/workspaces/:workspaceId/workflow-designs/:designId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { design: await designs(w, dataConfig).get(req.params['designId'] ?? '') });
  });

  router.get('/workspaces/:workspaceId/workflow-designs/:designId/editor', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const d = await designs(w, dataConfig).get(req.params['designId'] ?? '');
    const plan = planOf(d);
    const c: EditContext = {
      ws: await workspaceView(w, callerIdentityId(req)),
      today: today(),
      timezone: plan.triggers?.schedule?.timezone ?? 'UTC',
    };
    const m = plan.message;
    return json(200, {
      designId: d.designId,
      steps: plan.stages.map((s, at) => ({
        at,
        op: s.op,
        words: stageWords(s),
        removable: s.op === 'filter' || s.op === 'sort' || s.op === 'dedupe',
        ...(s.op === 'filter' ? { filter: { column: s.column, test: s.test, value: s.value, days: s.days } } : {}),
        ...(s.op === 'sort' ? { sort: { column: s.column, descending: s.descending, limit: s.limit } } : {}),
      })),
      columns: await planColumns(plan, c),
      ...(m !== undefined
        ? {
            email: {
              to: m.to,
              subject: m.subject,
              body: m.body,
              send: m.send,
              attach: m.attach,
              canAttach: plan.stages.some((s) => s.op === 'match_files'),
            },
          }
        : {}),
      schedule: plan.triggers?.schedule ?? null,
      wait: plan.wait !== undefined ? { days: plan.wait.days, workingDays: plan.wait.workingDays } : null,
      followUp: plan.followUp !== undefined ? { days: plan.followUp.days, workingDays: plan.followUp.workingDays } : null,
      canWait: m?.send === true || plan.destination !== undefined,
      canFollowUp: m?.send === true,
    });
  });

  router.post('/workspaces/:workspaceId/workflow-designs/:designId/edits', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'change a workflow design' });
    const store = designs(w, dataConfig);
    const d = await store.get(req.params['designId'] ?? '');
    const b = await bodyOf(req);
    const by = callerIdentityId(req);
    const instruction = b['instruction'];
    const changes = b['changes'];
    if ((instruction === undefined) === (changes === undefined))
      bad('give "instruction" (the change in words) or "changes" (from the editor), one of them');
    if (instruction !== undefined && (typeof instruction !== 'string' || instruction.trim() === '' || instruction.length > MAX_INSTRUCTION))
      bad(`"instruction" is the change in words, up to ${MAX_INSTRUCTION} characters`);
    const plan = planOf(d);
    // a change of a version that was itself replaced since would quietly undo the newer one: change the version in use
    const replaces = d.approved?.workflowId ?? (await workflowChangedBy(w, dataConfig, d));
    if (replaces !== undefined) {
      const inUse = await constructedWorkflowsStore(w, dataConfig).current(replaces);
      if (inUse.workflowId !== replaces)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `this version was replaced by ${inUse.workflowId} since: change the version in use (its design is ${inUse.designId})`,
        );
    }
    const ws = await workspaceView(w, by);
    const c: EditContext = { ws, today: today(), timezone: timezoneOf(b['timezone'] ?? plan.triggers?.schedule?.timezone) };

    let edits: PlanEdit[];
    let read: DesignEdit['read'];
    let understood: string[];
    if (typeof instruction === 'string') {
      const words = await readPlanEdit(instruction.trim(), plan, c);
      if (words.unread.length === 0 && words.edits.length > 0) {
        edits = [...words.edits];
        read = 'words';
        understood = [...words.read];
      } else {
        // the words XO reads did not cover it: the workspace's model proposes, and XO checks what it proposes
        const columns = await planColumns(plan, c);
        const model = await editsByModel(
          { workspace: w, dataConfig, env, ...(providerFor !== undefined ? { providerFor } : {}) },
          {
            instruction: instruction.trim(),
            plan,
            columns,
          },
        );
        if (!('edits' in model))
          throw new XoError(
            ErrorCode.INVALID_ARGUMENT,
            `XO did not understand all of this change: ${words.unread.join('; ')}${'cannot' in model ? `. The workspace’s model says it cannot be done: ${model.cannot}` : ''}. Try one change at a time, for example “skip the Pune branch”, “only those over 50,000”, “send on Mondays at 9”, “keep them as drafts”, or change it in the editor`,
          );
        // a value the model names is one a row has: it is never trusted to invent one
        for (const e of model.edits) {
          const f = e.op === 'add_filter' || e.op === 'change_filter' ? e.filter : undefined;
          if (f === undefined || (f.test !== 'equals' && f.test !== 'not_equals')) continue;
          const col = columns.find((x) => x.column.toLowerCase() === f.column.toLowerCase());
          if (col?.values !== undefined && !col.values.some((v) => v.toLowerCase() === String(f.value ?? '').toLowerCase()))
            throw new XoError(
              ErrorCode.INVALID_ARGUMENT,
              `the workspace’s model read this as rows whose “${col.column}” is “${String(f.value)}”, and no row has that: say the value as the rows write it`,
            );
        }
        edits = model.edits;
        read = 'model';
        understood = [];
      }
    } else {
      const parsed = parsePlanEdits(changes);
      if ('problem' in parsed) bad(parsed.problem);
      edits = (parsed as { edits: PlanEdit[] }).edits;
      read = 'editor';
      understood = [];
    }

    const applied = await applyPlanEdits(plan, edits, c);
    if (!applied.ok)
      throw new XoError(
        ErrorCode.INVALID_ARGUMENT,
        read === 'model'
          ? `the workspace’s model proposed a change XO cannot make: ${applied.problem}`
          : `this change cannot be made: ${applied.problem}`,
      );
    const next = applied.plan;
    const before = await executePlan(plan, ws, { today: c.today, judgeLimit: 0, members: ws.members ?? [] });
    if ('problem' in before) throw new XoError(ErrorCode.PRECONDITION_FAILED, before.problem);
    const changed = planChanges(plan, next);
    const said = changed.map((x) =>
      x.before !== undefined ? `${x.what}: ${x.before} → ${x.after}` : `${x.kind === 'added' ? 'Added' : 'Removed'}: ${x.what}`,
    );

    // the new version worked out in full, as any design is: the model fills its columns for a few rows when it can
    const judges = next.stages.some((s) => s.op === 'judge');
    const judge = judges && providerFor !== undefined ? modelJudge({ workspace: w, dataConfig, env, providerFor }) : undefined;
    const batch: PlanBatch = judges
      ? await (async () => {
          const r = await executePlan(next, ws, {
            today: c.today,
            judgeLimit: 3,
            members: ws.members ?? [],
            ...(judge !== undefined ? { judge } : {}),
          });
          return 'problem' in r ? applied.batch : r;
        })()
      : applied.batch;
    const words = planWords(next, batch);
    const uses = d.trace.capabilities?.uses ?? [];
    const lowered = await lowerCapabilities({ workspace: w, dataConfig, env }, uses);
    const component = lowerGoalPlan({
      drafts: next.message !== undefined || next.destination !== undefined,
      sends: next.message?.send === true || next.destination !== undefined,
      report: next.report !== undefined,
      alert: next.alert !== undefined,
      filing: next.filing !== undefined,
      wait: next.wait !== undefined,
      followUp: next.followUp !== undefined,
      capabilities: lowered,
    });
    const modelPrice = await workspaceModelPrice(w, dataConfig, env);
    const docChars = next.stages.some((x) => x.op === 'judge' && x.files) ? await averageDocChars(ws, batch) : undefined;
    const estimate = estimatePlan({
      plan: next,
      batch,
      uses,
      ...(modelPrice !== undefined ? { price: modelPrice } : {}),
      ...(docChars !== undefined ? { docChars } : {}),
    });
    const classified = classifyGoal({
      uses,
      gaps: d.trace.capabilities?.gaps ?? [],
      stages: next.stages as ClassifyInput['stages'],
      recurs: next.triggers?.schedule !== undefined || next.triggers?.onNew === true,
      changes:
        uses.some((u) => u.kind === 'effect') || next.message?.send === true || next.destination !== undefined || next.alert !== undefined,
      uncovered: (d.trace.capabilities?.proposed ?? []).map((x) => x.clause),
      columns: batch.headers.map((h) => ({ header: h, prose: isProse(batch.items.slice(0, 50).map((it) => it.values[h] ?? '')) })),
    });
    const keepProposal = d.trace.classification !== undefined && d.trace.classification.situation === classified.situation;
    const at = new Date().toISOString();
    const designId = `wd_${randomBytes(12).toString('hex')}`;
    const judgeWarning =
      judges && judge === undefined
        ? [
            'the model fills some columns when it runs, and no model is chosen: choose one under Settings → Models and runtime, or those columns stay empty',
          ]
        : judges
          ? ['the model fills some columns: read its answers on each run before anything goes out (its first answers are below)']
          : [];
    const { modelNote: _note, alertPreview: _alert, ...kept } = d.trace;
    const trace: DesignTrace = {
      ...kept,
      kind: 'plan',
      plan: next,
      estimate,
      steps: [
        ...words.steps,
        ...uses.map(
          (u) =>
            `${u.kind === 'read' ? 'Read' : 'Do'}: ${u.title} through ${u.means.name}${u.when !== undefined ? `, for rows where “${u.when.column}” is ${u.when.is}` : ''}`,
        ),
      ],
      evidence: [
        ...words.evidence,
        read === 'words'
          ? `changed from the earlier version as asked: “${String(instruction).trim().slice(0, 300)}”`
          : read === 'model'
            ? `changed from the earlier version as asked (“${String(instruction).trim().slice(0, 300)}”); the workspace’s model read the request and XO checked each change against the documents`
            : 'changed from the earlier version in the editor',
      ],
      warnings: [...new Set([...words.warnings, ...judgeWarning, ...applied.notes])],
      dropped: [],
      preview: batch.messages.slice(0, 3),
      table: {
        headers: batch.headers.slice(0, 8),
        rows: batch.items.slice(0, 5).map((it) => batch.headers.slice(0, 8).map((h) => (it.values[h] ?? '').slice(0, 120))),
        total: batch.items.length,
      },
      ...(batch.alert !== undefined ? { alertPreview: { subject: batch.alert.subject, body: batch.alert.body.slice(0, 2000) } } : {}),
      classification: keepProposal ? { ...d.trace.classification!, ...classified } : classified,
    };
    const edit: DesignEdit = {
      from: d.designId,
      at,
      by,
      ...(typeof instruction === 'string' ? { instruction: instruction.trim() } : {}),
      read,
      understood: read === 'words' ? understood : said,
      changes: changed,
      rows: rowChanges(before, applied.batch),
      ...(replaces !== undefined ? { replaces } : {}),
    };
    const design: WorkflowDesign = {
      designId,
      goal: d.goal,
      name: d.name,
      component,
      digest: digestOf(component, next, d.trace.capabilities),
      // G2j: a changed design can be of other kinds of goal than the one it changes
      trace: { ...trace, release: releaseFor(kindsOfDesign(trace), env) },
      createdAt: at,
      createdBy: by,
      edit,
    };
    await store.put(designId, design);
    await recordAudit(req, w, dataConfig, {
      event: 'workflow_design.edited',
      result: 'succeeded',
      target: { kind: 'workflow-design', id: designId },
      detail: { from: d.designId, read, edits: edits.length, changes: changed.length, ...(replaces !== undefined ? { replaces } : {}) },
    });
    return json(201, { design, edit });
  });
}
