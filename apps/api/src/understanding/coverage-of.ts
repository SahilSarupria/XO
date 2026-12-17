/**
 * Understanding workstream, Phase 2 (ADR 0079) — never false-green. An extension's coverage: what it received, placed,
 * recorded, and every gap with why and what to do next. A workflow with any gap is `incomplete`, and every surface (API, Studio,
 * dashboard) says so before it shows a number.
 */
import { summarizeCoverage, type CoverageGap, type CoverageSummary } from '@xo/understanding';
import type { ExtensionRecord } from '../extensions/extensions.js';
import type { ReconciliationRecord } from './reconciliation.js';

/**
 * `recon`: the latest result of each relationship the workflow reconciles (G16), or of its only one. `current`: the sources still
 * live; a map from id to file name also names each gap's document.
 */
export function coverageOf(
  ext: ExtensionRecord,
  recon?: ReconciliationRecord | readonly ReconciliationRecord[],
  current?: ReadonlySet<string> | ReadonlyMap<string, string>,
): CoverageSummary {
  const results: readonly ReconciliationRecord[] = recon === undefined ? [] : 'extensionId' in recon ? [recon] : recon;
  const live = (id: string) => current === undefined || current.has(id);
  const gaps: Omit<CoverageGap, 'next'>[] = [];
  const asked = new Set<string>();
  for (const u of ext.unreadable ?? []) gaps.push({ sourceId: u.sourceId, kind: 'unreadable', why: u.why });
  for (const q of ext.questions ?? []) {
    asked.add(q.sourceId);
    gaps.push({ sourceId: q.sourceId, kind: q.proposals.length > 0 ? 'awaiting_confirmation' : 'unplaced', why: q.why });
  }
  for (const id of ext.unrouted)
    if (!asked.has(id)) gaps.push({ sourceId: id, kind: 'unplaced', why: 'No rule placed it, and it is not a reply to a follow-up.' });
  for (const n of ext.notRecorded ?? []) gaps.push({ sourceId: n.sourceId, kind: 'not_recorded', why: n.why });
  // a document with nothing to check against in two relationships is one gap, naming both references
  const awaiting = new Map<string, { records: number; references: string[] }>();
  for (const rec of results)
    for (const r of rec.requests) {
      const a = awaiting.get(r.sourceId) ?? { records: r.records, references: [] };
      if (!a.references.includes(rec.referenceName)) a.references.push(rec.referenceName);
      awaiting.set(r.sourceId, a);
    }
  for (const [sourceId, a] of awaiting)
    gaps.push({
      sourceId,
      kind: 'awaiting_reference',
      why: `None of its ${a.records} records appear in ${a.references.join(' or ')}: not reconciled, no reference.`,
    });
  const received = [...new Set([...ext.processed, ...(ext.unreadable ?? []).map((u) => u.sourceId)])].filter(live);
  const summary = summarizeCoverage({
    received,
    setAside: (ext.dismissed ?? []).map((d) => d.sourceId),
    gaps: gaps
      .filter((g) => live(g.sourceId))
      .map((g) => {
        const filename = current instanceof Map ? current.get(g.sourceId) : undefined;
        return filename !== undefined ? { ...g, filename } : g;
      }),
  });
  // a relationship not yet confirmed holds back every reported document: the result is incomplete even if all were read
  const unconfirmed = results.find((r) => r.relationship.status === 'awaiting_confirmation');
  if (unconfirmed !== undefined && summary.status === 'complete')
    return {
      ...summary,
      status: 'incomplete',
      headline: `All ${summary.received} documents read; ${unconfirmed.relationshipName !== undefined ? `${unconfirmed.relationshipName}: ` : ''}${unconfirmed.coverageLabel}`,
    };
  return summary;
}
