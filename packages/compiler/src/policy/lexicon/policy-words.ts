/** Words and sentence shapes the policy reader recognises: data, kept apart from the engine (K13). */

/** Nouns whose value is an amount of money ("the payout", "the fee"). */
export const MONEY_NOUNS = new Set([
  'value',
  'amount',
  'cost',
  'price',
  'payout',
  'fee',
  'balance',
  'charge',
  'limit',
  'total',
  'premium',
  'salary',
  'income',
  'reimbursement',
  'refund',
  'payment',
  'benefit',
]);

/** "A deductible of $500 per claim is subtracted from the payout unless the case has full cover, in which case there is no deductible." */
export const DEDUCTIBLE_UNLESS_COVERED =
  /deductible of \$([\d,.]+) per \w+ is subtracted from the ([a-z ]+?) unless the \w+ has (?:an? )?([A-Za-z ]+?)(?: endorsement)?, in which case there is no deductible/i;
