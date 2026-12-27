/**
 * ADR 0144, 0145 — papers as a table: read, looked at where they say it, put right, and gone on with.
 *
 *   GET    /workspaces/:ws/papers                          my tables, the newest first (read)
 *   GET    /workspaces/:ws/papers/:tableId                 one: its columns, rows, papers, and what is still being read (its person)
 *   GET    /workspaces/:ws/papers/:tableId/file            as Excel or CSV (its person)
 *   GET    /workspaces/:ws/papers/:tableId/page/:sourceId/:page   a page of one of its papers, as a picture (its person)
 *   POST   /workspaces/:ws/papers/:tableId/value           one value: right, another of those found, typed, or shown on the paper (its person)
 *   POST   /workspaces/:ws/papers/:tableId/right           all that XO asked about is right (its person)
 *   POST   /workspaces/:ws/papers/:tableId/columns         the columns, in words; or a row for each line (its person)
 *   POST   /workspaces/:ws/papers/:tableId/papers          more papers in, or one out, or one counted after all (its person)
 *   POST   /workspaces/:ws/papers/:tableId/into            all of it into another table of mine (its person)
 *   POST   /workspaces/:ws/papers/:tableId/name            its name (its person)
 *   POST   /workspaces/:ws/papers/:tableId/seen            what came by itself was looked at (its person)
 *   POST   /workspaces/:ws/papers/:tableId/keep            keep it as a list here; from now on add the next papers, or stop (author)
 *   DELETE /workspaces/:ws/papers/:tableId                 throw the table away; the papers stay (its person)
 *
 * The papers are never changed. The audit log gets ids and counts, never a value, a heading or a name of a file.
 */
import { extname } from 'node:path';
import { pagePicture } from '@xo/compiler';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Spot } from '@xo/papers';
import { actorFor, recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { papersHelper } from '../papers/model.js';
import {
  addPapers,
  allRight,
  countPaper,
  dropPaper,
  fileOf,
  forget,
  keepGoing,
  keepHere,
  looked,
  markUsed,
  mergeInto,
  rename,
  setColumns,
  settle,
  showTable,
  type Fix,
} from '../papers/service.js';
import { getTable, isPaper, PAPER_LIMITS, sourcesOf, tablesOf, type PaperTable } from '../papers/store.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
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
const SOURCE = /^src_[0-9a-f]{8,64}$/;
const spotIn = (v: unknown): Spot => {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const n = (k: string) =>
    typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : bad('"spot" is a place on a page: page, x0, y0, x1, y1');
  const s = { page: n('page'), x0: n('x0'), y0: n('y0'), x1: n('x1'), y1: n('y1') };
  if (!Number.isInteger(s.page) || s.page < 1 || [s.x0, s.y0, s.x1, s.y1].some((x) => x < 0 || x > 1) || s.x1 < s.x0 || s.y1 < s.y0)
    return bad('"spot" is in parts of the page, 0 to 1 from its top left');
  return s;
};

export function registerPaperRoutes(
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
  const base = '/workspaces/:workspaceId/papers';
  const mine = async (req: ApiRequest, level: WorkspacePermission = 'read', action?: string) => {
    const c = await may(req, level, action);
    const by = callerIdentityId(req);
    return { c, by, t: await getTable(c, req.params['tableId'] ?? '', by) };
  };
  const quiet = { 'cache-control': 'no-store' };
  const said = async (c: Where, t: PaperTable, more: Readonly<Record<string, unknown>> = {}, status = 200) =>
    json(status, { table: await showTable(c, t), ...more }, quiet);
  const noted = (
    req: ApiRequest,
    c: Where,
    event: 'papers.used' | 'papers.kept' | 'papers.settled' | 'papers.forgotten',
    t: PaperTable,
    detail: Readonly<Record<string, number | boolean | string>> = {},
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'paper_table', id: t.tableId }, detail });

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    return json(
      200,
      {
        tables: (await tablesOf(c, callerIdentityId(req))).slice(0, 60).map((t) => ({
          tableId: t.tableId,
          name: t.name,
          at: t.at,
          papers: t.papers.filter((p) => p.twice === undefined).length,
          rows: t.rows.length,
          fresh: t.papers.filter((p) => p.fresh === true).length,
          asks: t.rows.reduce((n, r) => n + r.cells.filter((x) => x?.doubt !== undefined).length, 0),
          every: t.every !== undefined,
          kept: t.kept !== undefined,
        })),
      },
      quiet,
    );
  });
  router.get(`${base}/:tableId`, async (req) => {
    const { c, t } = await mine(req);
    return said(c, t);
  });
  router.get(`${base}/:tableId/file`, async (req) => {
    const { c, t } = await mine(req);
    const as = req.query.get('as') ?? 'xlsx';
    if (as !== 'xlsx' && as !== 'csv') return bad('"as" is xlsx or csv');
    const f = fileOf(t, as);
    if (t.used === undefined) {
      await markUsed(c, t, 'file');
      await noted(req, c, 'papers.used', t, { how: as, papers: t.papers.length, rows: t.rows.length });
    }
    return {
      status: 200,
      headers: {
        'content-type': f.type,
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || `Papers.${as}`}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  router.get(`${base}/:tableId/page/:sourceId/:page`, async (req) => {
    const { c, t } = await mine(req);
    const paper = t.papers.find((p) => p.sourceId === req.params['sourceId']);
    const n = Number(req.params['page']);
    if (paper === undefined || !Number.isInteger(n) || n < 1 || n > 200) throw new NotFoundError('that page is not in this table');
    const bytes = await sourcesOf(c).getContent(paper.sourceId);
    const p = bytes.ok ? await pagePicture(extname(paper.name), bytes.value, n).catch(() => undefined) : undefined;
    if (p === undefined) throw new NotFoundError('that page cannot be shown');
    return {
      status: 200,
      headers: { 'content-type': p.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=600' },
      body: Buffer.from(p.bytes),
    };
  });
  router.post(`${base}/:tableId/value`, async (req) => {
    const { c, t } = await mine(req);
    const b = await readBody(req);
    only(b, ['paper', 'line', 'column', 'right', 'other', 'value', 'spot', 'nothing']);
    const { paper, line, column } = b;
    if (typeof paper !== 'string' || typeof column !== 'number' || !Number.isInteger(column))
      return bad('"paper" and "column" say which value');
    if (line !== undefined && (typeof line !== 'number' || !Number.isInteger(line)))
      return bad('"line" is the number of a line on the paper');
    const ways = ['right', 'other', 'value', 'spot', 'nothing'].filter((k) => b[k] !== undefined);
    if (ways.length !== 1) return bad('say one of: right, other, value, spot, nothing');
    const fix: Fix =
      b['right'] === true
        ? { is: 'right' }
        : b['nothing'] === true
          ? { is: 'nothing' }
          : typeof b['other'] === 'number'
            ? { is: 'other', n: b['other'] }
            : typeof b['value'] === 'string' && b['value'].trim() !== ''
              ? { is: 'value', value: b['value'] }
              : b['spot'] !== undefined
                ? { is: 'spot', spot: spotIn(b['spot']) }
                : bad('say one of: right, other, value, spot, nothing');
    const r = await settle(c, t, paper, column, line, fix, await hasPermission(req, c.workspace, 'author'));
    await noted(req, c, 'papers.settled', t, { how: fix.is, also: r.also });
    return said(c, r.table, { also: r.also });
  });
  router.post(`${base}/:tableId/right`, async (req) => {
    const { c, t } = await mine(req);
    only(await readBody(req), []);
    const out = await allRight(c, t);
    await noted(req, c, 'papers.settled', t, { how: 'all' });
    return said(c, out);
  });
  router.post(`${base}/:tableId/columns`, async (req) => {
    const { c, t } = await mine(req);
    const b = await readBody(req);
    only(b, ['columns', 'lines']);
    const cols = b['columns'];
    if (
      cols !== undefined &&
      (!Array.isArray(cols) || cols.length > 16 || !cols.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= 80))
    )
      return bad('"columns" is up to 16 names of columns, in your words');
    if (b['lines'] !== undefined && typeof b['lines'] !== 'boolean') return bad('"lines" is true or false');
    const lines = (b['lines'] as boolean | undefined) ?? t.lines;
    // from papers to lines and back the columns are others: XO suggests them anew
    return said(c, await setColumns(c, t, (cols as string[] | undefined) ?? [], lines, papersHelper(env)));
  });
  router.post(`${base}/:tableId/papers`, async (req) => {
    const { c, t } = await mine(req);
    const b = await readBody(req);
    only(b, ['add', 'out', 'count']);
    for (const k of ['out', 'count'] as const)
      if (b[k] !== undefined) {
        const id = b[k];
        if (typeof id !== 'string' || !SOURCE.test(id)) return bad(`"${k}" is one of its papers`);
        return said(c, await (k === 'out' ? dropPaper : countPaper)(c, t, id));
      }
    const add = b['add'];
    if (
      !Array.isArray(add) ||
      add.length === 0 ||
      add.length > PAPER_LIMITS.drop ||
      !add.every((x) => typeof x === 'string' && SOURCE.test(x))
    )
      return bad(`"add" is up to ${PAPER_LIMITS.drop} papers that are here`);
    const records = [];
    for (const id of new Set(add as string[])) {
      const r = await sourcesOf(c).get(id);
      if (!r.ok) throw new NotFoundError(`document "${id}"`);
      if (!isPaper(r.value)) return bad('a paper is a PDF, a scan or a photo');
      records.push(r.value);
    }
    return said(c, await addPapers(c, t, records, { help: papersHelper(env) }));
  });
  router.post(`${base}/:tableId/into`, async (req) => {
    const { c, by, t } = await mine(req);
    const b = await readBody(req);
    only(b, ['tableId']);
    if (typeof b['tableId'] !== 'string') return bad('"tableId" is the table it goes into');
    return said(c, await mergeInto(c, t, await getTable(c, b['tableId'], by)));
  });
  router.post(`${base}/:tableId/name`, async (req) => {
    const { c, t } = await mine(req);
    const b = await readBody(req);
    only(b, ['name']);
    if (typeof b['name'] !== 'string') return bad('"name" is what it is called');
    return said(c, await rename(c, t, b['name']));
  });
  router.post(`${base}/:tableId/seen`, async (req) => {
    const { c, t } = await mine(req);
    only(await readBody(req), []);
    return said(c, await looked(c, t));
  });
  router.post(`${base}/:tableId/keep`, async (req) => {
    const { c, t } = await mine(req, 'author', 'keep papers as a list here');
    const b = await readBody(req);
    only(b, ['every']);
    if (b['every'] !== undefined && typeof b['every'] !== 'boolean') return bad('"every" is true or false');
    let out = t.kept === undefined ? await keepHere(c, t, actorFor(req, c.workspace)) : t;
    if (typeof b['every'] === 'boolean') out = await keepGoing(c, out, b['every']);
    await noted(req, c, 'papers.kept', t, { every: out.every !== undefined, papers: t.papers.length });
    return said(c, out);
  });
  router.delete(`${base}/:tableId`, async (req) => {
    const { c, t } = await mine(req);
    await forget(c, t);
    await noted(req, c, 'papers.forgotten', t);
    return json(200, { forgotten: true });
  });
}
