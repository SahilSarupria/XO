/**
 * What this business said it would do (ADR 0119). Somebody here tells another company "you have it by Friday", and nobody writes it
 * down. Kept here: what was said, to whom, by which day, who keeps it, and whether it was done. A day that is moved keeps the first one:
 * the other company was told the first.
 */
export interface OwnWord {
  /** In the words the other company was given. */
  readonly what: string;
  /** The day said now, and the one said first when it was moved. */
  readonly by: string;
  readonly first?: string;
  readonly doneAt?: string;
  /** Said not to be needed any more, with why. */
  readonly dropped?: { readonly at: string; readonly why: string };
}
export type WordState = 'ahead' | 'soon' | 'late' | 'kept' | 'kept_late' | 'dropped';
/** Said within this many days, it is time to do it. */
export const SOON = 3;
const DAY = 86_400_000;
export const daysTo = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

export function stateOf(w: OwnWord, today: string): { readonly state: WordState; readonly days: number } {
  const days = daysTo(today, w.by);
  if (w.dropped !== undefined) return { state: 'dropped', days };
  // kept means kept by the day it was first said for
  if (w.doneAt !== undefined) return { state: w.doneAt.slice(0, 10) <= (w.first ?? w.by) ? 'kept' : 'kept_late', days };
  return { state: days < 0 ? 'late' : days <= SOON ? 'soon' : 'ahead', days };
}
export interface WordRecord {
  /** Kept or late: what has come to its day. */
  readonly times: number;
  readonly kept: number;
}
/** How this business keeps its word: what was done by the day first said, out of everything that has come to that day. */
export function recordOf(all: readonly OwnWord[], today: string): WordRecord {
  const due = all.filter((w) => w.dropped === undefined && (w.doneAt !== undefined || (w.first ?? w.by) < today));
  return { times: due.length, kept: due.filter((w) => stateOf(w, today).state === 'kept').length };
}
