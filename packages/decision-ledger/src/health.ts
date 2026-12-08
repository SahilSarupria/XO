import { settle } from './fold.js';
import type { LedgerRecord } from './types.js';

/** How a piece of approved knowledge has done since: decisions it made, how many a person confirmed, and how many they corrected. */
export interface KnowledgeHealth {
  readonly knowledge: string;
  readonly uses: number;
  readonly confirmed: number;
  readonly corrected: number;
  readonly lastUsed: string;
  /** The decisions a person corrected, newest last. */
  readonly corrections: readonly string[];
}

/**
 * Per knowledge id. Knowledge a person has corrected even once is listed by `toReview`: it decided something wrong, so it is
 * proposed for retirement (a person decides; nothing is retired silently).
 */
export function knowledgeHealth(records: readonly LedgerRecord[]): KnowledgeHealth[] {
  const by = new Map<string, { uses: number; confirmed: number; corrected: number; lastUsed: string; corrections: string[] }>();
  for (const s of settle(records)) {
    const d = s.decision;
    if (d.tier !== 'knowledge') continue;
    for (const k of d.knowledge ?? []) {
      const h = by.get(k) ?? { uses: 0, confirmed: 0, corrected: 0, lastUsed: d.at, corrections: [] };
      h.uses++;
      if (d.at > h.lastUsed) h.lastUsed = d.at;
      if (s.outcome?.outcome === 'confirmed') h.confirmed++;
      if (s.outcome?.outcome === 'corrected') {
        h.corrected++;
        h.corrections.push(d.id);
      }
      by.set(k, h);
    }
  }
  return [...by.entries()]
    .map(([knowledge, h]) => ({ knowledge, ...h }))
    .sort((a, b) => b.uses - a.uses || a.knowledge.localeCompare(b.knowledge));
}

export function toReview(health: readonly KnowledgeHealth[]): KnowledgeHealth[] {
  return health.filter((h) => h.corrected > 0);
}
