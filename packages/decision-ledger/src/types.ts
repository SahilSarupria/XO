/**
 * The four ways XO makes a decision that is not fixed in advance, cheapest and most trusted first:
 *
 *   rule       a deterministic rule decided it (a structure, a name, a pack's vocabulary)
 *   knowledge  approved knowledge decided it: an answer a person confirmed before, compiled so it is never asked again
 *   model      a model proposed it and deterministic checks accepted the proposal (never authority on its own)
 *   person     a person decided it, or it waits for one
 *
 * A person confirming a model's or a person's answer is what turns it into knowledge. The ledger shows how a workspace moves
 * from the bottom tiers to the top ones, and what that saves.
 */
export type Tier = 'rule' | 'knowledge' | 'model' | 'person';
export const TIERS: readonly Tier[] = ['rule', 'knowledge', 'model', 'person'];

/** What a model call cost and carried. Bytes are what left this instance; tokens and cost as the provider reported them. */
export interface ModelUse {
  readonly provider: string;
  /** The model id, when known. */
  readonly model?: string;
  /** False when no price is configured for this model: `costMicros` is then 0 and means unknown, not free. */
  readonly priced?: boolean;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** In millionths of the currency unit, so sums stay exact. */
  readonly costMicros: number;
  readonly latencyMs: number;
  readonly bytesSent: number;
}

/** One decision. Every string is an id, a kind or a digest: the ledger refuses anything that could be content. */
export interface DecisionRecord {
  readonly type: 'decision';
  readonly id: string;
  readonly at: string;
  /** What kind of decision (`placement`, `mapping`, `relationship`, …): an id-shaped word chosen by the caller. */
  readonly kind: string;
  /** Where it was decided: a workflow, an extension. */
  readonly scope: string;
  /** What it was about: a document, a record, a run. */
  readonly subject: string;
  readonly tier: Tier;
  /** The knowledge ids (claims) a `knowledge` decision used. */
  readonly knowledge?: readonly string[];
  readonly model?: ModelUse;
  /** A digest of the case's structure (never its values), for replaying knowledge against it. */
  readonly fingerprint?: string;
  /** An id-shaped key for what was decided (a schema id, a mapping id), for comparing decisions; absent while a person is asked. */
  readonly answer?: string;
  /** The size of the subject in bytes: what a tool that sends whole documents to a model would have sent. */
  readonly subjectBytes?: number;
  /** True when this tier decided it outright; false when it only proposed and a person must answer. */
  readonly decided: boolean;
}

/** How a decision turned out: a person confirmed it, or corrected it (to `answer`). Appended later; nothing is rewritten. */
export interface OutcomeRecord {
  readonly type: 'outcome';
  readonly id: string;
  readonly at: string;
  readonly decision: string;
  readonly outcome: 'confirmed' | 'corrected';
  readonly answer?: string;
  /** The knowledge a confirmation compiled (for example the claim a person's answer became). */
  readonly compiled?: string;
}

export type LedgerRecord = DecisionRecord | OutcomeRecord;
