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
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  checkBlueprint,
  digestOf,
  modelCandidate,
  patternCandidates,
  routeDocument,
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
import { escalateCases, ledgerState, openCases } from '@xo/ledger';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { documentFieldsStore, readSourceFields } from './document-field-routes.js';
import { applyMatches, intakeSource, ledgerStore } from './ledger-routes.js';
import { linkReplies } from './case-routes.js';
import { governedBlueprintModel } from '../document-fields/model.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const today = (): string => new Date().toISOString().slice(0, 10);

interface Candidate {
  readonly digest: string;
  readonly from: 'pattern' | 'variant' | 'model';
  readonly blueprint: Blueprint;
  readonly problems: readonly string[];
  readonly shadow?: ShadowScore;
}
interface Composition {
  readonly compositionId: string;
  readonly goal: string;
  readonly at: string;
  readonly by: string;
  readonly labelled?: { readonly sourceIds: readonly string[]; readonly labels: Labels; readonly asOf: string };
  readonly candidates: readonly Candidate[];
  readonly modelUnavailable?: string;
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
  },
  extensionId: string,
  asOf = today(),
): Promise<RunResult> {
  return withExtensionLock(extensionId, () => runExtensionNow(ctx, extensionId, asOf));
}

export interface RunResult {
  readonly read: number;
  readonly recorded: number;
  readonly replies: number;
  readonly unrouted: readonly string[];
  readonly notRecorded: readonly NotRecorded[];
  readonly matched: number;
  readonly casesChanged: number;
}

async function runExtensionNow(ctx: Parameters<typeof runExtension>[0], extensionId: string, asOf: string): Promise<RunResult> {
  const exts = extensionStore(ctx.workspace, ctx.dataConfig);
  const ext = await exts.get(extensionId);
  if (ext === undefined) throw new NotFoundError('no such extension');
  const b = ext.blueprint;
  const sources = new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig));
  const listed = await sources.list();
  if (!listed.ok) throw listed.error;
  const done = new Set(ext.processed);
  const pending = listed.value
    .filter((r) => r.retired === undefined && !done.has(r.sourceId))
    .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
  let read = 0;
  let recorded = 0;
  const unrouted: string[] = [];
  const emails: string[] = [];
  const notRecorded: NotRecorded[] = [];
  const now = new Date().toISOString();
  // A run for a past day (a backfill, or a replay of a month) records as of that day, so the ledger reads the same as if it had
  // run then; a run for today records now.
  const stamp = asOf >= now.slice(0, 10) ? now : `${asOf}T23:00:00.000Z`;
  for (const r of pending) {
    let schemaId: string | undefined;
    try {
      const shaped = await shapeOf(ctx.workspace, ctx.dataConfig, r);
      schemaId = shaped === undefined ? undefined : routeDocument(shaped.shape, b.routing);
      if (schemaId === undefined) {
        if (r.extension === '.eml') emails.push(r.sourceId);
        else unrouted.push(r.sourceId);
        continue;
      }
      await readSourceFields(
        {
          workspace: ctx.workspace,
          dataConfig: ctx.dataConfig,
          env: ctx.env,
          ...(ctx.audit !== undefined ? { audit: ctx.audit } : {}),
          readBy: ctx.by,
        },
        r.sourceId,
        schemaId,
      );
      read++;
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
  // replies not yet linked stay pending: a chaser may still be recorded as sent; everything else is processed
  const stillPending = new Set(emails.filter((id) => unrouted.includes(id)));
  const touched = new Set(pending.map((r) => r.sourceId));
  await exts.put({
    ...ext,
    processed: [...ext.processed, ...pending.map((r) => r.sourceId).filter((id) => !stillPending.has(id))],
    unrouted: [...new Set([...ext.unrouted.filter((id) => !touched.has(id)), ...unrouted])],
    notRecorded: [...(ext.notRecorded ?? []).filter((n) => !touched.has(n.sourceId)), ...notRecorded],
    lastRunAt: new Date().toISOString(),
  });
  return { read, recorded, replies, unrouted, notRecorded, matched, casesChanged };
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
    const candidates: { from: Candidate['from']; blueprint: Blueprint }[] = patternCandidates(goal as string, patterns).map((p) => ({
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
    if (candidates.length === 0)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'no pattern in the installed packs fits this goal; describe it in other words, or install a pack that covers it',
      );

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
      });
    }
    scored.sort(
      (x, y) =>
        Number(y.shadow?.eligible ?? false) - Number(x.shadow?.eligible ?? false) || (y.shadow?.score ?? 0) - (x.shadow?.score ?? 0),
    );
    const c: Composition = {
      compositionId: `cmp_${randomBytes(10).toString('hex')}`,
      goal: (goal as string).trim(),
      at: new Date().toISOString(),
      by: callerIdentityId(req),
      ...(labelled !== undefined ? { labelled } : {}),
      candidates: scored,
      ...(modelUnavailable !== undefined ? { modelUnavailable } : {}),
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
    };
    await extensionStore(w, dataConfig).put(ext);
    await write(w, { ...c, approved: { digest: cand!.digest, extensionId: ext.extensionId, at, by, unscored } });
    if (cand!.shadow !== undefined)
      await saveProvenPattern(w, dataConfig, {
        ...bp,
        proven: { at, documents: cand!.shadow.documents, correct: cand!.shadow.correct, missed: cand!.shadow.missed },
      });
    await recordAudit(req, w, dataConfig, {
      event: 'composition.approved',
      result: 'succeeded',
      target: { kind: 'composition', id: c.compositionId },
      detail: { extensionId: ext.extensionId, ledgerId, unscored },
    });
    return json(201, { extension: ext });
  });

  router.get('/workspaces/:workspaceId/extensions', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, {
      extensions: (await extensionStore(w, dataConfig).list()).map(({ blueprint, ...rest }) => ({ ...rest, goal: blueprint.goal })),
    });
  });

  router.post('/workspaces/:workspaceId/extensions/:extensionId/run', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'run a workflow extension' });
    const asOf = req.query.get('asOf') ?? today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) bad('"asOf" is a date (YYYY-MM-DD)');
    const r = await runExtension(
      { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}), by: callerIdentityId(req) },
      req.params['extensionId'] ?? '',
      asOf,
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
      },
    });
    return json(200, r);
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
      const isUnrouted = ext.unrouted.includes(sourceId);
      if (held === undefined && !isUnrouted) throw new NotFoundError('that document is not waiting for a decision');
      if (decision === 'accept_reading') {
        if (held?.schemaId === undefined)
          throw new XoError(ErrorCode.PRECONDITION_FAILED, 'only a document that was read can have its reading accepted');
        await intakeSource({ workspace: w, dataConfig }, ext.ledgerId, sourceId, held.schemaId, at, { acceptReview: true });
        await applyMatches({ workspace: w, dataConfig }, ext.ledgerId);
      }
      const next: ExtensionRecord = {
        ...ext,
        unrouted: ext.unrouted.filter((id) => id !== sourceId),
        notRecorded: (ext.notRecorded ?? []).filter((n) => n.sourceId !== sourceId),
        ...(decision === 'not_relevant' ? { dismissed: [...(ext.dismissed ?? []), { sourceId, by, at }] } : {}),
      };
      await exts.put(next);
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
