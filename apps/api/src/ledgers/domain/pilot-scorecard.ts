/** The pilot's own words for the scorecard measures this ledger cannot measure (domain content: the pilot's business). */
export const PILOT_NOTES = {
  dsoClients: 'Needs the client receivable ledger and its baseline; this ledger is what insurers owe.',
  heldFundsMeasure: 'Premium held past 15 days without a 3-day warning',
  heldFundsBasis: 'Needs a ledger of premium held for insurers; not part of brokerage receivable.',
} as const;
