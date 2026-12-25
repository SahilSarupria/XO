import type { Answer, JudgedCase } from './types.js';
import { truthOf } from './types.js';

/** One answer the business stands behind, by the question it answers. No value of the question is kept here, only its digest. */
export interface Remembered {
  readonly answer: Answer;
  readonly at: string;
  readonly by: string;
  /** `approved` with a whole run, or looked at on its own (`checked`, `corrected`). */
  readonly how: 'approved' | 'checked' | 'corrected';
}
export type Memory = Readonly<Record<string, Remembered>>;

const weight = { approved: 0, checked: 1, corrected: 1 } as const;

/**
 * Adds what people settled. An answer somebody looked at on its own is not replaced by a later approval of a whole run (they may not
 * have noticed it there); between two of the same weight the later one stands, because the business may have changed its mind.
 */
export function remember(memory: Memory, cases: readonly JudgedCase[]): Memory {
  const out: Record<string, Remembered> = { ...memory };
  const settled = cases
    .filter((c) => c.state !== 'open' && c.settledAt !== undefined && truthOf(c) !== undefined)
    .sort((a, b) => a.settledAt!.localeCompare(b.settledAt!));
  for (const c of settled) {
    const how = c.state as Remembered['how'];
    const had = out[c.question];
    if (had !== undefined && (weight[had.how] > weight[how] || (weight[had.how] === weight[how] && had.at > c.settledAt!))) continue;
    out[c.question] = { answer: truthOf(c)!, at: c.settledAt!, by: c.settledBy ?? 'unknown', how };
  }
  return out;
}
