/** ADR 0168 — the way something is done here: steps, what each of them is answered with, and when it comes round. */
export type StepKind = 'tick' | 'number' | 'photo' | 'choice' | 'yes_no' | 'words';
export const STEP_KINDS: readonly StepKind[] = ['tick', 'number', 'photo', 'choice', 'yes_no', 'words'];
/**
 * Why a person is asked before it is used: the words may ask for a reading or only for a look, it may be no step at all, or a number stands there that may be a
 * limit.
 */
export type StepAsk = 'kind' | 'step' | 'limit';
export interface Step {
  readonly id: string;
  readonly text: string;
  readonly kind: StepKind;
  /** "°C", "bar", "bags". */
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  /** More than the least, less than the most: the figure itself is out. */
  readonly over?: true;
  readonly under?: true;
  readonly choices?: readonly string[];
  /** Answers that are worth a look: "No" to "Is the door locked?", "expired". */
  readonly odd?: readonly string[];
  /** How it is done, or what to mind. */
  readonly note?: string;
  /** What to do where it is not as it should be: "call Petra". */
  readonly otherwise?: string;
  /** The heading it stands under. */
  readonly part?: string;
  /** Only on some days of the week, Monday 1 to Sunday 7. */
  readonly only?: readonly number[];
  /** The words it was read from, where they say more. */
  readonly line?: string;
  readonly ask?: StepAsk;
}
export type When =
  /** Days of the week; every how many weeks, counted from a Monday. */
  | {
      readonly kind: 'days';
      readonly days: readonly number[];
      readonly every?: number;
      readonly from?: string;
      readonly by?: string;
      /** More than once a day, each by its own time. */
      readonly times?: readonly string[];
    }
  /** A day of the month, its last working day, or its first or last Monday; every how many months, counted from one. */
  | {
      readonly kind: 'month';
      readonly on: number | 'last';
      /** With `on` 1 to 4 or "last": that Monday (1) to Sunday (7) of the month. */
      readonly wd?: number;
      readonly every?: number;
      readonly from?: string;
      readonly by?: string;
    }
  /** For each new one: "new colleague", "guest", "delivery". */
  | { readonly kind: 'each'; readonly of: string }
  /** Whenever somebody opens it. */
  | { readonly kind: 'any' };
export interface Found {
  readonly name?: string;
  readonly when?: When;
  /** The words the time was read from. */
  readonly whenSaid?: string;
  /** It comes round, and how often is not said plainly: "twice a week". */
  readonly often?: string;
  readonly who?: string;
  /** What to have at hand. */
  readonly needs?: string;
  readonly steps: readonly Step[];
  /** Lines nothing was made of. */
  readonly left: readonly string[];
}
export interface Answer {
  readonly at: string;
  readonly by?: string;
  /** As it is kept: "4.5", "Yes", "calm", words; nothing for a tick. */
  readonly value?: string;
  readonly files?: readonly { readonly sourceId: string; readonly name: string }[];
  /** Not done this time, and why. */
  readonly skipped?: string;
  /** It is not as it should be. */
  readonly odd?: true;
  /** What they did about it, or want somebody to know. */
  readonly note?: string;
}
export interface Run {
  readonly id: string;
  /** The day it belongs to, and which time of it where there are several. */
  readonly day: string;
  readonly slot?: number;
  /** Whom or what it is for: "Mia", "Delivery 12". */
  readonly for?: string;
  readonly at: string;
  readonly answers: Readonly<Record<string, Answer>>;
  /** The steps as they were, where the routine has been changed since. */
  readonly version: number;
  readonly done?: string;
  /** Somebody here closed it as it was. */
  readonly closed?: string;
}
export const LIMITS = { steps: 60, text: 160, note: 400, choices: 8, choice: 40, chars: 40_000, unit: 12, words: 1_000, part: 60 } as const;
