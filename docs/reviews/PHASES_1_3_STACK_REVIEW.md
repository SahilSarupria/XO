# Review of the Phase 1–3 stack (PRs #100–#105)

Date: 30 November 2026. Scope: all 107 files the stack changes against `main` (4cbd69e). Each part was read against the Aastha
pilot definition (`docs/pilot/AASTHA_BROKERAGE_RECONCILIATION.md`). Green tests were taken as a starting point, not as proof.

## Architecture

- **Engine and pack are separate.** The engine packages are `document-fields`, `ledger`, `blueprints`, `dashboards` and
  `improvements`. They carry no insurance words, and the dress rehearsal checks this. Insurance is only in
  `config/blueprint-packs/insurance-broking.json`.
- **The stack is consistent.** It is linear and conflict-free: each PR is based on the previous one, and the top is 0 commits
  behind `main`. The stack adds ADRs 0068–0075. `ARCHITECTURE.md` lists every new package, the capability inventory has been
  regenerated, and every new route is in the OpenAPI document. Every new audit event is registered and carries ids and counts only.
- **Every state can be rebuilt.** Ledgers and cases are event logs, and their states are derived from them. This keeps
  "every number opens its evidence" and "show any past day" cheap to provide.
- **Mail is only read.** Mail readers open mailboxes read-only (IMAP `EXAMINE` and `BODY.PEEK`; POP3 without `DELE`), pin the
  address they resolved, and refuse private addresses.

## Findings and fixes

The findings are ordered by the pilot gate they put at risk.

| #   | Finding                                                                                                                                                                                                                                                                          | Gate at risk                   | Fix                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A payment short by an allowed deduction (TDS) still showed the deduction as outstanding. If such an item was already in a case, the chaser asked the payer for tax it was entitled to deduct.                                                                                    | 1 (wrong emails)               | Such an item is now settled: outstanding 0, with the amount in `deducted`. Chasers include only items that are owed and overdue (`chaseable`).                                   |
| 2   | An item paid at a different rate stayed in the case and could be chased as a payment.                                                                                                                                                                                            | 1                              | The case asks a person to query the rate. It never drafts a payment chaser for it.                                                                                               |
| 3   | A drafted chaser could be sent after a payment arrived, asking for money already paid.                                                                                                                                                                                           | 1                              | Each draft records what it asks for. `draftStillTrue` checks it against the ledger before sending, and real sending enforces that check.                                         |
| 4   | A reading whose arithmetic failed (`needs_review`) was still recorded and matched by itself. A misread amount could become a false match.                                                                                                                                        | 2 (false matches)              | Such a reading is held and not recorded. A person accepts it (`accept_reading`) or sets it aside.                                                                                |
| 5   | A document that was routed and read, but produced nothing to record, was marked processed silently. One document that failed to read stopped the whole run.                                                                                                                      | 5 (payment mails not recorded) | Each document now either reaches the ledger or waits in `notRecorded` with the reason. A failure affects only its own document. A new route records the person's decision on it. |
| 6   | Two runs of one extension at the same time (the scheduler and the button) could lose each other's progress.                                                                                                                                                                      | 5                              | Runs and decisions on one extension now take turns.                                                                                                                              |
| 7   | When there were more than 30 candidates, a receipt quoting no reference was offered "the only combination" found among the first 30 only.                                                                                                                                        | 2                              | No suggestion is offered when not every combination can be tried.                                                                                                                |
| 8   | "Will be transferred" was read as "paid".                                                                                                                                                                                                                                        | —                              | When one phrase sits inside a longer matched phrase, the longer one wins. More promise phrases were added.                                                                       |
| 9   | Found by the new `reconciliation` evaluation: one payment read from two documents (the advice by mail and the statement) kept only the later reading. When the advice arrived after the statement, the statement's line breakdown was lost and the payment could not be matched. | 2, 5                           | The two readings are merged: the later leads, and lines, references, party and words only the other document has are kept. Order does not matter, and a test covers both orders. |

Each fix has a test. The dress rehearsal now also saves a retyped statement whose lines do not add up. That statement waits for a
person, and nothing from it reaches the ledger.

## Acceptance against the pilot definition

| Pilot requirement                                                                  | State after this review                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mailbox connection (Microsoft 365, Gmail, IMAP, POP3)                              | Built and tested against fake servers. Each provider has preset settings, and a probe tests a real mailbox (owner's credentials).                                                                                     |
| Typed payment-document extraction with checks                                      | Built. Readings that fail a check are now held.                                                                                                                                                                       |
| Standing ledger: statuses, many-to-many matching, tolerances, tax, ageing          | Built. All eleven statuses from the definition are covered.                                                                                                                                                           |
| Generated dashboard, changed by asking, a view per role, evidence for every number | Built in the API. Studio rendering is added in this round.                                                                                                                                                            |
| Chasers approved before sending, replies into cases, escalation, stop at once      | Replies were built. Real sending, approval of a whole batch, a stop switch and escalation are added in this round.                                                                                                    |
| Effort and saving measures, suggestions measured again                             | Built.                                                                                                                                                                                                                |
| The 14 success criteria                                                            | `GET …/ledgers/:id/scorecard` works each one out from the records, or says what would measure it. The `reconciliation` evaluation suite measures gates 2, 3 and 5 on a labelled month (`--set reconciliation=<dir>`). |

## What a review cannot settle

These need the owner, Aastha or a live environment:

- real mailboxes;
- Aastha's labelled month (gates 2 and 3, R12 and R17);
- signed terms (R11);
- an independent security review (R10);
- the hosted instance (R2 and R6).
