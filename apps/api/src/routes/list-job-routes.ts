/**
 * ADR 0139, 0140 — work on lists: what was asked of a file, its switches, its questions, and the same for the next one.
 *
 *   GET  /workspaces/:ws/list-jobs                    mine, the newest first (read)
 *   GET  /workspaces/:ws/list-jobs/:jobId             one: its steps with what each changed, the file from above, what to ask (its person)
 *   GET  /workspaces/:ws/list-jobs/:jobId/rows        its rows, a page at a time: all, changed, out; gone, new, same of two lists (its person)
 *   GET  /workspaces/:ws/list-jobs/:jobId/file        as Excel or CSV (its person)
 *   POST /workspaces/:ws/list-jobs/:jobId/switch      a step on or off (its person)
 *   POST /workspaces/:ws/list-jobs/:jobId/answer      answers to what XO asks (its person)
 *   POST /workspaces/:ws/list-jobs/:jobId/right       do what was only shown (its person)
 *   POST /workspaces/:ws/list-jobs/:jobId/use         keep the result here (author)
 *   POST /workspaces/:ws/list-jobs/:jobId/every       do the same to every file of this shape (author)
 *   GET  /workspaces/:ws/list-recipes                 what is done every time, and what came of it (read)
 *   POST /workspaces/:ws/list-recipes/:recipeId/end   stop that (its person)
 *
 * The file that came is never changed. The audit log gets ids and counts, never a cell, a heading or what was asked.
 */
import { ErrorCode, XoError } from '@xo/errors';
import { actorFor, recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  answerJob,
  endRecipe,
  fileOf,
  getJob,
  jobRows,
  keepDoing,
  listJobs,
  listRecipes,
  markUsed,
  putRight,
  SHOW,
  showJob,
  showRecipe,
  switchStep,
  useHere,
  type Show,
} from '../list-jobs/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import type { Where } from '../ways/service.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const only = (b: Readonly<Record<string, unknown>>, fields: readonly string[]) => {
  const extra = Object.keys(b).filter((k) => !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};

export function registerListJobRoutes(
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
  const base = '/workspaces/:workspaceId/list-jobs';
  const mine = async (req: ApiRequest, level: WorkspacePermission = 'read', action?: string) => {
    const c = await may(req, level, action);
    const by = callerIdentityId(req);
    return { c, by, j: await getJob(c, req.params['jobId'] ?? '', by) };
  };
  const quiet = { 'cache-control': 'no-store' };

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    return json(
      200,
      {
        jobs: (await listJobs(c, callerIdentityId(req))).slice(0, 60).map((j) => ({
          jobId: j.jobId,
          title: j.title,
          at: j.at,
          is: j.job.is,
          files: j.files.map((f) => f.name),
          ...(j.used !== undefined ? { used: j.used } : {}),
        })),
      },
      quiet,
    );
  });
  router.get(`${base}/:jobId`, async (req) => {
    const { c, j } = await mine(req);
    return json(200, { job: await showJob(c, j) }, quiet);
  });
  router.get(`${base}/:jobId/rows`, async (req) => {
    const { c, j } = await mine(req);
    const show = req.query.get('show') ?? 'all';
    const from = Number(req.query.get('from') ?? '0');
    if (!(SHOW as readonly string[]).includes(show)) return bad(`"show" is one of ${SHOW.join(', ')}`);
    if (!Number.isInteger(from) || from < 0) return bad('"from" is how many rows to pass over');
    return json(200, { table: await jobRows(c, j, show as Show, from) }, quiet);
  });
  router.get(`${base}/:jobId/file`, async (req) => {
    const { c, j } = await mine(req);
    const as = req.query.get('as') ?? 'xlsx';
    if (as !== 'xlsx' && as !== 'csv') return bad('"as" is xlsx or csv');
    const f = await fileOf(c, j, as, { marked: req.query.get('marked') === '1' });
    if (j.used === undefined) {
      await markUsed(c, j, { at: new Date().toISOString(), how: 'file' });
      await recordAudit(req, c.workspace, dataConfig, {
        event: 'list_job.used',
        result: 'succeeded',
        target: { kind: 'list_job', id: j.jobId },
        detail: { how: as, steps: j.job.steps.length },
      });
    }
    return {
      status: 200,
      headers: {
        'content-type': f.type,
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || `List.${as}`}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  router.post(`${base}/:jobId/switch`, async (req) => {
    const { c, j } = await mine(req);
    const b = await readBody(req);
    only(b, ['key', 'on']);
    if (typeof b['key'] !== 'string' || typeof b['on'] !== 'boolean') return bad('"key" names a step, and "on" is true or false');
    return json(200, { job: await showJob(c, await switchStep(c, j, b['key'], b['on'])) }, quiet);
  });
  router.post(`${base}/:jobId/answer`, async (req) => {
    const { c, j } = await mine(req);
    const b = await readBody(req);
    only(b, ['answers']);
    const a = b['answers'];
    if (typeof a !== 'object' || a === null || Array.isArray(a) || Object.keys(a).length === 0 || Object.keys(a).length > 200)
      return bad('"answers" holds an answer for each question, by its id');
    return json(200, { job: await showJob(c, await answerJob(c, j, a as Record<string, unknown>)) }, quiet);
  });
  router.post(`${base}/:jobId/right`, async (req) => {
    const { c, j } = await mine(req);
    only(await readBody(req), []);
    return json(200, { job: await showJob(c, await putRight(c, j)) }, quiet);
  });
  router.post(`${base}/:jobId/use`, async (req) => {
    const { c, j } = await mine(req, 'author', 'keep a list here');
    only(await readBody(req), []);
    const r = await useHere(c, j, actorFor(req, c.workspace));
    return json(201, { job: await showJob(c, r.job), sourceId: r.source.sourceId, name: r.source.originalFilename }, quiet);
  });
  router.post(`${base}/:jobId/every`, async (req) => {
    const { c, j } = await mine(req, 'author', 'have every file of a kind done the same way');
    only(await readBody(req), []);
    const r = await keepDoing(c, j);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'list_recipe.kept',
      result: 'succeeded',
      target: { kind: 'list_recipe', id: r.recipeId },
      detail: { steps: r.job.steps.length, here: r.here },
    });
    return json(201, { recipe: showRecipe(r), job: await showJob(c, await getJob(c, j.jobId, j.by)) }, quiet);
  });

  router.get('/workspaces/:workspaceId/list-recipes', async (req) => {
    const c = await may(req, 'read');
    return json(200, { recipes: (await listRecipes(c, callerIdentityId(req))).map(showRecipe) }, quiet);
  });
  router.post('/workspaces/:workspaceId/list-recipes/:recipeId/end', async (req) => {
    const c = await may(req, 'read');
    const id = req.params['recipeId'] ?? '';
    await endRecipe(c, id, callerIdentityId(req));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'list_recipe.ended',
      result: 'succeeded',
      target: { kind: 'list_recipe', id },
    });
    return json(200, { ended: true });
  });
}
