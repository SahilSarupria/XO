/**
 * What one or more companies owe, line by line, with everything on record about each line and whose word it is. The strongest thing
 * a line can carry is the other company's own word; the weakest is ours. A line is shown whole: what speaks against it is in it too.
 */

/** Whose word an entry is. */
export type Voice =
  /** The company that owes it said so. */
  | 'them'
  /** It is in a document XO read. */
  | 'document'
  /** A person here recorded it. */
  | 'here'
  /** XO did it (a reminder that went out). */
  | 'xo';
export type EntryKind =
  'recorded' | 'agreed' | 'different' | 'said_paid' | 'disputed' | 'no_record' | 'promised' | 'wrote' | 'reminded' | 'received' | 'marked';

export interface ProofEntry {
  /** When XO recorded it. */
  readonly at: string;
  readonly voice: Voice;
  readonly kind: EntryKind;
  /** The whole entry as a person reads it. */
  readonly words: string;
  /** SHA-256 of the document it is from: whoever has the document can check that it is the same one. */
  readonly document?: string;
}

export type Standing =
  /** They confirmed the line, at this amount. */
  | 'they_agree'
  /** They gave a day they will pay it. */
  | 'they_promised'
  /** Nobody there has spoken; there is a document. */
  | 'on_paper'
  /** Only recorded here. */
  | 'our_word'
  /** They have it at another amount, have no record of it, or say it is paid. */
  | 'they_differ'
  | 'in_dispute';

export interface ProofLine {
  readonly party: string;
  readonly reference: string;
  /** What it was for, and what is still open on it. */
  readonly amount: number;
  readonly outstanding: number;
  readonly due?: string;
  readonly daysLate?: number;
  readonly standing: Standing;
  /** Oldest first. */
  readonly entries: readonly ProofEntry[];
}

export interface Proof {
  readonly format: 'xo.proof.v1';
  readonly proofId: string;
  /** Who it is owed to. */
  readonly from: string;
  /** A web address XO checked that they control, when there is one. */
  readonly fromDomain?: string;
  /** Who the file was made for, so a copy that turns up elsewhere says so. */
  readonly madeFor: string;
  readonly currency: string;
  readonly asOf: string;
  readonly madeAt: string;
  readonly lines: readonly ProofLine[];
  readonly total: number;
  /** Of `total`, what the other companies themselves confirmed or promised. */
  readonly inTheirWords: number;
  /** Other lines still open with the same companies that whoever made the file left out. */
  readonly leftOut: number;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Where a line stands, from its entries: the latest thing they said counts, and a dispute outranks everything before it. */
export function standingOf(entries: readonly ProofEntry[]): Standing {
  const paper: Standing = entries.some((e) => e.document !== undefined && e.kind === 'recorded') ? 'on_paper' : 'our_word';
  let standing: Standing = paper;
  for (const e of [...entries].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.kind === 'agreed') standing = 'they_agree';
    else if (e.kind === 'promised' && e.voice === 'them') standing = standing === 'they_agree' ? 'they_agree' : 'they_promised';
    else if (e.kind === 'disputed') standing = 'in_dispute';
    else if (e.kind === 'different' || e.kind === 'no_record' || e.kind === 'said_paid') standing = 'they_differ';
    // a person here closed the dispute: what is left is the paper, or our word
    else if (e.kind === 'marked' && standing === 'in_dispute') standing = paper;
  }
  return standing;
}

export const STANDING_WORDS: Readonly<Record<Standing, string>> = {
  they_agree: 'They agree they owe it',
  they_promised: 'They said they will pay it',
  on_paper: 'On a document; they have not confirmed it',
  our_word: 'Only our word for it',
  they_differ: 'Their records differ',
  in_dispute: 'In dispute',
};
export const VOICE_WORDS: Readonly<Record<Voice, string>> = {
  them: 'They said',
  document: 'On a document',
  here: 'Recorded here',
  xo: 'Sent',
};

export function makeProof(
  i: Omit<Proof, 'format' | 'lines' | 'total' | 'inTheirWords'> & { readonly lines: readonly Omit<ProofLine, 'standing'>[] },
): Proof {
  const lines = i.lines.map((l): ProofLine => {
    const entries = [...l.entries].sort((a, b) => a.at.localeCompare(b.at));
    return { ...l, entries, standing: standingOf(entries) };
  });
  const sum = (xs: readonly ProofLine[]) => r2(xs.reduce((n, l) => n + l.outstanding, 0));
  return {
    ...i,
    format: 'xo.proof.v1',
    lines,
    total: sum(lines),
    inTheirWords: sum(lines.filter((l) => l.standing === 'they_agree' || l.standing === 'they_promised')),
  };
}

/** What has happened to a line since the file was made. */
export type Since = 'stands' | 'paid' | 'part_paid' | 'disputed' | 'changed' | 'gone';
export function since(
  then: Pick<ProofLine, 'outstanding' | 'standing'>,
  now: { readonly outstanding: number; readonly closed: boolean; readonly standing: Standing } | undefined,
): Since {
  if (now === undefined) return 'gone';
  if (now.standing === 'in_dispute' && then.standing !== 'in_dispute') return 'disputed';
  if (now.outstanding <= 0 && !now.closed) return 'paid';
  if (now.closed) return 'gone';
  if (now.outstanding < then.outstanding) return 'part_paid';
  return now.outstanding > then.outstanding || now.standing !== then.standing ? 'changed' : 'stands';
}
export const SINCE_WORDS: Readonly<Record<Since, string>> = {
  stands: 'Still open, as in the file',
  paid: 'Paid since',
  part_paid: 'Partly paid since',
  disputed: 'Disputed since',
  changed: 'Still open, and something was added since',
  gone: 'No longer claimed',
};

export function isProof(v: unknown): v is Proof {
  const p = v as Partial<Proof> | null;
  return typeof p === 'object' && p !== null && p.format === 'xo.proof.v1' && Array.isArray(p.lines) && typeof p.from === 'string';
}
