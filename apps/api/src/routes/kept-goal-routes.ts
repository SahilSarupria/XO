/**
 * ADR 0102 — goals XO keeps until they are reached.
 *
 *   GET  /workspaces/:ws/kept-goals                      every goal with where it stands, and what was achieved so far
 *   POST /workspaces/:ws/kept-goals                      { title, measure, direction, target, by?, startsAt? }
 *   GET  /workspaces/:ws/kept-goals/measures             what XO can measure here now, each with its value
 *   GET  /workspaces/:ws/kept-goals/:goalId              one goal: its readings, its course, and what is holding it back
 *   PUT  /workspaces/:ws/kept-goals/:goalId              { target?, by? }  (what it was before is kept)
 *   POST /workspaces/:ws/kept-goals/:goalId/readings     { value? }  take the number now, or give one only a person can read
 *   POST /workspaces/:ws/kept-goals/:goalId/close        { note? }
 */
import type { Unit } from '@xo/kept-goals';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  changeTerms,
  closeGoal,
  holdingBack,
  listGoals,
  measureNow,
  readGoal,
  recordByHand,
  setGoal,
  takeReading,
  viewOf,
  type Measure,
  type Where,
} from '../kept-goals/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { layoutOfWant, noteChosen, wantShape, worldOf } from '../ways/service.js';
import { constructedWorkflowsStore } from './constructed-workflow-routes.js';
import { ledgerStore } from './ledger-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) return bad(`"${name}" is text of up to ${max} characters`);
  return v.trim();
};
const number = (v: unknown, name: string): number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15 ? v : bad(`"${name}" is a number`);
const dayIn = (v: unknown): string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) return bad('"by" is a day, YYYY-MM-DD');
  if (v <= new Date().toISOString().slice(0, 10)) return bad('"by" is a day still to come');
  return v;
};

function parseUnit(v: unknown): Unit {
  const u = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  if (u['kind'] === 'percent') return { kind: 'percent' };
  if (u['kind'] === 'money') {
    if (typeof u['currency'] !== 'string' || !/^[A-Z]{3}$/.test(u['currency'])) return bad('"currency" is a three-letter code');
    return { kind: 'money', currency: u['currency'] };
  }
  if (u['kind'] === 'count') return { kind: 'count', noun: text(u['noun'], 'noun', 60) };
  return bad('"unit" is { kind: "money", currency }, { kind: "percent" } or { kind: "count", noun }');
}

export function parseMeasure(v: unknown): Measure {
  const m = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  switch (m['kind']) {
    case 'ledger': {
      const what = m['what'];
      if (what !== 'open' && what !== 'overdue' && what !== 'disputed' && what !== 'settled_share')
        return bad('"what" is open, overdue, disputed or settled_share');
      return {
        kind: 'ledger',
        ledgerId: text(m['ledgerId'], 'ledgerId', 80),
        what,
        ...(m['party'] !== undefined ? { party: text(m['party'], 'party', 200) } : {}),
      };
    }
    case 'workflow': {
      const what = m['what'];
      if (what !== 'reached_share' && what !== 'left_over') return bad('"what" is reached_share or left_over');
      return { kind: 'workflow', workflowId: text(m['workflowId'], 'workflowId', 80), what };
    }
    case 'agreed_share':
      return { kind: 'agreed_share', ...(m['ledgerId'] !== undefined ? { ledgerId: text(m['ledgerId'], 'ledgerId', 80) } : {}) };
    case 'model_share':
      return { kind: 'model_share' };
    case 'duties': {
      const what = m['what'];
      if (what !== 'on_time_share' && what !== 'late') return bad('"what" is on_time_share or late');
      return { kind: 'duties', what };
    }
    case 'agreed_short':
      return { kind: 'agreed_short', ledgerId: text(m['ledgerId'], 'ledgerId', 80) };
    case 'own_word':
      return { kind: 'own_word' };
    case 'quiet':
      return { kind: 'quiet' };
    // ADR 0133: held against the lists that are here when it is taken the first time
    case 'rows':
      return { kind: 'rows', want: wantShape(m['want']) };
    case 'person':
      return { kind: 'person', unit: parseUnit(m['unit']) };
    default:
      return bad(
        '"measure" is a ledger, a workflow, agreed_share, agreed_short, duties, own_word, quiet, model_share, rows of a list or a number a person reads',
      );
  }
}

export function registerKeptGoalRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/kept-goals';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig, env };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'kept_goal.set' | 'kept_goal.changed' | 'kept_goal.measured' | 'kept_goal.closed',
    id: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'kept-goal', id }, detail });
  const shown = async (c: Where, goalId: string) => {
    const g = await readGoal(c, goalId);
    if (g === undefined) throw new NotFoundError('no such goal');
    return { ...viewOf(g), holdingBack: g.status === 'open' ? await holdingBack(c, g) : [] };
  };

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    const goals = (await listGoals(c)).map((g) => viewOf(g));
    return json(200, {
      goals: goals.map((v) => ({ ...v, goal: { ...v.goal, readings: v.goal.readings.slice(-90) } })),
      reached: goals.filter((v) => v.course.state === 'reached').length,
      open: goals.filter((v) => v.goal.status === 'open').length,
    });
  });

  router.get(`${base}/measures`, async (req) => {
    const c = await may(req, 'read');
    const now = new Date();
    const out: { measure: Measure; from: string; unit: Unit; value: number; suggest: 'down_to' | 'up_to' }[] = [];
    const tryIt = async (measure: Measure, suggest: 'down_to' | 'up_to') => {
      const m = await measureNow(c, measure, now).catch(() => undefined);
      if (m !== undefined) out.push({ measure, from: m.from, unit: m.unit, value: m.value, suggest });
    };
    for (const d of await ledgerStore(c.workspace, dataConfig).list()) {
      await tryIt({ kind: 'ledger', ledgerId: d.ledgerId, what: 'overdue' }, 'down_to');
      await tryIt({ kind: 'ledger', ledgerId: d.ledgerId, what: 'open' }, 'down_to');
      await tryIt({ kind: 'ledger', ledgerId: d.ledgerId, what: 'disputed' }, 'down_to');
      await tryIt({ kind: 'ledger', ledgerId: d.ledgerId, what: 'settled_share' }, 'up_to');
      await tryIt({ kind: 'agreed_short', ledgerId: d.ledgerId }, 'down_to');
    }
    for (const w of (await constructedWorkflowsStore(c.workspace, dataConfig).list())
      .filter((x) => x.replacedBy === undefined && x.trace.plan !== undefined)
      .slice(0, 50))
      await tryIt({ kind: 'workflow', workflowId: w.workflowId, what: 'reached_share' }, 'up_to');
    await tryIt({ kind: 'agreed_share' }, 'up_to');
    await tryIt({ kind: 'duties', what: 'on_time_share' }, 'up_to');
    await tryIt({ kind: 'duties', what: 'late' }, 'down_to');
    await tryIt({ kind: 'own_word' }, 'up_to');
    await tryIt({ kind: 'quiet' }, 'down_to');
    await tryIt({ kind: 'model_share' }, 'down_to');
    return json(200, { measures: out });
  });

  router.post(base, async (req) => {
    const c = await may(req, 'author', 'set a goal');
    const b = await body(req);
    const direction = b['direction'];
    if (direction !== 'down_to' && direction !== 'up_to') return bad('"direction" is down_to or up_to');
    const measure = parseMeasure(b['measure']);
    if (measure.kind === 'person' && b['startsAt'] === undefined) bad('"startsAt" is the number as it is today');
    const g = await setGoal(
      c,
      {
        title: text(b['title'], 'title', 200),
        measure,
        direction,
        target: number(b['target'], 'target'),
        ...(b['by'] !== undefined && b['by'] !== null && b['by'] !== '' ? { by: dayIn(b['by']) } : {}),
        ...(b['startsAt'] !== undefined ? { startsAt: number(b['startsAt'], 'startsAt') } : {}),
      },
      callerIdentityId(req),
    );
    // ADR 0133: an aim that was chosen among the ways to a want counts the next time
    if (measure.kind === 'rows')
      await worldOf(c, callerIdentityId(req))
        .then((ws) => noteChosen(c, { act: 'aim', layout: layoutOfWant(measure.want, ws) }, callerIdentityId(req)))
        .catch(() => undefined);
    await audited(req, c, 'kept_goal.set', g.goalId, { measure: g.measure.kind });
    return json(201, await shown(c, g.goalId));
  });

  router.get(`${base}/:goalId`, async (req) => {
    const c = await may(req, 'read');
    return json(200, await shown(c, req.params['goalId'] ?? ''));
  });

  router.add('PUT', `${base}/:goalId`, async (req) => {
    const c = await may(req, 'author', 'change a goal');
    const id = req.params['goalId'] ?? '';
    const b = await body(req);
    const g = await readGoal(c, id);
    if (g === undefined) throw new NotFoundError('no such goal');
    const target = b['target'] !== undefined ? number(b['target'], 'target') : g.terms.target;
    const by = b['by'] === undefined ? g.terms.by : b['by'] === null || b['by'] === '' ? undefined : dayIn(b['by']);
    await changeTerms(c, id, { direction: g.terms.direction, target, ...(by !== undefined ? { by } : {}) }, callerIdentityId(req));
    await audited(req, c, 'kept_goal.changed', id, { target: b['target'] !== undefined, by: b['by'] !== undefined });
    return json(200, await shown(c, id));
  });

  router.post(`${base}/:goalId/readings`, async (req) => {
    const c = await may(req, 'author', 'measure a goal');
    const id = req.params['goalId'] ?? '';
    const b = await body(req);
    if (b['value'] !== undefined) await recordByHand(c, id, number(b['value'], 'value'), callerIdentityId(req));
    else await takeReading(c, id);
    await audited(req, c, 'kept_goal.measured', id, { byHand: b['value'] !== undefined });
    return json(200, await shown(c, id));
  });

  router.post(`${base}/:goalId/close`, async (req) => {
    const c = await may(req, 'author', 'close a goal');
    const id = req.params['goalId'] ?? '';
    const b = await body(req);
    const g = await closeGoal(c, id, callerIdentityId(req), b['note'] !== undefined ? text(b['note'], 'note', 1000) : undefined);
    await audited(req, c, 'kept_goal.closed', id, { reached: g.closed!.reached });
    return json(200, await shown(c, id));
  });
}
