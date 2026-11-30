/**
 * The pilot scorecard for a ledger: the fourteen success criteria, worked out from what was recorded over a period.
 *
 *   GET /workspaces/:ws/ledgers/:id/scorecard?from=&asOf=&baselineMonthEndMinutes=&baselineUnexplained=   (read role)
 */
import { caseViews, ledgerState } from '@xo/ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { extensionStore } from '../extensions/extensions.js';
import { scorecard } from '../ledgers/scorecard.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore, measuresOf } from './ledger-routes.js';
import { suggestionsFor } from './suggestion-routes.js';

const today = (): string => new Date().toISOString().slice(0, 10);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export function registerScorecardRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  router.get('/workspaces/:workspaceId/ledgers/:ledgerId/scorecard', async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const store = ledgerStore(w, dataConfig);
    const d = await store.get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    const date = (name: string, fallback: string) => {
      const v = req.query.get(name);
      if (v === null) return fallback;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) bad(`"${name}" is a date (YYYY-MM-DD)`);
      return v as string;
    };
    const number = (name: string): number | undefined => {
      const v = req.query.get(name);
      if (v === null) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) bad(`"${name}" is a number`);
      return n;
    };
    const asOf = date('asOf', today());
    const from = date('from', new Date(Date.parse(asOf) - 28 * 86_400_000).toISOString().slice(0, 10));
    const events = await store.events(d.ledgerId);
    const cases = await store.caseEvents(d.ledgerId);
    const st = ledgerState(events, d.policy, asOf);
    const statuses =
      d.followUp === undefined ? [] : caseViews(cases, st, d.followUp, asOf).map((c) => ({ caseId: c.caseId, status: c.status }));
    const exts = (await extensionStore(w, dataConfig).list()).filter((e) => e.ledgerId === d.ledgerId);
    const notRecorded = exts.reduce((s, e) => s + (e.notRecorded?.length ?? 0), 0);
    const undecidedUnrouted = exts.reduce((s, e) => s + e.unrouted.length, 0);
    const suggestions = await suggestionsFor({ workspace: w, dataConfig }, d, from, asOf);
    const monthEnd = number('baselineMonthEndMinutes');
    const unexplained = number('baselineUnexplained');
    const criteria = scorecard({
      from,
      to: asOf,
      events,
      cases,
      caseStatuses: statuses,
      measures: await measuresOf({ workspace: w, dataConfig }, d, from, asOf),
      waiting: { notRecorded, undecidedUnrouted },
      suggestions: suggestions.map((s) => ({
        status: s.status,
        ...(typeof s.after?.value === 'number' ? { measuredSaving: s.after.value } : {}),
      })),
      ...(monthEnd !== undefined || unexplained !== undefined
        ? {
            baseline: {
              ...(monthEnd !== undefined ? { monthEndMinutes: monthEnd } : {}),
              ...(unexplained !== undefined ? { unexplainedBalance: unexplained } : {}),
            },
          }
        : {}),
      unexplainedBalance: st.summary.unmatchedReceived,
    });
    const must = criteria.filter((c) => c.gate === 'must');
    return json(200, {
      from,
      to: asOf,
      criteria,
      summary: {
        mustMet: must.filter((c) => c.met === true).length,
        mustFailed: must.filter((c) => c.met === false).length,
        mustNotMeasured: must.filter((c) => c.met === null).length,
      },
    });
  });
}
