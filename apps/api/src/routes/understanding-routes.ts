/**
 * Understanding workstream (ADR 0079) — what XO understood about a workflow's documents, and a person's answers.
 *
 *   GET  /workspaces/:ws/extensions/:id                         one extension: coverage (every gap, why, what next), its questions
 *                                                               with ranked proposals and evidence, documents placed by a remembered
 *                                                               layout, and the reconciliation summary (read role)
 *   POST /workspaces/:ws/extensions/:id/questions/:sourceId     answer a question: confirm a role (and its columns) or set it aside
 *                                                               (author role). A confirmation is remembered as a layout (knowledge)
 *                                                               unless `remember: false`; documents waiting with the same layout are
 *                                                               then placed by it, visibly
 *   POST /workspaces/:ws/extensions/:id/relationship            confirm or reject how the reference and reported datasets relate
 *                                                               (author role)
 *   POST /workspaces/:ws/extensions/:id/tolerance               accept XO's proposed tolerance, or go back to exact (author role)
 *   GET  /workspaces/:ws/extensions/:id/results                 the reconciliation: categories, totals with their coverage, every
 *                                                               result with the rows and mapping behind it (read role)
 *   GET  /workspaces/:ws/understanding/layouts                  the remembered layouts (read role)
 *   POST /workspaces/:ws/understanding/layouts/:claimId/forget  retire one (a rollback): later documents with it are asked about
 *                                                               again (manage role)
 *
 * Audit carries ids and counts only: never a header's values, a key or an amount.
 */
import { lifecycleOf, lifecycleView } from '../extensions/lifecycle.js';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { DocumentSchema } from '@xo/document-fields';
import { MAIN_RELATIONSHIP, relationshipsOf } from '@xo/blueprints';
import { fingerprintOf, headerKey, matchLayout, profileDocument, type ConfirmedLayout, type DocumentProfile } from '@xo/understanding';
import { answerRecords, decisionLedger, placementCases, replay, SET_ASIDE, structureOf, valueReport } from '../learning/decisions.js';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { readableSource } from '../document-fields/input.js';
import { extensionStore, withExtensionLock, type ExtensionRecord } from '../extensions/extensions.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { coverageOf } from '../understanding/coverage-of.js';
import { confirmedLayouts, forgetLayout, rememberLayout } from '../understanding/layouts.js';
import {
  decisionsOf,
  getReconciliation,
  getReconciliations,
  withDecisions,
  type ReconciliationRecord,
} from '../understanding/reconciliation.js';
import { issuerColumnsOf, issuerFor, type Placement } from '../understanding/understand.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { documentFieldsStore } from './document-field-routes.js';
import { queryCasesFrom, reconcileExtension, runExtension } from './composition-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const today = (): string => new Date().toISOString().slice(0, 10);

/** A `{ table: { column: header } }` map, validated against a schema and the headers a document has. */
function validMaps(
  v: unknown,
  schema: DocumentSchema,
  headers: ReadonlySet<string>,
  key: (h: string) => string,
  /** By table, the columns the document's sender fills when no header is given for them. */
  fromIssuer: Readonly<Record<string, readonly string[]>> = {},
): Record<string, Record<string, string>> {
  if (!isObj(v)) return bad('"columnMaps" is { table: { column: header } }');
  const out: Record<string, Record<string, string>> = {};
  for (const [table, m] of Object.entries(v)) {
    const t = schema.tables.find((x) => x.name === table);
    if (t === undefined || !isObj(m)) return bad(`"columnMaps.${table}" is not a table of ${schema.label}`);
    const used = new Set<string>();
    out[table] = {};
    for (const [col, header] of Object.entries(m)) {
      if (t.columns.every((c) => c.name !== col)) bad(`${schema.label} has no column ${col}`);
      if (typeof header !== 'string' || !headers.has(key(header))) bad(`the document has no header “${String(header)}”`);
      if (used.has(key(header as string))) bad(`“${String(header)}” is mapped to two columns`);
      used.add(key(header as string));
      out[table]![col] = header as string;
    }
    for (const c of t.columns)
      if (c.required === true && out[table]![c.name] === undefined && !(fromIssuer[table] ?? []).includes(c.name))
        bad(`${c.label} needs a header: it is required`);
  }
  return out;
}

export function registerUnderstandingRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (!isObj(b.value)) bad('the body must be an object');
    return b.value;
  };
  const extension = async (w: WorkspaceRecord, id: string): Promise<ExtensionRecord> => {
    const e = await extensionStore(w, dataConfig).get(id);
    if (e === undefined) throw new NotFoundError('no such extension');
    return e;
  };
  const current = async (w: WorkspaceRecord): Promise<Map<string, string>> => {
    const l = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
    return new Map((l.ok ? l.value : []).filter((x) => x.retired === undefined).map((x) => [x.sourceId, x.originalFilename]));
  };
  /** A relationship's result as a workflow's page shows it: the counts and totals, not every record (those are under results). */
  const brief = (recon: ReconciliationRecord) => ({
    ...recon,
    result: undefined,
    counts: recon.result?.counts,
    totals: recon.result?.totals,
    toleranceProposal: recon.result?.toleranceProposal,
  });
  const view = async (w: WorkspaceRecord, e: ExtensionRecord) => {
    const recons = await getReconciliations(w, dataConfig, e);
    const recon = recons.find((r) => r.relationshipId === undefined);
    const also = recons.filter((r) => r.relationshipId !== undefined);
    const { blueprint, lifecycle: _l, ...rest } = e;
    const slots = relationshipsOf(blueprint);
    return {
      ...rest,
      goal: blueprint.goal,
      lifecycle: lifecycleView(lifecycleOf(e)),
      // which role is the one the others are checked against: shown with each question, so a person can tell them apart
      ...(blueprint.reconcile !== undefined
        ? {
            reconcileRoles: {
              reference: blueprint.reconcile.reference.schema,
              reported: blueprint.reconcile.reported.schema,
              referenceName: blueprint.reconcile.referenceName ?? 'the reference',
            },
          }
        : {}),
      // G16: every relationship the workflow reconciles, its first first, each decided on its own
      ...(slots.length > 1
        ? {
            relationships: slots.map((r) => ({
              id: r.id,
              ...(r.name !== undefined ? { name: r.name } : {}),
              reference: r.spec.reference.schema,
              reported: r.spec.reported.schema,
              referenceName: r.spec.referenceName ?? 'the reference',
            })),
          }
        : {}),
      schemas: blueprint.schemas.map((s) => ({
        id: s.id,
        label: s.label,
        tables: s.tables.map((t) => ({
          name: t.name,
          label: t.label,
          columns: t.columns.map((c) => ({ name: c.name, label: c.label, type: c.type, required: c.required === true })),
        })),
      })),
      coverage: coverageOf(e, recons, await current(w)),
      ...(recon !== undefined ? { reconciliation: brief(recon) } : {}),
      ...(also.length > 0 ? { alsoReconciliations: also.map(brief) } : {}),
    };
  };
  /** The relationship a request names (`relationship`, its id), or the workflow's first when it names none. */
  const slotOf = (e: ExtensionRecord, v: unknown) => {
    const slots = relationshipsOf(e.blueprint);
    if (slots.length === 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this workflow does not reconcile two datasets');
    const id = v === undefined || v === null ? MAIN_RELATIONSHIP : typeof v === 'string' ? v : bad('"relationship" is a relationship’s id');
    const slot = slots.find((r) => r.id === id);
    if (slot === undefined) bad(`"relationship" names one of this workflow’s relationships: ${slots.map((r) => r.id).join(', ')}`);
    return slot!;
  };
  const ctxOf = (w: WorkspaceRecord, req: ApiRequest) => ({
    workspace: w,
    dataConfig,
    env,
    ...(audit !== undefined ? { audit } : {}),
    by: callerIdentityId(req),
  });

  // ADR 0084: a person's answer is an outcome on the decision that asked them (and on a reopened document's knowledge decision)
  const settleAnswer = async (
    w: WorkspaceRecord,
    scope: string,
    subject: string,
    answer: string,
    changedColumns: boolean,
    at: string,
    more: { readonly compiled?: string; readonly fingerprint?: string } = {},
  ): Promise<void> => {
    const l = decisionLedger(w, dataConfig);
    const { records } = await l.read();
    await l.append(answerRecords(records, { scope, subject, answer, changedColumns, at, ...more })).catch(() => undefined);
  };
  const proposedMaps = (
    schema: DocumentSchema,
    proposal: { tables: readonly { table: string; columns: readonly { column: string; proposed?: { header: string } }[] }[] } | undefined,
  ) => {
    const out: Record<string, Record<string, string>> = {};
    for (const t of schema.tables) {
      const map: Record<string, string> = {};
      for (const c of proposal?.tables.find((x) => x.table === t.name)?.columns ?? [])
        if (c.proposed !== undefined) map[c.column] = c.proposed.header;
      if (Object.keys(map).length > 0) out[t.name] = map;
    }
    return out;
  };
  const sameMaps = (a: Record<string, Record<string, string>>, b: Record<string, Record<string, string>>): boolean => {
    const norm = (m: Record<string, Record<string, string>>) =>
      JSON.stringify(
        Object.keys(m)
          .sort()
          .map((t) => [
            t,
            Object.entries(m[t]!)
              .map(([c, h]) => [c, headerKey(h)])
              .sort(),
          ]),
      );
    return norm(a) === norm(b);
  };
  const periodOf = (req: ApiRequest): { from?: string; to?: string; bucket?: 'month' | 'week' } => {
    const iso = /^\d{4}-\d{2}-\d{2}(T[0-9:.]+Z)?$/;
    const from = req.query.get('from');
    const to = req.query.get('to');
    const bucket = req.query.get('bucket');
    if (from !== null && !iso.test(from)) bad('"from" is a date');
    if (to !== null && !iso.test(to)) bad('"to" is a date');
    if (bucket !== null && bucket !== 'month' && bucket !== 'week') bad('"bucket" is month or week');
    return {
      ...(from !== null ? { from } : {}),
      ...(to !== null ? { to } : {}),
      ...(bucket !== null ? { bucket: bucket as 'month' | 'week' } : {}),
    };
  };
  const profileOf = async (sources: FsSourceStore, sourceId: string): Promise<DocumentProfile | undefined> => {
    const rec = await sources.get(sourceId);
    const bytes = await sources.getContent(sourceId);
    if (!rec.ok || !bytes.ok) return undefined;
    const opened = readableSource(rec.value.extension, bytes.value, rec.value.originalFilename);
    return 'problem' in opened ? undefined : profileDocument(opened.input);
  };

  router.get('/workspaces/:workspaceId/extensions/:extensionId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { extension: await view(w, await extension(w, req.params['extensionId'] ?? '')) });
  });

  router.post('/workspaces/:workspaceId/extensions/:extensionId/questions/:sourceId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'say what a document is' });
    const b = await body(req);
    const extensionId = req.params['extensionId'] ?? '';
    const sourceId = req.params['sourceId'] ?? '';
    const decision = b['decision'];
    if (decision !== 'confirm' && decision !== 'set_aside') bad('"decision" is confirm or set_aside');
    if (b['remember'] !== undefined && typeof b['remember'] !== 'boolean') bad('"remember" is true or false');
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    let remembered: string | undefined;
    await withExtensionLock(extensionId, async () => {
      const exts = extensionStore(w, dataConfig);
      const e = await extension(w, extensionId);
      const q = (e.questions ?? []).find((x) => x.sourceId === sourceId);
      if (q === undefined) throw new NotFoundError('XO is not asking about that document');
      if (decision === 'set_aside') {
        await exts.put({
          ...e,
          questions: (e.questions ?? []).filter((x) => x.sourceId !== sourceId),
          unrouted: e.unrouted.filter((x) => x !== sourceId),
          dismissed: [...(e.dismissed ?? []), { sourceId, by, at }],
          reopened: (e.reopened ?? []).filter((x) => x.sourceId !== sourceId),
        });
        await settleAnswer(w, extensionId, sourceId, SET_ASIDE, false, at);
        return;
      }
      const schemaId = b['schemaId'];
      const schema =
        (await documentFieldsStore(w, dataConfig).schema(String(schemaId))) ?? e.blueprint.schemas.find((s) => s.id === schemaId);
      if (typeof schemaId !== 'string' || schema === undefined || !e.blueprint.schemas.some((s) => s.id === schemaId))
        bad('"schemaId" names one of the documents this workflow reads');
      const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
      const rec = await sources.get(sourceId);
      const bytes = await sources.getContent(sourceId);
      if (!rec.ok || !bytes.ok) throw new NotFoundError('the document is no longer available');
      const opened = readableSource(rec.value.extension, bytes.value, rec.value.originalFilename);
      if ('problem' in opened) throw new XoError(ErrorCode.PRECONDITION_FAILED, opened.problem);
      const profile = profileDocument(opened.input);
      const proposal = q.proposals.find((p) => p.schemaId === schemaId);
      // the columns: the person's, or XO's proposal for that role taken as it is
      let columnMaps: Record<string, Record<string, string>> = {};
      if (b['columnMaps'] !== undefined) {
        const headers = new Set(profile.tables.flatMap((t) => t.columns.map((c) => c.key)));
        const all = await sources.list();
        const names = all.ok ? all.value.filter((x) => x.retired === undefined).map((x) => x.originalFilename) : [];
        const issuer = issuerFor(e.blueprint, rec.value.originalFilename, names);
        columnMaps = validMaps(
          b['columnMaps'],
          schema!,
          headers,
          headerKey,
          issuer !== undefined ? (issuerColumnsOf(e.blueprint)[schema!.id] ?? {}) : {},
        );
      } else
        for (const t of schema!.tables) {
          const m = proposal?.tables.find((x) => x.table === t.name);
          const map: Record<string, string> = {};
          for (const c of m?.columns ?? []) if (c.proposed !== undefined) map[c.column] = c.proposed.header;
          const fromIssuer = new Set(m?.columns.filter((c) => c.fromIssuer === true).map((c) => c.column));
          for (const c of t.columns)
            if (c.required === true && map[c.name] === undefined && !fromIssuer.has(c.name))
              bad(`${c.label} has no proposed header; send "columnMaps" to say which column holds it`);
          if (Object.keys(map).length > 0) columnMaps[t.name] = map;
        }
      const fieldLabels: Record<string, string> = {};
      if (b['fieldLabels'] !== undefined) {
        if (!isObj(b['fieldLabels'])) bad('"fieldLabels" is { field: label }');
        for (const [f, l] of Object.entries(b['fieldLabels'] as Record<string, unknown>)) {
          if (schema!.fields.every((x) => x.name !== f) || typeof l !== 'string' || l.length > 200)
            bad(`"fieldLabels.${f}" is not a field label`);
          fieldLabels[f] = l as string;
        }
      } else for (const f of proposal?.fields ?? []) if (f.proposed !== undefined) fieldLabels[f.field] = f.proposed.label;
      // remember the layout as knowledge: the table the mapping reads, its header row as evidence
      let layoutClaimId: string | undefined;
      const tableIndex = Object.keys(columnMaps).length > 0 ? bestTable(schema!, profile, columnMaps) : undefined;
      if (b['remember'] !== false && tableIndex !== undefined) {
        const t = profile.tables.find((x) => x.table === tableIndex)!;
        const layout: ConfirmedLayout = {
          fingerprint: fingerprintOf(t),
          schemaId: schema!.id,
          schemaVersion: schema!.version,
          columnMaps,
          ...(Object.keys(fieldLabels).length > 0 ? { fieldLabels } : {}),
        };
        const actor = requirePrincipal(req);
        const r = await rememberLayout(
          w,
          dataConfig,
          { id: actor.id, kind: actor.kind },
          {
            layout,
            scope: 'workspace',
            schemaLabel: schema!.label.toLowerCase(),
            evidence: {
              sourceDigestSha256: rec.value.digestSha256,
              sourceName: rec.value.originalFilename,
              locator: { ...(t.name !== undefined ? { sheet: t.name } : {}), row: t.headerRow + 1 },
            },
          },
        );
        layoutClaimId = r.claimId;
        remembered = r.claimId;
      }
      const proposed = proposedMaps(schema!, proposal);
      await settleAnswer(w, extensionId, sourceId, schema!.id, b['columnMaps'] !== undefined && !sameMaps(columnMaps, proposed), at, {
        ...(layoutClaimId !== undefined ? { compiled: layoutClaimId } : {}),
        ...(structureOf(profile) !== undefined ? { fingerprint: structureOf(profile)! } : {}),
      });
      const placement: Placement = {
        sourceId,
        schemaId: schema!.id,
        ...(Object.keys(columnMaps).length > 0 ? { columnMaps } : {}),
        ...(Object.keys(fieldLabels).length > 0 ? { fieldLabels } : {}),
        by,
        at,
        ...(layoutClaimId !== undefined ? { layoutClaimId } : {}),
      };
      // every document still waiting is looked at again: one with the same layout is now placed by it
      const waiting = new Set((e.questions ?? []).map((x) => x.sourceId));
      await exts.put({
        ...e,
        placements: [...(e.placements ?? []).filter((p) => p.sourceId !== sourceId), placement],
        reopened: (e.reopened ?? []).filter((x) => x.sourceId !== sourceId),
        questions: [],
        processed: e.processed.filter((id) => !waiting.has(id)),
        unrouted: e.unrouted.filter((id) => !waiting.has(id)),
      });
    });
    await recordAudit(req, w, dataConfig, {
      event: 'extension.question_decided',
      result: 'succeeded',
      target: { kind: 'extension', id: extensionId },
      detail: { sourceId, decision: decision as string, ...(remembered !== undefined ? { layoutClaimId: remembered } : {}) },
    });
    if (remembered !== undefined)
      await recordAudit(req, w, dataConfig, {
        event: 'understanding.layout_remembered',
        result: 'succeeded',
        target: { kind: 'knowledge-claim', id: remembered },
        detail: { extensionId, sourceId },
      });
    const run = decision === 'confirm' ? await runExtension(ctxOf(w, req), extensionId, today()) : undefined;
    if (decision === 'set_aside') await reconcileExtension({ workspace: w, dataConfig }, await extension(w, extensionId));
    return json(200, {
      extension: await view(w, await extension(w, extensionId)),
      ...(run !== undefined
        ? { run: { read: run.read, recorded: run.recorded, appliedLayouts: run.appliedLayouts, questions: run.questions.length } }
        : {}),
    });
  });

  router.post('/workspaces/:workspaceId/extensions/:extensionId/relationship', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'confirm how two datasets relate' });
    const b = await body(req);
    const extensionId = req.params['extensionId'] ?? '';
    const decision = b['decision'];
    if (decision !== 'confirm' && decision !== 'clear') bad('"decision" is confirm or clear');
    let relationshipId: string = MAIN_RELATIONSHIP;
    await withExtensionLock(extensionId, async () => {
      const e = await extension(w, extensionId);
      const slot = slotOf(e, b['relationship']);
      relationshipId = slot.id;
      const spec = slot.spec;
      const { relationship: _r, ...kept } = decisionsOf(e, slot.id);
      if (decision === 'clear') {
        await extensionStore(w, dataConfig).put(withDecisions(e, slot.id, kept));
        return;
      }
      const col = (side: 'reference' | 'reported', name: unknown) => {
        const s = e.blueprint.schemas.find((x) => x.id === spec[side].schema);
        const c = s?.tables.find((t) => t.name === spec[side].table)?.columns.find((x) => x.name === name);
        if (c === undefined || (c.type !== 'identifier' && c.type !== 'text'))
          bad(`"${side}Column" names an identifier column of the ${side} dataset`);
        return name as string;
      };
      await extensionStore(w, dataConfig).put(
        withDecisions(e, slot.id, {
          ...kept,
          relationship: {
            referenceColumn: col('reference', b['referenceColumn']),
            reportedColumn: col('reported', b['reportedColumn']),
            by: callerIdentityId(req),
            at: new Date().toISOString(),
          },
        }),
      );
    });
    const decided = await extension(w, extensionId);
    const recs = await reconcileExtension({ workspace: w, dataConfig }, decided);
    if (recs !== undefined) await queryCasesFrom({ workspace: w, dataConfig }, decided.ledgerId, recs, today());
    const rec = recs?.find((r) => (r.relationshipId ?? MAIN_RELATIONSHIP) === relationshipId);
    await recordAudit(req, w, dataConfig, {
      event: 'extension.relationship_decided',
      result: 'succeeded',
      target: { kind: 'extension', id: extensionId },
      detail: {
        decision: decision as string,
        ...(relationshipId !== MAIN_RELATIONSHIP ? { relationship: relationshipId } : {}),
        reconciled: rec?.records.reconciled ?? 0,
        awaitingReference: rec?.documents.awaitingReference ?? 0,
      },
    });
    return json(200, { extension: await view(w, await extension(w, extensionId)) });
  });

  // A record a person disputes (or clears): it stays a difference, marked with who and why, in the results, by sender and in
  // the counts. Only records the latest reconciliation found differ can be disputed.
  router.post('/workspaces/:workspaceId/extensions/:extensionId/disputes', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'dispute a reconciled record' });
    const b = await body(req);
    const extensionId = req.params['extensionId'] ?? '';
    const decision = b['decision'];
    if (decision !== 'dispute' && decision !== 'clear') bad('"decision" is dispute or clear');
    const key = typeof b['key'] === 'string' ? b['key'] : bad('"key" is the record’s key, as the results give it');
    const why = typeof b['why'] === 'string' && b['why'].trim() !== '' ? b['why'].trim().slice(0, 500) : bad('"why" says why, in words');
    const by = callerIdentityId(req);
    let relationshipId: string = MAIN_RELATIONSHIP;
    await withExtensionLock(extensionId, async () => {
      const e = await extension(w, extensionId);
      relationshipId = slotOf(e, b['relationship']).id;
      const recon = await getReconciliation(w, dataConfig, extensionId, relationshipId);
      const differs = (recon?.parties ?? []).some((p) => p.differences.some((x) => x.key === key));
      if (decision === 'dispute' && !differs)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'only a record the latest reconciliation found differs can be disputed');
      const same = (x: { relationship?: string; key: string }) => x.key === key && (x.relationship ?? MAIN_RELATIONSHIP) === relationshipId;
      const rest = (e.disputes ?? []).filter((x) => !same(x));
      if (decision === 'clear' && rest.length === (e.disputes ?? []).length) throw new NotFoundError('that record is not disputed');
      await extensionStore(w, dataConfig).put({
        ...e,
        disputes:
          decision === 'dispute'
            ? [
                ...rest,
                {
                  ...(relationshipId !== MAIN_RELATIONSHIP ? { relationship: relationshipId } : {}),
                  key,
                  why,
                  by,
                  at: new Date().toISOString(),
                },
              ]
            : rest,
      });
    });
    await reconcileExtension({ workspace: w, dataConfig }, await extension(w, extensionId));
    await recordAudit(req, w, dataConfig, {
      event: decision === 'dispute' ? 'extension.record_disputed' : 'extension.dispute_cleared',
      result: 'succeeded',
      target: { kind: 'extension', id: extensionId },
      detail: relationshipId !== MAIN_RELATIONSHIP ? { relationship: relationshipId } : {},
    });
    return json(200, { extension: await view(w, await extension(w, extensionId)) });
  });

  router.post('/workspaces/:workspaceId/extensions/:extensionId/tolerance', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'change how closely amounts must agree' });
    const b = await body(req);
    const extensionId = req.params['extensionId'] ?? '';
    const decision = b['decision'];
    if (decision !== 'accept' && decision !== 'exact') bad('"decision" is accept or exact');
    let relationshipId: string = MAIN_RELATIONSHIP;
    await withExtensionLock(extensionId, async () => {
      const e = await extension(w, extensionId);
      relationshipId = slotOf(e, b['relationship']).id;
      const { tolerance: _t, ...kept } = decisionsOf(e, relationshipId);
      if (decision === 'exact') {
        await extensionStore(w, dataConfig).put(withDecisions(e, relationshipId, kept));
        return;
      }
      // only the tolerance XO proposed, with its evidence, can be accepted: a person never widens it to make records match
      const proposed = (await getReconciliation(w, dataConfig, extensionId, relationshipId))?.result?.toleranceProposal;
      if (proposed === undefined || b['tolerance'] !== proposed.tolerance)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'accept only the tolerance XO currently proposes, as "tolerance" (minor units)');
      await extensionStore(w, dataConfig).put(
        withDecisions(e, relationshipId, {
          ...kept,
          tolerance: { minor: proposed.tolerance, by: callerIdentityId(req), at: new Date().toISOString() },
        }),
      );
    });
    const decided = await extension(w, extensionId);
    const recs = await reconcileExtension({ workspace: w, dataConfig }, decided);
    if (recs !== undefined) await queryCasesFrom({ workspace: w, dataConfig }, decided.ledgerId, recs, today());
    await recordAudit(req, w, dataConfig, {
      event: 'extension.tolerance_decided',
      result: 'succeeded',
      target: { kind: 'extension', id: extensionId },
      detail: { decision: decision as string, ...(relationshipId !== MAIN_RELATIONSHIP ? { relationship: relationshipId } : {}) },
    });
    return json(200, { extension: await view(w, await extension(w, extensionId)) });
  });

  // ADR 0084: a person says a document was placed wrongly. It is asked about again, with no layout, name or earlier answer used
  // to place it, and the person's new answer judges the knowledge that placed it.
  router.post('/workspaces/:workspaceId/extensions/:extensionId/documents/:sourceId/reopen', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'say a document was placed wrongly' });
    const extensionId = req.params['extensionId'] ?? '';
    const sourceId = req.params['sourceId'] ?? '';
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    await withExtensionLock(extensionId, async () => {
      const e = await extension(w, extensionId);
      if (e.placedAs?.[sourceId] === undefined) throw new NotFoundError('XO has not placed that document');
      const { [sourceId]: _gone, ...placedAs } = e.placedAs;
      await extensionStore(w, dataConfig).put({
        ...e,
        placedAs,
        placements: (e.placements ?? []).filter((p) => p.sourceId !== sourceId),
        processed: e.processed.filter((x) => x !== sourceId),
        reopened: [...(e.reopened ?? []).filter((x) => x.sourceId !== sourceId), { sourceId, by, at }],
      });
    });
    await recordAudit(req, w, dataConfig, {
      event: 'extension.document_reopened',
      result: 'succeeded',
      target: { kind: 'extension', id: extensionId },
      detail: { sourceId },
    });
    const run = await runExtension(ctxOf(w, req), extensionId, today());
    return json(200, { extension: await view(w, await extension(w, extensionId)), run: { questions: run.questions.length } });
  });

  // ADR 0084: before a person confirms a layout, what it would have decided for every document this workflow already placed, and
  // which documents still waiting it would place. Changes nothing.
  router.get('/workspaces/:workspaceId/extensions/:extensionId/questions/:sourceId/replay', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const extensionId = req.params['extensionId'] ?? '';
    const sourceId = req.params['sourceId'] ?? '';
    const e = await extension(w, extensionId);
    const q = (e.questions ?? []).find((x) => x.sourceId === sourceId);
    if (q === undefined) throw new NotFoundError('XO is not asking about that document');
    const schemaId = req.query.get('schemaId') ?? q.proposals[0]?.schemaId;
    const schema =
      schemaId === undefined
        ? undefined
        : ((await documentFieldsStore(w, dataConfig).schema(schemaId)) ?? e.blueprint.schemas.find((s) => s.id === schemaId));
    if (schema === undefined || !e.blueprint.schemas.some((s) => s.id === schema.id))
      bad('"schemaId" names one of the documents this workflow reads');
    const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
    const profile = await profileOf(sources, sourceId);
    if (profile === undefined) throw new NotFoundError('the document is no longer available');
    const columnMaps = proposedMaps(
      schema!,
      q.proposals.find((p) => p.schemaId === schema!.id),
    );
    const tableIndex = Object.keys(columnMaps).length > 0 ? bestTable(schema!, profile, columnMaps) : undefined;
    if (tableIndex === undefined)
      return json(200, { replay: undefined, why: 'XO proposed no columns for that role, so there is no layout to check yet' });
    const layout: ConfirmedLayout = {
      fingerprint: fingerprintOf(profile.tables.find((x) => x.table === tableIndex)!),
      schemaId: schema!.id,
      schemaVersion: schema!.version,
      columnMaps,
    };
    // the past: the ledger's standing answers, and (for documents placed before the ledger) how the workflow placed them
    const { records } = await decisionLedger(w, dataConfig).read();
    const cases = placementCases(records, extensionId).filter((c) => c.subject !== sourceId);
    const known = new Set(cases.map((c) => c.subject));
    for (const [id, p] of Object.entries(e.placedAs ?? {}))
      if (!known.has(id) && id !== sourceId)
        cases.push({
          subject: id,
          fingerprint: 'unrecorded',
          answer: p.schemaId,
          confirmed: p.how === 'person',
          tier: p.how === 'person' ? 'person' : p.how === 'layout' ? 'knowledge' : 'rule',
        });
    for (const d of e.dismissed ?? [])
      if (!known.has(d.sourceId) && d.sourceId !== sourceId)
        cases.push({ subject: d.sourceId, fingerprint: 'unrecorded', answer: SET_ASIDE, confirmed: true, tier: 'person' });
    const would = new Map<string, string>();
    let unavailable = 0;
    for (const c of cases) {
      const pr = await profileOf(sources, c.subject);
      if (pr === undefined) {
        unavailable++;
        continue;
      }
      if (matchLayout(layout, pr).decision === 'apply') would.set(c.subject, layout.schemaId);
    }
    const result = replay((c) => would.get(c.subject), cases);
    const alsoPlaces: string[] = [];
    for (const other of e.questions ?? []) {
      if (other.sourceId === sourceId) continue;
      const pr = await profileOf(sources, other.sourceId);
      if (pr !== undefined && matchLayout(layout, pr).decision === 'apply') alsoPlaces.push(other.sourceId);
    }
    return json(200, { replay: { ...result, schemaId: schema!.id, alsoPlaces, unavailable } });
  });

  // ADR 0084: what this workflow's decisions cost and saved, and how that changed over time
  router.get('/workspaces/:workspaceId/extensions/:extensionId/value', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const extensionId = req.params['extensionId'] ?? '';
    await extension(w, extensionId);
    return json(200, { value: await valueReport(w, dataConfig, env, { scope: extensionId, ...periodOf(req) }) });
  });
  router.get('/workspaces/:workspaceId/value', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { value: await valueReport(w, dataConfig, env, periodOf(req)) });
  });

  router.get('/workspaces/:workspaceId/extensions/:extensionId/results', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const e = await extension(w, req.params['extensionId'] ?? '');
    const recons = await getReconciliations(w, dataConfig, e);
    const coverage = coverageOf(e, recons, await current(w));
    const also = recons.filter((r) => r.relationshipId !== undefined);
    return json(200, {
      coverage,
      reconciliation: recons.find((r) => r.relationshipId === undefined) ?? null,
      ...(also.length > 0 ? { alsoReconciliations: also } : {}),
    });
  });

  router.get('/workspaces/:workspaceId/understanding/layouts', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { layouts: await confirmedLayouts(w, dataConfig) });
  });

  router.post('/workspaces/:workspaceId/understanding/layouts/:claimId/forget', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'forget a remembered layout' });
    const b = await body(req);
    const reason =
      typeof b['reason'] === 'string' && b['reason'].trim() !== ''
        ? b['reason'].trim().slice(0, 300)
        : bad('"reason" says why it is forgotten');
    const actor = requirePrincipal(req);
    const claimId = req.params['claimId'] ?? '';
    const r = await forgetLayout(w, dataConfig, { id: actor.id, kind: actor.kind }, claimId, reason);
    if (r === undefined) throw new NotFoundError('no remembered layout with that id');
    await recordAudit(req, w, dataConfig, {
      event: 'understanding.layout_forgotten',
      result: 'succeeded',
      target: { kind: 'knowledge-claim', id: claimId },
      detail: { changeSetId: r.changeSetId },
    });
    return json(200, { forgotten: claimId, changeSetId: r.changeSetId });
  });
}

/** The document table a column map reads: the one whose header has every mapped header. */
function bestTable(
  schema: DocumentSchema,
  profile: ReturnType<typeof profileDocument>,
  maps: Readonly<Record<string, Readonly<Record<string, string>>>>,
): number | undefined {
  for (const [table, m] of Object.entries(maps)) {
    if (schema.tables.every((x) => x.name !== table)) continue;
    const want = Object.values(m).map(headerKey);
    const found = profile.tables.find((p) => {
      const keys = new Set(p.columns.map((c) => c.key));
      return want.every((h) => keys.has(h));
    });
    if (found !== undefined) return found.table;
  }
  return undefined;
}
