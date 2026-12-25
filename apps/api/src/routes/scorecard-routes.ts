/**
 * The pilot scorecard for a ledger: the fourteen success criteria, worked out from what was recorded over a period.
 *
 *   GET /workspaces/:ws/ledgers/:id/scorecard?from=&asOf=&baselineMonthEndMinutes=&baselineUnexplained=   (read role)
 *
 * E4: the baseline the team recorded for the pilot applies when the query does not give one, and the facts only people or another
 * ledger can supply (the pilot record, a ledger of what customers owe, a ledger of money held for others) measure the criteria they cover.
 */
import { caseViews, ledgerState } from '@xo/ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { extensionStore } from '../extensions/extensions.js';
import { scorecard, type Criterion, type PilotFacts } from '../ledgers/scorecard.js';
import { currentBaseline, PilotStore, type PilotRecord } from '../ledgers/pilot.js';
import { dsoFacts, heldFacts, recordFacts } from '../ledgers/pilot-report.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore, measuresOf } from './ledger-routes.js';
import { suggestionsFor } from './suggestion-routes.js';
import { join } from 'node:path';

const today = (): string => new Date().toISOString().slice(0, 10);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export function pilotStore(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, ledgerId: string): PilotStore {
  return new PilotStore(join(dataConfig.dataRootDir, w.workspaceId, 'ledgers', ledgerId));
}

/** A period from the query (`from`, `asOf`), defaulting to the 28 days to today. */
export function periodOf(req: ApiRequest): { from: string; asOf: string } {
  const date = (name: string, fallback: string) => {
    const v = req.query.get(name);
    if (v === null) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) bad(`"${name}" is a date (YYYY-MM-DD)`);
    return v as string;
  };
  const asOf = date('asOf', today());
  const from = date('from', new Date(Date.parse(asOf) - 28 * 86_400_000).toISOString().slice(0, 10));
  if (from > asOf) bad('"from" is on or before "asOf"');
  return { from, asOf };
}

export interface ScorecardContext {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly ledger: LedgerDefinition;
  readonly from: string;
  readonly asOf: string;
  /** Baselines given in the request; each falls back to the pilot record's. */
  readonly baseline?: { readonly monthEndMinutes?: number; readonly unexplainedBalance?: number };
  /** Another ledger of this workspace: the one of what customers owe, for days sales outstanding, and the one holding money for others. */
  readonly dsoLedgerId?: string;
  readonly heldLedgerId?: string;
}

/** Everything a scorecard and a pilot report rest on, worked out once. */
export async function scorecardData(c: ScorecardContext) {
  const store = ledgerStore(c.workspace, c.dataConfig);
  const d = c.ledger;
  const { from, asOf } = c;
  const events = await store.events(d.ledgerId);
  const cases = await store.caseEvents(d.ledgerId);
  const st = ledgerState(events, d.policy, asOf);
  const statuses =
    d.followUp === undefined ? [] : caseViews(cases, st, d.followUp, asOf).map((x) => ({ caseId: x.caseId, status: x.status }));
  const exts = (await extensionStore(c.workspace, c.dataConfig).list()).filter((e) => e.ledgerId === d.ledgerId);
  const notRecorded = exts.reduce((s, e) => s + (e.notRecorded?.length ?? 0), 0);
  const undecidedUnrouted = exts.reduce((s, e) => s + e.unrouted.length, 0);
  const suggestions = await suggestionsFor({ workspace: c.workspace, dataConfig: c.dataConfig }, d, from, asOf);
  const record: PilotRecord = await pilotStore(c.workspace, c.dataConfig, d.ledgerId).get();
  const stored = currentBaseline(record);
  const other = async (id: string | undefined, name: string) => {
    if (id === undefined) return undefined;
    const o = await store.get(id);
    if (o === undefined) throw new NotFoundError(`no such ledger for ${name}`);
    return { def: o, events: await store.events(o.ledgerId) };
  };
  const dsoLedger = await other(c.dsoLedgerId, 'days sales outstanding');
  const heldLedger = await other(c.heldLedgerId, 'money held for others');
  const facts: PilotFacts = {
    ...recordFacts(record, from, asOf, d.policy.currency),
    ...(dsoLedger !== undefined
      ? (() => {
          const dso = dsoFacts(dsoLedger.events, dsoLedger.def.policy, from, asOf, dsoLedger.def.name);
          return dso === undefined ? {} : { dso };
        })()
      : {}),
    ...(heldLedger !== undefined
      ? (() => {
          const held = heldFacts(heldLedger.events, heldLedger.def.policy, from, asOf, heldLedger.def.name);
          return held === undefined ? {} : { held };
        })()
      : {}),
  };
  const monthEndMinutes = c.baseline?.monthEndMinutes ?? (stored !== undefined ? Math.round(stored.monthEndHours * 60) : undefined);
  const unexplained = c.baseline?.unexplainedBalance ?? stored?.unexplainedBalance;
  const baseline = {
    ...(monthEndMinutes !== undefined ? { monthEndMinutes } : {}),
    ...(unexplained !== undefined ? { unexplainedBalance: unexplained } : {}),
    ...(stored?.dsoDays !== undefined ? { dsoDays: stored.dsoDays } : {}),
    ...(stored?.hourlyCost !== undefined ? { hourlyCost: stored.hourlyCost } : {}),
  };
  const criteria: Criterion[] = scorecard({
    from,
    to: asOf,
    events,
    cases,
    caseStatuses: statuses,
    measures: await measuresOf({ workspace: c.workspace, dataConfig: c.dataConfig }, d, from, asOf),
    waiting: { notRecorded, undecidedUnrouted },
    suggestions: suggestions.map((s) => ({
      status: s.status,
      ...(typeof s.after?.value === 'number' ? { measuredSaving: s.after.value } : {}),
    })),
    ...(Object.keys(baseline).length > 0 ? { baseline } : {}),
    unexplainedBalance: st.summary.unmatchedReceived,
    facts,
  });
  return { criteria, facts, record, events, cases, unexplainedBalance: st.summary.unmatchedReceived };
}

export const scorecardSummary = (criteria: readonly Criterion[]) => {
  const must = criteria.filter((c) => c.gate === 'must');
  return {
    mustMet: must.filter((c) => c.met === true).length,
    mustFailed: must.filter((c) => c.met === false).length,
    mustNotMeasured: must.filter((c) => c.met === null).length,
  };
};

export function registerScorecardRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  router.get('/workspaces/:workspaceId/ledgers/:ledgerId/scorecard', async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const d = await ledgerStore(w, dataConfig).get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    const number = (name: string): number | undefined => {
      const v = req.query.get(name);
      if (v === null) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) bad(`"${name}" is a number`);
      return n;
    };
    const { from, asOf } = periodOf(req);
    const monthEnd = number('baselineMonthEndMinutes');
    const unexplained = number('baselineUnexplained');
    const { criteria } = await scorecardData({
      workspace: w,
      dataConfig,
      ledger: d,
      from,
      asOf,
      baseline: {
        ...(monthEnd !== undefined ? { monthEndMinutes: monthEnd } : {}),
        ...(unexplained !== undefined ? { unexplainedBalance: unexplained } : {}),
      },
    });
    return json(200, { from, to: asOf, criteria, summary: scorecardSummary(criteria) });
  });
}
