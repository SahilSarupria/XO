/**
 * ADR 0142, 0143 — the whole job: said in one go, seen as a line before it starts, and walked to its end by everybody on it.
 *
 *   POST /workspaces/:ws/whole-jobs/look               the words, or a changed plan, as a line with today's counts (author)
 *   POST /workspaces/:ws/whole-jobs                    start it (author; manage where it writes to people)
 *   GET  /workspaces/:ws/whole-jobs                    every job kept here, and where each stands (read)
 *   GET  /workspaces/:ws/whole-jobs/:jobId             one: who is where, what waits, what came of it (read)
 *   GET  /workspaces/:ws/whole-jobs/:jobId/file        the Excel file of a step (whoever was told of it)
 *   POST /workspaces/:ws/whole-jobs/:jobId/again       from the beginning, with whoever is on the list now (author)
 *   POST /workspaces/:ws/whole-jobs/:jobId/go-on       look again now, and do what is due (author)
 *   POST /workspaces/:ws/whole-jobs/:jobId/time        what a step waits for has come (author)
 *   POST /workspaces/:ws/whole-jobs/:jobId/off         somebody needs nothing more (author)
 *   POST /workspaces/:ws/whole-jobs/:jobId/name        another name (author)
 *   POST /workspaces/:ws/whole-jobs/:jobId/seen        the caller has seen what they were told (whoever was told)
 *   POST /workspaces/:ws/whole-jobs/:jobId/end         end it; what waits for a yes is taken back (author)
 *
 * Every email is drafted by a workflow of the one engine and goes after a person's yes. The audit log gets ids and counts, never a row.
 */
import { ErrorCode, XoError } from '@xo/errors';
import { checkPlan, PLAN_LIMITS, type OfferId } from '@xo/whole-job';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { isSandbox } from '../sandbox/sandbox.js';
import { byMail } from '../whole-jobs/daily.js';
import { fileOfNews } from '../whole-jobs/file.js';
import { calledBy, lineShown, planOf, seenThrough, showPlan, showWhole } from '../whole-jobs/look.js';
import {
  allWhole,
  beginWhole,
  endWhole,
  getWhole,
  goOnWith,
  nameWhole,
  OFFERS,
  offTheLine,
  roundNow,
  seenWhole,
  timeFor,
  worldWith,
  type Did,
  type Where,
} from '../whole-jobs/service.js';
import { planShape } from '../whole-jobs/shape.js';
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
const zone = (v: unknown): string => {
  if (v === undefined) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: v as string });
    return v as string;
  } catch {
    return bad('"timezone" is a time zone, like Europe/London');
  }
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`"${what}" is up to ${max} characters`);
const quiet = { 'cache-control': 'no-store' };

export function registerWholeJobRoutes(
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
  const base = '/workspaces/:workspaceId/whole-jobs';
  const idOf = (req: ApiRequest) => req.params['jobId'] ?? '';
  const shown = async (c: Where, by: string, jobId: string) => showWhole(c, await getWhole(c, jobId), by, await worldWith(c, by));
  const told = async (c: Where, d: Did) => {
    for (const x of d.news) if (x.mail === true) await byMail(c, d.job, x);
  };
  const audit = (
    req: ApiRequest,
    c: Where,
    event: Parameters<typeof recordAudit>[3]['event'],
    jobId: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'whole_job', id: jobId }, detail });
  const counts = (d: Did) => ({ news: d.news.length, letters: d.letters.reduce((k, x) => k + x.count, 0), finished: d.finished.length });

  router.post(`${base}/look`, async (req) => {
    const { c, by } = await may(req, 'author', 'set up a job');
    const b = await readBody(req);
    only(b, ['text', 'plan', 'asked', 'about', 'timezone', 'through']);
    const timezone = zone(b['timezone']);
    const ws = await worldWith(c, by);
    if (b['plan'] === undefined) {
      const text = words(b['text'], 'text', 1200);
      const about = b['about'] === undefined ? undefined : words(b['about'], 'about', 300);
      const r = planOf(text, ws, { timezone, ...(about !== undefined ? { about } : {}) });
      return json(
        200,
        {
          job:
            r === undefined
              ? null
              : await showPlan(c, by, ws, r.plan, {
                  asked: text,
                  timezone,
                  doubts: r.doubts,
                  unknown: r.unknown,
                  ...(r.lists !== undefined && about === undefined ? { lists: r.lists } : {}),
                }),
        },
        quiet,
      );
    }
    const shape = planShape(b['plan']);
    const plan = b['through'] === true && checkPlan(shape, ws) === undefined ? seenThrough(shape, ws, by) : shape;
    const wrong = checkPlan(plan, ws);
    if (wrong !== undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `This step needs ${wrong}.`, { context: { reason: 'not_whole' } });
    const asked = b['asked'] === undefined ? plan.name : words(b['asked'], 'asked', 1200);
    return json(200, { job: await showPlan(c, by, ws, plan, { asked, timezone }) }, quiet);
  });

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'start a job');
    const b = await readBody(req);
    only(b, ['plan', 'asked', 'timezone', 'added', 'sendFrom']);
    const plan = planShape(b['plan']);
    const writes = plan.stops.some((s) => s.do === 'write');
    const sendFrom = b['sendFrom'];
    if (sendFrom !== undefined && (typeof sendFrom !== 'string' || !/^crd_[0-9a-f]{24}$/.test(sendFrom)))
      return bad('"sendFrom" names the email connection the emails are sent through');
    const added = b['added'] ?? [];
    if (!Array.isArray(added) || !added.every((x) => (OFFERS as readonly unknown[]).includes(x)))
      return bad(`"added" names steps: ${OFFERS.join(', ')}`);
    if (writes) {
      await requirePermission(req, c.workspace, 'manage', dataConfig, { action: 'start a job that writes to people' });
      if (sendFrom !== undefined) await requireRecentAuthentication(req, c.workspace, dataConfig, 'start a job that writes to people');
      else if (!isSandbox(c.workspace))
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'XO needs a mailbox to send these from. Connect one, and start it then.', {
          context: { reason: 'no_mail' },
        });
    }
    const d = await beginWhole(c, by, {
      plan,
      asked: b['asked'] === undefined ? plan.name : words(b['asked'], 'asked', 1200),
      timezone: zone(b['timezone']),
      added: added as OfferId[],
      ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
    });
    await told(c, d);
    await audit(req, c, 'whole_job.started', d.job.jobId, { steps: plan.stops.length, writes, start: plan.start.kind, ...counts(d) });
    return json(201, { job: await shown(c, by, d.job.jobId) }, quiet);
  });
  router.get(base, async (req) => {
    const { c, by } = await may(req, 'read');
    const [jobs, called] = await Promise.all([allWhole(c), calledBy(c, by)]);
    return json(200, { jobs: jobs.map((j) => lineShown(j, by, called)) }, quiet);
  });
  router.get(`${base}/:jobId`, async (req) => {
    const { c, by } = await may(req, 'read');
    return json(200, { job: await shown(c, by, idOf(req)) }, quiet);
  });
  router.get(`${base}/:jobId/file`, async (req) => {
    const { c, by } = await may(req, 'read');
    const j = await getWhole(c, idOf(req));
    const f = await fileOfNews(j, req.query.get('of') ?? '', by, () => worldWith(c, by));
    await audit(req, c, 'whole_job.taken', j.jobId, { bytes: f.bytes.length });
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'List.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  const act = (
    path: string,
    action: string,
    f: (c: Where, by: string, jobId: string, b: Readonly<Record<string, unknown>>) => Promise<Did | undefined>,
    event: Parameters<typeof recordAudit>[3]['event'] = 'whole_job.changed',
  ) =>
    router.post(`${base}/:jobId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const d = await f(c, by, idOf(req), await readBody(req));
      if (d !== undefined) await told(c, d);
      await audit(req, c, event, idOf(req), { how: path, ...(d !== undefined ? counts(d) : {}) });
      return json(200, { job: await shown(c, by, idOf(req)) }, quiet);
    });
  act(
    'again',
    'start a job again',
    async (c, _by, jobId, b) => {
      only(b, []);
      return roundNow(c, jobId);
    },
    'whole_job.started',
  );
  act('go-on', 'go on with a job', async (c, _by, jobId, b) => {
    only(b, []);
    return goOnWith(c, jobId);
  });
  act('time', 'say that it is time', async (c, _by, jobId, b) => {
    only(b, ['stop']);
    return timeFor(c, jobId, words(b['stop'], 'stop', 20));
  });
  act('off', 'take somebody off a job', async (c, _by, jobId, b) => {
    only(b, ['who']);
    const who = b['who'];
    if (!Array.isArray(who) || who.length === 0 || who.length > 500 || !who.every((x) => typeof x === 'string' && x.length <= 40))
      return bad('"who" names 1 to 500 of those on it');
    return offTheLine(c, jobId, who as string[]);
  });
  act('name', 'name a job', async (c, _by, jobId, b) => {
    only(b, ['name']);
    await nameWhole(c, jobId, words(b['name'], 'name', PLAN_LIMITS.name).replace(/[\r\n]+/g, ' '));
    return undefined;
  });
  router.post(`${base}/:jobId/seen`, async (req) => {
    const { c, by } = await may(req, 'read');
    only(await readBody(req), []);
    await seenWhole(c, idOf(req), by);
    return json(200, { ok: true }, quiet);
  });
  router.post(`${base}/:jobId/end`, async (req) => {
    const { c } = await may(req, 'author', 'end a job');
    only(await readBody(req), []);
    const j = await endWhole(c, idOf(req));
    await audit(req, c, 'whole_job.ended', j.jobId, { rounds: j.rounds.length + j.old.length });
    return json(200, { ok: true }, quiet);
  });
}
