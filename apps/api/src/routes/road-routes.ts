/**
 * ADR 0152 to 0155 — steps that lead to a day.
 *
 *   POST /workspaces/:ws/roads                       a plan from its words (author)
 *   GET  /workspaces/:ws/roads                       those that are under way (read)
 *   GET  /workspaces/:ws/roads/:id                   one, as it stands today (read)
 *   POST /workspaces/:ws/roads/:id/say               something said about it: "the paint needs two more days" (author)
 *   POST /workspaces/:ws/roads/:id/do                one change (author)
 *   POST /workspaces/:ws/roads/:id/way               one of the ways to make the day is taken (author)
 *   POST /workspaces/:ws/roads/:id/steps             steps for one that has none: from words, or from an earlier plan (author)
 *   POST /workspaces/:ws/roads/:id/times             every step takes as long as it took before (author)
 *   POST /workspaces/:ws/roads/:id/again             the same steps for another day (author)
 *   POST /workspaces/:ws/roads/:id/use               this is the plan, or is not after all (author)
 *   POST /workspaces/:ws/roads/:id/seen              what people said was read (author)
 *   POST /workspaces/:ws/roads/:id/end               it is over: the links of its people close (author)
 *   GET  /workspaces/:ws/roads/:id/letter            what each would be told, who would be, and everybody's link (author)
 *   POST /workspaces/:ws/roads/:id/send              the letters are got ready, and wait for a yes (manage)
 *   GET  /workspaces/:ws/roads/:id/file              an Excel file (read)
 *   DELETE /workspaces/:ws/roads/:id                 (author)
 *   GET  /steps/:token    POST /steps/:token         somebody's own steps (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import { dayNo, readRoadChanges, ROAD_LIMITS, roadIn } from '@xo/roads';
import { monthFirst, stepsIn } from '../ask/roads.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { closedGathering, documentOf, goTo, pageOf, slowDown } from '../gather/page.js';
import { publicApi, tooMany } from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { recordRoad } from '../roads/audit.js';
import { roadFile } from '../roads/file.js';
import { mineOf, roundFor, sendRound } from '../roads/letters.js';
import { longerPage, stepsPage, stuckPage } from '../roads/page.js';
import { peopleHere } from '../roads/people.js';
import {
  againFrom,
  dayOf,
  doAll,
  doTo,
  endRoad,
  freshSteps,
  hear,
  listRoads,
  putSteps,
  realTimes,
  refuse,
  seenRoad,
  showRoad,
  startRoad,
  takeWay,
  useRoad,
  type Changed,
} from '../roads/service.js';
import { isDay, readRoadDo, readTurns } from '../roads/shape.js';
import { getRoad, openSteps, pathFor, roadKey, state, STEPS_PUBLIC_PREFIX, type Opened } from '../roads/store.js';
import { isSandbox } from '../sandbox/sandbox.js';
import { readMessage } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith, type Where } from '../whole-jobs/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const only = (b: Readonly<Record<string, unknown>>, fields: readonly string[]) => {
  const extra = Object.keys(b).filter((k) => !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`"${what}" is up to ${max} characters`);
const zone = (v: unknown): string => {
  if (v === undefined) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: v as string });
    return v as string;
  } catch {
    return bad('"timezone" is a time zone, like Europe/London');
  }
};
const quiet = { 'cache-control': 'no-store' };

export function registerRoadRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    const c: Where = { workspace, dataConfig, env };
    return { c, by: callerIdentityId(req) };
  };
  const base = '/workspaces/:workspaceId/roads';
  const idOf = (req: ApiRequest) => req.params['roadId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'road', id }, detail });
  const shown = async (c: Where, by: string, x: Changed, status = 200) =>
    json(
      status,
      {
        road: await showRoad(c, x.road, by),
        said: x.said,
        ...(x.step !== undefined ? { step: x.step } : {}),
        ...(x.who !== undefined ? { who: x.who } : {}),
        ...(x.show !== undefined ? { show: x.show } : {}),
        ...(x.ask !== undefined ? { ask: x.ask } : {}),
        ...(x.quiet === true ? { quiet: true } : {}),
      },
      quiet,
    );
  const reading = async (c: Where, by: string, timezone: string) => {
    const { day: today } = nowIn(timezone, new Date());
    return { today, monthFirst: monthFirst(timezone), people: peopleHere(await worldWith(c, by), today) };
  };

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'make a plan');
    const b = await readBody(req);
    only(b, ['text', 'timezone']);
    const text = words(b['text'], 'text', 40_000);
    const timezone = zone(b['timezone']);
    const r = roadIn(text, await reading(c, by, timezone));
    if (r === undefined) return json(200, { road: null }, quiet);
    const road = await startRoad(c, by, r.read, { asked: text, timezone, how: r.how });
    await audit(req, c, 'road.made', road.roadId, { how: r.how, steps: road.steps.length });
    return shown(c, by, { road, said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { roads: await listRoads(c) }, quiet);
  });
  router.get(`${base}/:roadId`, async (req) => {
    const { c, by } = await may(req, 'read');
    return shown(c, by, { road: await getRoad(c, idOf(req)), said: '' });
  });
  router.get(`${base}/:roadId/file`, async (req) => {
    const { c, by } = await may(req, 'read');
    const r = await getRoad(c, idOf(req));
    const f = roadFile(await showRoad(c, r, by));
    await audit(req, c, 'road.taken', r.roadId, { bytes: f.bytes.length });
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Plan.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });

  const act = (
    path: string,
    action: string,
    fields: readonly string[],
    f: (c: Where, by: string, id: string, b: Readonly<Record<string, unknown>>) => Promise<Changed>,
  ) =>
    router.post(`${base}/:roadId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      only(b, fields);
      const x = await f(c, by, idOf(req), b);
      if (x.quiet !== true) await audit(req, c, 'road.changed', x.road.roadId, { how: path });
      return shown(c, by, x);
    });
  act('say', 'change a plan', ['text'], async (c, by, id, b) => {
    const text = words(b['text'], 'text', 400);
    const r = await getRoad(c, id);
    const x = readRoadChanges(text, r, await reading(c, by, r.timezone));
    if (x.changes.length === 0)
      return refuse(
        'XO did not see what to change. Say it with the step, like “the permit is done” or “the paint needs two more days”.',
        'not_read',
      );
    return doAll(c, by, id, x.changes, x.missed);
  });
  act('do', 'change a plan', ['change'], (c, by, id, b) => doTo(c, by, id, readRoadDo(b['change'])));
  act('way', 'change a plan', ['turns'], (c, by, id, b) => takeWay(c, id, readTurns(b['turns'])));
  act('steps', 'change a plan', ['text', 'from'], async (c, me, id, b) => {
    const r = await getRoad(c, id);
    if (r.steps.length > 0) return refuse('There are steps in this plan already.', 'has_steps');
    if (b['from'] !== undefined) {
      const other = await getRoad(c, words(b['from'], 'from', 40));
      // the same weeks before the day; without a day, as long after its beginning as then
      const by = r.day !== undefined && other.day !== undefined ? dayNo(r.day) - dayNo(other.day) : dayNo(dayOf(r)) - dayNo(other.start);
      const move = Math.round(by / 7) * 7;
      return putSteps(c, id, freshSteps(other, move, r.day));
    }
    const got = stepsIn(words(b['text'], 'text', 20_000), await reading(c, me, r.timezone));
    if (got === undefined || got.steps.length < 2) return refuse('Write one step on each line.', 'not_read');
    return putSteps(c, id, got.steps);
  });
  act('times', 'change a plan', [], (c, _by, id) => realTimes(c, id));
  act('use', 'use a plan', ['on'], async (c, by, id, b) => {
    if (b['on'] !== undefined && typeof b['on'] !== 'boolean') return bad('"on" is true or false');
    return { road: await useRoad(c, id, by, b['on'] !== false), said: '' };
  });
  router.post(`${base}/:roadId/seen`, async (req) => {
    const { c, by } = await may(req, 'author', 'change a plan');
    only(await readBody(req), []);
    // audit-exempt: only that the news of a plan was read; nothing of the plan changes
    return shown(c, by, { road: await seenRoad(c, idOf(req)), said: '' });
  });
  router.post(`${base}/:roadId/end`, async (req) => {
    const { c, by } = await may(req, 'author', 'close a plan');
    only(await readBody(req), []);
    const road = await endRoad(c, idOf(req), by);
    await audit(req, c, 'road.ended', road.roadId, {
      done: road.steps.filter((s) => s.done !== undefined).length,
      steps: road.steps.length,
    });
    return shown(c, by, { road, said: '' });
  });
  router.post(`${base}/:roadId/again`, async (req) => {
    const { c, by } = await may(req, 'author', 'make a plan');
    const b = await readBody(req);
    only(b, ['day']);
    if (b['day'] !== undefined && !isDay(b['day'])) return bad('"day" is a day, like 2027-03-14');
    const road = await againFrom(c, by, idOf(req), b['day'] !== undefined ? { day: b['day'] as string } : {});
    await audit(req, c, 'road.made', road.roadId, { how: 'again', steps: road.steps.length });
    return shown(c, by, { road, said: 'The same steps again.' }, 201);
  });

  // ---- asking people how far they are ------------------------------------------------------------------------------------------------------

  router.get(`${base}/:roadId/letter`, async (req) => {
    const { c, by } = await may(req, 'author', 'see what people would be told');
    const r = await getRoad(c, idOf(req));
    const l = await roundFor(c, r, by);
    const today = dayOf(r);
    const names = [...new Set(r.steps.filter((s) => s.off !== true).flatMap((s) => s.who))];
    const who = l.to[0]?.name ?? names[0];
    const page = who === undefined ? undefined : stepsPage(r, who, senderOf(c), today);
    return json(
      200,
      {
        letter: {
          message: l.message,
          ...(l.like !== undefined ? { like: l.like } : {}),
          to: l.to,
          without: l.without,
          ...(l.noAddress === true ? { noAddress: true } : {}),
        },
        links:
          r.used === undefined || r.ended !== undefined
            ? []
            : names.map((name) => ({ name, url: `${publicApi(env) ?? ''}${pathFor(c, r, name)}` })),
        ...(page !== undefined && who !== undefined ? { page: { who, html: documentOf(page.title, page.body, undefined, page.css) } } : {}),
      },
      quiet,
    );
  });
  router.post(`${base}/:roadId/send`, async (req) => {
    const { c, by } = await may(req, 'manage', 'write to the people of a plan');
    const b = await readBody(req);
    only(b, ['sendFrom', 'message', 'to']);
    if (
      b['to'] !== undefined &&
      (!Array.isArray(b['to']) || b['to'].length === 0 || b['to'].length > 60 || !b['to'].every((n) => typeof n === 'string'))
    )
      return bad('"to" is a list of names of the plan');
    const sendFrom = b['sendFrom'];
    if (sendFrom !== undefined && (typeof sendFrom !== 'string' || !/^crd_[0-9a-f]{24}$/.test(sendFrom)))
      return bad('"sendFrom" names the email connection the emails are sent through');
    if (sendFrom !== undefined) await requireRecentAuthentication(req, c.workspace, dataConfig, 'write to the people of a plan');
    else if (!isSandbox(c.workspace))
      return refuse('XO needs a mailbox to send these from. Connect one, or copy each one’s link.', 'no_mail');
    const message = b['message'] === undefined ? undefined : readMessage(b['message']);
    const road = await sendRound(c, by, idOf(req), {
      ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
      ...(message !== undefined ? { message } : {}),
      ...(b['to'] !== undefined ? { only: b['to'] as string[] } : {}),
    });
    await audit(req, c, 'road.sent', road.roadId, { letters: road.rounds.at(-1)?.to.length ?? 0, no: road.rounds.at(-1)?.no ?? 0 });
    return shown(c, by, { road, said: '' }, 201);
  });
  router.delete(`${base}/:roadId`, async (req) => {
    const { c } = await may(req, 'author', 'take a plan away');
    const r = await getRoad(c, idOf(req));
    await state(c).delete(roadKey(r.roadId));
    await audit(req, c, 'road.removed', r.roadId, { rounds: r.rounds.length });
    return json(200, { removed: true }, quiet);
  });

  // ---- somebody's own page -----------------------------------------------------------------------------------------------------------------

  const own = (o: Opened, problem?: string): ApiResponse =>
    pageOf(problem !== undefined ? 422 : 200, stepsPage(o.r, o.who, senderOf(o.c), dayOf(o.r), problem));
  router.get(`${STEPS_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openSteps(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    return o === undefined ? pageOf(404, closedGathering()) : own(o);
  });
  router.post(`${STEPS_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openSteps(workspaceStore, dataConfig, env, token);
    if (o === undefined) return pageOf(404, closedGathering());
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), false)) return pageOf(429, slowDown());
    let raw: Buffer;
    try {
      raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(8 * 1024) : await req.rawBody();
    } catch {
      return own(o, 'That was too long');
    }
    const form = new URLSearchParams(raw.toString('utf8'));
    const what = form.get('do') ?? '';
    const s = mineOf(o.r, o.who).find((x) => x.id === form.get('s'));
    if (s === undefined) return own(o, 'That step is not yours any more.');
    const [sender, today] = [senderOf(o.c), dayOf(o.r)];
    if (what === 'longer') return pageOf(200, longerPage(o.r, o.who, s, sender, today));
    if (what === 'stuck') return pageOf(200, stuckPage(o.r, o.who, s, sender));
    const on = form.get('on') ?? '';
    const why = (form.get('why') ?? '').replace(/\s+/g, ' ').trim();
    if (what === 'until' && (!isDayOr(on) || on < today || dayNo(on) - dayNo(today) > ROAD_LIMITS.span))
      return pageOf(422, longerPage(o.r, o.who, s, sender, today, 'Choose a day that is still to come.'));
    if (what === 'why' && (why === '' || why.length > 200))
      return pageOf(422, stuckPage(o.r, o.who, s, sender, 'Write a few words, up to 200 characters.'));
    const did = what === 'why' ? 'stuck' : what;
    if (did !== 'done' && did !== 'ok' && did !== 'until' && did !== 'undone' && did !== 'stuck') return own(o, 'Tap one of the buttons.');
    await hear(o.c, o.r.roadId, o.who, { step: s.id, did, ...(did === 'until' ? { until: on } : {}), ...(did === 'stuck' ? { why } : {}) });
    await recordRoad(o.c, undefined, 'road.heard', o.r.roadId, { did });
    return goTo('?');
  });
}
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'The team';
const isDayOr = (v: string): boolean => {
  try {
    return isDay(v);
  } catch {
    return false;
  }
};
