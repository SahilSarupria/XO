/** Stage names a file NAME may hint at (data; a hint, never evidence). */
export const STAGE_WORDS: readonly (readonly [string, RegExp])[] = [
  ['request', /request|po\b|order/i],
  ['invoice', /invoice|bill/i],
  ['approval', /approv|sign-?off/i],
  ['payment', /payment|paid|remit/i],
  ['receipt', /receipt|confirm/i],
  ['reconciliation', /reconcil|ledger/i],
];
