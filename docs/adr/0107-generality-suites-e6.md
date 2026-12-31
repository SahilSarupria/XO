# ADR 0107: Generality suites: a second and a third vertical (E6)

Date: 2026-12-31. Status: accepted (engineering). Follows ADR 0053 (the V1 vertical) and ACCEPTANCE_CRITERIA row 13.

## Context

E6 asks for two more verticals measured by suites on labelled data. ADR 0053 deferred them because they need labelled data written by
someone other than the engineer. Measuring them now, on synthetic sets that say what they are, shows where XO generalises and
where it does not. The suites also read a real set kept outside the repository the day one exists.

## Decisions

1. **V2, invoice reconciliation, through the product.** The suite `v2-invoice-reconciliation` composes the workflow from the goal
   "Reconcile the bank statement's credits against our invoices" (the accounts-receivable pack). It adds each month's files, and a
   simulated person answers XO's questions with the set's own column labels. It scores what XO reconciled after each month against
   the truth. The set is seeded (`sets/invoice-bench`): an invoice register and two banks' statements in their own layouts, invoices
   paid in full, short (tax withheld), over, late and not at all, interest and refund credits, debit rows and balance rows. The same
   generic reconciliation that serves the broker serves this business; nothing in it is tuned to the second one.
2. **V3, an order release desk, compiled from its manual.** The suite `v3-order-release` compiles a manual in a domain the compiler
   was not built on: whether a sales order may go out for delivery, be held, or go to the credit manager. It uses the production
   policy path with no hand-edited tree, binds each case's facts to the tree's inputs by name, and compares decisions with a plain
   reading of the rules (row 13). The manual is ordinary prose and is not edited to suit the compiler. What the compiler misses is
   the measurement.
3. **Real sets are read where they lie.** `--set v2-invoice-reconciliation=<dir>` takes an `xo-reconcile-set/1` set (months of
   files, the columns a person would confirm, the truth after each month). `--set v3-order-release=<dir>` takes an
   `xo-decision-set/1` set (a desk's own manual and its decided cases). A file outside the set and a symbolic link are refused.
   Only hashes, sizes and measures enter the report.
4. **Thresholds are proposals.** V2: records right at least 97%, wrong claims 0, nothing asked again, no model calls. V3: agreement
   at least 85% (row 13), wrong confident decisions 0.

## Consequences

- V2 is exact on the synthetic set: every invoice and credit right after both months, four steps by a person the first month,
  none the second, no model call.
- V3 measures what the deterministic compiler does with an unfamiliar desk's prose: 2 of 10 decision sentences recognised, 26%
  agreement, and every disagreement sent to a person (none decided wrongly). Row 13 is not met. The gap is recorded, not
  relabelled. Closing it means a broader rule grammar, or the model-assisted reading of unrecognised sentences, measured on a new
  manual written after the change.
- Recorded in KNOWN_LIMITATIONS [E6].
