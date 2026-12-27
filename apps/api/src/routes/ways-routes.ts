/**
 * ADR 0133 to 0135 — ways to a want, tell me when, and what XO did.
 *
 *   POST /workspaces/:ws/ways                what somebody wants, in words or part by part, with the ways to it tried on today's rows (author)
 *   POST /workspaces/:ws/ways/rows           the rows it is about, to look at or take along (read)
 *   GET  /workspaces/:ws/watches             what I asked to be told about, and what was said (read)
 *   POST /workspaces/:ws/watches             keep one (read)
 *   POST /workspaces/:ws/watches/:id/seen    I have seen what was said (its keeper)
 *   POST /workspaces/:ws/watches/:id/mail    by email as well, or not (its keeper)
 *   POST /workspaces/:ws/watches/:id/end     stop looking (its keeper)
 *   POST /workspaces/:ws/scheduled-tasks     scheduled tasks of another assistant, and what each becomes here (read)
 *   GET  /workspaces/:ws/work-done?month=    finished pieces of work in a month (read)
 *
 * A way that does something is set up as every workflow is: POST /workflow-designs with `way`, approved by a person. Nothing here sends or
 * changes anything, and the audit log gets ids and counts only.
 */
import { ErrorCode, XoError } from '@xo/errors';
import type { Schedule } from '@xo/understanding';
import { recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { readView, tablesHere } from '../pictures/service.js';
import { endWatch, getWatch, keepWatch, mailWatch, seenWatch, watchesOf, type Watch, type WatchOn } from '../watches/service.js';
import { askForWays, layoutOfWant, noteChosen, readWantBody, readWhen, rowsOf, showWant, worldOf, type Where } from '../ways/service.js';
import { becomes, TASKS, type TaskIn } from '../watches/tasks.js';
import { workDone } from '../work-done/service.js';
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

export function registerWaysRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  const base = '/workspaces/:workspaceId';

  router.post(`${base}/ways`, async (req) => {
    const c = await may(req, 'author', 'look for ways to a goal');
    const b = await readBody(req);
    only(b, ['text', 'about', 'want', 'asked', 'timezone']);
    const by = callerIdentityId(req);
    const words = (k: string) =>
      typeof b[k] === 'string' && (b[k] as string).length <= 2000 ? (b[k] as string).trim() : bad(`"${k}" is text`);
    if (b['want'] !== undefined) {
      const ws = await worldOf(c, by);
      const want = readWantBody(b['want'], ws);
      return json(200, { ways: await showWant(c, ws, want, by, { asked: b['asked'] !== undefined ? words('asked') : '' }) });
    }
    const text = words('text');
    if (text === '') return bad('"text" says what is wanted');
    const found = await askForWays(c, by, text, {
      loose: true,
      timezone: typeof b['timezone'] === 'string' ? b['timezone'].slice(0, 64) : 'UTC',
      ...(b['about'] !== undefined ? { about: words('about') } : {}),
    });
    return json(200, { ways: found ?? null });
  });

  router.post(`${base}/ways/rows`, async (req) => {
    const c = await may(req, 'read');
    const b = await readBody(req);
    only(b, ['want']);
    const ws = await worldOf(c, callerIdentityId(req));
    return json(200, await rowsOf(ws, readWantBody(b['want'], ws), 2000), { 'cache-control': 'no-store' });
  });

  const seen = (w: Watch) => ({
    watchId: w.watchId,
    name: w.name,
    kind: w.on.kind,
    // what it looks at, so that the ways to it are one tap from the news
    ...(w.on.kind === 'rows' ? { want: w.on.want } : w.on.kind === 'page' ? { ask: w.on.ask } : { view: w.on.view }),
    since: w.at,
    mail: w.mail,
    now: w.now ?? null,
    looked: w.looked ?? null,
    blind: w.blind ?? null,
    told: [...w.told]
      .reverse()
      .slice(0, 10)
      .map((t) => ({
        at: t.at,
        line: t.line,
        count: t.count,
        blind: t.blind === true,
        seen: t.seen !== undefined,
        ...(t.draftId !== undefined ? { draftId: t.draftId } : {}),
      })),
  });
  router.get(`${base}/watches`, async (req) => {
    const c = await may(req, 'read');
    return json(200, { watches: (await watchesOf(c, callerIdentityId(req))).map(seen) });
  });
  router.post(`${base}/watches`, async (req) => {
    const c = await may(req, 'read');
    const b = await readBody(req);
    only(b, ['on', 'name', 'mail']);
    const by = callerIdentityId(req);
    const name =
      b['name'] === undefined
        ? undefined
        : typeof b['name'] === 'string' && b['name'].trim() !== ''
          ? b['name'].trim().slice(0, 200)
          : bad('"name" is text');
    const o = (typeof b['on'] === 'object' && b['on'] !== null ? b['on'] : {}) as Record<string, unknown>;
    let on: WatchOn;
    let layout: string | undefined;
    if (o['kind'] === 'rows') {
      const ws = await worldOf(c, by);
      const want = readWantBody(o['want'], ws);
      layout = layoutOfWant(want, ws);
      on = {
        kind: 'rows',
        want: {
          about: want.about,
          where: want.where,
          act: 'watch',
          when: { kind: 'new' },
          ...(want.top !== undefined ? { top: want.top } : {}),
        },
        ...(want.when.kind === 'every' ? { schedule: want.when.schedule } : {}),
      };
    } else if (o['kind'] === 'figure' || o['kind'] === 'regular') {
      const { view } = readView(o['view'], await tablesHere(c));
      if (o['kind'] === 'figure') {
        if (o['than'] !== 'over' && o['than'] !== 'under') return bad('"than" is over or under');
        if (typeof o['n'] !== 'number' || !Number.isFinite(o['n'])) return bad('"n" is a number');
        on = { kind: 'figure', view, than: o['than'], n: o['n'] };
      } else {
        const when = readWhen({ kind: 'every', schedule: o['schedule'] });
        on = { kind: 'regular', view, schedule: (when as { schedule: Schedule }).schedule };
      }
    } else if (o['kind'] === 'page') {
      const ask =
        typeof o['ask'] === 'string' && o['ask'].trim().length >= 4 && o['ask'].length <= 1000
          ? o['ask'].trim()
          : bad('"ask" says what to write');
      const when = readWhen({ kind: 'every', schedule: o['schedule'] });
      on = { kind: 'page', ask, schedule: (when as { schedule: Schedule }).schedule };
    } else return bad('"on" is rows, a figure, regular or a page');
    const w = await keepWatch(c, { on, ...(name !== undefined ? { name } : {}), mail: b['mail'] === true }, by);
    if (layout !== undefined) await noteChosen(c, { act: 'watch', layout }, by);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'watch.kept',
      result: 'succeeded',
      target: { kind: 'watch', id: w.watchId },
      detail: { kind: w.on.kind, mail: w.mail },
    });
    return json(201, { watch: seen(w) });
  });
  const mine = async (req: ApiRequest) => {
    const c = await may(req, 'read');
    return { c, w: await getWatch(c, req.params['watchId'] ?? '', callerIdentityId(req)) };
  };
  router.post(`${base}/watches/:watchId/seen`, async (req) => {
    const { c, w } = await mine(req);
    return json(200, { watch: seen(await seenWatch(c, w)) });
  });
  router.post(`${base}/watches/:watchId/mail`, async (req) => {
    const { c, w } = await mine(req);
    const b = await readBody(req);
    if (typeof b['mail'] !== 'boolean') return bad('"mail" is true or false');
    return json(200, { watch: seen(await mailWatch(c, w, b['mail'])) });
  });
  router.post(`${base}/watches/:watchId/end`, async (req) => {
    const { c, w } = await mine(req);
    await endWatch(c, w);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'watch.ended',
      result: 'succeeded',
      target: { kind: 'watch', id: w.watchId },
      detail: { told: w.told.length },
    });
    return json(200, { ended: true });
  });

  router.post(`${base}/scheduled-tasks`, async (req) => {
    const c = await may(req, 'read');
    const b = await readBody(req);
    only(b, ['tasks', 'timezone']);
    const raw = b['tasks'];
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > TASKS) return bad(`"tasks" is 1 to ${TASKS} tasks`);
    const tasks = raw.map((x): TaskIn => {
      const o = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
      only(o, ['name', 'prompt', 'cron', 'when']);
      const s = (k: string, max: number, must = false): string | undefined =>
        o[k] === undefined && !must
          ? undefined
          : typeof o[k] === 'string' && (o[k] as string).trim() !== ''
            ? (o[k] as string).trim().slice(0, max)
            : bad(`a task's "${k}" is text`);
      const [cron, when] = [s('cron', 100), s('when', 200)];
      return {
        name: s('name', 200, true)!,
        prompt: s('prompt', 20_000, true)!,
        ...(cron !== undefined ? { cron } : {}),
        ...(when !== undefined ? { when } : {}),
      };
    });
    return json(
      200,
      { tasks: await becomes(c, callerIdentityId(req), tasks, typeof b['timezone'] === 'string' ? b['timezone'].slice(0, 64) : 'UTC') },
      { 'cache-control': 'no-store' },
    );
  });
  router.get(`${base}/work-done`, async (req) => {
    const c = await may(req, 'read');
    const month = req.query.get('month') ?? new Date().toISOString().slice(0, 7);
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return bad('"month" is YYYY-MM');
    return json(200, await workDone(c, month), { 'cache-control': 'no-store' });
  });
}
