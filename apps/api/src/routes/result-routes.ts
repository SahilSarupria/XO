/**
 * ADR 0111 — what XO can show it brought in, a month at a time, accepted or struck out by the customer line by line.
 *
 *   GET  /workspaces/:ws/results                 each month's lines, what is accepted, what does not count and why, and any fee
 *   POST /workspaces/:ws/results/:month/say      { lineId?, say: "accepted" | "struck_out", why? }  without a line: all not spoken on
 *   POST /workspaces/:ws/results/:month/close    fixes and seals a month that is over
 *   GET  /workspaces/:ws/results/:month/file     the sealed statement of a closed month
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Say } from '@xo/results';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { closeMonth, results, sayAbout, statementFile, type Where } from '../results/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export function registerResultRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/results';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig, env };
  };
  /** What a business accepts can cost it money: a person who signed in says it, never a key or a service, and never XO. */
  const byAPerson = (req: ApiRequest) => {
    if (req.authentication === undefined || req.authentication.credential === 'api-key')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'results are accepted by a person who signed in, not by a key or a service', {
        context: { reason: 'results_require_person' },
      });
  };

  router.get(base, async (req) => json(200, await results(await may(req, 'read'))));

  router.post(`${base}/:month/say`, async (req) => {
    const c = await may(req, 'review', 'accept or strike out a result');
    byAPerson(req);
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    const { lineId, say, why } = b.value;
    if (lineId !== undefined && typeof lineId !== 'string') return bad('"lineId" is a line of the month');
    if (say !== 'accepted' && say !== 'struck_out') return bad('"say" is accepted or struck_out');
    if (say === 'struck_out' && (lineId === undefined || typeof why !== 'string' || why.trim() === '' || why.length > 300))
      return bad('striking out is one line at a time, with "why" in up to 300 characters');
    const said: Say = say === 'accepted' ? { say } : { say, why: (why as string).trim() };
    const m = await sayAbout(
      c,
      req.params['month'] ?? '',
      { ...(lineId !== undefined ? { lineId } : {}), say: said },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'results.said',
      result: 'succeeded',
      target: { kind: 'results', id: m.month },
      detail: { say, all: lineId === undefined, undecided: m.lines.filter((l) => l.said === null).length },
    });
    return json(200, { month: m });
  });

  router.post(`${base}/:month/close`, async (req) => {
    const c = await may(req, 'manage', 'close a month of results');
    byAPerson(req);
    await requireRecentAuthentication(req, c.workspace, dataConfig, 'close a month of results');
    const m = await closeMonth(c, req.params['month'] ?? '', callerIdentityId(req));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'results.closed',
      result: 'succeeded',
      target: { kind: 'results', id: m.closed!.statementId },
      detail: {
        lines: m.lines.length,
        accepted: m.lines.filter((l) => l.said?.say === 'accepted').length,
        struckOut: m.lines.filter((l) => l.said?.say === 'struck_out').length,
        fee: m.fee !== null,
      },
    });
    return json(200, { month: m });
  });

  router.get(`${base}/:month/file`, async (req) => {
    const c = await may(req, 'read');
    const f = await statementFile(c, req.params['month'] ?? '');
    if (f === undefined) throw new NotFoundError('this month is not closed');
    return json(200, f);
  });
}
