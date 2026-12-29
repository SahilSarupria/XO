/** ADR 0176 — a paper somebody else wrote: what stands in it for whom, by when, and where. Nothing here says whether it is a good one. */
export type Side = 'us' | 'them' | 'both' | 'open';
/** Something to do, something not allowed, something allowed, a day, money, what follows if not. */
export type PointKind = 'do' | 'not' | 'may' | 'day' | 'cost' | 'else';
export type Unit = 'day' | 'workday' | 'week' | 'month' | 'year';
export interface Span {
  readonly n: number;
  readonly unit: Unit;
}
/** Where something stands: which paragraph, from which letter to which. */
export interface Place {
  readonly b: number;
  readonly from: number;
  readonly to: number;
}
export interface Block {
  /** "4.2", "(a)". */
  readonly no?: string;
  /** A line over others. */
  readonly head?: true;
  /** One of several under a line that leads to them. */
  readonly item?: true;
  readonly text: string;
}
/** What a period is counted from: the start or the end of the agreement, the day of the paper, the signing, or a day named in it. */
export type AnchorKey = 'start' | 'end' | 'paper' | 'signed';
export interface Counted {
  readonly from: AnchorKey | 'named';
  /** The day it was counted from. */
  readonly day: string;
  /** What that day is called in the paper: "the day of the letter". */
  readonly called: string;
  readonly span: Span;
  readonly before?: true;
}
export interface When {
  /** The day, or the last day it can be done. */
  readonly day?: string;
  /** A stretch of days. */
  readonly to?: string;
  /** "9 am to 11 am". */
  readonly clock?: string;
  /** The day is a limit, and not the day it happens. */
  readonly by?: true;
  /** It was worked out: how. */
  readonly counted?: Counted;
  /** "each month", "every 6 months", "30 days after each bill": no single day. */
  readonly rule?: string;
  /** How the paper says it. */
  readonly said: string;
}
export interface Money {
  readonly amount: number;
  readonly unit: string;
  /** "month", "kg". */
  readonly per?: string;
  /** What it was before. */
  readonly was?: number;
}
export interface Point {
  readonly id: string;
  readonly kind: PointKind;
  readonly who: Side;
  /** In the words of the paper, without who and when, and turned to the reader: "Send them a copy of your insurance". */
  readonly what: string;
  /** A list under it: "passport", "two photos". */
  readonly items?: readonly string[];
  /** "If you wish to renew". */
  readonly cond?: string;
  readonly when?: When;
  /** More days in the same sentence: "on 1 April and 1 July". */
  readonly more?: readonly string[];
  readonly money?: readonly Money[];
  /** "in writing". */
  readonly how?: string;
  readonly at: Place;
  /** What it belongs to: the line over it. */
  readonly under?: string;
  /** Words that leave open how much or how long. */
  readonly vague?: string;
  /** A model of the workspace pointed at it; the words stand in the paper all the same. */
  readonly byModel?: true;
}
export interface Party {
  /** "Beanstalk Roasters Ltd". */
  readonly name?: string;
  /** What the paper calls them: "Supplier", "we". */
  readonly terms: readonly string[];
}
export interface Parties {
  readonly us: Party;
  readonly them: Party;
  /** Nobody said which of the two this business is: XO's guess. */
  readonly guessed?: true;
}
export interface Said<T> {
  readonly value: T;
  readonly at: Place;
}
/** How long it lasts and how it ends, as far as the paper says. */
export interface Term {
  readonly start?: Said<string>;
  /** The start is not said; this is the day of the paper. */
  readonly startGuessed?: true;
  /** It starts with something else, and nobody knows the day yet: "the date of the last signature". */
  readonly startOpen?: Said<string>;
  readonly length?: Said<Span>;
  readonly end?: { readonly day: string; readonly at?: Place };
  readonly renews?: Said<Span | true>;
  /** Words to be given beforehand. `end`: only towards the end of a period. `any`: at any time. */
  /** Days before the end on which it can be ended: "the Tenant may end it on 31 March 2030". */
  readonly breaks?: readonly (Said<Span> & { readonly day: string; readonly who: Side })[];
  /** `after`: only once the first stretch is over. */
  readonly notice?: readonly (Said<Span> & { readonly to: 'end' | 'any'; readonly who: Side; readonly after?: true })[];
}
export type PrintKind = 'letter' | 'contract' | 'terms' | 'text';
/** A topic every agreement should have a word on, and what stands there. */
export type Topic = 'cost' | 'change' | 'ends' | 'out' | 'late';
export const TOPICS: readonly Topic[] = ['cost', 'change', 'ends', 'out', 'late'];
export interface Print {
  readonly kind: PrintKind;
  readonly name: string;
  readonly parties: Parties;
  /** The day it was written or made. */
  readonly day?: string;
  readonly blocks: readonly Block[];
  readonly points: readonly Point[];
  readonly term: Term;
  /** Points that say something on each topic; none where the paper is silent. */
  readonly topics: Readonly<Record<Topic, readonly string[]>>;
  /** Sentences nothing was read from. */
  readonly left: readonly Place[];
  /** Papers it counts on that are not in it: "Schedule 2". */
  readonly missing: readonly Said<string>[];
  /** Whom to ask, where it says so. */
  readonly contact?: string;
}
/** What a person put right. */
export interface Turned {
  /** This business is the other of the two. */
  readonly swapped?: true;
  readonly start?: string;
  readonly signed?: string;
  readonly paper?: string;
}
export const LIMITS = { chars: 400_000, blocks: 3_000, points: 400, what: 180, quote: 600, name: 80 } as const;
