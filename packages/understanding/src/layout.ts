/**
 * Phase 5 — a layout: the shape of a document's header, so a layout a person confirmed once is recognised next month. Tolerant:
 * order, case, spacing and punctuation do not matter, and a column added or dropped still matches above the threshold. A layout
 * is applied only when every header its confirmed mapping reads is still there; anything else is drift, and drift is a question.
 */
import { createHash } from 'node:crypto';
import type { DocumentProfile, TableProfile } from './profile.js';
import { headerKey } from './text.js';

export interface LayoutFingerprint {
  /** `lay_` and the digest of the sorted header keys. */
  readonly id: string;
  readonly keys: readonly string[];
}

/** The confirmed knowledge a layout carries: which role, and which header holds each column (by table) and each field. */
export interface ConfirmedLayout {
  readonly fingerprint: LayoutFingerprint;
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly columnMaps: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly fieldLabels?: Readonly<Record<string, string>>;
}

export const DEFAULT_LAYOUT_THRESHOLD = 0.8;

export function fingerprintOf(t: TableProfile): LayoutFingerprint {
  const keys = [...new Set(t.columns.map((c) => c.key).filter((k) => k !== ''))].sort();
  return { id: `lay_${createHash('sha256').update(keys.join('\n')).digest('hex').slice(0, 24)}`, keys };
}

/** Jaccard similarity of two header sets (0..1). */
export function layoutSimilarity(a: readonly string[], b: readonly string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((k) => B.has(k)).length;
  const union = new Set([...A, ...B]).size;
  return union === 0 ? 0 : Math.round((inter / union) * 1000) / 1000;
}

export type LayoutMatch =
  | {
      readonly decision: 'apply';
      readonly similarity: number;
      readonly table: number;
      readonly added: readonly string[];
      readonly dropped: readonly string[];
    }
  | {
      readonly decision: 'drift';
      readonly similarity: number;
      readonly table: number;
      readonly why: string;
      readonly missing: readonly string[];
    }
  | { readonly decision: 'none' };

/** Whether a confirmed layout fits a document: apply it, ask because it drifted, or it is not this layout at all. */
export function matchLayout(layout: ConfirmedLayout, doc: DocumentProfile, threshold = DEFAULT_LAYOUT_THRESHOLD): LayoutMatch {
  let best: { t: TableProfile; sim: number } | undefined;
  for (const t of doc.tables) {
    const sim = layoutSimilarity(layout.fingerprint.keys, fingerprintOf(t).keys);
    if (best === undefined || sim > best.sim) best = { t, sim };
  }
  // well under the threshold, it is another layout, not a drifted one
  if (best === undefined || best.sim < threshold / 2) return { decision: 'none' };
  const keys = new Set(best.t.columns.map((c) => c.key));
  const read = Object.values(layout.columnMaps).flatMap((m) => Object.values(m));
  const missing = [...new Set(read.filter((h) => !keys.has(headerKey(h))))];
  const have = fingerprintOf(best.t).keys;
  if (best.sim < threshold)
    return {
      decision: 'drift',
      similarity: best.sim,
      table: best.t.table,
      why: `the header is ${Math.round(best.sim * 100)}% like the confirmed layout (at least ${Math.round(threshold * 100)}% is needed)`,
      missing,
    };
  if (missing.length > 0)
    return {
      decision: 'drift',
      similarity: best.sim,
      table: best.t.table,
      why: `columns the confirmed mapping reads are gone: ${missing.join(', ')}`,
      missing,
    };
  return {
    decision: 'apply',
    similarity: best.sim,
    table: best.t.table,
    added: have.filter((k) => !layout.fingerprint.keys.includes(k)),
    dropped: layout.fingerprint.keys.filter((k) => !have.includes(k)),
  };
}
