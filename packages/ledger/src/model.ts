/**
 * Phase 1.3 (ADR 0070) — a standing reconciliation ledger, as data. What is expected (an amount someone owes, by a reference) and
 * what was received (an amount that arrived, quoting references) are recorded as events with the evidence behind them; matches
 * and a person's decisions are events too. The state — statuses, exceptions, ageing — is derived from the events, so it can always
 * be rebuilt and every number traced to the documents that produced it. No industry words: the words come from the pack.
 */

/** Where an item came from: the source version and the place in its reading. */
export interface Evidence {
  readonly sourceId: string;
  readonly digestSha256?: string;
  /** `field:total`, `table:lines:3`, … */
  readonly locator?: string;
  /** The words in the document. */
  readonly quote?: string;
}

export interface ExpectedItem {
  /** Stable: the business key (`exp:<key>`), so the same obligation read from two documents is one item. */
  readonly id: string;
  readonly reference: string;
  readonly party: string;
  readonly amount: number;
  /** YYYY-MM-DD. */
  readonly dueDate?: string;
  /** The period it belongs to (`2026-10`), for month views. */
  readonly period?: string;
  /** What the amount was worked out from, when the document says (for explaining a rate difference). */
  readonly base?: number;
  readonly rate?: number;
  readonly evidence: readonly Evidence[];
}

export interface ReceivedLine {
  readonly reference: string;
  readonly amount: number;
  readonly rate?: number;
}

export interface ReceivedItem {
  /** Stable: `rcv:ref:<payment reference>` when the document gives one, else derived from the source digest. */
  readonly id: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  readonly amount: number;
  readonly party?: string;
  /** The payment's own reference (a bank reference, a cheque number), which also tells two copies of one payment apart. */
  readonly paymentReference?: string;
  /** References the document quotes, when it does not break the amount into lines. */
  readonly references: readonly string[];
  /** The amount broken down by reference, when the document does. */
  readonly lines?: readonly ReceivedLine[];
  /** Words to look for references in (a description, a message body). */
  readonly text?: string;
  readonly evidence: readonly Evidence[];
}

export interface Allocation {
  readonly expectedId: string;
  readonly amount: number;
}

export type Mark = 'disputed' | 'written_off' | 'reversed' | 'open';
export type ReceivedMark = 'reversed' | 'not_ours' | 'open';

export type LedgerEvent =
  | { readonly type: 'expected.recorded'; readonly at: string; readonly item: ExpectedItem }
  | { readonly type: 'received.recorded'; readonly at: string; readonly item: ReceivedItem }
  | {
      readonly type: 'match.made';
      readonly at: string;
      readonly matchId: string;
      readonly receivedId: string;
      readonly allocations: readonly Allocation[];
      /** `rule` (one of the matcher's rules, named) or a person. */
      readonly by: { readonly kind: 'rule'; readonly rule: MatchRule } | { readonly kind: 'person'; readonly id: string };
      readonly explanation: string;
    }
  | { readonly type: 'match.undone'; readonly at: string; readonly matchId: string; readonly by: string; readonly reason: string }
  | {
      readonly type: 'expected.marked';
      readonly at: string;
      readonly expectedId: string;
      readonly mark: Mark;
      readonly by: string;
      readonly note?: string;
    }
  | {
      /** ADR 0103: whoever owes it said they will pay by this day. Not a payment: it is not chased until the day has passed. */
      readonly type: 'expected.promised';
      readonly at: string;
      readonly expectedId: string;
      /** YYYY-MM-DD. */
      readonly payBy: string;
      /** Confirmed line by line by the other company (ADR 0101), or told to a person here (a call, a message). */
      readonly via: 'both_sides' | 'person';
      /** Who here recorded it. */
      readonly by: string;
      /** Who said it, as they gave their name. */
      readonly who?: string;
      readonly note?: string;
    }
  | {
      readonly type: 'received.marked';
      readonly at: string;
      readonly receivedId: string;
      readonly mark: ReceivedMark;
      readonly by: string;
      readonly note?: string;
    };

/** The rules the matcher applies by itself. Every one rests on a reference the document quotes; none on an amount alone. */
export type MatchRule =
  | 'line_reference' // a line of the receipt names one open item
  | 'single_reference' // the receipt quotes one open item
  | 'references_sum' // the receipt quotes several open items, and their amounts add up to it
  | 'references_sum_net'; // likewise, once a deduction the policy names is taken off

export interface Deduction {
  readonly id: string;
  /** How a person says it (`WHT`, `withholding tax`). */
  readonly label: string;
  /** A fraction of the expected amount withheld by the payer (0.1 for 10%). */
  readonly rate: number;
}

export interface LedgerPolicy {
  readonly currency: string;
  /** Largest difference, in the currency, that still counts as equal (default 1). */
  readonly tolerance?: number;
  /** Deductions a payer may take off, which explain a short payment. */
  readonly deductions?: readonly Deduction[];
  /** An unpaid item due within this many days is "due soon" (default 3). */
  readonly dueSoonDays?: number;
  /** Ageing buckets, in days overdue (default 30, 60, 90). */
  readonly ageing?: readonly number[];
}

export type ExpectedStatus =
  | 'paid'
  | 'part_paid'
  | 'overpaid'
  | 'unpaid_not_due'
  | 'overdue'
  | 'short_by_deduction'
  | 'rate_difference'
  | 'disputed'
  | 'written_off'
  | 'reversed';

export type ReceivedStatus = 'matched' | 'part_allocated' | 'unmatched' | 'reversed' | 'not_ours' | 'duplicate';
