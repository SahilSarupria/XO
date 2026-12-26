/**
 * ADR 0120 — companies whose work usually comes and has stopped.
 *
 *   GET  /workspaces/:ws/quiet                 who went quiet and what usually came; who came back; every reason given; what is watched
 *   POST /workspaces/:ws/quiet/:companyId      { ledgerId, why: "left" | "paused" | "season" | "other", text, until? }
 */
import { ErrorCode, XoError } from '@xo/errors';
import { everyInWords } from '@xo/rhythm';
import { recordAudit } from '../audit/record.js';
import type { Here } from '../companies/known.js';
import { day, text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { allWhy, rhythms, sayWhy, WHY, type CompanyRhythm } from '../quiet/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { calledBy, readBody } from './precedent-routes.js';

export const quietView = (x: CompanyRhythm) => ({
  companyId: x.companyId,
  company: x.company,
  ledgerId: x.ledgerId,
  ledger: x.ledger,
  currency: x.currency,
  last: x.rhythm.last,
  times: x.rhythm.times,
  every: x.rhythm.usual !== undefined ? everyInWords(x.rhythm.usual) : null,
  each: x.each,
  missed: x.rhythm.missed ?? 0,
  lastYearToo: x.rhythm.lastYearToo ?? false,
});

export function registerQuietRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/quiet';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Here> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  const shown = async (req: ApiRequest, c: Here) => {
    const called = calledBy(c, callerIdentityId(req));
    const all = await rhythms(c);
    const of = (state: CompanyRhythm['state']) => all.filter((x) => x.state === state);
    return {
      quiet: of('quiet').map(quietView),
      back: of('back').map((x) => ({ ...quietView(x), said: { why: x.said!.why, text: x.said!.text, at: x.said!.at } })),
      watched: all.filter((x) => x.rhythm.state === 'steady' || x.rhythm.state === 'quiet').length,
      notWatched: { irregular: of('irregular').length, tooFew: of('too_few').length },
      why: (await allWhy(c)).slice(0, 200).map((s) => ({
        companyId: s.companyId,
        company: s.company,
        why: s.why,
        text: s.text,
        at: s.at,
        by: called(s.by),
        until: s.until ?? null,
      })),
    };
  };
  router.get(base, async (req) => json(200, await shown(req, await may(req, 'read'))));
  router.post(`${base}/:companyId`, async (req) => {
    const c = await may(req, 'author', 'say why a company went quiet');
    const b = await readBody(req);
    const why = WHY.find((x) => x === b['why']);
    if (why === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, `"why" is ${WHY.join(', ')}`);
    const companyId = req.params['companyId'] ?? '';
    await sayWhy(
      c,
      companyId,
      {
        ledgerId: text(b['ledgerId'], 'ledgerId', 80),
        why,
        text: text(b['text'], 'text', 500),
        ...(b['until'] !== undefined ? { until: day(b['until'], 'until') } : {}),
      },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'quiet.explained',
      result: 'succeeded',
      target: { kind: 'company', id: companyId },
      detail: { why },
    });
    return json(200, await shown(req, c));
  });
}
