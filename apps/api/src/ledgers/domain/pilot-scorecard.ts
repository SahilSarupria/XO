/** The pilot's own words for the scorecard measures that need another ledger (domain content: the pilot's business). */
export const PILOT_NOTES = {
  dsoMeasure: 'Days sales outstanding, clients',
  dsoClients: 'Needs the client receivable ledger (name it in the pilot report) and its baseline; this ledger is what insurers owe.',
  heldFundsMeasure: 'Premium held past 15 days without a 3-day warning',
  heldFundsBasis: 'Needs the ledger of premium held for insurers (name it in the pilot report); not part of brokerage receivable.',
} as const;
