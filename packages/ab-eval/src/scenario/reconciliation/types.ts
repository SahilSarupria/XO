/**
 * Brokerage payment reconciliation, domain-neutral shapes. Three record kinds and one label kind, all plain CSV on disk:
 *   ledger.csv   what the broker expects to be paid (one row per receivable)
 *   bank.csv     what actually arrived (one row per credit)
 *   labels.csv   the truth for the credits, written by a person who has NOT seen the engine's output
 */
export interface LedgerItem {
  readonly id: string;
  /** the policy / invoice reference the payer is supposed to quote */
  readonly reference: string;
  /** who owes the money (an insurer, or a customer) */
  readonly payer: string;
  readonly expectedAmount: number;
  /** ISO date (yyyy-mm-dd) */
  readonly dueDate: string;
}
export interface BankCredit {
  readonly id: string;
  readonly date: string;
  readonly amount: number;
  /** the free text on the statement line: payer name, remittance reference, whatever the bank gave */
  readonly narration: string;
}
export type ReconAction = 'match' | 'duplicate' | 'unmatched' | 'wrong_payer' | 'late' | 'short_pay' | 'short_pay_major' | 'over_pay';
export interface ReconLabel {
  readonly creditId: string;
  /** the ledger item this credit settles, empty when none */
  readonly ledgerId: string;
  readonly action: ReconAction;
}
export interface ReconDecision {
  readonly creditId: string;
  readonly ledgerId: string;
  readonly action: ReconAction;
  /** every decision names the text that justifies the match */
  readonly evidence: string;
  /** true when the engine could not decide and a person must */
  readonly escalated: boolean;
}
export const RECON_ACTIONS: readonly ReconAction[] = [
  'match',
  'duplicate',
  'unmatched',
  'wrong_payer',
  'late',
  'short_pay',
  'short_pay_major',
  'over_pay',
];
