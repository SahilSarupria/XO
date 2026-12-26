/**
 * ADR 0124 — XO's result next to the one people get today, until somebody lets XO take over.
 *
 *   GET  /workspaces/:ws/side-by-side                               what is being compared, what ended, and what could be
 *   POST /workspaces/:ws/side-by-side                               { workflowId, today, need?, holds? }
 *   GET  /workspaces/:ws/side-by-side/:id                           one, with every time and what differed
 *   POST /workspaces/:ws/side-by-side/:id/times                     { text? | file?: { name, base64 }, asOf?, since?, runId? }
 *   POST /workspaces/:ws/side-by-side/:id/times/:timeId             { say: [{ id? | kind?, right: ours | theirs | either }] }
 *   POST /workspaces/:ws/side-by-side/:id/times/:timeId/take-out    the wrong file, the wrong day
 *   POST /workspaces/:ws/side-by-side/:id/take-over                 { anyway? }   XO does it from the next time on
 *   POST /workspaces/:ws/side-by-side/:id/stop
 *
 * Neither result is kept, only what differs. An assistant hands its own over through ADR 0123.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { kindOf } from '@xo/side-by-side';
import { asPipeline, scheduleWords } from '@xo/understanding';
import { recordAudit } from '../audit/record.js';
import { day, text } from '../duties/terms.js';
import { recentRuns } from '../goals/runs.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  begin,
  end,
  flowNow,
  getSide,
  gridsOf,
  holdAgainst,
  listSides,
  onlyNew,
  sayWho,
  SIDE_LIMITS as MAX,
  standingOf,
  takeOut,
  TODAY,
  type KeptTime,
  type Say,
  type SideBySide,
  type Today,
} from '../side-by-side/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import {
  constructedWorkflowsStore,
  planContextOf,
  type ConstructedEngineDeps,
  type ConstructedWorkflow,
} from './constructed-workflow-routes.js';
import { calledBy, readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const today = () => new Date().toISOString().slice(0, 10);

export function registerSideBySideRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  engine: ConstructedEngineDeps,
): void {
  const base = '/workspaces/:workspaceId/side-by-side';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<WorkspaceRecord> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return w;
  };
  const flowsOf = (w: WorkspaceRecord) => constructedWorkflowsStore(w, dataConfig).list();
  const audited = (
    req: ApiRequest,
    w: WorkspaceRecord,
    event: 'side_by_side.started' | 'side_by_side.compared' | 'side_by_side.judged' | 'side_by_side.took_over' | 'side_by_side.stopped',
    id: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, w, dataConfig, { event, result: 'succeeded', target: { kind: 'side-by-side', id }, detail });

  const timeView = (t: KeptTime, state: string, called: ReturnType<typeof calledBy>) => ({
    timeId: t.timeId,
    at: t.at,
    asOf: t.asOf,
    by: called(t.by),
    app: t.app ?? null,
    state,
    found: t.found,
    cannot: t.cannot ?? [],
    differences: t.differences.map((d) => ({
      id: d.id,
      of: kindOf(d),
      kind: d.kind,
      row: d.row,
      column: d.column ?? null,
      ours: d.ours ?? null,
      theirs: d.theirs ?? null,
      right: d.right ?? null,
    })),
  });
  const view = async (req: ApiRequest, w: WorkspaceRecord, s: SideBySide, flows: readonly ConstructedWorkflow[], whole: boolean) => {
    const called = calledBy({ workspace: w, dataConfig, env: {} }, callerIdentityId(req));
    const wf = flowNow(s, flows);
    const st = standingOf(s, wf);
    const plan = wf?.trace.plan !== undefined ? asPipeline(wf.trace.plan) : undefined;
    const last = s.times.at(-1);
    return {
      sideId: s.sideId,
      workflowId: wf?.workflowId ?? s.workflows.at(-1)!,
      name: wf?.name ?? null,
      today: s.today,
      need: s.need,
      holds: s.holds,
      by: called(s.by),
      at: s.at,
      inARow: st.inARow,
      toSay: st.toSay,
      ready: st.ready && s.ended === undefined,
      times: s.times.length,
      changed: s.workflows.length > 1,
      takenOut: s.takenOut ?? 0,
      lastAt: last?.at ?? null,
      lastFor: last?.asOf ?? null,
      ended: s.ended !== undefined ? { ...s.ended, by: called(s.ended.by), early: s.ended.early === true } : null,
      /** When XO starts it by itself once it is let. */
      starts: plan?.triggers?.schedule !== undefined ? scheduleWords(plan.triggers.schedule) : null,
      startsOnNew: plan?.triggers?.onNew === true,
      onlyNew: wf !== undefined && onlyNew(wf),
      ...(whole ? { all: [...s.times].reverse().map((t) => timeView(t, st.states[t.timeId] ?? 'before', called)) } : {}),
    };
  };
  const one = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const w = await may(req, level, action);
    const s = await getSide({ workspace: w, dataConfig }, req.params['sideId'] ?? '');
    const flows = await flowsOf(w);
    return { w, s, flows, wf: flowNow(s, flows) };
  };

  router.get(base, async (req) => {
    const w = await may(req, 'read');
    const flows = await flowsOf(w);
    const sides = await listSides({ workspace: w, dataConfig });
    const open = new Set(sides.filter((s) => s.ended === undefined).map((s) => flowNow(s, flows)?.workflowId));
    const ctx = planContextOf(engine, w, callerIdentityId(req));
    return json(200, {
      sides: await Promise.all(sides.map((s) => view(req, w, s, flows, false))),
      could: await Promise.all(
        flows
          .filter((f) => f.replacedBy === undefined && f.trace.kind === 'plan' && !open.has(f.workflowId))
          .map(async (f) => ({
            workflowId: f.workflowId,
            name: f.name,
            goal: f.goal,
            used: (await recentRuns(ctx, f.workflowId, 1).catch(() => [])).length > 0,
          })),
      ),
    });
  });
  router.post(base, async (req) => {
    const w = await may(req, 'author', 'compare a workflow with how it is done today');
    const b = await readBody(req);
    const flows = await flowsOf(w);
    const wf = flows.find((f) => f.workflowId === b['workflowId'] && f.replacedBy === undefined);
    if (wf === undefined) throw new NotFoundError('no such workflow');
    if (!(TODAY as readonly unknown[]).includes(b['today'])) return bad(`"today" is ${TODAY.join(', ')}`);
    const need = b['need'] ?? 3;
    if (typeof need !== 'number' || !Number.isInteger(need) || need < 1 || need > MAX.need) return bad(`"need" is from 1 to ${MAX.need}`);
    const ctx = planContextOf(engine, w, callerIdentityId(req));
    const used = (await recentRuns(ctx, wf.workflowId, 1).catch(() => [])).length > 0;
    const holds = b['holds'] === undefined ? !used : b['holds'] === true;
    const s = await begin(ctx, wf, { today: b['today'] as Today, need, holds }, flows);
    await audited(req, w, 'side_by_side.started', s.sideId, { workflowId: wf.workflowId, today: s.today, need, holds });
    return json(201, await view(req, w, s, flows, true));
  });
  router.get(`${base}/:sideId`, async (req) => {
    const { w, s, flows } = await one(req, 'read');
    return json(200, await view(req, w, s, flows, true));
  });
  router.post(`${base}/:sideId/times`, async (req) => {
    const { w, s, flows, wf } = await one(req, 'author', 'compare a result with XO’s');
    if (wf === undefined) throw new NotFoundError('the workflow is not here any more');
    const b = await readBody(req);
    const f = b['file'] as { name?: unknown; base64?: unknown } | undefined;
    if ((b['text'] === undefined) === (f === undefined)) return bad('give the result as "text" or as a "file"');
    let theirs;
    if (f !== undefined) {
      const name = text(f.name, 'file.name', 240);
      if (typeof f.base64 !== 'string' || f.base64.length > (MAX.file * 4) / 3 + 8) return bad('the file is at most 5 MB');
      theirs = gridsOf({ file: { name, bytes: new Uint8Array(Buffer.from(f.base64, 'base64')) } });
    } else theirs = gridsOf({ text: text(b['text'], 'text', MAX.text) });
    const asOf = b['asOf'] !== undefined ? day(b['asOf'], 'asOf') : today();
    const since = b['since'] !== undefined ? day(b['since'], 'since') : s.times.at(-1)?.at.slice(0, 10);
    const t = await holdAgainst(planContextOf(engine, w, callerIdentityId(req)), s, wf, {
      theirs,
      asOf,
      ...(since !== undefined ? { since } : {}),
      ...(b['runId'] !== undefined ? { runId: text(b['runId'], 'runId', 120) } : {}),
    });
    await audited(req, w, 'side_by_side.compared', s.sideId, {
      workflowId: wf.workflowId,
      rows: t.found.rows.both,
      cells: t.found.cells.compared,
      differences: t.differences.length,
    });
    return json(201, { ...(await view(req, w, await getSide({ workspace: w, dataConfig }, s.sideId), flows, true)), timeId: t.timeId });
  });
  router.post(`${base}/:sideId/times/:timeId`, async (req) => {
    const { w, s, flows } = await one(req, 'author', 'say which result was right');
    const say = (await readBody(req))['say'];
    if (!Array.isArray(say) || say.length === 0 || say.length > MAX.differences) return bad('"say" lists who was right in what');
    const said = say.map((x: unknown): Say => {
      const v = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
      if (!['ours', 'theirs', 'either'].includes(v['right'] as string)) return bad('"right" is ours, theirs or either');
      return {
        ...(v['id'] !== undefined ? { id: text(v['id'], 'id', 12) } : { kind: text(v['kind'], 'kind', 2100) }),
        right: v['right'] as Say['right'],
      };
    });
    const next = await sayWho({ workspace: w, dataConfig }, s.sideId, req.params['timeId'] ?? '', said, callerIdentityId(req));
    const t = next.times.find((x) => x.timeId === req.params['timeId'])!;
    const n = (right: string) => t.differences.filter((d) => d.right === right).length;
    await audited(req, w, 'side_by_side.judged', s.sideId, {
      xoRight: n('ours'),
      otherRight: n('theirs'),
      either: n('either'),
      open: t.differences.filter((d) => d.right === undefined).length,
    });
    return json(200, await view(req, w, next, flows, true));
  });
  router.post(`${base}/:sideId/times/:timeId/take-out`, async (req) => {
    const { w, s, flows } = await one(req, 'author', 'take a time out of a comparison');
    const next = await takeOut({ workspace: w, dataConfig }, s.sideId, req.params['timeId'] ?? '');
    await audited(req, w, 'side_by_side.judged', s.sideId, { takenOut: next.takenOut ?? 0 });
    return json(200, await view(req, w, next, flows, true));
  });
  router.post(`${base}/:sideId/take-over`, async (req) => {
    const { w, s, flows, wf } = await one(req, 'author', 'let XO take over a piece of work');
    const anyway = (await readBody(req))['anyway'] === true;
    const next = await end(planContextOf(engine, w, callerIdentityId(req)), s.sideId, wf, 'took_over', anyway);
    await audited(req, w, 'side_by_side.took_over', s.sideId, {
      workflowId: wf!.workflowId,
      times: s.times.length,
      inARow: next.ended!.inARow,
      early: next.ended!.early === true,
    });
    return json(200, await view(req, w, next, flows, true));
  });
  router.post(`${base}/:sideId/stop`, async (req) => {
    const { w, s, flows, wf } = await one(req, 'author', 'stop comparing');
    const next = await end(planContextOf(engine, w, callerIdentityId(req)), s.sideId, wf, 'stopped', false);
    await audited(req, w, 'side_by_side.stopped', s.sideId, { times: s.times.length, inARow: next.ended!.inARow });
    return json(200, await view(req, w, next, flows, true));
  });
}
