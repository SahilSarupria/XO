# ADR 0073: improvement suggestions found in the work, not written for a customer

- Status: accepted (Phase 2.3; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The owner asked that XO suggest improvements to time and effort, and that it come up with them by itself rather than having them
hard-coded. The pilot's test case is the brokerage statements Aastha downloads by hand from insurers' portals into a folder.

## Decision

1. **A catalogue of generic patterns** (`@xo/improvements`), each reading only the facts of the work:
   - each document: what kind it is, whom it concerns, how and when it arrived;
   - each receipt: every document that told XO about it, and when it was first matched;
   - exceptions, hand matches, follow-up cases, and the mailboxes XO already reads.

   The patterns:
   - `manual_documents_hold_up_matching`: payments known by mail wait for a document fetched by hand days later;
   - `manual_intake_could_arrive_by_mail`: one party's documents arrive by hand while the same kind from others arrives by mail;
   - `manual_intake_on_a_cadence`: documents fetched by hand on the same days each month;
   - `receipts_without_references`;
   - `repeated_manual_matching`;
   - `unanswered_chasers`.

2. **A pattern fires only on evidence.** Each pattern has thresholds: at least three documents, at least two months, a real delay.
   A suggestion names its evidence in sentences counted from the work, lists the documents, says what would change, and estimates
   minutes saved a month on stated assumptions.
3. **People decide.** A person adopts or dismisses a suggestion, and the decision is kept by the suggestion's stable id. An adopted
   suggestion is measured again by the same pattern over the period since adoption (from 28 days on), so the saving is seen, not
   claimed.
4. **No domain words.** The engine contains no industry or customer words. A test in the dress rehearsal checks its source.

## Consequences

- In the dress rehearsal, both suggestions emerge from the made-up broker's own data:
  - "Fetch each brokerage statement when its payment arrives", from 10 payments that waited on average 3.8 days;
  - the monthly download days.
- Savings are estimates on assumptions (`effort` on the ledger). Only the re-measurement is a measurement.
- New patterns are added to the catalogue, never for one customer.
