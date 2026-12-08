# ADR 0086 — A benchmark against a model on the same work

Status: accepted (owner delegation, 8 Dec 2026)

## Context

"XO does it better than a model" has to be measured, on the same files, with the same scoring, or it is a claim. The historical
freight-claims A/B (vision §19) cannot be reproduced: its scripts and data were not found. The pilot showed which mistakes
matter in this work: reconciling a sender the register does not cover (inventing a check), picking the wrong amount column,
counting a totals row as a record, and doing the same work again next month.

## Decisions

1. **Generated data, a computed truth.** `packages/evaluation/sets/reconcile-bench` generates months for invented insurers in
   their own layouts (distractor amount columns, a totals row), a register that covers only some of them, and records lower,
   higher, missing and unexpected. The truth is computed from the generated records, never by an arm. Seeded, so every run of a
   seed is the same data.
2. **One answer shape, one scorer.** Both arms answer per insurer: checked or not, each record's category with both amounts, and
   the reported total. The scorer counts records right, wrong claims, and **fabrications**: any match or difference claimed for an
   insurer the register does not cover. The truth scored as an answer must be exact (tested).
3. **The arms.** XO runs through the real API: the workflow composed from a goal, the files added, a simulated person answering
   XO's questions as the business would (they know their own columns), the relationship confirmed. The model is given each
   month's files whole as text, with instructions that state the same rules, at temperature 0, in one call. Both are measured
   for calls, tokens, cost at configured prices, latency and bytes sent to a model.
4. **In CI, the XO arm must be exact** on two months, with no model call and no question the second month. The model arm runs
   only with a provider key (`npm run bench:vs-model -w @xo/api`), over several seeds, and writes a report; only generated data
   is sent.

## Consequences

- XO's advantage, or its absence, is a number the owner can reproduce with their own key and model.
- XO's arm includes a person's answers; the report counts them. The model arm gets no answers and no feedback. That asymmetry is
  the product's design (ask once, then know), and the report says so.
- One domain, generated data: it says nothing yet about real documents or other domains.
