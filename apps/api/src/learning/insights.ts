/**
 * G-7 — the learning loop's middle step: from corrections to an insight, and from a reviewed insight to the next run.
 *
 *   outcome → observation (a person's correction, UW-11b) → insight (this module) → reviewed pack change → the next run (G-4 gate)
 *
 * An insight generalises corrections of one field: "when <field> reads <from>, it should read <to>". It is a candidate for review
 * only when its evidence is independent: corrections of at least two different records, in at least two different runs, and no
 * correction of the same reading to anything else. One person correcting the same record twice, or several records in one batch,
 * is not independent: a batch can share one cause (one bad export), so it says nothing about the next batch. Such an insight is
 * listed, with why, and is never proposed (UAC: an insight without independent evidence is never promoted).
 *
 * A promoted insight is one claim, `xo-run:rewrites-field`, scoped to the workflow definition it was learned in, with each run it
 * came from as evidence. It feeds execution only through the executable-use gate, like any knowledge: approved by a reviewer other
 * than the proposer, interpreted by XO's own `xo-run` pack, and with every run still standing. It applies to a field whose value is
 * exactly `from`, and never where a correction of that exact record already says otherwise.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { actorFromPrincipal } from '@xo/audit';
import type { AuthenticatedPrincipal } from '@xo/permissions';
import { idOf, type ChangeSet, type ClaimRecord, type EvidenceRef } from '@xo/knowledge-base';
import { RunStore } from '@xo/workflow-runtime';
import { digestOfJson } from '../approvals/batch-approval.js';
import { readManifest } from '../runs/run-manifest.js';
import { runsDir, type RunnerDeps } from '../routes/generated-run-routes.js';
import type { WorkflowDefinitionRecord } from '../routes/pre-execution-routes.js';
import { workspaceKnowledgeBase } from '../routes/knowledge-routes.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { correctionsDir, previewOfRun, RUN_ID, type StoredCorrection } from './observations.js';

export const INSIGHT_TYPE = 'xo-run:insight';
export const REWRITES_FIELD = 'xo-run:rewrites-field';

type Scalar = string | number | boolean;
const isScalar = (v: unknown): v is Scalar =>
  typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** One correction, with what the field read when the person corrected it. */
export interface CorrectionEvidence {
  readonly observationId: string;
  readonly runId: string;
  /** The digest of the item as the run read it: the record's identity. */
  readonly record: string;
  readonly field: string;
  readonly from: unknown;
  readonly to: Scalar;
  readonly by: string;
  /** The insight whose rewrite this field showed when the person corrected it: evidence against that insight. */
  readonly rewrittenBy?: string;
}

export interface Insight {
  readonly insightId: string;
  readonly field: string;
  readonly from: Scalar;
  readonly to: Scalar;
  readonly evidence: {
    readonly corrections: number;
    readonly runs: number;
    readonly records: number;
    readonly people: number;
    readonly observationIds: readonly string[];
    readonly runIds: readonly string[];
  };
  /** Corrections of the same reading to a different value. */
  readonly conflicting: number;
  /** Corrections a person made of a value this insight rewrote: it was wrong at least once. */
  readonly contradicted: number;
  readonly independent: boolean;
  /** Why it is not independent; empty when it is. */
  readonly reasons: readonly string[];
}

export const MIN_RUNS = 2;
export const MIN_RECORDS = 2;

const key = (v: unknown): string => JSON.stringify(v);

export function insightIdOf(scope: string, field: string, from: Scalar, to: Scalar): string {
  return `ins_${createHash('sha256')
    .update(key([scope, field, from, to]))
    .digest('hex')
    .slice(0, 24)}`;
}

/** Every generalisation the corrections suggest, independent or not, in a stable order. */
export function deriveInsights(scope: string, evidence: readonly CorrectionEvidence[]): Insight[] {
  const against = new Map<string, number>();
  for (const e of evidence) if (e.rewrittenBy !== undefined) against.set(e.rewrittenBy, (against.get(e.rewrittenBy) ?? 0) + 1);
  const groups = new Map<string, CorrectionEvidence[]>();
  for (const e of evidence) {
    // a correction of a rewritten value is evidence against that rewrite, not a new reading to generalise
    if (e.rewrittenBy !== undefined || !isScalar(e.from) || key(e.from) === key(e.to)) continue;
    const k = key([e.field, e.from]);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const out: Insight[] = [];
  for (const list of groups.values()) {
    const byTo = new Map<string, CorrectionEvidence[]>();
    for (const e of list) byTo.set(key(e.to), [...(byTo.get(key(e.to)) ?? []), e]);
    for (const same of byTo.values()) {
      const first = same[0]!;
      const runs = new Set(same.map((e) => e.runId));
      const records = new Set(same.map((e) => e.record));
      const conflicting = list.length - same.length;
      const insightId = insightIdOf(scope, first.field, first.from as Scalar, first.to);
      const contradicted = against.get(insightId) ?? 0;
      const reasons: string[] = [];
      if (runs.size < MIN_RUNS) reasons.push(`seen in ${runs.size} run; independent evidence needs at least ${MIN_RUNS} runs`);
      if (records.size < MIN_RECORDS)
        reasons.push(`seen on ${records.size} record; independent evidence needs at least ${MIN_RECORDS} different records`);
      if (conflicting > 0) reasons.push(`${conflicting} other correction${conflicting === 1 ? '' : 's'} of the same reading disagree`);
      if (contradicted > 0)
        reasons.push(`a person corrected what it rewrote ${contradicted} time${contradicted === 1 ? '' : 's'}; it no longer applies`);
      out.push({
        insightId,
        field: first.field,
        from: first.from as Scalar,
        to: first.to,
        evidence: {
          corrections: same.length,
          runs: runs.size,
          records: records.size,
          people: new Set(same.map((e) => e.by)).size,
          observationIds: same.map((e) => e.observationId).sort(),
          runIds: [...runs].sort(),
        },
        conflicting,
        contradicted,
        independent: reasons.length === 0,
        reasons,
      });
    }
  }
  return out.sort(
    (a, b) =>
      Number(b.independent) - Number(a.independent) ||
      b.evidence.corrections - a.evidence.corrections ||
      a.insightId.localeCompare(b.insightId),
  );
}

export interface LearnedRewrite {
  readonly claimId: string;
  readonly insightId: string;
  readonly field: string;
  readonly from: Scalar;
  readonly to: Scalar;
}

export interface AppliedRewrite {
  readonly item: number;
  readonly field: string;
  readonly claimId: string;
  readonly insightId: string;
}

/**
 * Applies reviewed rewrites to items whose field is exactly `from`. `skip(i, field)` names fields an exact-record correction has
 * already set, which a rewrite never overrides.
 */
export function applyRewrites(
  items: readonly Record<string, unknown>[],
  rewrites: readonly LearnedRewrite[],
  skip: (item: number, field: string) => boolean = () => false,
): { readonly items: Record<string, unknown>[]; readonly applied: AppliedRewrite[] } {
  if (rewrites.length === 0) return { items: [...items], applied: [] };
  const applied: AppliedRewrite[] = [];
  const out = items.map((item, i) => {
    let next: Record<string, unknown> | undefined;
    for (const r of rewrites) {
      if (!Object.hasOwn(item, r.field) || skip(i, r.field) || key(item[r.field]) !== key(r.from)) continue;
      next ??= { ...item };
      next[r.field] = r.to;
      applied.push({ item: i, field: r.field, claimId: r.claimId, insightId: r.insightId });
    }
    return next ?? item;
  });
  return { items: out, applied };
}

// ---- the workspace side ---------------------------------------------------------------------------------------------------

export const definitionScope = (definitionId: string): string => `definition:${definitionId}`;

/** Every stored correction of a definition's runs, with what the field read then. */
export async function correctionEvidence(
  deps: Pick<RunnerDeps, 'dataConfig'>,
  workspace: WorkspaceRecord,
  definition: WorkflowDefinitionRecord,
): Promise<CorrectionEvidence[]> {
  const dir = runsDir(deps.dataConfig, workspace.workspaceId, definition.definitionId);
  const runIds = (await readdir(join(dir, 'learning')).catch(() => [] as string[])).filter((r) => RUN_ID.test(r)).sort();
  const store = new RunStore(dir);
  const out: CorrectionEvidence[] = [];
  for (const runId of runIds) {
    const files = (await readdir(correctionsDir(dir, runId)).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).sort();
    if (files.length === 0) continue;
    const first = (await store.read(runId).catch(() => []))[0]?.data as
      { inputs?: Record<string, unknown>; fanout?: { over: string } } | undefined;
    const over = first?.fanout?.over;
    const list = over !== undefined ? first?.inputs?.[over] : undefined;
    const rewrites = (await previewOfRun(dir, runId))?.itemsSource?.learnedRewrites ?? [];
    for (const f of files) {
      const c = JSON.parse(await readFile(join(correctionsDir(dir, runId), f), 'utf8')) as StoredCorrection;
      const item = c.item !== undefined && Array.isArray(list) ? (list[c.item] as Record<string, unknown> | undefined) : first?.inputs;
      if (item === undefined || typeof item !== 'object') continue;
      out.push({
        observationId: c.observationId,
        runId,
        record: digestOfJson(item),
        field: c.field,
        from: item[c.field],
        to: c.value,
        by: c.by,
        ...(() => {
          const r = rewrites.find((x) => x.item === c.item && x.field === c.field);
          return r?.insightId !== undefined ? { rewrittenBy: r.insightId } : {};
        })(),
      });
    }
  }
  return out;
}

export async function insightsOf(
  deps: Pick<RunnerDeps, 'dataConfig'>,
  workspace: WorkspaceRecord,
  definition: WorkflowDefinitionRecord,
): Promise<Insight[]> {
  return deriveInsights(definitionScope(definition.definitionId), await correctionEvidence(deps, workspace, definition));
}

/** Proposes one independent insight as a claim for review. An insight without independent evidence is refused, with why. */
export async function proposeInsight(
  deps: RunnerDeps,
  p: {
    readonly workspace: WorkspaceRecord;
    readonly actor: AuthenticatedPrincipal;
    readonly definition: WorkflowDefinitionRecord;
    readonly insightId: string;
    readonly correlationId: string;
  },
): Promise<{ changeSet: ChangeSet; insight: Insight }> {
  const { workspace, definition } = p;
  const insight = (await insightsOf(deps, workspace, definition)).find((i) => i.insightId === p.insightId);
  if (insight === undefined) throw new NotFoundError(`insight "${p.insightId}"`);
  if (!insight.independent)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `not_independent: ${insight.reasons.join('; ')}`, {
      context: { code: 'not_independent', reasons: insight.reasons.length },
    });
  const dir = runsDir(deps.dataConfig, workspace.workspaceId, definition.definitionId);
  const now = new Date().toISOString();
  const evidence: EvidenceRef[] = [];
  for (const runId of insight.evidence.runIds) {
    const manifest = await readManifest(dir, runId).catch(() => undefined);
    if (manifest === undefined || typeof manifest.digest !== 'string' || manifest.digest === 'mismatch')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a run this insight came from has no readable manifest');
    evidence.push({
      sourceDigestSha256: manifest.digest.replace(/^sha256:/, ''),
      sourceName: `run ${runId}`,
      locator: { run: { runId } },
      method: { kind: 'human', name: 'xo.run-learning', version: '1' },
      observedAt: now,
    });
  }
  const scope = definitionScope(definition.definitionId);
  const content = { tenant: workspace.workspaceId, insight: insight.insightId, predicate: REWRITES_FIELD };
  const claim: ClaimRecord = {
    kind: 'claim',
    id: idOf('clm', content),
    tenantId: workspace.workspaceId,
    type: INSIGHT_TYPE,
    subject: { literal: `field "${insight.field}" of ${definition.definitionId}` },
    predicate: REWRITES_FIELD,
    object: { value: { field: insight.field, from: insight.from, to: insight.to } },
    polarity: 'positive',
    modality: 'fact',
    scope,
    authority: {
      level: 'source',
      basis: `generalised from ${insight.evidence.corrections} corrections of ${insight.evidence.records} records in ${insight.evidence.runs} runs`,
    },
    text: `When "${insight.field}" reads one value, people corrected it to another, on ${insight.evidence.records} records in ${insight.evidence.runs} runs.`,
    origin: 'inferred',
    evidence,
    derivation: 'system',
    confidence: 1,
    recordedAt: now,
  };
  const kb = await workspaceKnowledgeBase(workspace, deps.dataConfig);
  const open = (await kb.changeSets()).filter((c) => c.status !== 'rejected');
  if (open.some((c) => c.operations.some((op) => op.op === 'add' && op.record.id === claim.id)))
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'already_proposed: this insight is already in a change set', {
      context: { code: 'already_proposed' },
    });
  const changeSet = await kb.propose({
    operations: [{ op: 'add', record: claim }],
    origin: { kind: 'run-outcome', ref: insight.evidence.runIds[0]! },
    proposedBy: { id: p.actor.id, kind: p.actor.kind },
  });
  if (changeSet === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'nothing to propose');
  // ids and counts only: not the field, not the values
  await deps.audit?.tryRecord({
    action: 'run-learning.propose-insight',
    actor: actorFromPrincipal(p.actor),
    correlationId: p.correlationId,
    target: { kind: 'knowledge-change-set', id: changeSet.changeSetId, workspaceId: workspace.workspaceId },
    type: 'knowledge.change-set.proposed',
    outcome: 'completed',
    metadata: { insightId: insight.insightId, runs: insight.evidence.runs, records: insight.evidence.records },
  });
  return { changeSet, insight };
}
