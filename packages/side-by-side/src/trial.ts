/**
 * ADR 0124 — the times a piece of work was done next to the way it is done today, and where that leaves it. A person says who was right in
 * each difference; XO only counts. A changed workflow starts the count again, and the same two results held out twice count once.
 */
import type { Difference } from './compare.js';

/** `either`: it makes no difference to the work. */
export type Right = 'ours' | 'theirs' | 'either';
export interface Judged extends Difference {
  readonly id: string;
  readonly right?: Right;
}
export interface Time {
  readonly timeId: string;
  readonly at: string;
  /** The workflow's design at that moment, by its digest. */
  readonly design: string;
  /** The two results, by their digests. */
  readonly ours: string;
  readonly theirs: string;
  readonly differences: readonly Judged[];
}
/** `waiting`: somebody has to say who was right. `again`: the same two results as an earlier time. `before`: another design of the workflow. */
export type State = 'right' | 'wrong' | 'waiting' | 'again' | 'before';
export interface Standing {
  readonly states: Readonly<Record<string, State>>;
  /** Times in a row, up to the latest, in which XO was not wrong. */
  readonly inARow: number;
  readonly need: number;
  readonly toSay: number;
  readonly ready: boolean;
}
export function standing(times: readonly Time[], design: string, need: number): Standing {
  const states: Record<string, State> = {};
  const seen = new Set<string>();
  let inARow = 0;
  let toSay = 0;
  for (const t of [...times].sort((a, b) => a.at.localeCompare(b.at))) {
    const [both, open] = [`${t.ours}:${t.theirs}`, t.differences.filter((d) => d.right === undefined).length];
    const s: State =
      t.design !== design
        ? 'before'
        : seen.has(both)
          ? 'again'
          : t.differences.some((d) => d.right === 'theirs')
            ? 'wrong'
            : open > 0
              ? 'waiting'
              : 'right';
    if (t.design === design) seen.add(both);
    states[t.timeId] = s;
    if (s === 'right') inARow++;
    else if (s === 'wrong') inARow = 0;
    if (s === 'waiting' || s === 'wrong') toSay += open;
  }
  return { states, inARow, need, toSay, ready: inARow >= need && toSay === 0 };
}
/** What is said of many at once: the same kind of difference in the same column. */
export const kindOf = (d: Difference): string => `${d.kind}|${d.column ?? ''}`;
