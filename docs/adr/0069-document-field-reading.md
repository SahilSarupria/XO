# ADR 0069: reading typed fields out of documents

- Status: accepted (Phase 1.2; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The pilot's evidence is payment documents: advices, brokerage statements and remittance letters, as PDFs, spreadsheets and email
bodies. Reconciliation needs their values typed: references, amounts, rates and dates. The pilot's gate 3 asks for at least 97% of
fields read correctly, with every miss reported.

The workflow runtime's `extract` step reads scalar facts from text with grounded quotes. It has no tables, no money or date
semantics, and no arithmetic checks, and it never reads a spreadsheet's cells directly.

## Decision

1. **A document schema is data** (`@xo/document-fields`), versioned per workspace. A schema has:
   - typed fields and tables of typed columns, each with aliases;
   - checks: `sum`, `row_product`, `row_sum` and `date_order`.

   Domain packs supply schemas. No document type is code.

2. **Deterministic first.** Cells of a matching table, and `Label: value` pairs, are read without a model. A spreadsheet or CSV
   statement is read fully this way: repeatable, free and private.
3. **A model only for what is left**, through a `FieldModel` port. The API's implementation applies ADR 0055's rules to every
   call:
   - **Mode:** off, local, or hosted with tokenisation.
   - **Limits:** the plan's quota and the daily cap.
   - **Protection:** the residency guard.
   - **Audit:** ids and counts only.
4. **Grounding is checked, not trusted.** A model value is kept only when two checks hold:
   - its quote is in the document;
   - the quote says that value: the same number as written, a date that reads as that date, the option or one of its aliases.

   Otherwise the field is in `notRead` with the reason.

5. **Checks never repair.** A failed sum or product leaves every value as read and marks the reading `needs_review`. A row check
   names the rows.
6. **Text that holds no value, or more than one, is not a value.** Indian digit grouping, currency marks, negatives in parentheses
   and day-first dates are understood. Nothing is rounded or converted.

## Consequences

- A statement in a spreadsheet is read with no model call. An email body or a PDF letter needs a model, and the workspace must
  allow one.
- Hosted reading is limited to 20,000 characters, the tokenised record limit. Longer documents need a local model, or they are
  reported as not read.
- Accuracy against real documents is not claimed. The tests use scripted models. The pilot's labelled month measures accuracy
  (gate 3).
- A dress rehearsal can tell exactly which fields a document type loses, from `notRead`.
