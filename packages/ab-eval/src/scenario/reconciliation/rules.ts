import type { ReconAction } from './types.js';

/**
 * The reconciliation desk's house rules, as a manual a person would write (the compiler's input) and as the oracle the same
 * rules define. Fictional thresholds and desk names, so no model can know them: they have to come from the manual.
 * Facts are what an extraction step reads out of a bank line and its ledger item; the rules decide what to do.
 */
export const RECON_MANUAL_MD = `# Payments Desk Manual (Rev 3)

Internal use only. House rules of the brokerage payments desk.

## 1. Order of review

Review every payment in this order, and stop at the first rule that decides it: (1) reference check, (2) payer check, (3) duplicate check, (4) timing check, (5) amount check. An earlier rule always wins over a later one.

## 2. Reference check (P1)

If no policy reference can be found in the payment narration, escalate the payment to the Unmatched Payments Desk. The desk never guesses a policy from the amount alone.

## 3. Payer check (P2)

If the payer named on the payment is not the payer on the policy, escalate the payment to the Payer Queries Desk.

## 4. Duplicate check (P3)

If the payment repeats a payment already reconciled for the same policy reference and the same amount, deny it as a duplicate. A denied duplicate is returned to the payer.

## 5. Timing check (P4)

A payment received more than 30 days after the due date is escalated to the Collections Review Desk, whatever its amount.

## 6. Amount check (P5)

The amount difference percentage is the expected amount minus the paid amount, divided by the expected amount, multiplied by 100. A payment whose difference is within 0.5 percent either way is approved as a match. A payment short by more than 0.5 percent and up to 10 percent is escalated to the Short Pay Desk. A payment short by more than 10 percent is escalated to the Credit Control Manager. A payment over by more than 0.5 percent is escalated to the Refund Desk.
`;

export interface ReconFacts {
  readonly reference_found: boolean;
  readonly payer_matches_policy: boolean;
  readonly repeats_reconciled_payment: boolean;
  readonly days_after_due: number;
  /** (expected - paid) / expected * 100; positive means short */
  readonly amount_difference_pct: number;
}

export interface ReconOutcome {
  readonly decision: 'approve' | 'deny' | 'escalate';
  readonly escalation_target: string | null;
  readonly action: ReconAction;
}

/** The oracle: what the manual says to do with a payment, given the facts. */
export function classifyPayment(f: ReconFacts): ReconOutcome {
  if (!f.reference_found) return { decision: 'escalate', escalation_target: 'Unmatched Payments Desk', action: 'unmatched' };
  if (!f.payer_matches_policy) return { decision: 'escalate', escalation_target: 'Payer Queries Desk', action: 'wrong_payer' };
  if (f.repeats_reconciled_payment) return { decision: 'deny', escalation_target: null, action: 'duplicate' };
  if (f.days_after_due > 30) return { decision: 'escalate', escalation_target: 'Collections Review Desk', action: 'late' };
  const d = f.amount_difference_pct;
  if (Math.abs(d) <= 0.5) return { decision: 'approve', escalation_target: null, action: 'match' };
  if (d > 10) return { decision: 'escalate', escalation_target: 'Credit Control Manager', action: 'short_pay_major' };
  if (d > 0.5) return { decision: 'escalate', escalation_target: 'Short Pay Desk', action: 'short_pay' };
  return { decision: 'escalate', escalation_target: 'Refund Desk', action: 'over_pay' };
}

/** Input descriptions for the facts, for binding compiled inputs to these facts by wording. */
export const RECON_FACT_INPUTS = [
  { name: 'reference_found', type: 'boolean', description: 'a policy reference could be found in the payment narration' },
  { name: 'payer_matches_policy', type: 'boolean', description: 'the payer named on the payment is the payer on the policy' },
  {
    name: 'repeats_reconciled_payment',
    type: 'boolean',
    description: 'the payment repeats a payment already reconciled for the same policy reference and amount',
  },
  { name: 'days_after_due', type: 'number', description: 'days after the due date that the payment was received' },
  {
    name: 'amount_difference_pct',
    type: 'number',
    description: 'amount difference percentage: expected minus paid, divided by expected, times 100',
  },
] as const;
