/**
 * Phase 2.2 (ADR 0074) — a ledger's generated dashboard.
 *
 *   GET  /workspaces/:ws/ledgers/:id/dashboard?role=&asOf=      the current version, resolved for a role (read role)
 *   GET  /workspaces/:ws/ledgers/:id/dashboard/versions         every version (read role)
 *   PUT  /workspaces/:ws/ledgers/:id/dashboard                  a new version, written by a person; checked (author role)
 *   POST /workspaces/:ws/ledgers/:id/dashboard/ask              a new version from a request, through the governed model (author)
 *   POST /workspaces/:ws/ledgers/:id/dashboard/restore          make an earlier version current again, as a new version (author)
 *
 * The first version is generated from the ledger itself. Every number the API returns carries the ids of the items behind it.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { changeByAsking, checkSpec, resolveView, type DashboardSpec } from '@xo/dashboards';
import { caseViews, ledgerState, proposeMatches } from '@xo/ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { governedSpecModel } from '../document-fields/model.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { generateLedgerDashboard, ledgerCatalogue, ledgerData, partyWordOf } from '../ledgers/dashboard.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import {
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { documentFieldsStore } from './document-field-routes.js';
import { ledgerStore } from './ledger-routes.js';
import { suggestionsFor } from './suggestion-routes.js';
import { extensionStore } from '../extensions/extensions.js';
import { coverageOf } from '../understanding/coverage-of.js';
import { getReconciliation } from '../understanding/reconciliation.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { CoverageSummary } from '@xo/understanding';

const today = (): string => new Date().toISOString().slice(0, 10);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

interface Stored {
  readonly versions: readonly (DashboardSpec & {
    readonly at: string;
    readonly by: string;
    readonly how: 'generated' | 'written' | 'asked' | 'restored';
  })[];
}

export function registerDashboardRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const BASE = '/workspaces/:workspaceId/ledgers/:ledgerId/dashboard';
  const file = (w: WorkspaceRecord, d: LedgerDefinition) =>
    join(dataConfig.dataRootDir, w.workspaceId, 'ledgers', d.ledgerId, 'dashboard.json');
  const load = async (req: ApiRequest, need: 'read' | 'author') => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, need, dataConfig, { action: need === 'read' ? 'see a dashboard' : 'change a dashboard' });
    const d = await ledgerStore(w, dataConfig).get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    const partyWord = partyWordOf(d, await documentFieldsStore(w, dataConfig).schemas());
    let stored: Stored;
    try {
      stored = JSON.parse(await readFile(file(w, d), 'utf8')) as Stored;
    } catch {
      stored = { versions: [{ ...generateLedgerDashboard(d, partyWord), at: new Date().toISOString(), by: 'xo', how: 'generated' }] };
      await writeFile(file(w, d), JSON.stringify(stored));
    }
    return { w, d, stored, catalogue: ledgerCatalogue(partyWord) };
  };
  const save = async (
    w: WorkspaceRecord,
    d: LedgerDefinition,
    stored: Stored,
    spec: DashboardSpec,
    by: string,
    how: Stored['versions'][number]['how'],
  ) => {
    const next = {
      versions: [...stored.versions, { ...spec, version: stored.versions.length + 1, at: new Date().toISOString(), by, how }],
    };
    await writeFile(file(w, d), JSON.stringify(next));
    return next.versions.at(-1)!;
  };
  const audited = async (req: ApiRequest, w: WorkspaceRecord, d: LedgerDefinition, how: string, version: number) =>
    recordAudit(req, w, dataConfig, {
      event: 'ledger.dashboard_changed',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId },
      detail: { how, version },
    });

  router.get(BASE, async (req) => {
    const { w, d, stored, catalogue } = await load(req, 'read');
    const asOf = req.query.get('asOf') ?? today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) bad('"asOf" is a date (YYYY-MM-DD)');
    const spec = stored.versions.at(-1)!;
    const store = ledgerStore(w, dataConfig);
    const events = await store.events(d.ledgerId);
    const state = ledgerState(events, d.policy, asOf);
    const cases = d.followUp === undefined ? [] : caseViews(await store.caseEvents(d.ledgerId), state, d.followUp, asOf);
    const suggestions = await suggestionsFor(
      { workspace: w, dataConfig },
      d,
      new Date(Date.parse(asOf) - 90 * 86_400_000).toISOString().slice(0, 10),
      asOf,
    );
    const data = ledgerData(state, proposeMatches(events, d.policy, asOf).exceptions, cases, suggestions);
    // never false-green (ADR 0079): a ledger fed by a workflow says how much of what arrived it understood, so a total over an
    // incomplete intake is never read as the whole
    const ext = (await extensionStore(w, dataConfig).list()).find((e) => e.ledgerId === d.ledgerId);
    let coverage: CoverageSummary | undefined;
    if (ext !== undefined) {
      const listed = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
      const current = new Map(
        (listed.ok ? listed.value : []).filter((x) => x.retired === undefined).map((x) => [x.sourceId, x.originalFilename]),
      );
      coverage = coverageOf(
        ext,
        ext.blueprint.reconcile !== undefined ? await getReconciliation(w, dataConfig, ext.extensionId) : undefined,
        current,
      );
    }
    return json(200, {
      version: spec.version,
      title: spec.title,
      roles: spec.views.map((v) => ({ role: v.role, title: v.title })),
      asOf,
      currency: d.policy.currency,
      view: resolveView(spec, req.query.get('role') ?? spec.views[0]!.role, data, catalogue),
      ...(coverage !== undefined ? { coverage, extensionId: ext!.extensionId } : {}),
    });
  });

  router.get(`${BASE}/versions`, async (req) => {
    const { stored, catalogue } = await load(req, 'read');
    return json(200, { versions: stored.versions, catalogue });
  });

  router.add('PUT', BASE, async (req) => {
    const { w, d, stored, catalogue } = await load(req, 'author');
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    const spec = { ...((b.value as Record<string, unknown>)?.['spec'] as Record<string, unknown>), version: stored.versions.length + 1 };
    const problems = checkSpec(spec, catalogue);
    if (problems.length > 0)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `the dashboard does not fit the data: ${problems.slice(0, 5).join('; ')}`);
    const saved = await save(w, d, stored, spec as unknown as DashboardSpec, req.identity?.identityId ?? 'person', 'written');
    await audited(req, w, d, 'written', saved.version);
    return json(200, { version: saved.version });
  });

  router.post(`${BASE}/ask`, async (req) => {
    const { w, d, stored, catalogue } = await load(req, 'author');
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    const request = (b.value as Record<string, unknown>)?.['request'];
    if (typeof request !== 'string') bad('"request" says what to change');
    const governed = await governedSpecModel({
      workspace: w,
      dataConfig,
      env,
      ...(audit !== undefined ? { audit } : {}),
      ledgerId: d.ledgerId,
    });
    const r = await changeByAsking(stored.versions.at(-1)!, request as string, catalogue, 'model' in governed ? governed.model : undefined);
    if ('problem' in r)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'unavailable' in governed ? `${r.problem} (${governed.unavailable})` : r.problem, {
        ...(r.details !== undefined ? { context: { details: r.details.join('; ') } } : {}),
      });
    const saved = await save(w, d, stored, r.spec, req.identity?.identityId ?? 'person', 'asked');
    await audited(req, w, d, 'asked', saved.version);
    return json(200, { version: saved.version, spec: saved });
  });

  router.post(`${BASE}/restore`, async (req) => {
    const { w, d, stored } = await load(req, 'author');
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    const v = (b.value as Record<string, unknown>)?.['version'];
    const old = stored.versions.find((x) => x.version === v);
    if (old === undefined) throw new NotFoundError('no such version');
    const saved = await save(w, d, stored, old, req.identity?.identityId ?? 'person', 'restored');
    await audited(req, w, d, 'restored', saved.version);
    return json(200, { version: saved.version });
  });
}
