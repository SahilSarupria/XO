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

## Starter XOs (X14)

Five ready-made XOs in `apps/api/starter-xos/insurance-broking/`, offered in the Library under "Ready-made XOs". Each is a data
folder a broker can read and correct, with its sources, a decision run by XO's evaluator, safety rules, worked examples, 11 to 14
benchmark cases and a reviewer's checklist (`REVIEW.md`).

| Starter                   | Decides                                                                                                   | Goes to a person when                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Motor renewal desk        | ready to renew, the No Claim Bonus that carries over                                                      | expired (break-in, inspection), insured value moves over 20%                                             |
| Health renewal desk       | renew without a break, grace days left (15 monthly, 30 otherwise)                                         | grace period over, a claim in the grace period, sum insured or members change                            |
| Brokerage statement check | brokerage, 18% GST, TDS (10% company, 2% others, 20% without PAN) and the amount received agree within ₹1 | lower-deduction certificate, paid above the agreed rate, the payment that crosses ₹20,000 in the year    |
| Cashless claim triage     | file cashless (answer within an hour) or reimbursement                                                    | policy not in force, initial or pre-existing-disease waiting period, estimate above the sum insured left |
| KYC and proposal check    | KYC complete, or what is missing (documents, PAN or Form 60 for life premiums over ₹50,000)               | politically exposed person, sanctions match, names differ                                                |

**All five await a practising broker's sign-off.** To sign one off: correct its folder, set its version to 1.0.0, then
`node --import tsx apps/api/scripts/starter-xos.ts check`, and
`node --import tsx apps/api/scripts/starter-xos.ts sign insurance-broking/<name> --did <your DID> --role reviewer --key <private.pem> --pub <public.pem>`.
Register the same public key in the workspace (Settings → Trust and signing).

## Still to add, with the pilot

- Premium collected from clients (client to broker), as a second pattern.
- Bank statements as a receipt source, deduplicated against advices by UTR.
- The real formats of Aastha's insurers.
