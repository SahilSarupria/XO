import type { DecisionTree } from '@xo/capability-layer';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { actorFromPrincipal } from '@xo/audit';
import {
  addProposal,
  applyLedger,
  applyReviewDecisions,
  extendWithModel,
  extractProgram,
  scopeByKind,
  segmentPolicyText,
  synthesizePolicyArtifacts,
  type ClauseProposal,
  type Extraction,
  type ReviewDecision,
  type ReviewItem,
  type ReviewLedger,
} from '@xo/compiler';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { newCorrelationId } from '../audit/audit-service.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import { governedClauseModel } from '../rules/governed-clause-model.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { extractDocxText } from '../sources/docx-text.js';
import {
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

/**
 * G-3b (D-C9) — reading a manual's rules with a model, as a product door. A person asks for a reading of one of the workspace's
 * sources; the pattern extractor reads what it can, the workspace's governed clause model proposes the rest (only under the
 * `modelSteps` setting, through residency and, for a hosted model, as tokenised text), and every proposal passes the compiler's
 * deterministic checks or is listed with its reasons. Nothing is applied by the model: the reading is a proposal for a person, who
 * accepts, edits or rejects each listed sentence; their decisions are replayed deterministically (the model is never asked again).
 * Approvals stay held until no decision sentence is open.
 *
 * Stored under `<data>/<ws>/rule-readings/<id>.json`. The audit trail records ids and counts only.
 */

const ID = /^rr_[a-f0-9]{16}$/;
const TEXT_EXTENSIONS = new Set(['md', 'markdown', 'txt']);
const MAX_DECISIONS = 500;
/** The most readings one list returns (newest first): each is replayed to count what is open. */
const LIST_LIMIT = 50;

interface StoredReading {
  readonly v: 1;
  readonly readingId: string;
  readonly sourceId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly mode: 'local' | 'hosted_tokenised';
  readonly provider: string;
  /** The model's accepted proposals, by sentence, replayed in order (deterministically) on every decision. */
  readonly modelAccepted: readonly { readonly sentence: string; readonly proposal: ClauseProposal }[];
  readonly review: readonly ReviewItem[];
  readonly ledger: ReviewLedger;
  readonly updatedAt: string;
}

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

const dirOf = (config: WorkspaceDataConfig, workspaceId: string): string => join(config.dataRootDir, workspaceId, 'rule-readings');

async function save(config: WorkspaceDataConfig, workspaceId: string, r: StoredReading): Promise<void> {
  const dir = dirOf(config, workspaceId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `.${r.readingId}.${randomBytes(6).toString('hex')}.tmp`);
  await writeFile(tmp, JSON.stringify(r), { mode: 0o600 });
  await rename(tmp, join(dir, `${r.readingId}.json`));
}

async function load(config: WorkspaceDataConfig, workspaceId: string, readingId: string): Promise<StoredReading> {
  if (!ID.test(readingId)) throw new NotFoundError('rule reading');
  try {
    return JSON.parse(await readFile(join(dirOf(config, workspaceId), `${readingId}.json`), 'utf8')) as StoredReading;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundError('rule reading');
    throw e;
  }
}

/** The source's text: Markdown and plain text as written, a Word document as its text. Other formats are refused. */
async function sourceText(
  workspace: WorkspaceRecord,
  config: WorkspaceDataConfig,
  sourceId: string,
): Promise<{ text: string; title: string }> {
  const store = new FsSourceStore(workspaceSourcesStore(workspace, config));
  const rec = await store.get(sourceId);
  if (!rec.ok) throw rec.error;
  const bytes = await store.getContent(sourceId);
  if (!bytes.ok) throw bytes.error;
  const ext = rec.value.extension.toLowerCase().replace(/^\./, '');
  const title = rec.value.originalFilename;
  if (TEXT_EXTENSIONS.has(ext)) return { text: new TextDecoder().decode(bytes.value), title };
  if (ext === 'docx') return { text: extractDocxText(bytes.value).text, title };
  throw new XoError(ErrorCode.INVALID_ARGUMENT, `rule reading takes a Markdown, text or Word source; this one is .${ext}`);
}

/** Recomputes the reading's extraction: patterns, then the accepted model proposals, then the person's decisions. No model call. */
function replay(text: string, title: string, r: Pick<StoredReading, 'modelAccepted' | 'review' | 'ledger'>) {
  const entries = segmentPolicyText(text).map((e, index) => ({ ...e, index }));
  const patterns = extractProgram(entries, title);
  let program = patterns.program;
  const open = [...patterns.unrecognized];
  let i = 0;
  for (const a of r.modelAccepted) {
    const c = open.find((u) => u.sentence === a.sentence);
    if (c === undefined) continue;
    const res = addProposal(program, a.proposal, c, 'model', ++i, entries.flatMap((e) => e.sentences).join(' '));
    if ('program' in res) {
      program = res.program;
      open.splice(open.indexOf(c), 1);
    }
  }
  const extraction: Extraction = { ...patterns, program: scopeByKind(program), unrecognized: open };
  return { entries, extraction };
}

function view(r: StoredReading, extraction: Extraction, text: string, title: string) {
  const policy = synthesizePolicyArtifacts([{ text, title, sourcePath: r.sourceId }], { extraction, workflows: false });
  const closed = new Set([...r.ledger.accepted.map((a) => a.sentence), ...r.ledger.rejected.map((x) => x.sentence)]);
  return {
    readingId: r.readingId,
    sourceId: r.sourceId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    mode: r.mode,
    provider: r.provider,
    decisionSentences: policy.review.decisionSentences,
    recognizedSentences: policy.review.recognizedSentences,
    acceptedFromModel: r.modelAccepted.length,
    open: r.review
      .filter((i) => !closed.has(i.sentence) && extraction.unrecognized.some((u) => u.sentence === i.sentence))
      .map((i) => ({
        sentence: i.sentence,
        section: i.section,
        reasons: i.reasons,
        ...(i.proposal !== undefined ? { proposal: i.proposal } : {}),
      })),
    rules: extraction.program.steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      origin: s.origin ?? 'pattern',
      ...(s.source?.sentence !== undefined ? { sentence: s.source.sentence } : {}),
      ...(s.kind === 'assign' ? { set: s.set } : { when: s.when ?? null, outcome: s.outcome }),
    })),
    treeBuilt: (policy.trees ?? []).length > 0,
    // what the decision reads: a shadow matching run maps each to one of the matcher's facts
    inputs: (((policy.trees ?? []) as unknown as DecisionTree[])[0]?.inputs ?? []).map((i) => ({ name: i.name, type: i.type })),
    heldApprovals: policy.review.heldApprovals.length > 0,
    treeProblems: policy.review.treeProblems,
    ledger: { accepted: r.ledger.accepted.length, rejected: r.ledger.rejected.length },
  };
}

export function registerRuleReadingRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  audit: AuditService,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const record = async (
    req: ApiRequest,
    workspace: WorkspaceRecord,
    type: 'rule-reading.completed' | 'rule-reading.decided',
    readingId: string,
    metadata: Record<string, number | string>,
  ) =>
    audit.tryRecord({
      action: 'rule-reading',
      actor: actorFromPrincipal(requirePrincipal(req)),
      correlationId: newCorrelationId(),
      target: { kind: 'workspace', id: workspace.workspaceId, workspaceId: workspace.workspaceId },
      type,
      outcome: 'completed',
      metadata: { readingId, ...metadata },
    });

  router.post(
    '/workspaces/:workspaceId/rule-readings',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'read rules with a model' });
      const body = await req.json<{ sourceId?: unknown }>();
      if (!body.ok) throw body.error;
      const sourceId = body.value?.sourceId;
      if (typeof sourceId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(sourceId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'sourceId is required');
      const { text, title } = await sourceText(workspace, dataConfig, sourceId);
      const readingId = `rr_${randomBytes(8).toString('hex')}`;
      const clause = await governedClauseModel({ workspace, dataConfig, env, scope: readingId });
      const entries = segmentPolicyText(text).map((e, index) => ({ ...e, index }));
      const patterns = extractProgram(entries, title);
      const res = await extendWithModel(patterns, clause.model, entries);
      // keep what the model proposed and the checks accepted, by sentence, so decisions replay without asking the model again
      const modelAccepted = res.acceptedProposals ?? [];
      const now = new Date().toISOString();
      const stored: StoredReading = {
        v: 1,
        readingId,
        sourceId,
        title,
        createdAt: now,
        updatedAt: now,
        createdBy: requirePrincipal(req).id,
        mode: clause.mode,
        provider: clause.provider,
        modelAccepted,
        review: res.review,
        ledger: { accepted: [], rejected: [] },
      };
      await save(dataConfig, workspace.workspaceId, stored);
      const { extraction } = replay(text, title, stored);
      const out = view(stored, extraction, text, title);
      const s = clause.stats();
      await record(req, workspace, 'rule-reading.completed', readingId, {
        mode: clause.mode,
        provider: clause.provider.slice(0, 64),
        calls: s.calls,
        refused: s.refused,
        placeholders: s.placeholders,
        accepted: modelAccepted.length,
        open: out.open.length,
      });
      return json(201, { reading: out });
    }),
  );

  // The readings kept for this workspace (or one source), newest first, each with how many decision sentences are still open: a
  // reading with none open is the one compiling and the business map use (G-3c).
  router.get(
    '/workspaces/:workspaceId/rule-readings',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig, { action: 'see rule readings' });
      const only = req.query.get('sourceId');
      if (only !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(only)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'sourceId is a source id');
      let names: string[];
      try {
        names = (await readdir(dirOf(dataConfig, workspace.workspaceId))).filter((n) => /^rr_[a-f0-9]{16}\.json$/.test(n));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        names = [];
      }
      const stored = (await Promise.all(names.map((n) => load(dataConfig, workspace.workspaceId, n.replace(/\.json$/, '')))))
        .filter((r) => only === null || r.sourceId === only)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, LIST_LIMIT);
      const readings = await Promise.all(
        stored.map(async (r) => {
          // a source removed since keeps its reading on file, but it can no longer be replayed: said, not hidden
          const open = await readingTree(workspace, dataConfig, r.readingId).then(
            (t) => t.open,
            () => null,
          );
          return {
            readingId: r.readingId,
            sourceId: r.sourceId,
            title: r.title,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            mode: r.mode,
            acceptedFromModel: r.modelAccepted.length,
            open,
            ledger: { accepted: r.ledger.accepted.length, rejected: r.ledger.rejected.length },
          };
        }),
      );
      return json(200, { readings });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/rule-readings/:readingId',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig, { action: 'see a rule reading' });
      const r = await load(dataConfig, workspace.workspaceId, req.params['readingId'] ?? '');
      const { text, title } = await sourceText(workspace, dataConfig, r.sourceId);
      return json(200, { reading: view(r, withLedger(replay(text, title, r).extraction, r), text, title) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/rule-readings/:readingId/decisions',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'decide on proposed rules' });
      const r = await load(dataConfig, workspace.workspaceId, req.params['readingId'] ?? '');
      const body = await req.json<{ decisions?: unknown }>();
      if (!body.ok) throw body.error;
      const decisions = parseDecisions(body.value?.decisions);
      const { text, title } = await sourceText(workspace, dataConfig, r.sourceId);
      // earlier decisions first, then these: the ledger carries all of them
      const base = withLedger(replay(text, title, r).extraction, r);
      const out = applyReviewDecisions(base, r.review, decisions, r.ledger);
      const next: StoredReading = { ...r, ledger: out.ledger, updatedAt: new Date().toISOString() };
      await save(dataConfig, workspace.workspaceId, next);
      const v = view(next, out.extraction, text, title);
      await record(req, workspace, 'rule-reading.decided', r.readingId, {
        decisions: decisions.length,
        refused: out.refused.length,
        open: v.open.length,
      });
      return json(200, { reading: v, refused: out.refused });
    }),
  );
}

/** Replays a stored ledger over a recomputed extraction (accepted and edited rules join, rejected sentences close). */
function withLedger(extraction: Extraction, r: StoredReading): Extraction {
  if (r.ledger.accepted.length === 0 && r.ledger.rejected.length === 0) return extraction;
  return applyLedger(extraction, r.ledger);
}

function parseDecisions(v: unknown): ReviewDecision[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_DECISIONS)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `decisions must be a list of 1 to ${MAX_DECISIONS}`);
  return v.map((d, i) => {
    if (typeof d !== 'object' || d === null) throw new XoError(ErrorCode.INVALID_ARGUMENT, `decision ${i} is not an object`);
    const o = d as Record<string, unknown>;
    if (typeof o['sentence'] !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, `decision ${i} has no sentence`);
    if (o['action'] === 'accept') return { sentence: o['sentence'], action: 'accept' };
    if (o['action'] === 'reject')
      return { sentence: o['sentence'], action: 'reject', ...(typeof o['note'] === 'string' ? { note: o['note'].slice(0, 500) } : {}) };
    if (o['action'] === 'edit' && typeof o['proposal'] === 'object' && o['proposal'] !== null)
      return { sentence: o['sentence'], action: 'edit', proposal: o['proposal'] as ClauseProposal };
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `decision ${i}: action must be accept, edit (with a proposal) or reject`);
  });
}

/**
 * G-8: the decision tree a reading compiles to, with its open state: the tree that decides a matching run. Recomputed from the
 * source, the accepted proposals and the person's decisions (no model call).
 */
export async function readingTree(
  workspace: WorkspaceRecord,
  config: WorkspaceDataConfig,
  readingId: string,
): Promise<{ readonly tree?: DecisionTree; readonly heldApprovals: boolean; readonly open: number }> {
  const r = await load(config, workspace.workspaceId, readingId);
  const { text, title } = await sourceText(workspace, config, r.sourceId);
  const extraction = withLedger(replay(text, title, r).extraction, r);
  const policy = synthesizePolicyArtifacts([{ text, title, sourcePath: r.sourceId }], { extraction, workflows: false });
  const tree = ((policy.trees ?? []) as unknown as DecisionTree[])[0];
  return {
    ...(tree !== undefined ? { tree } : {}),
    heldApprovals: policy.review.heldApprovals.length > 0,
    open: extraction.unrecognized.length,
  };
}

/**
 * G-3c: the most recent reading of a source that a person has finished reviewing (no decision sentence open), as the compile
 * configuration carries it; undefined when there is none. A reading with an open sentence is never used: compiling then keeps the
 * pattern tree and its held approvals.
 */
export async function reviewedReadingFor(
  workspace: WorkspaceRecord,
  config: WorkspaceDataConfig,
  sourceId: string,
): Promise<
  { readonly readingId: string; readonly modelAccepted: StoredReading['modelAccepted']; readonly ledger: ReviewLedger } | undefined
> {
  let names: string[];
  try {
    names = (await readdir(dirOf(config, workspace.workspaceId))).filter((n) => /^rr_[a-f0-9]{16}\.json$/.test(n));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  const readings = (await Promise.all(names.map((n) => load(config, workspace.workspaceId, n.replace(/\.json$/, '')))))
    .filter((r) => r.sourceId === sourceId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const r of readings) {
    const { open } = await readingTree(workspace, config, r.readingId);
    if (open === 0) return { readingId: r.readingId, modelAccepted: r.modelAccepted, ledger: r.ledger };
  }
  return undefined;
}
