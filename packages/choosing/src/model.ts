/**
 * ADR 0156 — a choice between options. What is known of each option stands beside where it was said; what nobody said stays open. What counts, and how
 * much, is for the person who chooses.
 */
import type { Spot } from '@xo/papers';

export type { Spot };
export type Kind = 'money' | 'number' | 'date' | 'yes' | 'words';
/** How much something counts: not at all, a little, it counts, a lot. */
export type Level = 0 | 1 | 2 | 3;
/** What somebody makes of words that cannot be measured: poor, fine, good. */
export type Like = 0 | 1 | 2;

export interface Value {
  /** The amount, the day (YYYY-MM-DD), yes or no; nothing for words that only a person can weigh. */
  readonly v?: number | string | boolean;
  readonly like?: Like;
  /** As it was said or written. */
  readonly said: string;
  readonly at?: Spot;
  /** Read, put there by a person, or heard after somebody asked. */
  readonly by?: 'person' | 'heard';
}
/** `share`: so many percent of a sum of money, like what a card payment or an agent costs. */
export type Per = 'once' | 'head' | 'hour' | 'day' | 'week' | 'month' | 'year' | 'unit' | 'share';
/** One piece of what an option costs. */
export interface Part {
  readonly id: string;
  readonly label: string;
  readonly amount: number;
  readonly per: Per;
  /** What is paid for one by one, where it was said: a parcel, a word, a page. */
  readonly thing?: string;
  /** Paid by both: for each person, and each month. */
  readonly also?: Exclude<Per, 'once'>;
  /** Tax: in it, on top of it, or not said. */
  readonly tax: 'in' | 'out' | 'open';
  /** On top of it: this much, in percent. */
  readonly rate?: number;
  /** Where it is not the currency of the others. */
  readonly currency?: string;
  readonly said?: string;
  readonly at?: Spot;
  readonly by?: 'person' | 'heard';
  /** Not counted: something extra nobody needs, or taken out by a person. */
  readonly off?: true;
}
export interface Option {
  readonly id: string;
  readonly name: string;
  /** By aspect. What is not there was not said. */
  readonly values: Readonly<Record<string, Value>>;
  readonly parts?: readonly Part[];
  /** The paper it was read from. */
  readonly from?: { readonly sourceId: string; readonly name: string };
  /** Left aside by a person. */
  readonly aside?: true;
}
export interface Must {
  readonly op: 'least' | 'most' | 'is';
  readonly value: number | string | boolean;
  /** The word that stands for it there: "quiet". */
  readonly as?: string;
}
export interface Aspect {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  readonly unit?: string;
  /** Which way is better; `open` where nobody can tell from the words. */
  readonly better: 'less' | 'more' | 'open';
  readonly counts: Level;
  readonly must?: Must;
}
/** What the money is worked out for. */
export interface Need {
  readonly head?: number;
  readonly hour?: number;
  readonly day?: number;
  readonly month?: number;
  readonly unit?: number;
  /** The money a share is taken of. */
  readonly sum?: number;
  /** The pieces and the money are those of a month or of a year. */
  readonly each?: 'month' | 'year';
  /** Tax is counted in, or left out for those who get it back. */
  readonly tax: 'with' | 'without';
  /** How much tax is, in percent, where a person says it. */
  readonly rate?: number;
  /** What one of another currency is worth in the currency of this choice, as a person says. */
  readonly fx?: Readonly<Record<string, number>>;
  /** Taken for granted until somebody says it: twelve months, where things are paid by the month. */
  readonly guess?: readonly NeedKey[];
}
export type NeedKey = 'head' | 'hour' | 'day' | 'month' | 'unit' | 'sum';
/** "I would take this one rather than that one." */
export interface Answer {
  readonly win: string;
  readonly lose: string;
}
export interface Choice {
  readonly name: string;
  readonly currency?: string;
  readonly options: readonly Option[];
  readonly aspects: readonly Aspect[];
  readonly need: Need;
  readonly answers: readonly Answer[];
  /** The options are people. They are shown side by side and never put in an order. */
  readonly people?: true;
  /** No weighing of what is here gives all that was answered: something else counts. */
  readonly other?: true;
}
/** The aspect that is worked out from the parts. */
export const COST = 'cost';
export const LIMITS = { options: 40, aspects: 40, parts: 40, name: 80, said: 200, answers: 40 } as const;
export const WEIGHT: Readonly<Record<Level, number>> = { 0: 0, 1: 1, 2: 2, 3: 4 };
export const aspectOf = (c: Choice, id: string): Aspect | undefined => c.aspects.find((a) => a.id === id);
export const optionOf = (c: Choice, id: string): Option | undefined => c.options.find((o) => o.id === id);
