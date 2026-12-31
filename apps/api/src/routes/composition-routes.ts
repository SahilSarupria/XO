/**
 * Phase 2.1 (ADR 0075) — composing a workflow extension from a goal, approving it, and running it.
 *
 *   POST /workspaces/:ws/compositions                          a goal, and optionally a labelled month: candidates, checked and
 *                                                              scored in shadow (author role)
 *   GET  /workspaces/:ws/compositions/:id                      a composition and its candidates (read role)
 *   POST /workspaces/:ws/compositions/:id/approve              install one candidate, pinned by its digest (manage role)
 *   GET  /workspaces/:ws/extensions                            the workspace's extensions (read role)
 *   POST /workspaces/:ws/extensions/:id/run                    apply an extension to the documents it has not processed (author)
 *
 * A candidate is offered only if it passes the fixed checks. One that made a false match in shadow cannot be approved. Approving
 * one with no labelled month is allowed only when the person says so, and the extension records it.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lifecycleOf, lifecycleView, runJournal, trackedRun } from '../extensions/lifecycle.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  checkBlueprint,
  digestOf,
  MAIN_RELATIONSHIP,
  modelCandidate,
  patternCandidates,
  relationshipsOf,
  shadowScore,
  type Blueprint,
  type Labels,
  type ShadowScore,
} from '@xo/blueprints';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import {
  availablePatterns,
  extensionStore,
  saveProvenPattern,
  shapeOf,
  withExtensionLock,
  type ExtensionRecord,
  type NotRecorded,
} from '../extensions/extensions.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { newLedgerId } from '../ledgers/store.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { caseViews, draftLetter, escalateCases, ledgerState, openCases, openQueryCases, type CaseEvent } from '@xo/ledger';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { documentFieldsStore, readSourceFields } from './document-field-routes.js';
import { heldInWords, usableReading, usableRows } from '../document-fields/usable.js';
import { applyMatches, intakeSource, ledgerStore, stampFor } from './ledger-routes.js';
import { linkReplies } from './case-routes.js';
import { governedBlueprintModel } from '../document-fields/model.js';
import { readableSource, SCANNED } from '../document-fields/input.js';
import type { SourceRecord } from '../sources/source.js';
import type { DocumentSchema } from '@xo/document-fields';
import { MAP_COLUMNS_SYSTEM } from '../document-fields/model.js';
import {
  decisionLedger,
  latestPlacements,
  modelUseOf,
  placementRecord,
  pricesFrom,
  structureOf,
  type PlacementDecision,
} from '../learning/decisions.js';
import type { LedgerRecord } from '@xo/decision-ledger';
import type { ModelCallUsage } from '@xo/blueprints';
import { applyModelAnswer, modelMappingRequest, proposeRoles, type CoverageSummary, type DocumentProfile } from '@xo/understanding';
import { confirmedLayouts } from '../understanding/layouts.js';
import {
  decidePlacement,
  hintsFor,
  issuerColumnsOf,
  issuerConstants,
  issuerFor,
  roleQuestion,
  structuralMiss,
  missingRequiredColumns,
  type Question,
  type Unreadable,
} from '../understanding/understand.js';
import {
  decisionsOf,
  getReconciliation,
  getReconciliations,
  getSummaries,
  planDigest,
  pruneReconciliations,
  putReconciliation,
  putSummaries,
  queryLinesOf,
  reconcileDocuments,
  sinceLastOf,
  summarise,
  summaryPlans,
  withDecisions,
  type DocSummary,
  type Dispute,
  type ReconciliationRecord,
  type SummaryPlan,
} from '../understanding/reconciliation.js';
import { stampOf } from '../document-fields/store.js';
import { coverageOf } from '../understanding/coverage-of.js';
import { constructDesigns, type ConstructionTrace } from '../understanding/construct-design.js';
import { engineRunner, lowerExtension } from '../constructed/engine.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const today = (): string => new Date().toISOString().slice(0, 10);

interface Candidate {
  readonly digest: string;
  /** `constructed`: built by XO from the workspace's own documents and knowledge, with no pack (ADR 0080). */
  readonly from: 'pattern' | 'variant' | 'model' | 'constructed';
  readonly blueprint: Blueprint;
  readonly problems: readonly string[];
  readonly shadow?: ShadowScore;
  /** How a constructed design was built: datasets, the relationship, its evidence, the hints followed and not followed. */
  readonly construction?: ConstructionTrace;
}
interface Composition {
  readonly compositionId: string;
  readonly goal: string;
  readonly at: string;
  readonly by: string;
  readonly labelled?: { readonly sourceIds: readonly string[]; readonly labels: Labels; readonly asOf: string };
  readonly candidates: readonly Candidate[];
  readonly modelUnavailable?: string;
  /** Workflows already in the workspace built from the same design or reconciling the same documents, so none is set up twice by mistake. */
  readonly existing?: readonly { readonly extensionId: string; readonly name: string }[];
  readonly approved?: {
    readonly digest: string;
    readonly extensionId: string;
    readonly at: string;
    readonly by: string;
    readonly unscored: boolean;
  };
}

function validLabels(v: unknown): Labels {
  if (typeof v !== 'object' || v === null || !Array.isArray((v as Record<string, unknown>)['matches']))
    return bad('"labels" is { matches: [{ sourceId, references }] }');
  const m = (v as { matches: unknown[] }).matches;
  if (
    m.length > 5000 ||
    m.some(
      (x) =>
        typeof (x as Record<string, unknown>)?.['sourceId'] !== 'string' || !Array.isArray((x as Record<string, unknown>)['references']),
    )
  )
    bad('each label names a sourceId and the references it pays');
  return v as Labels;
}

/** Applies an installed extension to the documents it has not processed. Used by the route, by syncs and by rehearsals. */
export async function runExtension(
  ctx: {
    readonly workspace: WorkspaceRecord;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly audit?: AuditService;
    readonly by: string;
    /** ADR 0088: checked between documents; true stops the run there (what it recorded stays recorded). */
    readonly shouldStop?: () => boolean;
  },
  extensionId: string,
  asOf = today(),
): Promise<RunResult> {
  return withExtensionLock(extensionId, () =>
    ctx.env['XO_EXTENSION_ENGINE'] === 'direct' ? runExtensionNow(ctx, extensionId, asOf) : runOnEngine(ctx, extensionId, asOf),
  );
}

/**
 * ADR 0082 — one engine: an extension's run is a Workflow IR run on the canonical runtime, journaled step by step and held by an
 * emergency stop like any other. Its one step brings the extension up to date; the result is the same as a direct run's, with
 * the engine run it was. `XO_EXTENSION_ENGINE=direct` runs without the engine (a fallback, not the default).
 */
async function runOnEngine(ctx: Parameters<typeof runExtension>[0], extensionId: string, asOf: string): Promise<RunResult> {
  let result: RunResult | undefined;
  let failure: unknown;
  const { runner } = await engineRunner(ctx, {
    scope: `extensions/${extensionId}`,
    definitionId: extensionId,
    component: lowerExtension(extensionId),
    operations: {
      run_extension: async (args) => {
        try {
          result = await runExtensionNow(ctx, extensionId, typeof args['asOf'] === 'string' ? args['asOf'] : asOf);
        } catch (e) {
          failure = e;
          throw e;
        }
        return { read: result.read, recorded: result.recorded, matched: result.matched, status: result.coverage.status };
      },
    },
  });
  const r = await runner.start({ inputs: { asOf } });
  if (r.state === 'completed' && result !== undefined) return { ...result, engine: { runId: r.runId, state: r.state } };
  if (failure !== undefined) throw failure;
  // a run an emergency stop holds stays where it is, with nothing done
  if (r.state === 'created' || r.state === 'running')
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'an emergency stop holds this workflow: nothing was run');
  throw new XoError(
    ErrorCode.PRECONDITION_FAILED,
    `the run did not complete (${r.state}${r.escalation !== undefined ? `: ${r.escalation.code} ${r.escalation.reason}` : ''})`,
  );
}

/**
 * Decide once (ADR 0084): each relationship of this workflow a person has not decided, confirmed by a person in another workflow
 * that reconciles the same two kinds of document, marked with where from. The record unchanged when there is none.
 */
async function withSharedRelationships(exts: ReturnType<typeof extensionStore>, e: ExtensionRecord): Promise<ExtensionRecord> {
  const open = relationshipsOf(e.blueprint).filter((r) => decisionsOf(e, r.id).relationship === undefined);
  if (open.length === 0) return e;
  const others = (await exts.list()).filter((o) => o.extensionId !== e.extensionId);
  let next = e;
  for (const mine of open)
    for (const o of others) {
      const theirs = relationshipsOf(o.blueprint).find(
        (r) => r.spec.reference.schema === mine.spec.reference.schema && r.spec.reported.schema === mine.spec.reported.schema,
      );
      const d = theirs === undefined ? undefined : decisionsOf(o, theirs.id).relationship;
      if (d === undefined || d.from !== undefined) continue;
      next = withDecisions(next, mine.id, { ...decisionsOf(next, mine.id), relationship: { ...d, from: o.extensionId } });
      break;
    }
  return next;
}

/** A run's counts for the run journal (ADR 0088): numbers only. */
export const runCounts = (r: RunResult): Record<string, number> => ({
  read: r.read,
  recorded: r.recorded,
  replies: r.replies,
  matched: r.matched,
  casesChanged: r.casesChanged,
  unrouted: r.unrouted.length,
  notRecorded: r.notRecorded.length,
  questions: r.questions.length,
  unreadable: r.unreadable.length,
});

export interface RunResult {
  readonly read: number;
  readonly recorded: number;
  readonly replies: number;
  readonly unrouted: readonly string[];
  readonly notRecorded: readonly NotRecorded[];
  readonly matched: number;
  readonly casesChanged: number;
  // understanding workstream (ADR 0079)
  /** Documents XO asks about (also in `unrouted`), each with ranked proposals. */
  readonly questions: readonly Question[];
  readonly unreadable: readonly Unreadable[];
  /** Documents placed by a remembered layout, visibly: which claim, how similar. */
  readonly appliedLayouts: readonly { readonly sourceId: string; readonly claimId: string; readonly similarity: number }[];
  readonly coverage: CoverageSummary;
  /** The first relationship's result. */
  readonly reconciliation?: ReconciliationRecord;
  /** G16: the results of the workflow's further relationships, in the blueprint's order. */
  readonly alsoReconciliations?: readonly ReconciliationRecord[];
  /** Model calls made to propose column mappings (0 unless the instance allows them). */
  readonly modelMappingCalls: number;
  /** ADR 0082: the Workflow IR run this was, on the canonical runtime (absent when run without the engine). */
  readonly engine?: { readonly runId: string; readonly state: string };
  /** ADR 0088: the run was cancelled between documents; these were left for the next run. */
  readonly stopped?: { readonly remaining: number };
}

// The instruction for mapping columns is one of the governed model's literal templates (ADR 0084 fixed it being sent the wrong one).
const MAPPING_SYSTEM = MAP_COLUMNS_SYSTEM;

/** The installed version of each schema a blueprint reads (the version a reading and a layout name). */
async function installedSchemas(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  b: Blueprint,
): Promise<DocumentSchema[]> {
  const store = documentFieldsStore(ctx.workspace, ctx.dataConfig);
  const out: DocumentSchema[] = [];
  for (const s of b.schemas) out.push((await store.schema(s.id)) ?? s);
  return out;
}

async function runExtensionNow(ctx: Parameters<typeof runExtension>[0], extensionId: string, asOf: string): Promise<RunResult> {
  const exts = extensionStore(ctx.workspace, ctx.dataConfig);
  const ext = await exts.get(extensionId);
  if (ext === undefined) throw new NotFoundError('no such extension');
  const b = ext.blueprint;
  const sources = new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig));
  const listed = await sources.list();
  if (!listed.ok) throw listed.error;
  // A document XO asked about is tried again on every run: a person may have answered the same question since, here or in another
  // workflow reading the same documents (decide once, ADR 0084), and the remembered answer then places it without asking.
  const asked = new Set((ext.questions ?? []).map((q) => q.sourceId));
  const done = new Set(ext.processed.filter((id) => !asked.has(id)));
  const pending = listed.value
    .filter((r) => r.retired === undefined && !done.has(r.sourceId))
    .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
  let read = 0;
  let recorded = 0;
  const unrouted: string[] = [];
  const emails: string[] = [];
  const notRecorded: NotRecorded[] = [];
  const questions: Question[] = [];
  const unreadable: Unreadable[] = [];
  const appliedLayouts: { sourceId: string; claimId: string; similarity: number }[] = [];
  const placedAs: Record<string, NonNullable<ExtensionRecord['placedAs']>[string]> = { ...(ext.placedAs ?? {}) };
  const now = new Date().toISOString();
  // A run for a past day (a backfill, or a replay of a month) records as of that day, so the ledger reads the same as if it had
  // run then; a run for today records now.
  const stamp = stampFor(asOf, now);
  const schemas = await installedSchemas(ctx, b);
  const reconciled = new Set([b.reconcile?.reference.schema, b.reconcile?.reported.schema].filter((x): x is string => x !== undefined));
  const layouts = pending.length > 0 ? await confirmedLayouts(ctx.workspace, ctx.dataConfig) : [];
  // Phase 6, tier 4: a governed model may propose headers for the columns no other tier mapped, for the best role only, from
  // headers and value shapes (never a value), within a per-run cap that is off unless the instance sets one. Always a proposal.
  const modelCap = Math.max(0, Math.min(50, Number(ctx.env['XO_MAPPING_MODEL_CALLS_PER_RUN'] ?? '0') || 0));
  let modelCalls = 0;
  let mappingModel: Awaited<ReturnType<typeof governedBlueprintModel>> | undefined;
  // ADR 0084: one decision per document, with how it was made and what any model call cost
  const ledger = decisionLedger(ctx.workspace, ctx.dataConfig);
  const before =
    pending.length > 0 ? latestPlacements((await ledger.read().catch(() => ({ records: [] }))).records, extensionId) : new Map();
  const prices = pricesFrom(ctx.env);
  const decisions: LedgerRecord[] = [];
  const decide = (p: Omit<PlacementDecision, 'scope' | 'at'>): void => {
    const prev = before.get(p.subject);
    // the same decision again on a rerun is not a new decision; a person's earlier answer is not decided again
    if (prev !== undefined && p.model === undefined) {
      if (p.tier === 'person' && p.decided) return;
      if (prev.decision.tier === p.tier && prev.decision.answer === p.answer && prev.decision.decided === p.decided) return;
    }
    decisions.push(placementRecord({ ...p, scope: extensionId, at: now }));
  };
  let lastCalls: ModelCallUsage[] = [];
  const withModelTier = async (q: Question, profile: DocumentProfile): Promise<Question> => {
    lastCalls = [];
    if (modelCap === 0) return q;
    const proposals = [...q.proposals];
    let changed = false;
    // best role first: each proposal still missing a required column gets at most one call per table, until the cap
    for (const [pi, prop] of proposals.entries()) {
      const schema = schemas.find((x) => x.id === prop.schemaId);
      if (schema === undefined || modelCalls >= modelCap) continue;
      const tables = [...prop.tables];
      for (const [i, m] of tables.entries()) {
        const t = schema.tables.find((x) => x.name === m.table);
        const p = profile.tables.find((x) => x.table === m.documentTable);
        if (t === undefined || p === undefined || m.complete || modelCalls >= modelCap) continue;
        const req = modelMappingRequest(t, p, m);
        if (req === undefined) continue;
        mappingModel ??= await governedBlueprintModel({
          workspace: ctx.workspace,
          dataConfig: ctx.dataConfig,
          env: ctx.env,
          ...(ctx.audit !== undefined ? { audit: ctx.audit } : {}),
        });
        if (!('model' in mappingModel)) return q;
        modelCalls++;
        try {
          const a = await mappingModel.model.propose({
            system: MAPPING_SYSTEM,
            brief: JSON.stringify(req),
            goal: `map the columns of a ${schema.label}`,
          });
          if (a.usage !== undefined) lastCalls.push(a.usage);
          const parsed = a.truncated ? undefined : (JSON.parse(a.answer.replace(/^```(?:json)?|```$/g, '').trim()) as unknown);
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            tables[i] = applyModelAnswer(t, p, m, parsed as Record<string, unknown>);
            changed = true;
          }
        } catch {
          // a model that fails leaves the deterministic proposal as it is
        }
      }
      proposals[pi] = { ...prop, tables };
    }
    return changed ? { ...q, proposals } : q;
  };
  // who each document is from, by its file name among the others XO has (a statement names no supplier: it is the supplier's own)
  const siblings = listed.value.filter((x) => x.retired === undefined).map((x) => x.originalFilename);
  let left = 0;
  for (const [idx, r] of pending.entries()) {
    if (ctx.shouldStop?.() === true) {
      left = pending.length - idx;
      break;
    }
    let schemaId: string | undefined;
    const issuer = issuerFor(b, r.originalFilename, siblings);
    try {
      const bytes = await sources.getContent(r.sourceId);
      const opened = bytes.ok ? readableSource(r.extension, bytes.value, r.originalFilename) : { problem: 'its stored content is missing' };
      if ('problem' in opened) {
        if (r.extension === '.eml') emails.push(r.sourceId);
        else
          unreadable.push({ sourceId: r.sourceId, filename: r.originalFilename, why: unreadableWhy(r.extension, opened.problem), at: now });
        continue;
      }
      const shaped = await shapeOf(ctx.workspace, ctx.dataConfig, r);
      if (shaped === undefined) {
        unreadable.push({ sourceId: r.sourceId, filename: r.originalFilename, why: 'XO could not open it', at: now });
        continue;
      }
      const decided = decidePlacement({
        blueprint: b,
        schemas,
        sourceId: r.sourceId,
        opened: { shape: shaped.shape, input: opened.input, canonical: opened.canonical },
        placements: ext.placements ?? [],
        layouts,
        at: now,
        ...(issuer !== undefined ? { issuer, issuerOfName: (name: string) => issuerFor(b, name, siblings) } : {}),
        ...((ext.reopened ?? []).some((x) => x.sourceId === r.sourceId) ? { reopened: true } : {}),
      });
      if ('question' in decided) {
        // an email nothing fits may be a reply to a follow-up: linked below, as before
        if (r.extension === '.eml') emails.push(r.sourceId);
        else {
          const asked = await withModelTier(decided.question, decided.profile);
          questions.push(asked);
          unrouted.push(r.sourceId);
          const model = modelUseOf(lastCalls, prices);
          const fp = structureOf(decided.profile);
          decide({
            subject: r.sourceId,
            tier: model !== undefined ? 'model' : 'person',
            decided: false,
            ...(asked.proposals[0] !== undefined ? { answer: asked.proposals[0].schemaId } : {}),
            ...(model !== undefined ? { model } : {}),
            ...(fp !== undefined ? { fingerprint: fp } : {}),
            subjectBytes: r.byteSize,
          });
        }
        continue;
      }
      const placed = decided.placed;
      schemaId = placed.schemaId;
      const schema = schemas.find((x) => x.id === schemaId)!;
      const reading = await readSourceFields(
        {
          workspace: ctx.workspace,
          dataConfig: ctx.dataConfig,
          env: ctx.env,
          ...(ctx.audit !== undefined ? { audit: ctx.audit } : {}),
          readBy: ctx.by,
        },
        r.sourceId,
        schemaId,
        undefined,
        placed.mapping,
        issuerConstants(b, schemaId, issuer, r.originalFilename, placed.mapping?.columnMaps),
      );
      read++;
      // placed by name, but it does not have what that schema needs and another role fits better: ask, do not record nothing
      const miss = placed.how === 'routing' ? structuralMiss(reading, schema) : undefined;
      if (miss !== undefined) {
        const proposals = proposeRoles(decided.profile, schemas, {
          ...(b.vocabulary !== undefined ? { vocabulary: b.vocabulary } : {}),
          hints: hintsFor(b, { shape: shaped.shape, input: opened.input, canonical: opened.canonical }),
          ...(issuer !== undefined ? { issuer, issuerColumns: issuerColumnsOf(b) } : {}),
        });
        // another role fits, or this one does once its columns are confirmed: either way, a question with the evidence. A document
        // a reconciliation compares is always asked about (E5): placed as it is, unread, its party's records would all be called
        // missing (a sender that renamed its columns, say); so is a table read without a column it requires
        const answerable =
          (proposals[0] !== undefined && proposals[0].score >= 0.5) ||
          missingRequiredColumns(reading, schema).length > 0 ||
          (reconciled.has(schemaId) && !usableReading(reading));
        if (answerable) {
          questions.push(
            roleQuestion(r.sourceId, r.originalFilename, decided.profile, proposals, now, { schemaId, label: schema.label, missing: miss }),
          );
          unrouted.push(r.sourceId);
          const fp = structureOf(decided.profile);
          decide({
            subject: r.sourceId,
            tier: 'person',
            decided: false,
            answer: proposals[0]!.schemaId,
            ...(fp !== undefined ? { fingerprint: fp } : {}),
            subjectBytes: r.byteSize,
          });
          continue;
        }
      }
      placedAs[r.sourceId] = {
        schemaId,
        how: placed.how,
        ...(placed.mapping !== undefined ? { mappingId: placed.mapping.id } : {}),
        ...(placed.layout !== undefined ? { layout: placed.layout } : {}),
      };
      if (placed.layout !== undefined)
        appliedLayouts.push({ sourceId: r.sourceId, claimId: placed.layout.claimId, similarity: placed.layout.similarity });
      {
        const fp = structureOf(decided.profile);
        decide({
          subject: r.sourceId,
          tier: placed.how === 'layout' ? 'knowledge' : placed.how === 'person' ? 'person' : 'rule',
          decided: true,
          answer: schemaId,
          ...(placed.how === 'layout' && placed.layout !== undefined ? { knowledge: [placed.layout.claimId] } : {}),
          ...(fp !== undefined ? { fingerprint: fp } : {}),
          subjectBytes: r.byteSize,
        });
      }
      if (reconciled.has(schemaId) && b.ledger.intake[schemaId] === undefined) {
        // a reconciled dataset is compared, not booked: it counts as recorded once read
        if (usableReading(reading)) {
          recorded += Object.keys(reading.tables).reduce((n, t) => n + usableRows(reading, t).length, 0);
          const held = Object.keys(reading.tables)
            .map((t) => heldInWords(reading, t))
            .filter((x): x is string => x !== undefined && x.includes('held'));
          if (held.length > 0) notRecorded.push({ sourceId: r.sourceId, schemaId, why: held.join('; '), at: now });
        } else
          notRecorded.push({
            sourceId: r.sourceId,
            schemaId,
            why: miss ?? 'a value it should have could not be read; accept the reading as it is, or correct the document',
            at: now,
          });
        continue;
      }
      const got = await intakeSource(ctx, ext.ledgerId, r.sourceId, schemaId, stamp);
      recorded += got.expected + got.received;
      if (got.held !== undefined) notRecorded.push({ sourceId: r.sourceId, schemaId, why: got.held, at: now });
      else if (got.expected + got.received + got.unchanged === 0)
        notRecorded.push({
          sourceId: r.sourceId,
          schemaId,
          why: got.skipped.length > 0 ? got.skipped.map((x) => x.why).join('; ') : 'nothing in it could be recorded',
          at: now,
        });
    } catch (cause) {
      // One document that cannot be read never stops the others; it waits for a person, with the reason.
      notRecorded.push({
        sourceId: r.sourceId,
        ...(schemaId !== undefined ? { schemaId } : {}),
        why: `could not be read: ${cause instanceof Error ? cause.message : String(cause)}`.slice(0, 300),
        at: now,
      });
    }
  }
  // the ledger is evidence, not a gate: a failure to append never stops the run
  await ledger.append(decisions).catch(() => undefined);
  const { matched } = await applyMatches(ctx, ext.ledgerId, asOf, stamp);
  let casesChanged = 0;
  let replies = 0;
  const d = await ledgerStore(ctx.workspace, ctx.dataConfig).get(ext.ledgerId);
  if (d?.followUp !== undefined) {
    const followUp = d.followUp;
    casesChanged = await ledgerStore(ctx.workspace, ctx.dataConfig).appendCases(d.ledgerId, (ledger, cases) => {
      const st = ledgerState(ledger, d.policy, asOf);
      const opened = openCases(st, cases, followUp, `${asOf}T23:59:00.000Z`);
      // chasers that ran out go to the named person
      const escalated = escalateCases(st, [...cases, ...opened], followUp, `${asOf}T23:59:00.000Z`);
      const events = [...opened, ...escalated];
      return { events, result: events.length };
    });
    if (emails.length > 0) {
      const linked = await linkReplies(ctx, d, followUp, emails);
      replies = linked.linked;
      unrouted.push(...linked.unlinked);
    }
  } else unrouted.push(...emails);
  // a cancelled run leaves the documents it did not reach for the next run
  if (left > 0) pending.splice(pending.length - left);
  // replies not yet linked stay pending: a chaser may still be recorded as sent; everything else is processed
  const stillPending = new Set(emails.filter((id) => unrouted.includes(id)));
  const touched = new Set(pending.map((r) => r.sourceId));
  let next: ExtensionRecord = {
    ...ext,
    processed: [...ext.processed.filter((id) => !asked.has(id)), ...pending.map((r) => r.sourceId).filter((id) => !stillPending.has(id))],
    unrouted: [...new Set([...ext.unrouted.filter((id) => !touched.has(id)), ...unrouted])],
    notRecorded: [...(ext.notRecorded ?? []).filter((n) => !touched.has(n.sourceId)), ...notRecorded],
    questions: [...(ext.questions ?? []).filter((q) => !touched.has(q.sourceId)), ...questions],
    unreadable: [...(ext.unreadable ?? []).filter((u) => !touched.has(u.sourceId)), ...unreadable],
    placedAs,
    lastRunAt: new Date().toISOString(),
  };
  // decide once: how two kinds of document relate, confirmed by a person in another workflow reading the same two, holds here too
  next = await withSharedRelationships(exts, next);
  const reconciliations = await reconcileExtension(ctx, next, listed.value);
  const reconciliation = reconciliations?.[0];
  await exts.put(next);
  if (reconciliations !== undefined) casesChanged += await queryCasesFrom(ctx, ext.ledgerId, reconciliations, asOf);
  const current = new Map(listed.value.filter((x) => x.retired === undefined).map((x) => [x.sourceId, x.originalFilename]));
  return {
    read,
    recorded,
    replies,
    unrouted,
    notRecorded,
    matched,
    casesChanged,
    questions,
    unreadable,
    appliedLayouts,
    coverage: coverageOf(next, reconciliations, current),
    modelMappingCalls: modelCalls,
    ...(reconciliation !== undefined && reconciliation.relationshipId === undefined ? { reconciliation } : {}),
    ...((reconciliations ?? []).length > 1 ? { alsoReconciliations: reconciliations!.slice(1) } : {}),
    ...(left > 0 ? { stopped: { remaining: left } } : {}),
  };
}

/**
 * What a reconciliation found differs becomes a query case per party, and its formal letter is drafted at once for every party
 * with an address. Nothing is sent: a letter waits for a person to approve it, and is checked again before it goes. Returns how
 * many case events were written. Letters come from the workflow's first relationship (its statements against its reference): a
 * further relationship's differences are shown and can be disputed, but are not written to a party.
 */
export async function queryCasesFrom(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  ledgerId: string,
  reconciliations: readonly ReconciliationRecord[],
  asOf: string,
): Promise<number> {
  const reconciliation = reconciliations.find((r) => r.relationshipId === undefined);
  const store = ledgerStore(ctx.workspace, ctx.dataConfig);
  const d = await store.get(ledgerId);
  if (reconciliation?.parties === undefined || d?.followUp === undefined) return 0;
  const followUp = d.followUp;
  return store.appendCases(d.ledgerId, (ledger, cases) => {
    const st = ledgerState(ledger, d.policy, asOf);
    const at = `${asOf}T23:59:00.000Z`;
    const events: CaseEvent[] = openQueryCases(cases, st, followUp, queryLinesOf(reconciliation), reconciliation.at, at);
    for (const c of caseViews([...cases, ...events], st, followUp, asOf))
      if (c.kind === 'query' && c.status === 'needs_chaser') {
        const letter = draftLetter(c, followUp, d.policy.currency, at);
        if (!('problem' in letter)) events.push(letter);
      }
    return { events, result: events.length };
  });
}

/** Why a file could not be opened, in words a person can act on. */
function unreadableWhy(extension: string, problem: string): string {
  if (problem === SCANNED) return problem;
  if (extension === '.xls')
    return 'It is an old Excel 97–2003 workbook (.xls), which XO does not read. Save it as .xlsx and supply it again.';
  return `${problem}. Supply it in a format XO reads (PDF, Word, Excel .xlsx or .xlsb, CSV, email or an image), or set it aside.`;
}

/**
 * Reconciles every relationship of an extension (G16) and stores each result, the first relationship's first. A document whose
 * reading and use are unchanged since the last run is not loaded again: its summary is reused, and only new and changed
 * documents are read and summarised. Undefined when it reconciles nothing.
 */
export async function reconcileExtension(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  ext: ExtensionRecord,
  listed?: readonly SourceRecord[],
): Promise<ReconciliationRecord[] | undefined> {
  const slots = relationshipsOf(ext.blueprint);
  if (slots.length === 0) return undefined;
  const all =
    listed ??
    (await (async () => {
      const l = await new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig)).list();
      return l.ok ? l.value : [];
    })());
  const byId = new Map(all.filter((x) => x.retired === undefined).map((x) => [x.sourceId, x]));
  const dismissed = new Set((ext.dismissed ?? []).map((x) => x.sourceId));
  const accepted = new Set(ext.accepted ?? []);
  const store = documentFieldsStore(ctx.workspace, ctx.dataConfig);
  const names = [...byId.values()].map((x) => x.originalFilename);
  const schemas = await installedSchemas(ctx, ext.blueprint);
  // disputed records the parties' replies to their letters dispute (read from the case log, never stored twice): letters are
  // drawn from the first relationship, so its replies dispute only its records
  const replies: Dispute[] = [];
  const ledgers = ledgerStore(ctx.workspace, ctx.dataConfig);
  const ledger = await ledgers.get(ext.ledgerId);
  if (ledger?.followUp !== undefined) {
    const day = new Date().toISOString().slice(0, 10);
    const st = ledgerState(await ledgers.events(ledger.ledgerId), ledger.policy, day);
    for (const c of caseViews(await ledgers.caseEvents(ledger.ledgerId), st, ledger.followUp, day))
      if (c.kind === 'query' && c.status === 'disputed' && c.lastReply !== undefined)
        for (const l of c.lines ?? [])
          replies.push({
            key: l.reference,
            from: 'reply',
            why: `${c.party} replied${c.lastReply.quote !== undefined ? `: “${c.lastReply.quote}”` : ' disputing it'}`,
            at: c.lastReply.receivedAt,
          });
  }
  const out: ReconciliationRecord[] = [];
  for (const slot of slots) {
    const decided = decisionsOf(ext, slot.id);
    const plans = summaryPlans(slot.spec, schemas, decided.relationship);
    const cached = await getSummaries(ctx.workspace, ctx.dataConfig, ext.extensionId, slot.id);
    const stats = { read: 0, reused: 0, removed: 0 };
    const used = new Set<string>();
    const summaries = async (plan: SummaryPlan): Promise<DocSummary[]> => {
      const pd = planDigest(plan);
      const docs: DocSummary[] = [];
      for (const [sourceId, p] of Object.entries(ext.placedAs ?? {})) {
        const rec = byId.get(sourceId);
        if (p.schemaId !== plan.side.schema || rec === undefined || dismissed.has(sourceId)) continue;
        const isAccepted = accepted.has(sourceId);
        const issuer = issuerFor(ext.blueprint, rec.originalFilename, names);
        const fingerprint = (stamp: string) =>
          createHash('sha256')
            .update(JSON.stringify([sourceId, rec.originalFilename, rec.digestSha256, isAccepted, issuer ?? null, stamp, pd]))
            .digest('hex')
            .slice(0, 32);
        let stamp = await store.readingStamp(sourceId, plan.side.schema);
        const prior = cached.get(sourceId);
        if (stamp !== undefined && prior !== undefined && prior.fingerprint === fingerprint(stamp)) {
          stats.reused++;
          used.add(sourceId);
          docs.push(prior);
          continue;
        }
        const reading = await store.reading(sourceId, plan.side.schema);
        if (reading === undefined) continue;
        // a reading stored before stamps gets one, so the next run need not load it to know it is unchanged
        if (stamp === undefined) {
          await store.putStamp(reading).catch(() => undefined);
          stamp = stampOf(reading);
        }
        stats.read++;
        used.add(sourceId);
        docs.push(
          summarise(
            {
              sourceId,
              filename: rec.originalFilename,
              reading,
              ...(isAccepted ? { accepted: true } : {}),
              ...(issuer !== undefined ? { issuer } : {}),
            },
            plan,
            fingerprint(stamp),
          ),
        );
      }
      return docs.sort((a, b) => a.filename.localeCompare(b.filename) || a.sourceId.localeCompare(b.sourceId));
    };
    const reference = await summaries(plans.reference);
    const reported = await summaries(plans.reported);
    stats.removed = [...cached.keys()].filter((k) => !used.has(k)).length;
    // a person's disputes on this relationship's records; on the first, also what the parties' replies dispute
    const disputes: Dispute[] = [
      ...(ext.disputes ?? [])
        .filter((x) => (x.relationship ?? MAIN_RELATIONSHIP) === slot.id)
        .map((x): Dispute => ({ key: x.key, from: 'person', why: x.why, at: x.at, by: x.by })),
      ...(slot.id === MAIN_RELATIONSHIP ? replies : []),
    ];
    const previous = await getReconciliation(ctx.workspace, ctx.dataConfig, ext.extensionId, slot.id);
    const rec = reconcileDocuments({
      extensionId: ext.extensionId,
      spec: slot.spec,
      ...(slot.id !== MAIN_RELATIONSHIP ? { relationshipId: slot.id } : {}),
      ...(slot.name !== undefined ? { relationshipName: slot.name } : {}),
      ...(disputes.length > 0 ? { disputes } : {}),
      schemas,
      reference,
      reported,
      ...(decided.relationship !== undefined ? { relationship: decided.relationship } : {}),
      ...(decided.tolerance !== undefined ? { toleranceMinor: decided.tolerance.minor } : {}),
      at: new Date().toISOString(),
    });
    if (rec === undefined) continue;
    const since = sinceLastOf(previous, rec, stats);
    const result = since !== undefined ? { ...rec, sinceLast: since } : rec;
    await putReconciliation(ctx.workspace, ctx.dataConfig, result);
    await putSummaries(ctx.workspace, ctx.dataConfig, ext.extensionId, slot.id, [...reference, ...reported]);
    out.push(result);
  }
  await pruneReconciliations(ctx.workspace, ctx.dataConfig, ext);
  return out;
}

export function registerCompositionRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const dir = (w: WorkspaceRecord) => join(dataConfig.dataRootDir, w.workspaceId, 'compositions');
  const read = async (w: WorkspaceRecord, id: string): Promise<Composition> => {
    if (!/^cmp_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such composition');
    try {
      return JSON.parse(await readFile(join(dir(w), `${id}.json`), 'utf8')) as Composition;
    } catch {
      throw new NotFoundError('no such composition');
    }
  };
  const write = async (w: WorkspaceRecord, c: Composition) => {
    await mkdir(dir(w), { recursive: true });
    await writeFile(join(dir(w), `${c.compositionId}.json`), JSON.stringify(c));
  };
  const body = async (req: ApiRequest) => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null) bad('the body must be an object');
    return b.value;
  };

  router.post('/workspaces/:workspaceId/compositions', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'compose a workflow' });
    const b = await body(req);
    const goal = b['goal'];
    if (typeof goal !== 'string' || goal.trim().length < 3 || goal.length > 500) bad('"goal" says what to set up, in a sentence');
    const patterns = await availablePatterns(w, dataConfig);
    const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
    const listed = await sources.list();
    const current = listed.ok ? listed.value.filter((r) => r.retired === undefined) : [];
    // the shapes of the workspace's documents (names and headers, never values) help a model adapt a pattern
    const shapes = [];
    for (const r of current.slice(-40)) {
      const s = await shapeOf(w, dataConfig, r);
      if (s !== undefined) shapes.push({ filename: s.shape.filename, headers: s.shape.headers.slice(0, 15) });
    }
    const candidates: { from: Candidate['from']; blueprint: Blueprint; construction?: ConstructionTrace }[] = patternCandidates(
      goal as string,
      patterns,
    ).map((p) => ({
      from: patterns.includes(p) ? 'pattern' : 'variant',
      blueprint: p,
    }));
    const governed = await governedBlueprintModel({ workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}) });
    let modelUnavailable: string | undefined;
    const fitting = patterns.filter((p) => candidates.some((c) => c.blueprint.id.startsWith(p.id)));
    if ('model' in governed && fitting.length > 0) {
      const m = await modelCandidate(goal as string, fitting.slice(0, 2), shapes, governed.model);
      if (m.blueprint !== undefined) candidates.push({ from: 'model', blueprint: m.blueprint });
      else modelUnavailable = `the model's candidate did not pass the checks: ${m.problems.slice(0, 3).join('; ')}`;
    } else if ('unavailable' in governed) modelUnavailable = governed.unavailable;
    // level 3 (ADR 0080): XO also builds a design from the workspace's own documents and knowledge, pack or no pack; a design a
    // person approved before is a saved pattern by now and was selected above, so it is not built again
    const built = await constructDesigns({
      workspace: w,
      dataConfig,
      goal: goal as string,
      sources: current,
      ...('model' in governed ? { model: governed.model } : {}),
    });
    for (const d of built.designs)
      if (!candidates.some((c) => c.blueprint.id === d.blueprint.id))
        candidates.push({ from: 'constructed', blueprint: d.blueprint, construction: d.trace });
    if (candidates.length === 0) {
      // say why and what would help (ADR 0079, 0080): what XO tried to build, and which work the installed packs can set up
      const covers = [...new Map(patterns.map((p) => [p.id.split('.')[0], p])).values()].slice(0, 6).map((p) => `“${p.name}”`);
      const tried =
        built.trace !== undefined ? `XO tried to build one from the workspace's documents: ${built.trace.why}. ${built.trace.next} ` : '';
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `XO cannot build this kind of workflow yet. ${tried}${
          covers.length > 0 ? `Designs installed here: ${covers.join('; ')}. ` : ''
        }Today XO sets up two kinds of work by itself: checking one set of records against another (reconcile, match, compare, check … against …), and keeping track of what is owed and chasing it (owed, overdue, chase, follow up). Describe the goal in those terms if it is one of them.`,
      );
    }

    let labelled: Composition['labelled'];
    if (b['labelled'] !== undefined) {
      const l = b['labelled'] as Record<string, unknown>;
      const ids = l['sourceIds'];
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 2000 || ids.some((x) => typeof x !== 'string'))
        bad('"labelled.sourceIds" lists the month’s documents');
      const asOf = typeof l['asOf'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l['asOf']) ? l['asOf'] : today();
      labelled = { sourceIds: ids as string[], labels: validLabels(l['labels']), asOf };
    }
    const docs = [];
    if (labelled !== undefined)
      for (const id of labelled.sourceIds) {
        const r = current.find((x) => x.sourceId === id);
        if (r === undefined) bad(`no current source ${id}`);
        const s = await shapeOf(w, dataConfig, r!);
        if (s !== undefined) docs.push({ sourceId: id, digestSha256: s.digest, shape: s.shape, input: s.input });
      }
    const scored: Candidate[] = [];
    for (const c of candidates) {
      const problems = checkBlueprint(c.blueprint);
      const shadow =
        problems.length === 0 && labelled !== undefined ? await shadowScore(c.blueprint, docs, labelled.labels, labelled.asOf) : undefined;
      scored.push({
        digest: digestOf(c.blueprint),
        from: c.from,
        blueprint: c.blueprint,
        problems,
        ...(shadow !== undefined ? { shadow } : {}),
        ...(c.construction !== undefined ? { construction: c.construction } : {}),
      });
    }
    scored.sort(
      (x, y) =>
        Number(y.shadow?.eligible ?? false) - Number(x.shadow?.eligible ?? false) || (y.shadow?.score ?? 0) - (x.shadow?.score ?? 0),
    );
    // workflows already here that do the same: built from the same design, or reconciling the same two kinds of document
    const base = (id: string) => id.replace(/\.tolerance-[\d.]+$/, '');
    const pair = (b: Blueprint) =>
      b.reconcile !== undefined ? [b.reconcile.reference.schema, b.reconcile.reported.schema].sort().join('|') : '';
    const existing = (await extensionStore(w, dataConfig).list())
      .filter((e) => e.lifecycle?.state !== 'archived')
      .filter((e) =>
        scored.some(
          (x) => base(x.blueprint.id) === base(e.blueprint.id) || (pair(x.blueprint) !== '' && pair(x.blueprint) === pair(e.blueprint)),
        ),
      )
      .map((e) => ({ extensionId: e.extensionId, name: e.name }));
    const c: Composition = {
      compositionId: `cmp_${randomBytes(10).toString('hex')}`,
      goal: (goal as string).trim(),
      at: new Date().toISOString(),
      by: callerIdentityId(req),
      ...(labelled !== undefined ? { labelled } : {}),
      candidates: scored,
      ...(modelUnavailable !== undefined ? { modelUnavailable } : {}),
      ...(existing.length > 0 ? { existing } : {}),
    };
    await write(w, c);
    await recordAudit(req, w, dataConfig, {
      event: 'composition.proposed',
      result: 'succeeded',
      target: { kind: 'composition', id: c.compositionId },
      detail: {
        candidates: scored.length,
        eligible: scored.filter((x) => x.shadow?.eligible === true).length,
        labelled: labelled?.sourceIds.length ?? 0,
      },
    });
    return json(201, { composition: c });
  });

  router.get('/workspaces/:workspaceId/compositions/:compositionId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { composition: await read(w, req.params['compositionId'] ?? '') });
  });

  router.post('/workspaces/:workspaceId/compositions/:compositionId/approve', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'approve a composed workflow' });
    const c = await read(w, req.params['compositionId'] ?? '');
    if (c.approved !== undefined) throw new XoError(ErrorCode.ALREADY_EXISTS, `this composition was approved (${c.approved.extensionId})`);
    const b = await body(req);
    const cand = c.candidates.find((x) => x.digest === b['digest']);
    if (cand === undefined) bad('"digest" names one of the candidates');
    if (cand!.problems.length > 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this candidate does not pass the checks');
    if (cand!.shadow !== undefined && !cand!.shadow.eligible)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this candidate made a false match in shadow; it cannot be approved');
    // what the data could not settle in a design XO built is acknowledged by the person who approves it, never passed over (ADR 0080)
    const warnings = cand!.construction?.plan?.warnings ?? [];
    if (warnings.length > 0 && b['acknowledgeWarnings'] !== true)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `this design has points the data could not settle: ${warnings.join('; ')}. Check them, then approve with acknowledgeWarnings: true`,
      );
    const unscored = cand!.shadow === undefined;
    if (unscored && b['acceptUnscored'] !== true)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'this candidate was not scored on a labelled month; approve with acceptUnscored: true to take it as it is',
      );
    const bp = cand!.blueprint;
    const by = callerIdentityId(req);
    // install: the schemas (a changed one as its next version), a ledger, and the pinned record
    const schemas = documentFieldsStore(w, dataConfig);
    for (const s of bp.schemas) {
      const versions = await schemas.schemaVersions(s.id);
      const last = versions.at(-1);
      const { version: _v, ...content } = s;
      if (last !== undefined) {
        const { version: _lv, ...lastContent } = last;
        if (JSON.stringify(lastContent) === JSON.stringify(content)) continue;
      }
      await schemas.putSchema({ ...s, version: (last?.version ?? 0) + 1 });
    }
    const ledgerId = newLedgerId();
    await ledgerStore(w, dataConfig).create({
      ledgerId,
      name: bp.ledger.name,
      policy: bp.ledger.policy,
      intake: bp.ledger.intake,
      ...(bp.ledger.followUp !== undefined ? { followUp: bp.ledger.followUp } : {}),
      createdAt: new Date().toISOString(),
      createdBy: by,
    });
    const at = new Date().toISOString();
    const ext: ExtensionRecord = {
      extensionId: `ext_${randomBytes(10).toString('hex')}`,
      name: bp.name,
      digest: cand!.digest,
      blueprint: bp,
      ledgerId,
      approvedBy: by,
      approvedAt: at,
      compositionId: c.compositionId,
      processed: [],
      unrouted: [],
      // a constructed design's relationship was shown with its counts and approved with the design (ADR 0080)
      ...(cand!.from === 'constructed' && bp.reconcile !== undefined
        ? {
            relationship: {
              referenceColumn: bp.reconcile.reference.key,
              reportedColumn: bp.reconcile.reported.key,
              by,
              at: new Date().toISOString(),
            },
          }
        : {}),
    };
    await extensionStore(w, dataConfig).put(ext);
    await write(w, { ...c, approved: { digest: cand!.digest, extensionId: ext.extensionId, at, by, unscored } });
    if (cand!.shadow !== undefined)
      await saveProvenPattern(w, dataConfig, {
        ...bp,
        proven: { at, documents: cand!.shadow.documents, correct: cand!.shadow.correct, missed: cand!.shadow.missed },
      });
    // a design XO built and a person approved becomes this workspace's own pattern: the same goal selects it next time, by words,
    // with no construction and no model (ADR 0080)
    else if (cand!.from === 'constructed') await saveProvenPattern(w, dataConfig, bp);
    await recordAudit(req, w, dataConfig, {
      event: 'composition.approved',
      result: 'succeeded',
      target: { kind: 'composition', id: c.compositionId },
      detail: { extensionId: ext.extensionId, ledgerId, unscored, from: cand!.from, warningsAcknowledged: warnings.length },
    });
    return json(201, { extension: ext });
  });

  router.get('/workspaces/:workspaceId/extensions', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const exts = await extensionStore(w, dataConfig).list();
    const listed = await new FsSourceStore(workspaceSourcesStore(w, dataConfig)).list();
    const current = new Map(
      (listed.ok ? listed.value : []).filter((x) => x.retired === undefined).map((x) => [x.sourceId, x.originalFilename]),
    );
    const out = [];
    for (const e of exts) {
      const { blueprint, lifecycle: _l, ...rest } = e;
      const recon = await getReconciliations(w, dataConfig, e);
      // every extension says how much it understood, so no surface can show an empty result as a result
      out.push({ ...rest, goal: blueprint.goal, lifecycle: lifecycleView(lifecycleOf(e)), coverage: coverageOf(e, recon, current) });
    }
    return json(200, { extensions: out });
  });

  router.post('/workspaces/:workspaceId/extensions/:extensionId/run', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'run a workflow extension' });
    const asOf = req.query.get('asOf') ?? today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) bad('"asOf" is a date (YYYY-MM-DD)');
    const extId = req.params['extensionId'] ?? '';
    const found = await extensionStore(w, dataConfig).get(extId);
    if (found === undefined) throw new NotFoundError('no such extension');
    // ADR 0088: only the live version runs, and every run is journaled with its version, who started it and its outcome
    const { run, result: r } = await trackedRun(
      runJournal(w, dataConfig),
      found,
      {
        trigger: req.query.get('retryOf') !== null ? 'retry' : 'person',
        by: callerIdentityId(req),
        asOf,
        ...(req.query.get('retryOf') !== null ? { retryOf: req.query.get('retryOf')! } : {}),
      },
      (shouldStop) =>
        runExtension(
          { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}), by: callerIdentityId(req), shouldStop },
          extId,
          asOf,
        ),
      runCounts,
    );
    await recordAudit(req, w, dataConfig, {
      event: 'extension.ran',
      result: 'succeeded',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
      detail: {
        read: r.read,
        recorded: r.recorded,
        replies: r.replies,
        unrouted: r.unrouted.length,
        notRecorded: r.notRecorded.length,
        matched: r.matched,
        casesChanged: r.casesChanged,
        questions: r.questions.length,
        unreadable: r.unreadable.length,
        appliedLayouts: r.appliedLayouts.length,
        modelMappingCalls: r.modelMappingCalls,
        coverage: r.coverage.status,
        version: run.version,
        runId: run.runId,
      },
    });
    return json(200, { ...r, run });
  });

  // A document waiting for a person: accept its reading as it is (it is recorded and matched), or say it does not belong here.
  router.post('/workspaces/:workspaceId/extensions/:extensionId/waiting/:sourceId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'decide on a document a workflow could not record' });
    const b = await body(req);
    const decision = b['decision'];
    if (decision !== 'accept_reading' && decision !== 'not_relevant') bad('"decision" is accept_reading or not_relevant');
    const extensionId = req.params['extensionId'] ?? '';
    const sourceId = req.params['sourceId'] ?? '';
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const updated = await withExtensionLock(extensionId, async () => {
      const exts = extensionStore(w, dataConfig);
      const ext = await exts.get(extensionId);
      if (ext === undefined) throw new NotFoundError('no such extension');
      const held = (ext.notRecorded ?? []).find((n) => n.sourceId === sourceId);
      const isUnrouted = ext.unrouted.includes(sourceId) || (ext.unreadable ?? []).some((u) => u.sourceId === sourceId);
      if (held === undefined && !isUnrouted) throw new NotFoundError('that document is not waiting for a decision');
      let accepted = ext.accepted ?? [];
      if (decision === 'accept_reading') {
        if (held?.schemaId === undefined)
          throw new XoError(ErrorCode.PRECONDITION_FAILED, 'only a document that was read can have its reading accepted');
        // a reconciled dataset has no ledger rule: accepting its reading lets the reconciliation use it as it is
        if (ext.blueprint.ledger.intake[held.schemaId] === undefined) accepted = [...new Set([...accepted, sourceId])];
        else {
          await intakeSource({ workspace: w, dataConfig }, ext.ledgerId, sourceId, held.schemaId, at, { acceptReview: true });
          await applyMatches({ workspace: w, dataConfig }, ext.ledgerId);
        }
      }
      const next: ExtensionRecord = {
        ...ext,
        unrouted: ext.unrouted.filter((id) => id !== sourceId),
        notRecorded: (ext.notRecorded ?? []).filter((n) => n.sourceId !== sourceId),
        ...(ext.questions !== undefined ? { questions: ext.questions.filter((q) => q.sourceId !== sourceId) } : {}),
        ...(ext.unreadable !== undefined ? { unreadable: ext.unreadable.filter((u) => u.sourceId !== sourceId) } : {}),
        ...(accepted.length > 0 ? { accepted } : {}),
        ...(decision === 'not_relevant' ? { dismissed: [...(ext.dismissed ?? []), { sourceId, by, at }] } : {}),
      };
      await exts.put(next);
      await reconcileExtension({ workspace: w, dataConfig }, next);
      return next;
    });
    await recordAudit(req, w, dataConfig, {
      event: 'extension.document_decided',
      result: 'succeeded',
      target: { kind: 'extension', id: extensionId },
      detail: { sourceId, decision: decision as string },
    });
    const { blueprint, ...rest } = updated;
    return json(200, { extension: { ...rest, goal: blueprint.goal } });
  });
}
