# Insurance broking pack (India)

`apps/api/config/blueprint-packs/insurance-broking.json`. It is Phase 3.1 of the pilot plan, made for an Indian insurance broker.
The product stays generic: this file is the only place insurance appears.

## Brokerage reconciliation (`insurance_broking.brokerage_reconciliation`)

It fits a goal containing "brokerage" and "reconcile", for example "create a brokerage reconciliation workflow".

| Document                                                       | Read as                                                                                           | Feeds the ledger as                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Policy register**: the broker's own export                   | Policies: number, insurer, insured, premium, brokerage rate, brokerage including GST, issue date  | Expected: brokerage receivable per policy from its insurer, due 30 days after issue |
| **Brokerage statement**: from the insurer, often from a portal | Insurer, statement number, payment date, UTR, gross, TDS, net paid; lines of policy and brokerage | A receipt with lines, by UTR                                                        |
| **Payment advice**: the insurer's email                        | Insurer, amount credited, payment date, UTR, policies if quoted                                   | A receipt, by UTR (the same payment as its statement, so it counts once)            |

### Policy

| Setting        | Value                                                                                |
| -------------- | ------------------------------------------------------------------------------------ |
| Currency       | INR                                                                                  |
| Tolerance      | ₹1                                                                                   |
| Deduction      | TDS at 10% of brokerage before 18% GST, which is 8.4746% of the GST-inclusive amount |
| Due soon       | Within 3 days                                                                        |
| Ageing buckets | 30, 60 and 90 days                                                                   |

**Check these with the broker.** The TDS rate depends on the payee and the year, so change the policy to the rates that apply.

### Follow-up

- Chasers to each insurer list the outstanding policies and ask the insurer to quote the case.
- Escalation goes to the principal officer.
- Reply phrases are in English and Hinglish: "payment kar diya", "ho jayega", "bhej dijiye".
- The broker adds contacts per insurer.

## Still to add, with the pilot

- Premium collected from clients (client to broker), as a second pattern.
- Bank statements as a receipt source, deduplicated against advices by UTR.
- The real formats of Aastha's insurers.
