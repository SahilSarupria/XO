/**
 * S3 — data principals' requests, through the API (the workspace's `manage` permission; changes need a recent sign-in).
 *
 *   POST /workspaces/:workspaceId/data-requests                 { kind, subject, verification, reference?, dueDays? }
 *   GET  /workspaces/:workspaceId/data-requests                 every request: kind, status, due date, overdue (never the person)
 *   GET  /workspaces/:workspaceId/data-requests/:requestId      one request, with where the person was found
 *   POST /workspaces/:workspaceId/data-requests/:requestId/search
 *   POST /workspaces/:workspaceId/data-requests/:requestId/export          access: the person's copy (an attachment)
 *   POST /workspaces/:workspaceId/data-requests/:requestId/correct         correction: { corrections: [{ from, to }] }
 *   POST /workspaces/:workspaceId/data-requests/:requestId/erase           erasure: { deleteSources?: [sourceId] }
 *   POST /workspaces/:workspaceId/data-requests/:requestId/close           { outcome: completed | refused, note }
 */
import { ErrorCode, XoError } from '@xo/errors';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { recordAudit } from '../audit/record.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  closeRequest,
  correctRequest,
  createRequest,
  eraseRequest,
  exportRequest,
  getRequest,
  listRequests,
  parseSubject,
  REQUEST_KINDS,
  searchRequest,
  type DataRequest,
  type RequestKind,
} from '../protection/data-requests.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export function dataRequestDueDays(env: Readonly<Record<string, string | undefined>>): number {
  const v = (env['XO_DATA_REQUEST_DUE_DAYS'] ?? '').trim();
  if (v === '') return 30;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 90) throw new Error(`XO_DATA_REQUEST_DUE_DAYS must be 1 to 90 days (got "${v}")`);
  return n;
}

const summary = (r: DataRequest, now: number) => ({
  requestId: r.requestId,
  kind: r.kind,
  status: r.status,
  ...(r.reference !== undefined ? { reference: r.reference } : {}),
  receivedAt: r.receivedAt,
  dueBy: r.dueBy,
  overdue: Date.parse(r.dueBy) < now && r.status !== 'closed' && r.status !== 'refused',
  places: r.findings?.length ?? null,
});

export function registerDataRequestRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const defaultDue = dataRequestDueDays(env);
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const r = await req.json();
    if (!r.ok) throw r.error;
    const v = r.value ?? {};
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return v as Record<string, unknown>;
  }
  async function manage(
    req: ApiRequest,
    action: string,
    change: boolean,
  ): Promise<{ w: WorkspaceRecord; by: { id: string; kind: string } }> {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action });
    if (change) await requireRecentAuthentication(req, w, dataConfig, action);
    return { w, by: { id: req.identity!.identityId, kind: req.principal?.kind ?? 'user' } };
  }
  const audit = (
    req: ApiRequest,
    w: WorkspaceRecord,
    event: string,
    r: DataRequest,
    detail: Record<string, string | number | boolean> = {},
  ) =>
    recordAudit(req, w, dataConfig, {
      event: event as 'data-request.received',
      result: 'succeeded',
      target: { kind: 'data-request', id: r.requestId },
      detail: { kind: r.kind, status: r.status, ...detail },
    });

  router.post(
    '/workspaces/:workspaceId/data-requests',
    guarded(async (req) => {
      const { w, by } = await manage(req, 'record a data request', false);
      const b = await body(req);
      const kind = b['kind'];
      if (typeof kind !== 'string' || !(REQUEST_KINDS as readonly string[]).includes(kind))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"kind" must be one of: ${REQUEST_KINDS.join(', ')}`);
      const verification = b['verification'];
      if (typeof verification !== 'string' || verification.trim().length < 3 || verification.length > 500)
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          '"verification" must say how the person\'s identity was checked (3 to 500 characters)',
        );
      const reference = b['reference'];
      if (reference !== undefined && (typeof reference !== 'string' || reference.length > 120))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"reference" must be at most 120 characters');
      const dueDays = b['dueDays'] ?? defaultDue;
      if (typeof dueDays !== 'number' || !Number.isInteger(dueDays) || dueDays < 1 || dueDays > 90)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"dueDays" must be 1 to 90');
      const r = await createRequest(w, dataConfig, {
        kind: kind as RequestKind,
        subject: parseSubject(b['subject']),
        verification: verification.trim(),
        ...(typeof reference === 'string' ? { reference } : {}),
        dueDays,
        by: by.id,
      });
      await audit(req, w, 'data-request.received', r);
      return json(201, { request: r });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/data-requests',
    guarded(async (req) => {
      const { w } = await manage(req, 'see data requests', false);
      const now = Date.now();
      return json(200, { requests: (await listRequests(w, dataConfig)).map((r) => summary(r, now)) });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/data-requests/:requestId',
    guarded(async (req) => {
      const { w } = await manage(req, 'see a data request', false);
      return json(200, { request: await getRequest(w, dataConfig, req.params['requestId'] ?? '') });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/data-requests/:requestId/search',
    guarded(async (req) => {
      const { w, by } = await manage(req, 'search for a data principal', false);
      const r = await searchRequest(w, dataConfig, req.params['requestId'] ?? '', by.id);
      await audit(req, w, 'data-request.searched', r, { places: r.findings?.length ?? 0 });
      return json(200, { request: r });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/data-requests/:requestId/export',
    guarded(async (req) => {
      const { w, by } = await manage(req, "make a data principal's copy", true);
      const { request, copy } = await exportRequest(w, dataConfig, req.params['requestId'] ?? '', by.id);
      await audit(req, w, 'data-request.exported', request, { places: request.findings?.length ?? 0 });
      return json(200, copy, {
        'cache-control': 'no-store',
        'content-disposition': `attachment; filename="${request.requestId}-copy.json"`,
      });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/data-requests/:requestId/correct',
    guarded(async (req) => {
      const { w, by } = await manage(req, "correct a data principal's data", true);
      const list = (await body(req))['corrections'];
      if (
        !Array.isArray(list) ||
        list.length === 0 ||
        list.length > 20 ||
        !list.every(
          (x) =>
            typeof x === 'object' &&
            x !== null &&
            typeof (x as Record<string, unknown>)['from'] === 'string' &&
            typeof (x as Record<string, unknown>)['to'] === 'string' &&
            ((x as Record<string, string>)['from'] ?? '').trim().length >= 2,
        )
      )
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"corrections" must be 1 to 20 of { from, to }');
      const r = await correctRequest(w, dataConfig, req.params['requestId'] ?? '', list as { from: string; to: string }[], by);
      await audit(req, w, 'data-request.corrected', r, r.actions.at(-1)?.counts ?? {});
      return json(200, { request: r });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/data-requests/:requestId/erase',
    guarded(async (req) => {
      const { w, by } = await manage(req, "erase a data principal's data", true);
      const del = (await body(req))['deleteSources'] ?? [];
      if (!Array.isArray(del) || !del.every((x) => typeof x === 'string') || del.length > 200)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"deleteSources" must be a list of source ids');
      const r = await eraseRequest(w, dataConfig, req.params['requestId'] ?? '', { deleteSources: del as string[] }, by);
      await audit(req, w, 'data-request.erased', r, r.actions.at(-1)?.counts ?? {});
      return json(200, { request: r });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/data-requests/:requestId/close',
    guarded(async (req) => {
      const { w, by } = await manage(req, 'close a data request', false);
      const b = await body(req);
      const outcome = b['outcome'];
      const note = b['note'];
      if (outcome !== 'completed' && outcome !== 'refused')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"outcome" must be completed or refused');
      if (typeof note !== 'string' || note.trim().length < 3 || note.length > 1000)
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          '"note" must say what was done, or why the request was refused (3 to 1000 characters)',
        );
      const r = await closeRequest(
        w,
        dataConfig,
        req.params['requestId'] ?? '',
        { refused: outcome === 'refused', note: note.trim() },
        by.id,
      );
      await audit(req, w, 'data-request.closed', r);
      return json(200, { request: r });
    }),
  );
}
