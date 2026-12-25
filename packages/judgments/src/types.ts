/**
 * A judgment is an answer a model gives about one row of a business's work: which of these is it, what does the document say, what
 * should the reply be. It is a proposal until a person stands behind it. From then on it belongs to the business: the same question
 * is answered from it, with no model.
 */
export type JudgmentTask = 'classify' | 'summarise' | 'extract' | 'draft';

/** What a judgment step asks of every row: the same words are the same step, whichever workflow asks. */
export interface JudgmentStep {
  readonly task: JudgmentTask;
  readonly instruction: string;
  /** The columns it fills. */
  readonly into: readonly string[];
  /** For classify: the only answers there are. */
  readonly labels?: readonly string[];
}

/** One row as the step was asked about it. */
export interface JudgmentQuestion {
  readonly fields: Readonly<Record<string, string>>;
  /** The text of the row's documents, when the step reads them. */
  readonly text?: string;
}

export type Answer = Readonly<Record<string, string>>;

/** Who answered: what a person confirmed before (`memory`), a rule a person approved, or a model. */
export type AnsweredBy =
  | { readonly tier: 'memory' }
  | { readonly tier: 'rule'; readonly rule: string }
  | { readonly tier: 'model'; readonly provider?: string; readonly model?: string };

export type CaseState =
  /** Nobody has stood behind it yet. */
  | 'open'
  /** A person approved the run it was part of. */
  | 'approved'
  /** A person looked at this answer and said it is right. */
  | 'checked'
  /** A person said it is wrong, and what is right. */
  | 'corrected';

export interface JudgedCase extends JudgmentQuestion {
  readonly id: string;
  readonly step: string;
  readonly question: string;
  /** The row's place when the step asked. */
  readonly row: number;
  /** The document text was too long to keep with the case: remembered by its digest, never part of an exam. */
  readonly textLeftOut?: true;
  /** Empty when nobody answered. */
  readonly answer: Answer;
  readonly by?: AnsweredBy;
  readonly state: CaseState;
  /** What a person said is right, when they corrected it. */
  readonly right?: Answer;
  readonly settledAt?: string;
  readonly settledBy?: string;
}

/** The answer a person stands behind, or undefined while nobody does. */
export function truthOf(c: JudgedCase): Answer | undefined {
  if (c.state === 'corrected') return c.right;
  if (c.state === 'open' || Object.keys(c.answer).length === 0) return undefined;
  return c.answer;
}
