/**
 * D10 / owner decision of 8 Dec 2026 ("XO-hosted databases primarily") — a database XO builds and keeps for a workspace from its
 * own lists, with `@xo/database-creator`:
 *
 *   POST /workspaces/:ws/databases/plan   { sourceIds? }          the tables and columns XO would create, their types, and the
 *                                                                  notes it could not make exact; a digest of the plan (author)
 *   POST /workspaces/:ws/databases        { name, digest, sourceIds? }   creates it if the plan still has that digest (the lists did
 *                                                                  not change since), checks that every cell reads back as it was
 *                                                                  read, and keeps it in the workspace's data (author)
 *   GET  /workspaces/:ws/databases                                 the databases (read)
 *   GET  /workspaces/:ws/databases/:id                             one, with its plan and check (read)
 *   GET  /workspaces/:ws/databases/:id/tables/:table?limit&offset  rows of a table, read-only (read)
 *   GET  /workspaces/:ws/databases/:id/file                        the SQLite file (read)
 *
 * XO writes only new files it owns; it never writes into a customer's existing database (the first version's rule). Audit entries
 * carry ids and counts only.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createDatabaseFile,
  DatabaseCreateError,
  planDatabase,
  type CreateResult,
  type DatabasePlan,
  type SourceTable,
} from '@xo/database-creator';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { currentSources } from '../goals/workspace-view.js';
import { documentsOf } from '../understanding/construct-design.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

const LISTS = new Set(['.csv', '.tsv', '.xlsx', '.xls', '.ods']);
const DB_ID = /^db_[0-9a-f]{20}$/;
const MAX_TABLES = 50;
const MAX_ROWS = 200_000;

export interface HostedDatabase {
  readonly databaseId: string;
  readonly name: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly sources: readonly string[];
  readonly planDigest: string;
  readonly plan: DatabasePlan;
  readonly check: Pick<CreateResult, 'tables' | 'ok' | 'notes'>;
}

const dirOf = (w: WorkspaceRecord, dc: WorkspaceDataConfig) => join(dc.dataRootDir, w.workspaceId, 'databases');
const digestOf = (p: DatabasePlan, sources: readonly string[]) =>
  `sha256:${createHash('sha256').update(JSON.stringify({ p, sources })).digest('hex')}`;

/** The workspace's lists as tables: every sheet of every list it holds (or of the ones named), in source order. */
async function tablesOf(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  sourceIds?: readonly string[],
): Promise<{ tables: SourceTable[]; sources: string[] }> {
  const all = (await currentSources(w, dc)).filter((r) => LISTS.has(r.extension));
  const chosen = sourceIds === undefined ? all : all.filter((r) => sourceIds.includes(r.sourceId));
  if (sourceIds !== undefined && chosen.length !== sourceIds.length)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'every source must be one of the workspace’s lists (a spreadsheet or CSV)');
  if (chosen.length === 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the workspace has no lists to make a database from');
  const { docs } = await documentsOf(w, dc, chosen);
  const tables = docs
    .filter((d) => d.rows.length > 0)
    .slice(0, MAX_TABLES)
    .map((d) => ({
      source: d.sheet !== undefined && d.sheet !== '' ? `${d.filename} ${d.sheet}` : d.filename,
      header: d.rows[0]!.map((h) => String(h ?? '')),
      rows: d.rows.slice(1, MAX_ROWS + 1).map((r) => r.map((c) => (c === '' || c === undefined ? null : c))),
    }));
  return { tables, sources: chosen.map((r) => r.sourceId) };
}

async function readDb(w: WorkspaceRecord, dc: WorkspaceDataConfig, id: string): Promise<HostedDatabase> {
  if (!DB_ID.test(id)) throw new NotFoundError(`database "${id}"`);
  try {
    return JSON.parse(await readFile(join(dirOf(w, dc), `${id}.json`), 'utf8')) as HostedDatabase;
  } catch {
    throw new NotFoundError(`database "${id}"`);
  }
}

export function registerHostedDatabaseRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        if (e instanceof DatabaseCreateError)
          return errorToResponse(
            new XoError(e.reason === 'exists' ? ErrorCode.ALREADY_EXISTS : ErrorCode.PRECONDITION_FAILED, e.message, {
              context: { reason: e.reason },
            }),
          );
        return errorToResponse(e);
      }
    };
  const sourceIdsOf = (b: Record<string, unknown>): string[] | undefined => {
    const s = b['sourceIds'];
    if (s === undefined) return undefined;
    if (!Array.isArray(s) || s.length === 0 || s.length > MAX_TABLES || !s.every((x) => typeof x === 'string'))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `"sourceIds" is a list of 1 to ${MAX_TABLES} source ids`);
    return s as string[];
  };
  const body = async (req: ApiRequest, allowed: readonly string[]): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    const v = b.value ?? {};
    const extra = Object.keys(v).filter((k) => !allowed.includes(k));
    if (extra.length > 0) throw new XoError(ErrorCode.INVALID_ARGUMENT, `unknown field(s): ${extra.join(', ')}`);
    return v;
  };

  router.post(
    '/workspaces/:workspaceId/databases/plan',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'plan a database' });
      const ids = sourceIdsOf(await body(req, ['sourceIds']));
      const { tables, sources } = await tablesOf(w, dataConfig, ids);
      const plan = planDatabase(tables);
      return json(200, { plan, sources, digest: digestOf(plan, sources) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/databases',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'author', dataConfig, { action: 'create a database' });
      const b = await body(req, ['name', 'digest', 'sourceIds']);
      const name = b['name'];
      if (typeof name !== 'string' || name.trim() === '' || name.length > 80 || /[\r\n]/.test(name))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" is one line of at most 80 characters');
      if (typeof b['digest'] !== 'string')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"digest" is the plan’s digest, from POST …/databases/plan');
      const { tables, sources } = await tablesOf(w, dataConfig, sourceIdsOf(b));
      const plan = planDatabase(tables);
      const digest = digestOf(plan, sources);
      if (digest !== b['digest'])
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the lists changed since the plan was made; plan again and review it', {
          context: { reason: 'plan_changed' },
        });
      const databaseId = `db_${randomBytes(10).toString('hex')}`;
      await mkdir(dirOf(w, dataConfig), { recursive: true });
      const result = await createDatabaseFile(join(dirOf(w, dataConfig), `${databaseId}.sqlite`), tables, plan);
      const identityId = req.identity?.identityId ?? 'unknown';
      const record: HostedDatabase = {
        databaseId,
        name: name.trim(),
        createdAt: new Date().toISOString(),
        createdBy: identityId,
        sources,
        planDigest: digest,
        plan,
        check: { tables: result.tables, ok: result.ok, notes: result.notes },
      };
      await writeFile(join(dirOf(w, dataConfig), `${databaseId}.json`), JSON.stringify(record, null, 2), { flag: 'wx' });
      await recordAudit(req, w, dataConfig, {
        event: 'database.created',
        result: result.ok ? 'succeeded' : 'failed',
        target: { kind: 'database', id: databaseId },
        detail: { tables: plan.tables.length, rows: plan.tables.reduce((n, t) => n + t.rowCount, 0), verified: result.ok },
      });
      return json(201, { database: record });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/databases',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const names = (await readdir(dirOf(w, dataConfig)).catch(() => [] as string[]))
        .filter((n) => /^db_[0-9a-f]{20}\.json$/.test(n))
        .sort();
      const out = [];
      for (const n of names) {
        const d = await readDb(w, dataConfig, n.slice(0, -5)).catch(() => undefined);
        if (d !== undefined)
          out.push({
            databaseId: d.databaseId,
            name: d.name,
            createdAt: d.createdAt,
            tables: d.plan.tables.map((t) => ({ name: t.name, rows: t.rowCount })),
            verified: d.check.ok,
          });
      }
      return json(200, { databases: out });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/databases/:databaseId',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { database: await readDb(w, dataConfig, req.params['databaseId'] ?? '') });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/databases/:databaseId/tables/:table',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const d = await readDb(w, dataConfig, req.params['databaseId'] ?? '');
      const table = d.plan.tables.find((t) => t.name === req.params['table']);
      if (table === undefined) throw new NotFoundError(`table "${req.params['table'] ?? ''}"`);
      const limit = Number(req.query.get('limit') ?? '100');
      const offset = Number(req.query.get('offset') ?? '0');
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(offset) || offset < 0)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"limit" is 1 to 1000 and "offset" 0 or more');
      const specifier = 'node:sqlite';
      const { DatabaseSync } = (await import(specifier)) as {
        DatabaseSync: new (
          p: string,
          o: { readOnly: boolean },
        ) => { prepare(s: string): { all(...v: number[]): unknown[] }; close(): void };
      };
      const db = new DatabaseSync(join(dirOf(w, dataConfig), `${d.databaseId}.sqlite`), { readOnly: true });
      try {
        // the table's name is one XO planned (checked against the plan above), quoted as an identifier
        const rows = db.prepare(`SELECT * FROM "${table.name.replace(/"/g, '""')}" LIMIT ? OFFSET ?`).all(limit, offset);
        return json(200, { table: table.name, columns: table.columns, rows, total: table.rowCount, limit, offset });
      } finally {
        db.close();
      }
    }),
  );

  router.get(
    '/workspaces/:workspaceId/databases/:databaseId/file',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig, { action: 'download a database' });
      const d = await readDb(w, dataConfig, req.params['databaseId'] ?? '');
      const bytes = await readFile(join(dirOf(w, dataConfig), `${d.databaseId}.sqlite`));
      return {
        status: 200,
        body: bytes,
        headers: { 'content-type': 'application/vnd.sqlite3', 'content-disposition': `attachment; filename="${d.databaseId}.sqlite"` },
      };
    }),
  );
}
