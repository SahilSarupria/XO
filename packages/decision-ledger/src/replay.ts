import type { Case } from './fold.js';

/**
 * Before new knowledge is approved: what it would have decided for every past case of its kind, against what stands for each.
 *
 *  - agrees       it gives the answer that stands
 *  - conflicts    it gives a different answer from one a person stood behind: approving it would undo a person's decision
 *  - overrides    it gives a different answer from one only a rule or a model gave (no person confirmed it): worth a look
 *  - covers       cases a person or a model had to answer that it would have decided alone: the saving, measured on history
 *
 * Knowledge that conflicts with a person's decision is not safe to approve as it is. The replay never changes anything.
 */
export interface Replay {
  readonly considered: number;
  readonly applies: number;
  readonly agrees: readonly string[];
  readonly conflicts: readonly { readonly subject: string; readonly stands: string; readonly would: string }[];
  readonly overrides: readonly { readonly subject: string; readonly stands: string; readonly would: string }[];
  readonly covers: readonly string[];
  readonly safe: boolean;
}

/** `decide` says what the new knowledge would decide for a past case, or nothing when it does not apply to it. */
export function replay(decide: (c: Case) => string | undefined, history: readonly Case[]): Replay {
  const agrees: string[] = [];
  const conflicts: { subject: string; stands: string; would: string }[] = [];
  const overrides: { subject: string; stands: string; would: string }[] = [];
  const covers: string[] = [];
  let applies = 0;
  for (const c of history) {
    const would = decide(c);
    if (would === undefined) continue;
    applies++;
    if (would === c.answer) {
      agrees.push(c.subject);
      if (c.tier === 'person' || c.tier === 'model') covers.push(c.subject);
    } else if (c.confirmed) conflicts.push({ subject: c.subject, stands: c.answer, would });
    else overrides.push({ subject: c.subject, stands: c.answer, would });
  }
  return { considered: history.length, applies, agrees, conflicts, overrides, covers, safe: conflicts.length === 0 };
}
