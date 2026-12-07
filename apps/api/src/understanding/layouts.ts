/**
 * Understanding workstream, Phase 5 (ADR 0079) — remembered layouts, kept as knowledge.
 *
 * When a person confirms what a document is and how its columns map, the layout (a tolerant fingerprint of its header) and the
 * mapping become a claim in the workspace knowledge base (predicate `xo-understanding:layout`), with the document as evidence. The
 * person's confirmation is the review: the change set is proposed and approved in the same act, by them, and audited by the caller.
 * A layout is used only through the knowledge base's executable-use gate (approved, interpreted by the installed `xo.understanding`
 * pack, evidence that still resolves). Forgetting a layout retires the claim in a new change set, so the history stays.
 *
 * Scope: the workspace is the organization (a layout never crosses workspaces); `scope` narrows it to a source when one is known.
 */
import { idOf, type ChangeOperation, type ClaimRecord, type EvidenceRef } from '@xo/knowledge-base';
import type { ConfirmedLayout } from '@xo/understanding';
import { executableClaims } from '../learning/learned-corrections.js';
import { XO_UNDERSTANDING_PACK } from '../learning/xo-packs.js';
import { workspaceKnowledgeBase } from '../routes/knowledge-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const LAYOUT_PREDICATE = 'xo-understanding:layout';

export interface StoredLayout {
  readonly claimId: string;
  readonly layout: ConfirmedLayout;
  readonly scope: string;
  readonly threshold?: number;
  readonly text: string;
  readonly recordedAt: string;
  readonly basis: string;
  /** The document a person confirmed it on: how a person recognises the layout. */
  readonly sourceName?: string;
}

type Actor = { readonly id: string; readonly kind: string };

/** The layouts that may be applied: approved, interpreted by the pack, with evidence that still resolves. */
export async function confirmedLayouts(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): Promise<StoredLayout[]> {
  const kb = await workspaceKnowledgeBase(w, dataConfig);
  if ((await kb.packs()).get(XO_UNDERSTANDING_PACK.manifest.namespace) === undefined) return [];
  const out: StoredLayout[] = [];
  for (const c of await executableClaims(w, dataConfig, (c) => c.predicate === LAYOUT_PREDICATE)) {
    const v = ('value' in c.object ? c.object.value : null) as Record<string, unknown> | null;
    if (v === null || typeof v !== 'object' || typeof v['fingerprint'] !== 'string' || !Array.isArray(v['keys'])) continue;
    out.push({
      claimId: c.id,
      layout: {
        fingerprint: { id: v['fingerprint'], keys: v['keys'] as string[] },
        schemaId: String(v['schemaId']),
        schemaVersion: Number(v['schemaVersion']),
        columnMaps: (v['columnMaps'] ?? {}) as ConfirmedLayout['columnMaps'],
        ...(v['fieldLabels'] !== undefined ? { fieldLabels: v['fieldLabels'] as Record<string, string> } : {}),
      },
      scope: c.scope ?? 'workspace',
      ...(typeof v['threshold'] === 'number' ? { threshold: v['threshold'] } : {}),
      text: c.text,
      recordedAt: c.recordedAt,
      basis: c.authority.basis,
      ...(c.evidence[0]?.sourceName !== undefined ? { sourceName: c.evidence[0].sourceName } : {}),
    });
  }
  return out.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt) || a.claimId.localeCompare(b.claimId));
}

/** Records a confirmed layout as approved knowledge; supersedes the same layout's earlier mapping in the same scope. */
export async function rememberLayout(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  actor: Actor,
  input: {
    readonly layout: ConfirmedLayout;
    readonly scope: string;
    readonly evidence: Omit<EvidenceRef, 'method'>;
    readonly schemaLabel: string;
    readonly threshold?: number;
  },
): Promise<{ readonly claimId: string; readonly changeSetId?: string }> {
  const kb = await workspaceKnowledgeBase(w, dataConfig);
  if ((await kb.packs()).get(XO_UNDERSTANDING_PACK.manifest.namespace) === undefined) await kb.installPack(XO_UNDERSTANDING_PACK, actor);
  const recordedAt = new Date().toISOString();
  const value = {
    fingerprint: input.layout.fingerprint.id,
    keys: [...input.layout.fingerprint.keys],
    schemaId: input.layout.schemaId,
    schemaVersion: input.layout.schemaVersion,
    columnMaps: input.layout.columnMaps,
    ...(input.layout.fieldLabels !== undefined ? { fieldLabels: input.layout.fieldLabels } : {}),
    ...(input.threshold !== undefined ? { threshold: input.threshold } : {}),
  };
  const record: ClaimRecord = {
    kind: 'claim',
    id: idOf('clm', { tenantId: w.workspaceId, predicate: LAYOUT_PREDICATE, scope: input.scope, value }),
    tenantId: w.workspaceId,
    type: LAYOUT_PREDICATE,
    evidence: [{ ...input.evidence, method: { kind: 'human', name: 'xo-understanding', version: '1' } }],
    derivation: 'human',
    confidence: 1,
    recordedAt,
    subject: { literal: `layout ${input.layout.fingerprint.id}` },
    predicate: LAYOUT_PREDICATE,
    object: { value },
    polarity: 'positive',
    modality: 'fact',
    scope: input.scope,
    authority: { level: 'reviewed', basis: `confirmed by ${actor.id} when placing a document` },
    text: `Documents laid out like “${input.evidence.sourceName}” (${input.layout.fingerprint.keys.length} columns) are a ${input.schemaLabel}, read with the mapping a person confirmed on it (layout ${input.layout.fingerprint.id}).`,
    origin: 'stated',
  };
  const earlier = (await confirmedLayouts(w, dataConfig)).find(
    (l) => l.layout.fingerprint.id === input.layout.fingerprint.id && l.scope === input.scope && l.claimId !== record.id,
  );
  const operations: ChangeOperation[] =
    earlier !== undefined ? [{ op: 'supersede', recordId: earlier.claimId, by: record }] : [{ op: 'add', record }];
  const cs = await kb.propose({ operations, origin: { kind: 'manual', ref: `layout:${input.layout.fingerprint.id}` }, proposedBy: actor });
  // nothing to change: this exact layout and mapping are already known
  if (cs === undefined) return { claimId: record.id };
  await kb.approve(cs.changeSetId, actor, 'confirmed by the person who placed the document');
  return { claimId: record.id, changeSetId: cs.changeSetId };
}

/** Retires a remembered layout (a rollback): later documents with it are asked about again. */
export async function forgetLayout(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  actor: Actor,
  claimId: string,
  reason: string,
): Promise<{ readonly changeSetId: string } | undefined> {
  const known = (await confirmedLayouts(w, dataConfig)).find((l) => l.claimId === claimId);
  if (known === undefined) return undefined;
  const kb = await workspaceKnowledgeBase(w, dataConfig);
  const cs = await kb.propose({
    operations: [{ op: 'retire', recordId: claimId, lifecycle: 'rejected', reason }],
    origin: { kind: 'manual', ref: `layout-forgotten:${claimId}` },
    proposedBy: actor,
  });
  if (cs === undefined) return undefined;
  await kb.approve(cs.changeSetId, actor, reason);
  return { changeSetId: cs.changeSetId };
}
