# First pilot: brokerage reconciliation at Aastha Insurance Brokers

- Owner decision: 30 November 2026. The product stays generic; this is the first workflow pilot, for testing and hardening.
- Customer: Aastha Insurance Brokers Pvt. Ltd., an IRDAI-licensed insurance broker in India.
- Full definition, with the diagrams: the Claude doc "Aastha pilot: brokerage reconciliation, definition and success criteria".
  This file is the repository's copy of what the register (R13, R17) points at.

## The pilot in one sentence

For 12 weeks, XO reads every payment-related email Aastha receives, works out who owes what, shows it on one dashboard it
builds for Aastha, and chases what is outstanding with a person's approval. It passes if the accounts team closes the month
faster, with fewer unexplained balances, and never sends a wrong email to a client or an insurer.

## Scope

- **Read:** the accounts mailbox (named folders), attachments in any format, the policy and debit-note register, bank
  statements, the rate and terms sheet, and Aastha's procedure notes.
- **Match:** one record per expected amount (debit note, brokerage line, invoice), and one per received amount. Statuses: paid,
  part paid, overpaid, unpaid not due, overdue, short on tax, rate difference, unmatched receipt, disputed, reversed, written
  off. Matches can be many to many. Matching never guesses between equal candidates.
- **Dashboard:** generated from the workflow's own data as a versioned specification drawn from Studio's kit. It is changed by
  asking, has a view per role, and every number opens its evidence. No insurance-specific code.
- **Resolve:** chasers to clients and insurers, statement requests, rate and tax queries, and receipt acknowledgements, all
  approved before sending at first. Replies update their case. Escalation goes to a named person. Sending can be stopped at once.
- **Improve:** suggestions with evidence and an estimated saving, measured again after they are adopted.
- **Out of scope:** posting into Aastha's accounting or broking system, claims, renewals, WhatsApp, and insurer portals.

## Success criteria (measured over the last four weeks of live running)

| #   | Measure                                           | Target                             | Gate        |
| --- | ------------------------------------------------- | ---------------------------------- | ----------- |
| 1   | Wrong emails sent (recipient, amount, client)     | 0                                  | Must pass   |
| 2   | False matches in the blind month                  | 0                                  | Must pass   |
| 3   | Payment document fields read correctly            | at least 97%, every miss reported  | Must pass   |
| 4   | Exact cases closed with no person needed          | at least 80%                       | Must pass   |
| 5   | Payment mails seen but not recorded               | 0                                  | Must pass   |
| 6   | Month-end reconciliation time                     | at least 50% shorter than baseline | Must pass   |
| 7   | Unexplained balance at month-end                  | at least 70% lower than baseline   | Should pass |
| 8   | Mail to dashboard status, 95th percentile         | under 15 minutes                   | Should pass |
| 9   | Days sales outstanding, clients                   | lower than baseline                | Should pass |
| 10  | Premium held past 15 days without a 3-day warning | 0                                  | Must pass   |
| 11  | Code changed for Aastha in the core               | none                               | Must pass   |
| 12  | Suggestions adopted with a measured saving        | 3 or more                          | Should pass |
| 13  | Team satisfaction                                 | 4 out of 5 or better               | Should pass |
| 14  | Monthly running cost                              | under 25% of the hours saved       | Should pass |

Exit at week 12:

- **Convert to paid:** every must-pass gate holds.
- **Extend 4 weeks:** at most two should-pass gates miss.
- **Stop:** a must-pass gate fails twice. The generic fixes are kept either way.

## Phases

1. **Prepare.** Build the generic parts below, sign the DPA, get mailbox access, and have Aastha label a past month.
2. **Shadow, weeks 1 to 2.** Read and match only, with no mail sent. Measure the baseline. Gate to continue: 0 false matches.
3. **Assisted, weeks 3 to 6.** Chasers are sent, and every batch is approved. Gate to continue: 0 wrong emails, and the team agrees.
4. **Live, weeks 7 to 12.** Standing approvals within set limits. The gates are measured.

## What must be built (generic)

1. A mailbox source connection (Microsoft 365, Gmail).
2. Payment-advice extraction as a typed model step with deterministic checks.
3. A standing reconciliation ledger: items across months, many-to-many matches, tolerances, tax-explained differences, ageing.
4. Generated dashboards.
5. Reply handling into cases.
6. Effort and saving measures for improvement suggestions.
