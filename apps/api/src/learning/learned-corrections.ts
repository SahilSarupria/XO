import { join } from 'node:path';
import { executableKnowledge, type ClaimRecord } from '@xo/knowledge-base';
import { digestOfJson } from '../approvals/batch-approval.js';
import { WorkspaceEvidenceSources } from '../knowledge/evidence-sources.js';
import { workspaceKnowledgeBase } from '../routes/knowledge-routes.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

/**
 * G-4 — what XO learned from a person's correction, executed. A correction ("this field of this item should have been X") becomes
 * a claim in the workspace knowledge base only when a person proposes it, and counts only once a reviewer approves the change set
 * (the knowledge head moves): a proposed, rejected or retired claim is never applied. An approved correction applies to the exact
 * record it was made on (the same fields, the same wrong value) when that record is read again as an item, and the change is in
 * the preview a person approves, naming the claim, before anything runs. It never touches another record.
 *
 * A correction feeds execution only through the knowledge base's one executable-use gate (UAC-12): approved, interpreted by an
 * installed pack (XO's own `xo-run` pack, below, which an owner installs and a certificate then pins), with authority and evidence
 * that still resolves (the run it came from still stands).
 */

export const CORRECTION_TYPE = 'xo-run:correction';
export const CORRECTED_FIELD = 'xo-run:corrected-field';
export { XO_RUN_PACK } from './xo-packs.js';

/** The scope that ties a correction to the record it was made on. */
export const itemScope = (item: Readonly<Record<string, unknown>>): string => `item:${digestOfJson(item)}`;

export interface LearnedCorrection {
  readonly claimId: string;
  readonly field: string;
  readonly value: unknown;
  readonly match: string;
}

/** The corrections that may feed execution: approved, interpreted by the xo-run pack, with authority and resolving evidence. */
export async function approvedCorrections(
  workspace: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
): Promise<readonly LearnedCorrection[]> {
  const kb = await workspaceKnowledgeBase(workspace, dataConfig);
  const head = await kb.head();
  const candidates: ClaimRecord[] = [];
  for (const { record } of await kb.records(head.stateId, { kind: 'claim' })) {
    const c = record as ClaimRecord;
    if (c.predicate !== CORRECTED_FIELD || c.scope?.startsWith('item:') !== true || c.polarity !== 'positive') continue;
    candidates.push(c);
  }
  if (candidates.length === 0) return [];
  const gate = await executableKnowledge(
    kb,
    head.stateId,
    new WorkspaceEvidenceSources(
      workspaceSourcesStore(workspace, dataConfig),
      join(dataConfig.dataRootDir, workspace.workspaceId, 'generated-runs'),
    ),
    { recordIds: candidates.map((c) => c.id) },
  );
  const ok = new Set(gate.executable);
  const out: LearnedCorrection[] = [];
  for (const c of candidates) {
    if (!ok.has(c.id) || !('value' in c.object)) continue;
    const v = c.object.value as { field?: unknown; value?: unknown } | null;
    if (v === null || typeof v !== 'object' || typeof v.field !== 'string') continue;
    out.push({ claimId: c.id, field: v.field, value: v.value, match: c.scope! });
  }
  return out;
}

export interface AppliedCorrection {
  readonly item: number;
  readonly field: string;
  readonly claimId: string;
}

/** The items with every approved correction applied that matches a record exactly; the list of what was applied. */
export function applyCorrections(
  items: readonly Record<string, unknown>[],
  corrections: readonly LearnedCorrection[],
): { readonly items: Record<string, unknown>[]; readonly applied: AppliedCorrection[] } {
  if (corrections.length === 0) return { items: [...items], applied: [] };
  const byMatch = new Map<string, LearnedCorrection[]>();
  for (const c of corrections) byMatch.set(c.match, [...(byMatch.get(c.match) ?? []), c]);
  const applied: AppliedCorrection[] = [];
  const out = items.map((item, i) => {
    const found = byMatch.get(itemScope(item));
    if (found === undefined) return item;
    const next = { ...item };
    for (const c of found)
      if (Object.hasOwn(item, c.field) && ['string', 'number', 'boolean'].includes(typeof c.value)) {
        next[c.field] = c.value;
        applied.push({ item: i, field: c.field, claimId: c.claimId });
      }
    return next;
  });
  return { items: out, applied };
}
