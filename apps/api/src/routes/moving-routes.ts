/**
 * ADR 0128 — moving over: the work still done in an assistant or by hand, where it stands, and what a subscription still holds.
 *
 *   GET  /workspaces/:ws/moving                    the pieces of work with where each stands, what to move next, the subscriptions
 *   POST /workspaces/:ws/moving/pieces             { pieces: [{ words, where, app?, every?, minutes?, asked? }] }   the caller's own work
 *   POST /workspaces/:ws/moving/pieces/:id         { words?, every?, minutes?, stays?, letGo?, workflowId?, not? }
 *   POST /workspaces/:ws/moving/pieces/:id/end
 *   POST /workspaces/:ws/moving/left               { where, newest, links, documents, lines, howTos, asked }   counted in the caller's browser
 *   POST /workspaces/:ws/moving/plans              { where, name, seats?, price?, renews, every, notice }
 *   POST /workspaces/:ws/moving/plans/:id          the same, changed
 *   POST /workspaces/:ws/moving/plans/:id/end
 *
 * XO signs in nowhere and cancels nothing. What a download holds is never sent: only how much of it was left there.
 */
import { ErrorCode, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { day, text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  addPieces,
  changePiece,
  endPlan,
  EVERY,
  keepPlan,
  minutesAMonth,
  MOVING_LIMITS as MAX,
  nextOf,
  PLACES,
  planStandings,
  readList,
  sayLeft,
  standings,
  takeOffList,
  type Every,
  type NewPiece,
  type NewPlan,
  type PieceChange,
  type Place,
  type Where,
} from '../moving/service.js';
import { holdsSecret } from '../team-memory/lines.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import type { ConstructedEngineDeps } from './constructed-workflow-routes.js';
import { calledBy, readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const one = <T extends string>(v: unknown, of: readonly T[], name: string): T =>
  (of as readonly unknown[]).includes(v) ? (v as T) : bad(`"${name}" is ${of.join(', ')}`);
const whole = (v: unknown, name: string, max: number, min = 0): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : bad(`"${name}" is from ${min} to ${max}`);
const words = (v: unknown): string => {
  const t = text(v, 'words', MAX.words).replace(/\s+/g, ' ');
  return holdsSecret(t) ? bad('this looks like a password or a key') : t;
};
const list = (v: unknown, name: string, max: number): Record<string, unknown>[] =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x))
    ? (v as Record<string, unknown>[])
    : bad(`"${name}" is a list of up to ${max}`);

export function registerMovingRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  engine: ConstructedEngineDeps,
): void {
  const base = '/workspaces/:workspaceId/moving';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig };
  };
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'moving.list_changed' | 'moving.plan_changed',
    id: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'moving', id }, detail });
  const view = async (req: ApiRequest, c: Where) => {
    const me = callerIdentityId(req);
    const called = calledBy({ ...c, env: {} }, me);
    const d = await readList(c);
    const all = await standings(engine, c, me, d);
    const next = nextOf(all);
    return {
      pieces: all.map((s) => ({
        pieceId: s.piece.pieceId,
        words: s.piece.words,
        where: s.piece.where,
        app: s.piece.app ?? null,
        person: called(s.piece.person),
        mine: s.piece.person === me,
        at: s.piece.at,
        every: s.piece.every ?? null,
        minutes: s.piece.minutes ?? null,
        minutesAMonth: s.piece.minutes !== undefined ? Math.round(minutesAMonth(s)) : null,
        state: s.state,
        workflow: s.workflow !== undefined ? { ...s.workflow, since: s.workflow.since ?? null } : null,
        right: s.right ?? null,
        stays: s.piece.stays !== undefined ? { why: s.piece.stays.why ?? null, by: called(s.piece.stays.by), at: s.piece.stays.at } : null,
        letGo: s.piece.letGo !== undefined ? { by: called(s.piece.letGo.by), at: s.piece.letGo.at } : null,
        asked: s.piece.asked ?? null,
      })),
      next: next?.piece.pieceId ?? null,
      plans: planStandings(d, all).map((p) => ({
        planId: p.plan.planId,
        where: p.plan.where,
        name: p.plan.name,
        seats: p.plan.seats ?? null,
        price: p.plan.price ?? null,
        every: p.plan.every,
        notice: p.plan.notice,
        renews: p.renews,
        decideBy: p.decideBy,
        days: p.days,
        still: p.still,
        stays: p.stays,
        moved: p.moved,
        left: p.left,
        counted: p.counted,
        soon: p.soon,
      })),
      left: d.left.map((l) => ({ ...l, person: called(l.person), mine: l.person === me })),
      mayPlan: await hasPermission(req, c.workspace, 'manage'),
    };
  };

  router.get(base, async (req) => json(200, await view(req, await may(req, 'read'))));
  router.post(`${base}/pieces`, async (req) => {
    const c = await may(req, 'author', 'put work on the moving list');
    const given = list((await readBody(req))['pieces'], 'pieces', MAX.atOnce);
    if (given.length === 0) return bad('"pieces" names at least one');
    const news = given.map((x): NewPiece => {
      const where = one<Place>(x['where'], PLACES, 'where');
      const asked = x['asked'] as Record<string, unknown> | undefined;
      return {
        words: words(x['words']),
        where,
        ...(where === 'other' ? { app: text(x['app'], 'app', MAX.name) } : {}),
        ...(x['every'] !== undefined ? { every: one<Every>(x['every'], EVERY, 'every') } : {}),
        ...(x['minutes'] !== undefined ? { minutes: whole(x['minutes'], 'minutes', 6000, 1) } : {}),
        ...(asked !== undefined ? { asked: { last: day(asked['last'], 'asked.last'), seen: day(asked['seen'], 'asked.seen') } } : {}),
      };
    });
    const r = await addPieces(c, news, callerIdentityId(req));
    await audited(req, c, 'moving.list_changed', c.workspace.workspaceId, r);
    return json(201, await view(req, c));
  });
  router.post(`${base}/pieces/:pieceId`, async (req) => {
    const c = await may(req, 'author', 'change work on the moving list');
    const b = await readBody(req);
    const stays = b['stays'] as Record<string, unknown> | null | undefined;
    const i: PieceChange = {
      ...(b['words'] !== undefined ? { words: words(b['words']) } : {}),
      ...(b['every'] !== undefined ? { every: b['every'] === null ? null : one<Every>(b['every'], EVERY, 'every') } : {}),
      ...(b['minutes'] !== undefined ? { minutes: b['minutes'] === null ? null : whole(b['minutes'], 'minutes', 6000, 1) } : {}),
      ...(stays !== undefined
        ? { stays: stays === null ? null : stays['why'] !== undefined ? { why: text(stays['why'], 'stays.why', MAX.why) } : {} }
        : {}),
      ...(b['letGo'] !== undefined ? { letGo: b['letGo'] === true } : {}),
      ...(b['workflowId'] !== undefined ? { workflowId: b['workflowId'] === null ? null : text(b['workflowId'], 'workflowId', 120) } : {}),
      ...(b['not'] !== undefined ? { not: text(b['not'], 'not', 120) } : {}),
    };
    if (Object.keys(i).length === 0) return bad('nothing to change was given');
    const p = await changePiece(c, req.params['pieceId'] ?? '', i, callerIdentityId(req));
    await audited(req, c, 'moving.list_changed', p.pieceId, { stays: p.stays !== undefined, letGo: p.letGo !== undefined });
    return json(200, await view(req, c));
  });
  router.post(`${base}/pieces/:pieceId/end`, async (req) => {
    const c = await may(req, 'author', 'take work off the moving list');
    const id = req.params['pieceId'] ?? '';
    await takeOffList(c, id);
    await audited(req, c, 'moving.list_changed', id, { ended: true });
    return json(200, await view(req, c));
  });
  router.post(`${base}/left`, async (req) => {
    const c = await may(req, 'author', 'say what is left in an assistant');
    const b = await readBody(req);
    const n = (k: string) => whole(b[k], k, 1_000_000);
    await sayLeft(
      c,
      {
        where: one(b['where'], ['claude', 'chatgpt', 'other'] as const, 'where'),
        newest: day(b['newest'], 'newest'),
        links: n('links'),
        documents: n('documents'),
        lines: n('lines'),
        howTos: n('howTos'),
        asked: list(b['asked'] ?? [], 'asked', MAX.pieces).map((x) => ({
          pieceId: text(x['pieceId'], 'pieceId', 40),
          last: day(x['last'], 'last'),
        })),
      },
      callerIdentityId(req),
    );
    return json(200, await view(req, c));
  });
  const plan = async (req: ApiRequest): Promise<NewPlan> => {
    const b = await readBody(req);
    const price = b['price'] as Record<string, unknown> | undefined;
    if (
      price !== undefined &&
      (typeof price['amount'] !== 'number' || !Number.isFinite(price['amount']) || price['amount'] < 0 || price['amount'] > 1e12)
    )
      return bad('"price.amount" is an amount');
    return {
      where: one(b['where'], ['claude', 'chatgpt', 'other'] as const, 'where'),
      name: text(b['name'], 'name', MAX.name),
      renews: day(b['renews'], 'renews'),
      every: one(b['every'], ['month', 'year'] as const, 'every'),
      notice: whole(b['notice'] ?? 0, 'notice', 365),
      ...(b['seats'] !== undefined ? { seats: whole(b['seats'], 'seats', 100_000, 1) } : {}),
      ...(price !== undefined
        ? {
            price: {
              amount: price['amount'] as number,
              currency: /^[A-Z]{3}$/.test(String(price['currency'])) ? String(price['currency']) : bad('"price.currency" is three letters'),
            },
          }
        : {}),
    };
  };
  for (const id of [undefined, ':planId'] as const)
    router.post(id === undefined ? `${base}/plans` : `${base}/plans/${id}`, async (req) => {
      const c = await may(req, 'manage', 'keep a subscription on the moving list');
      const p = await keepPlan(c, await plan(req), callerIdentityId(req), req.params['planId']);
      await audited(req, c, 'moving.plan_changed', p.planId, { where: p.where, every: p.every });
      return json(id === undefined ? 201 : 200, await view(req, c));
    });
  router.post(`${base}/plans/:planId/end`, async (req) => {
    const c = await may(req, 'manage', 'take a subscription off the moving list');
    const id = req.params['planId'] ?? '';
    await endPlan(c, id);
    await audited(req, c, 'moving.plan_changed', id, { ended: true });
    return json(200, await view(req, c));
  });
}
