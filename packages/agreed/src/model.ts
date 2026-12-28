/** ADR 0164 — what came out of a meeting: what was decided, who does what by when, and what is still open. */
export type Kind = 'task' | 'decision' | 'open';
/**
 * Why a person is asked before a line counts: nobody plainly said yes to it, it may be another kind of thing, it has happened already, it stands only in the
 * summary and not where the notes list what was agreed, or the person or the day can be read in two ways.
 */
export type Ask = 'maybe' | 'kind' | 'past' | 'said' | 'who' | 'day';
export interface Found {
  readonly kind: Kind;
  readonly text: string;
  /** What it is about, where the words alone do not say: the sentence before. */
  readonly about?: string;
  /** "me" is whoever wrote the notes. */
  readonly who: readonly string[];
  readonly by?: string;
  /** "before the opening": a time that is no day. */
  readonly byWords?: string;
  /** The words it was read from. */
  readonly line: string;
  readonly no: number;
  readonly ask?: Ask;
  /** It was ticked off in the notes themselves. */
  readonly done?: true;
}
/** A line nothing was read from. Where it sounds like something somebody has to do, that is said. */
export interface Left {
  readonly line: string;
  readonly no: number;
  readonly why: 'talk' | 'maybe' | 'done' | 'look';
}
export interface Agreed {
  readonly name?: string;
  readonly day?: string;
  /** The day of the next one, where the notes name it. */
  readonly next?: string;
  readonly people: readonly string[];
  readonly items: readonly Found[];
  readonly left: readonly Left[];
  /** Whether the notes themselves list what was agreed, or a conversation was read. */
  readonly how: 'listed' | 'loose' | 'said';
}
export const LIMITS = { items: 80, text: 240, line: 400, left: 120, chars: 60_000, people: 40 } as const;
