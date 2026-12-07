/**
 * Phase 2 — what a run actually understood, so an empty result is never shown as a result. A workflow is `complete` only when every
 * document it received (and a person did not set aside) was placed, read and recorded, and every reported dataset it compares had
 * its reference. Anything else is `incomplete`, with each gap named and the next action for it. `empty` means nothing arrived.
 */

export type GapKind = 'unreadable' | 'unplaced' | 'not_recorded' | 'awaiting_reference' | 'awaiting_confirmation';

export interface CoverageGap {
  readonly sourceId: string;
  /** The document's file name, when the host knows it: how a person finds it. */
  readonly filename?: string;
  readonly kind: GapKind;
  /** Why, in plain words. */
  readonly why: string;
  /** What a person can do next, in plain words. */
  readonly next: string;
}

export interface CoverageSummary {
  readonly status: 'complete' | 'incomplete' | 'empty';
  readonly received: number;
  readonly placed: number;
  readonly recorded: number;
  readonly setAside: number;
  readonly gaps: readonly CoverageGap[];
  /** Counts per gap kind. */
  readonly byKind: Readonly<Record<GapKind, number>>;
  /** One sentence: "1 of 17 documents understood; 16 need a person." */
  readonly headline: string;
}

export const GAP_KINDS: readonly GapKind[] = ['unreadable', 'unplaced', 'awaiting_confirmation', 'not_recorded', 'awaiting_reference'];

const NEXT: Readonly<Record<GapKind, string>> = {
  unreadable: 'Supply it in a format XO can open, or set it aside.',
  unplaced: 'Say what this document is, or set it aside.',
  awaiting_confirmation: 'Confirm or change what XO proposes for it.',
  not_recorded: 'Accept the reading as it is, correct the document, or set it aside.',
  awaiting_reference: 'Supply the reference data it should be checked against.',
};

/** The default next action for a kind of gap. */
export const nextActionFor = (k: GapKind): string => NEXT[k];

export function summarizeCoverage(i: {
  readonly received: readonly string[];
  readonly setAside: readonly string[];
  readonly gaps: readonly Omit<CoverageGap, 'next'>[] | readonly CoverageGap[];
}): CoverageSummary {
  const setAside = new Set(i.setAside);
  const live = i.received.filter((id) => !setAside.has(id));
  const gaps: CoverageGap[] = i.gaps
    .filter((g) => !setAside.has(g.sourceId))
    .map((g) => ({ ...g, next: 'next' in g && typeof g.next === 'string' ? g.next : NEXT[g.kind] }));
  const byKind = Object.fromEntries(GAP_KINDS.map((k) => [k, gaps.filter((g) => g.kind === k).length])) as Record<GapKind, number>;
  const notPlaced = new Set(
    gaps.filter((g) => g.kind === 'unreadable' || g.kind === 'unplaced' || g.kind === 'awaiting_confirmation').map((g) => g.sourceId),
  );
  const notRecorded = new Set([...notPlaced, ...gaps.filter((g) => g.kind === 'not_recorded').map((g) => g.sourceId)]);
  const withGap = new Set(gaps.map((g) => g.sourceId));
  const placed = live.filter((id) => !notPlaced.has(id)).length;
  const recorded = live.filter((id) => !notRecorded.has(id)).length;
  const understood = live.filter((id) => !withGap.has(id)).length;
  const status = live.length === 0 ? 'empty' : withGap.size === 0 ? 'complete' : 'incomplete';
  // a document with nothing to check it against is read and placed: it waits for the reference, not for a person
  const forPerson = new Set(gaps.filter((g) => g.kind !== 'awaiting_reference').map((g) => g.sourceId));
  const need = live.filter((id) => forPerson.has(id)).length;
  const waiting = live.filter((id) => withGap.has(id) && !forPerson.has(id)).length;
  const s = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const headline =
    status === 'empty'
      ? 'No documents have arrived yet, so there is nothing to show.'
      : status === 'complete'
        ? `All ${live.length} document${live.length === 1 ? '' : 's'} understood and recorded.`
        : waiting === 0
          ? `${understood} of ${live.length} document${live.length === 1 ? '' : 's'} fully understood; ${need} need${need === 1 ? 's' : ''} a person. Results are incomplete.`
          : `${live.length - need} of ${live.length} document${live.length === 1 ? '' : 's'} read${need > 0 ? `; ${need} ${s(need, 'needs', 'need')} a person` : ''}; ${waiting} ${s(waiting, 'has', 'have')} nothing to check against yet. Results are incomplete.`;
  return { status, received: live.length, placed, recorded, setAside: i.received.length - live.length, gaps, byKind, headline };
}
