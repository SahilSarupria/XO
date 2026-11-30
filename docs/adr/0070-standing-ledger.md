# ADR 0070: a standing reconciliation ledger

- Status: accepted (Phase 1.3; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The pilot reconciles what Aastha is owed against what arrives, across months. The pilot needs:

- many-to-many matches;
- tolerances;
- tax deducted at source explaining a short payment;
- ageing;
- statuses a person can trust.

Its gates allow zero false matches and zero payment mails seen but not recorded. G-8's matching run is a one-off, shadow comparison
of two tables. It keeps nothing between runs.

## Decision

1. **`@xo/ledger`, an event log with derived state.** Every change is an event in an append-only log:
   - expected items and receipts recorded, with evidence;
   - matches made by a rule or a person;
   - matches undone;
   - marks.

   Statuses, exceptions and ageing are computed from the log for any day. Nothing is stored that cannot be rebuilt and traced.

2. **Identity from the business.** An expected item's id is its party and reference, so a second document adds evidence, not a
   duplicate. A receipt's id is its payment reference and amount when the document gives one, else the source's digest, so a
   forwarded copy and the original count once.
3. **Matching only by a quoted reference that names exactly one open item.** The rules are per line, a single reference, a sum of
   references, and a sum of references net of a named deduction. Equal candidates, unknown references, lines that do not add up and
   over-payments are exceptions. A receipt that quotes nothing is never matched by amount; one exact combination may be suggested.
4. **Differences are explained, not absorbed.** The policy names deductions (TDS at a rate) and a tolerance. A receipt's own line
   explains a rate difference. Anything else is part paid, with the outstanding amount.
5. **People decide, on the record.** A person's matches, undos and marks are events with who and when. An item whose document
   changes after a match is an exception (`evidence_changed`).
6. **Fed by intake rules over field readings** (ADR 0069), as data per document schema. The pack supplies them.

## Consequences

- The pilot's statuses come from the ledger:
  - most come from the ledger directly: paid, part paid, overpaid, unpaid not due, overdue, short on tax (`short_by_deduction`),
    rate difference, unmatched receipt, disputed, reversed, written off;
  - "Premium held past 15 days without a 3-day warning" is `dueSoon` with the pack's due rule.
- The log grows without bound. A ledger with years of items would need snapshots (not built).
- Matching quality on real remittances is unmeasured until the labelled month.
