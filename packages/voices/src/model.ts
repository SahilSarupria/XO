/**
 * ADR 0180 — what people say in their own words. A pile holds what each of them wrote, untouched. A program takes it apart into things said, each with its place in
 * the words, how it was meant, and the group it belongs to. The groups are the pile's own book: whoever has kept them finds them again in the next pile.
 */
export type Tone = 'good' | 'bad' | 'wish' | 'ask' | 'plain';
/** One person's words, as they came. */
export interface Voice {
  readonly id: string;
  readonly text: string;
  readonly day?: string;
  /** The day it was brought here, where nobody said when it was written. */
  readonly came?: string;
  /** Which time it was brought: 0 with the first pile. */
  readonly gen?: number;
  /** "4 of 5", where a mark was given. */
  readonly mark?: { readonly value: number; readonly of: number };
  readonly who?: string;
  /** What stands under "What did you like?" is meant well, where its own words do not say otherwise. */
  readonly leans?: readonly { readonly from: number; readonly to: number; readonly tone: 'good' | 'wish' }[];
  readonly mail?: string;
  /** What else stood in the row: a branch, a kind of ticket. */
  readonly rest?: Readonly<Record<string, string>>;
}
export type Serious = 'hurt' | 'wronged' | 'leaving';
/** One thing somebody said: a stretch of their words. */
export interface Said {
  readonly id: string;
  readonly voice: string;
  readonly from: number;
  readonly to: number;
  readonly tone: Tone;
  /** The group it is in; none where XO found no group for it. */
  readonly group?: string;
  /** The words that put it there, by place. */
  readonly lit?: { readonly from: number; readonly to: number };
  readonly how?: 'words' | 'hand' | 'model';
  readonly serious?: Serious;
}
/** A group of the book. What puts something into it are words, so the same words go to the same place next time. */
export interface Group {
  readonly id: string;
  readonly name: string;
  /** One of the things people everywhere speak of: "wait", "price". */
  readonly usual?: string;
  /** Words of this pile's own: "bun", "forklift". By their stem. */
  readonly words: readonly string[];
  /** How many spoke of it when it was kept: what fits two groups goes where it would have gone then. */
  readonly size?: number;
  /** Which time it came up: groups that were there before keep what is theirs. */
  readonly gen?: number;
  /** Named by the workspace's model; a person can name it otherwise. */
  readonly byModel?: true;
  /** Named, joined or made by a person. */
  readonly own?: true;
  /** What a person did about it, and when. */
  readonly did?: readonly { readonly day: string; readonly note?: string }[];
}
export interface Book {
  /** Words of the pile's own by which a sentence is taken apart, as they were when it was first read: so what was read once is not read in another way later. */
  readonly often?: readonly string[];
  /** In the order in which they take what fits several of them. */
  readonly groups: readonly Group[];
  /** What a person put somewhere by hand: a thing said (by its words) and the group, or none. */
  readonly put: readonly { readonly words: string; readonly group: string | null; readonly tone?: Tone; readonly by?: 'model' }[];
}
export interface Read {
  readonly often: readonly string[];
  readonly said: readonly Said[];
  readonly groups: readonly Group[];
}
export const LIMITS = { voices: 5_000, chars: 4_000, groups: 40, name: 40 } as const;
export const EMPTY_BOOK: Book = { groups: [], put: [] };
