/**
 * Phase 1.3 (ADR 0070) — standing reconciliation ledgers over HTTP.
 *
 *   POST /workspaces/:ws/ledgers                          create one: a name, a policy, intake rules by schema (author role)
 *   GET  /workspaces/:ws/ledgers                          the workspace's ledgers, with their summaries (read role)
 *   GET  /workspaces/:ws/ledgers/:id?asOf=YYYY-MM-DD      the state: every item with its status and why, receipts, summary, ageing,
 *                                                          and the exceptions waiting for a person (read role)
 *   PUT  /workspaces/:ws/ledgers/:id/intake/:schemaId     set how one kind of document feeds the ledger (author role)
 *   POST /workspaces/:ws/ledgers/:id/intake?asOf=         record a source's field reading as items, as of a day (author role)
 *   POST /workspaces/:ws/ledgers/:id/match                apply the matches the rules make by themselves (author role)
 *   POST /workspaces/:ws/ledgers/:id/decisions            a person's match, undo or mark (author role)
 *   GET  /workspaces/:ws/ledgers/:id/events               the log (read role)
 *   GET  /workspaces/:ws/ledgers/:id/measures?from=&to=   Phase 1.5: documents by channel, automatic share, people's decisions, model
 *                                                          calls, arrival-to-ledger time, effort (read role)
 *
 * Audit carries ids and counts only: never a reference, a party or an amount.
 */
import { join } from 'node:path';
import { keyOf, ledgerState, matchEvents, proposeMatches, type LedgerEvent, type LedgerPolicy, type LedgerSnapshot } from '@xo/ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { documentInputOf } from '../document-fields/input.js';
import { documentFieldsStore } from './document-field-routes.js';
import { intake, validIntakeRule, type IntakeRule } from '@xo/ledger';
import { FsLedgerStore, newLedgerId, type LedgerDefinition } from '../ledgers/store.js';
import { channelOf, DEFAULT_EFFORT, measureLedger, type SourceFacts } from '../ledgers/measures.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import type { SourceRecord } from '../sources/source.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export function ledgerStore(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): FsLedgerStore {
  return new FsLedgerStore(join(dataConfig.dataRootDir, w.workspaceId, 'ledgers'));
}

const today = (): string => new Date().toISOString().slice(0, 10);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

function validPolicy(v: unknown): LedgerPolicy {
  if (typeof v !== 'object' || v === null) return bad('"policy" is { currency, tolerance?, deductions?, dueSoonDays?, ageing? }');
  const p = v as Record<string, unknown>;
  if (typeof p['currency'] !== 'string' || !/^[A-Z]{3}$/.test(p['currency'])) bad('"policy.currency" is an ISO code');
  if (p['tolerance'] !== undefined && (typeof p['tolerance'] !== 'number' || p['tolerance'] < 0 || p['tolerance'] > 1000))
    bad('"policy.tolerance" is an amount from 0 to 1000');
  if (
    p['deductions'] !== undefined &&
    (!Array.isArray(p['deductions']) ||
      p['deductions'].length > 10 ||
      (p['deductions'] as Record<string, unknown>[]).some(
        (d) =>
          typeof d?.['id'] !== 'string' ||
          typeof d['label'] !== 'string' ||
          typeof d['rate'] !== 'number' ||
          d['rate'] <= 0 ||
          d['rate'] >= 1,
      ))
  )
    bad('"policy.deductions" are { id, label, rate } with a rate between 0 and 1');
  if (p['dueSoonDays'] !== undefined && (!Number.isInteger(p['dueSoonDays']) || (p['dueSoonDays'] as number) < 0))
    bad('"policy.dueSoonDays" is a whole number');
  if (
    p['ageing'] !== undefined &&
    (!Array.isArray(p['ageing']) ||
      p['ageing'].length === 0 ||
      (p['ageing'] as unknown[]).some((x, i, a) => !Number.isInteger(x) || (x as number) <= (i === 0 ? 0 : (a[i - 1] as number))))
  )
    bad('"policy.ageing" is increasing whole numbers of days');
  return p as unknown as LedgerPolicy;
}

/** The state and the waiting exceptions, as the API shows them. */
async function viewOf(store: FsLedgerStore, d: LedgerDefinition, asOf: string) {
  const events = await store.events(d.ledgerId);
  return view(d, events, asOf, await store.snapshot(d.ledgerId, events));
}

function view(d: LedgerDefinition, events: readonly LedgerEvent[], asOf: string, snap?: LedgerSnapshot) {
  // RT14: from the kept snapshot when there is one (the same state, without folding years of the log again)
  const state = ledgerState(events, d.policy, asOf, snap);
  const { exceptions } = proposeMatches(events, d.policy, asOf, snap);
  return {
    ledger: { ledgerId: d.ledgerId, name: d.name, policy: d.policy, intake: d.intake, createdAt: d.createdAt },
    asOf,
    summary: state.summary,
    expected: state.expected,
    received: state.received,
    matches: [...state.matches.values()],
    exceptions,
  };
}

/** Recording an item that is already there with the same values and evidence adds nothing. */
function isNew(current: readonly LedgerEvent[], e: LedgerEvent): boolean {
  if (e.type !== 'expected.recorded' && e.type !== 'received.recorded') return true;
  const strip = ({ evidence: _e, ...rest }: { evidence: unknown }) => JSON.stringify(rest);
  const last = [...current].reverse().find((x) => x.type === e.type && x.item.id === e.item.id) as typeof e | undefined;
  if (last === undefined) return true;
  const evidence = new Set(
    current
      .filter((x): x is typeof e => x.type === e.type && x.item.id === e.item.id)
      .flatMap((x) => x.item.evidence.map((v) => `${v.sourceId}|${v.locator ?? ''}`)),
  );
  return strip(last.item) !== strip(e.item) || e.item.evidence.some((v) => !evidence.has(`${v.sourceId}|${v.locator ?? ''}`));
}

/** Records one source's latest reading for its schema in a ledger. Used by the route, and by workflows that feed a ledger. */
export async function intakeSource(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  ledgerId: string,
  sourceId: string,
  schemaId: string,
  at = new Date().toISOString(),
  options: { readonly acceptReview?: boolean } = {},
): Promise<{
  expected: number;
  received: number;
  unchanged: number;
  skipped: readonly { row: number; why: string }[];
  /** Set when nothing was recorded because the reading failed a check or missed a field: a person looks first. */
  held?: string;
}> {
  const store = ledgerStore(ctx.workspace, ctx.dataConfig);
  const d = await store.get(ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  const rule: IntakeRule | undefined = d.intake[schemaId];
  if (rule === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, `the ledger has no intake rule for ${schemaId}`);
  const reading = (await documentFieldsStore(ctx.workspace, ctx.dataConfig).readings(sourceId)).find((r) => r.schemaId === schemaId);
  if (reading === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, `the source has no reading for ${schemaId}; read it first`);
  // A reading whose arithmetic does not hold, or that missed a field, is never recorded by itself: an amount read wrong could be
  // matched. A person accepts it (acceptReview) or corrects the document.
  // One that needs review only for some rows is recorded without needing a person: a held row lacks the value a rule needs, so
  // it is skipped and reported row by row, never recorded.
  if (reading.status === 'needs_review' && reading.rowsUsable !== true && options.acceptReview !== true) {
    const failed = reading.checks.filter((c) => c.outcome === 'failed').map((c) => c.detail ?? c.id);
    return {
      expected: 0,
      received: 0,
      unchanged: 0,
      skipped: [],
      held: failed.length > 0 ? `a check failed: ${failed.join('; ')}` : 'a field the document should have was not read',
    };
  }
  let text = '';
  if (rule.as === 'received' && rule.searchText === true) {
    const sources = new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig));
    const rec = await sources.get(sourceId);
    const bytes = await sources.getContent(sourceId);
    if (rec.ok && bytes.ok) {
      const doc = documentInputOf(rec.value.extension, bytes.value, rec.value.originalFilename);
      if (!('problem' in doc)) text = doc.text;
    }
  }
  const items = intake(rule, reading, text);
  const events: LedgerEvent[] = [
    ...items.expected.map((item): LedgerEvent => ({ type: 'expected.recorded', at, item })),
    ...items.received.map((item): LedgerEvent => ({ type: 'received.recorded', at, item })),
  ];
  return store.append(ledgerId, (current) => {
    const fresh = events.filter((e) => isNew(current, e));
    return {
      events: fresh,
      result: {
        expected: fresh.filter((e) => e.type === 'expected.recorded').length,
        received: fresh.filter((e) => e.type === 'received.recorded').length,
        unchanged: events.length - fresh.length,
        skipped: items.skipped,
      },
    };
  });
}

/**
 * When something recorded for a day is stamped: a past day (a backfill, or a replay of a month) records as of that day, so the
 * ledger reads the same as if it had run then; today or later records now. Extension runs use the same rule.
 */
export function stampFor(asOf: string, now = new Date().toISOString()): string {
  return asOf >= now.slice(0, 10) ? now : `${asOf}T23:00:00.000Z`;
}

/** Applies the matches the rules make by themselves, as of a day. Re-running adds nothing new. */
export async function applyMatches(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  ledgerId: string,
  asOf = today(),
  at = new Date().toISOString(),
): Promise<{ matched: number; exceptions: number }> {
  const store = ledgerStore(ctx.workspace, ctx.dataConfig);
  const d = await store.get(ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  return store.append(ledgerId, (current) => {
    const { matches, exceptions } = proposeMatches(current, d.policy, asOf);
    const known = new Set(current.filter((e) => e.type === 'match.made').map((e) => (e as { matchId: string }).matchId));
    const events = matchEvents(matches, at).filter((e) => !known.has((e as { matchId: string }).matchId));
    return { events, result: { matched: events.length, exceptions: exceptions.length } };
  });
}

/** Phase 1.5: the ledger's measures over a period, from its events, its cases, the readings and the sources' own records. */
export async function measuresOf(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  d: LedgerDefinition,
  from: string,
  to: string,
) {
  const store = ledgerStore(ctx.workspace, ctx.dataConfig);
  const events = await store.events(d.ledgerId);
  const cases = await store.caseEvents(d.ledgerId);
  const sourceStore = new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig));
  const listed = await sourceStore.list();
  const records = new Map<string, SourceRecord>(listed.ok ? listed.value.map((r) => [r.sourceId, r]) : []);
  const connections = await new FsSourceConnectionStore(ctx.workspace, ctx.dataConfig).list();
  const conn = new Map(connections.map((c) => [c.connectionId, c]));
  const facts = new Map<string, SourceFacts>();
  const ids = new Set(
    events.flatMap((e) => (e.type === 'expected.recorded' || e.type === 'received.recorded' ? e.item.evidence.map((x) => x.sourceId) : [])),
  );
  const readings = documentFieldsStore(ctx.workspace, ctx.dataConfig);
  const modelCalls = new Map<string, number>();
  for (const id of ids) {
    const r = records.get(id);
    if (r !== undefined)
      facts.set(
        id,
        channelOf(
          r,
          (p) => records.get(p),
          (c) => conn.get(c)?.kind,
          (c, key) => conn.get(c)?.items.find((i) => i.key === key)?.modifiedAt,
        ),
      );
    modelCalls.set(
      id,
      (await readings.readings(id)).reduce((s, x) => s + x.modelCalls, 0),
    );
  }
  return measureLedger(events, cases, facts, modelCalls, from, to, d.effort ?? DEFAULT_EFFORT);
}

export function registerLedgerRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const BASE = '/workspaces/:workspaceId/ledgers';
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };
  const asOfOf = (req: ApiRequest): string => {
    const a = req.query.get('asOf');
    if (a === null) return today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || Number.isNaN(Date.parse(a))) bad('"asOf" is a date (YYYY-MM-DD)');
    return a as string;
  };
  const one = async (req: ApiRequest, w: WorkspaceRecord): Promise<LedgerDefinition> => {
    const d = await ledgerStore(w, dataConfig).get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    return d;
  };
  const target = (d: LedgerDefinition) => ({ kind: 'ledger', id: d.ledgerId });

  router.post(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'create a ledger' });
    const b = await body(req);
    if (typeof b['name'] !== 'string' || b['name'].trim() === '' || b['name'].length > 120) bad('"name" is a short name');
    const policy = validPolicy(b['policy']);
    const intakeRules = (b['intake'] ?? {}) as Record<string, unknown>;
    if (
      typeof intakeRules !== 'object' ||
      Object.entries(intakeRules).some(([k, r]) => !/^[a-z][a-z0-9_.-]{0,99}$/.test(k) || !validIntakeRule(r))
    )
      bad('"intake" maps document schema ids to intake rules');
    const effort = b['effort'];
    if (
      effort !== undefined &&
      (typeof effort !== 'object' ||
        effort === null ||
        ['minutesPerDocument', 'minutesPerMatch', 'minutesPerChaser', 'minutesPerReply'].some((k) => {
          const v = (effort as Record<string, unknown>)[k];
          return typeof v !== 'number' || v < 0 || v > 600;
        }) ||
        ((effort as Record<string, unknown>)['minutesPerManualDocument'] !== undefined &&
          (typeof (effort as Record<string, unknown>)['minutesPerManualDocument'] !== 'number' ||
            ((effort as Record<string, unknown>)['minutesPerManualDocument'] as number) < 0)))
    )
      bad('"effort" gives minutesPerDocument, minutesPerMatch, minutesPerChaser and minutesPerReply (0 to 600)');
    const d: LedgerDefinition = {
      ledgerId: newLedgerId(),
      ...(effort !== undefined ? { effort: effort as LedgerDefinition['effort'] & object } : {}),
      name: (b['name'] as string).trim(),
      policy,
      intake: intakeRules as Record<string, IntakeRule>,
      createdAt: new Date().toISOString(),
      createdBy: callerIdentityId(req),
    };
    await ledgerStore(w, dataConfig).create(d);
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.created',
      result: 'succeeded',
      target: target(d),
      detail: { intakeRules: Object.keys(d.intake).length, deductions: d.policy.deductions?.length ?? 0 },
    });
    return json(201, view(d, [], today()));
  });

  router.get(BASE, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const store = ledgerStore(w, dataConfig);
    const asOf = asOfOf(req);
    const ledgers = [];
    for (const d of await store.list())
      ledgers.push({ ledgerId: d.ledgerId, name: d.name, summary: (await store.stateAt(d.ledgerId, d.policy, asOf)).summary });
    return json(200, { asOf, ledgers });
  });

  router.get(`${BASE}/:ledgerId`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const d = await one(req, w);
    return json(200, await viewOf(ledgerStore(w, dataConfig), d, asOfOf(req)));
  });

  router.get(`${BASE}/:ledgerId/events`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const d = await one(req, w);
    return json(200, { events: await ledgerStore(w, dataConfig).events(d.ledgerId) });
  });

  router.get(`${BASE}/:ledgerId/measures`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const d = await one(req, w);
    const to = asOfOf(req);
    const fromQ = req.query.get('from');
    if (fromQ !== null && !/^\d{4}-\d{2}-\d{2}$/.test(fromQ)) bad('"from" is a date (YYYY-MM-DD)');
    const from = fromQ ?? '0000-01-01';
    const r = await measuresOf({ workspace: w, dataConfig }, d, from, to);
    return json(200, { measures: r });
  });

  router.add('PUT', `${BASE}/:ledgerId/intake/:schemaId`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'change how documents feed a ledger' });
    const d = await one(req, w);
    const schemaId = req.params['schemaId'] ?? '';
    if (!/^[a-z][a-z0-9_.-]{0,99}$/.test(schemaId)) bad('not a document schema id');
    const b = await body(req);
    if (!validIntakeRule(b['rule'])) bad('"rule" is an intake rule (as: expected | received)');
    const next = { ...d, intake: { ...d.intake, [schemaId]: b['rule'] as IntakeRule } };
    await ledgerStore(w, dataConfig).update(next);
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.changed',
      result: 'succeeded',
      target: target(d),
      detail: { intakeRules: Object.keys(next.intake).length },
    });
    return json(200, { ledger: next });
  });

  router.post(`${BASE}/:ledgerId/intake`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'record a document in a ledger' });
    const d = await one(req, w);
    const b = await body(req);
    if (typeof b['sourceId'] !== 'string' || typeof b['schemaId'] !== 'string')
      bad('"sourceId" and "schemaId" name a source and its reading');
    if (b['acceptReview'] !== undefined && typeof b['acceptReview'] !== 'boolean') bad('"acceptReview" is true or false');
    // A backfill (`asOf` a past day) records as of that day, the way an extension run for a past day does; today records now.
    const r = await intakeSource(
      { workspace: w, dataConfig },
      d.ledgerId,
      b['sourceId'] as string,
      b['schemaId'] as string,
      stampFor(asOfOf(req)),
      {
        acceptReview: b['acceptReview'] === true,
      },
    );
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.recorded',
      result: 'succeeded',
      target: target(d),
      detail: {
        sourceId: b['sourceId'] as string,
        expected: r.expected,
        received: r.received,
        unchanged: r.unchanged,
        skipped: r.skipped.length,
        held: r.held !== undefined,
        acceptedReview: b['acceptReview'] === true,
      },
    });
    return json(200, r);
  });

  // The evidence behind a number: each item, why it has its status, and the documents (and their words) it came from.
  router.post(`${BASE}/:ledgerId/evidence`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const d = await one(req, w);
    const b = await body(req);
    const ids = b['ids'];
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || ids.some((x) => typeof x !== 'string'))
      bad('"ids" lists up to 200 item ids, as a dashboard number carries them');
    const st = await ledgerStore(w, dataConfig).stateAt(d.ledgerId, d.policy, asOfOf(req));
    const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
    const names = new Map<string, string>();
    const nameOf = async (sourceId: string): Promise<string> => {
      if (!names.has(sourceId)) {
        const r = await sources.get(sourceId);
        names.set(sourceId, r.ok ? (r.value.originalFilename ?? sourceId) : sourceId);
      }
      return names.get(sourceId)!;
    };
    const items = [];
    for (const id of ids as string[]) {
      const x = st.expected.find((e) => e.id === id);
      const r = x === undefined ? st.received.find((e) => e.id === id) : undefined;
      const item = x ?? r;
      if (item === undefined) continue;
      const evidence = [];
      for (const e of item.evidence)
        evidence.push({
          sourceId: e.sourceId,
          document: await nameOf(e.sourceId),
          ...(e.locator !== undefined ? { where: e.locator } : {}),
          ...(e.quote !== undefined ? { quote: e.quote } : {}),
        });
      items.push(
        x !== undefined
          ? {
              id: x.id,
              side: 'expected',
              reference: x.reference,
              party: x.party,
              amount: x.amount,
              outstanding: x.outstanding,
              status: x.status,
              because: x.because,
              evidence,
            }
          : {
              id: r!.id,
              side: 'received',
              reference: r!.paymentReference ?? r!.references.join(', '),
              party: r!.party ?? '',
              amount: r!.amount,
              outstanding: r!.unallocated,
              status: r!.status,
              because: r!.status === 'duplicate' ? `a copy of ${r!.duplicateOf}` : `${r!.allocated} of it is matched`,
              evidence,
            },
      );
    }
    return json(200, { items });
  });

  router.post(`${BASE}/:ledgerId/match`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'match a ledger' });
    const d = await one(req, w);
    const asOf = asOfOf(req);
    // matches made for a past day are recorded as of that day, so the ledger as of that day shows them
    const r = await applyMatches({ workspace: w, dataConfig }, d.ledgerId, asOf, stampFor(asOf));
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.matched',
      result: 'succeeded',
      target: target(d),
      detail: { matched: r.matched, exceptions: r.exceptions },
    });
    return json(200, { ...r, ...(await viewOf(ledgerStore(w, dataConfig), d, asOf)) });
  });

  router.post(`${BASE}/:ledgerId/decisions`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'decide on a ledger item' });
    const d = await one(req, w);
    const b = await body(req);
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const note = typeof b['note'] === 'string' ? b['note'].slice(0, 500) : undefined;
    const store = ledgerStore(w, dataConfig);
    const result = await store.append<{ decision: string; matchId?: string }>(d.ledgerId, (current) => {
      const state = ledgerState(current, d.policy, at.slice(0, 10));
      switch (b['kind']) {
        case 'match': {
          const receivedId = b['receivedId'];
          const allocations = b['allocations'];
          const r = state.received.find((x) => x.id === receivedId);
          if (r === undefined) return bad('no such receipt');
          if (!Array.isArray(allocations) || allocations.length === 0 || allocations.length > 50)
            return bad('"allocations" is a list of { expectedId, amount }');
          const list = (allocations as Record<string, unknown>[]).map((a) => {
            const x = state.expected.find((e) => e.id === a['expectedId']);
            if (x === undefined || typeof a['amount'] !== 'number' || a['amount'] <= 0)
              return bad('every allocation names an item and a positive amount');
            return { expectedId: x.id, amount: Math.round((a['amount'] as number) * 100) / 100 };
          });
          const total = list.reduce((s, a) => s + a.amount, 0);
          if (total > r.unallocated + (d.policy.tolerance ?? 1))
            return bad(`the allocations (${total}) are more than the receipt has left (${r.unallocated})`);
          const e: LedgerEvent = {
            type: 'match.made',
            at,
            matchId: `m_${keyOf(`${r.id}${at}`).toLowerCase().slice(-20)}`,
            receivedId: r.id,
            allocations: list,
            by: { kind: 'person', id: by },
            explanation: note ?? 'matched by a person',
          };
          return { events: [e], result: { decision: 'match', matchId: e.matchId } };
        }
        case 'undo': {
          if (typeof b['matchId'] !== 'string' || !state.matches.has(b['matchId'])) return bad('no such match');
          if (typeof b['reason'] !== 'string' || b['reason'].trim() === '') return bad('"reason" says why');
          return {
            events: [{ type: 'match.undone', at, matchId: b['matchId'], by, reason: b['reason'].slice(0, 500) } as LedgerEvent],
            result: { decision: 'undo' },
          };
        }
        case 'mark_expected': {
          if (!state.expected.some((x) => x.id === b['expectedId'])) return bad('no such item');
          if (!['disputed', 'written_off', 'reversed', 'open'].includes(b['mark'] as string))
            return bad('"mark" is disputed, written_off, reversed or open');
          return {
            events: [
              {
                type: 'expected.marked',
                at,
                expectedId: b['expectedId'],
                mark: b['mark'],
                by,
                ...(note !== undefined ? { note } : {}),
              } as LedgerEvent,
            ],
            result: { decision: 'mark_expected' },
          };
        }
        case 'mark_received': {
          if (!state.received.some((x) => x.id === b['receivedId'])) return bad('no such receipt');
          if (!['reversed', 'not_ours', 'open'].includes(b['mark'] as string)) return bad('"mark" is reversed, not_ours or open');
          return {
            events: [
              {
                type: 'received.marked',
                at,
                receivedId: b['receivedId'],
                mark: b['mark'],
                by,
                ...(note !== undefined ? { note } : {}),
              } as LedgerEvent,
            ],
            result: { decision: 'mark_received' },
          };
        }
        default:
          return bad('"kind" is match, undo, mark_expected or mark_received');
      }
    });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.decided',
      result: 'succeeded',
      target: target(d),
      detail: { decision: result.decision },
    });
    return json(200, { ...result, ...(await viewOf(store, d, today())) });
  });
}
