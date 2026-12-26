export * from './model.js';
export * from './ledger.js';
export * from './cases.js';
export * from './promises.js';
export * from './ways.js';
export * from './intake.js';

import { createHash } from 'node:crypto';
import type { MatchProposal } from './ledger.js';
import type { LedgerEvent } from './model.js';

/** The `match.made` events for the matcher's proposals. The match id is derived from what it matches, so re-running adds nothing new. */
export function matchEvents(proposals: readonly MatchProposal[], at: string): LedgerEvent[] {
  return proposals.map((p) => ({
    type: 'match.made',
    at,
    matchId: `m_${createHash('sha256')
      .update(JSON.stringify([p.receivedId, p.allocations]))
      .digest('hex')
      .slice(0, 20)}`,
    receivedId: p.receivedId,
    allocations: p.allocations,
    by: { kind: 'rule', rule: p.rule },
    explanation: p.explanation,
  }));
}
