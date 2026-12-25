/**
 * E4 — a ledger's pilot: the team's baseline from before XO, what people record during the pilot, the team's satisfaction, and
 * the pilot report that measures the outcome against the baseline.
 *
 *   GET  /workspaces/:ws/ledgers/:id/pilot                 the record (read)
 *   PUT  /workspaces/:ws/ledgers/:id/pilot/baseline        the team's baseline; a new version each time (manage)
 *   POST /workspaces/:ws/ledgers/:id/pilot/entries         hours logged, a month closed, a running cost, an evaluation, a core check (author)
 *   POST /workspaces/:ws/ledgers/:id/pilot/satisfaction    the caller's own answer, 1 to 5 (read)
 *   GET  /workspaces/:ws/ledgers/:id/pilot/report          the report for a period (read)
 *   POST /workspaces/:ws/ledgers/:id/pilot/report          record the report, so a gate failing twice is counted (author)
 */
import { NotFoundError } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { recordAudit } from '../audit/record.js';
import { parseBaseline, parseEntry, parseSatisfaction, currentBaseline, type PilotRecord } from '../ledgers/pilot.js';
import { pilotReport } from '../ledgers/pilot-report.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore } from './ledger-routes.js';
import { periodOf, pilotStore, scorecardData } from './scorecard-routes.js';

const today = (): string => new Date().toISOString().slice(0, 10);

/** What a caller sees of the record: everyone sees the counts and their own answer; a manager also sees each answer. */
function view(r: PilotRecord, identityId: string, manager: boolean) {
  const answers = Object.entries(r.satisfaction);
  return {
    baseline: currentBaseline(r) ?? null,
    baselines: r.baselines,
    entries: r.entries.filter((e) => e.kind !== 'report'),
    reports: r.entries.filter((e) => e.kind === 'report'),
    satisfaction: {
      answers: answers.length,
      mean: answers.length === 0 ? null : Math.round((answers.reduce((s, [, a]) => s + a.score, 0) / answers.length) * 10) / 10,
      mine: r.satisfaction[identityId] ?? null,
      ...(manager ? { each: answers.map(([, a]) => a) } : {}),
    },
  };
}

export function registerPilotRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  async function ledgerOf(req: ApiRequest, w: WorkspaceRecord) {
    const d = await ledgerStore(w, dataConfig).get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    return d;
  }
  const isManager = (req: ApiRequest, w: WorkspaceRecord) => hasPermission(req, w, 'manage');
  const optId = (req: ApiRequest, name: string): string | undefined => {
    const v = req.query.get(name);
    return v === null || v === '' ? undefined : v;
  };

  router.get('/workspaces/:workspaceId/ledgers/:ledgerId/pilot', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see a pilot' });
    const d = await ledgerOf(req, w);
    const r = await pilotStore(w, dataConfig, d.ledgerId).get();
    return json(200, view(r, callerIdentityId(req), await isManager(req, w)));
  });

  router.put('/workspaces/:workspaceId/ledgers/:ledgerId/pilot/baseline', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'set a pilot baseline' });
    const d = await ledgerOf(req, w);
    const body = await req.json<unknown>();
    if (!body.ok) throw body.error;
    const baseline = parseBaseline(body.value);
    const rec = { by: callerIdentityId(req), at: new Date().toISOString() };
    const r = await pilotStore(w, dataConfig, d.ledgerId).change((x) => ({ ...x, baselines: [...x.baselines, { ...baseline, ...rec }] }));
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.pilot_baseline_set',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId, label: d.name },
      detail: { version: r.baselines.length, from: baseline.from, to: baseline.to },
    });
    return json(200, view(r, rec.by, await isManager(req, w)));
  });

  router.post('/workspaces/:workspaceId/ledgers/:ledgerId/pilot/entries', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'record a pilot measure' });
    const d = await ledgerOf(req, w);
    const body = await req.json<unknown>();
    if (!body.ok) throw body.error;
    const rec = { by: callerIdentityId(req), at: new Date().toISOString() };
    const entry = parseEntry(body.value, rec, today());
    const r = await pilotStore(w, dataConfig, d.ledgerId).change((x) => ({ ...x, entries: [...x.entries, entry] }));
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.pilot_recorded',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId, label: d.name },
      detail: { kind: entry.kind },
    });
    return json(201, { entry, pilot: view(r, rec.by, await isManager(req, w)) });
  });

  router.post('/workspaces/:workspaceId/ledgers/:ledgerId/pilot/satisfaction', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'answer the pilot survey' });
    const d = await ledgerOf(req, w);
    const body = await req.json<unknown>();
    if (!body.ok) throw body.error;
    const me = callerIdentityId(req);
    const answer = parseSatisfaction(body.value, { by: me, at: new Date().toISOString() });
    const r = await pilotStore(w, dataConfig, d.ledgerId).change((x) => ({ ...x, satisfaction: { ...x.satisfaction, [me]: answer } }));
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.pilot_answered',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId, label: d.name },
    });
    return json(200, view(r, me, await isManager(req, w)));
  });

  async function report(req: ApiRequest, w: WorkspaceRecord, period: { from: string; asOf: string }, ids: { dso?: string; held?: string }) {
    const d = await ledgerOf(req, w);
    const data = await scorecardData({
      workspace: w,
      dataConfig,
      ledger: d,
      ...period,
      ...(ids.dso !== undefined ? { dsoLedgerId: ids.dso } : {}),
      ...(ids.held !== undefined ? { heldLedgerId: ids.held } : {}),
    });
    return {
      d,
      report: pilotReport({
        from: period.from,
        to: period.asOf,
        record: data.record,
        criteria: data.criteria,
        events: data.events,
        cases: data.cases,
        policy: d.policy,
        unexplainedBalance: data.unexplainedBalance,
        facts: data.facts,
      }),
    };
  }

  router.get('/workspaces/:workspaceId/ledgers/:ledgerId/pilot/report', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see a pilot report' });
    const dso = optId(req, 'dsoLedgerId');
    const held = optId(req, 'heldLedgerId');
    const { report: r } = await report(req, w, periodOf(req), {
      ...(dso !== undefined ? { dso } : {}),
      ...(held !== undefined ? { held } : {}),
    });
    return json(200, r);
  });

  router.post('/workspaces/:workspaceId/ledgers/:ledgerId/pilot/report', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'record a pilot report' });
    const dso = optId(req, 'dsoLedgerId');
    const held = optId(req, 'heldLedgerId');
    const period = periodOf(req);
    const { d, report: r } = await report(req, w, period, {
      ...(dso !== undefined ? { dso } : {}),
      ...(held !== undefined ? { held } : {}),
    });
    const rec = { by: callerIdentityId(req), at: new Date().toISOString() };
    await pilotStore(w, dataConfig, d.ledgerId).change((x) => ({
      ...x,
      entries: [
        ...x.entries,
        { kind: 'report', from: r.from, to: r.to, gates: r.criteria.map((c) => ({ n: c.n, gate: c.gate, met: c.met })), ...rec },
      ],
    }));
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.pilot_report_recorded',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId, label: d.name },
      detail: { from: r.from, to: r.to, decision: r.exit.decision, mustMet: r.summary.mustMet, mustFailed: r.summary.mustFailed },
    });
    return json(201, r);
  });
}
