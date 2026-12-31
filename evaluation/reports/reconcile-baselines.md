# Reconciliation: XO next to a model, a general agent and an automation tool

The same goal on the same generated months (April, May, June; seed 31337), scored by the same scorer (`packages/evaluation/sets/reconcile-bench`). In the last month one insurer (Birch Assurance) changes its statement layout. Everything is invented; only generated data is ever sent to a model.

This copy holds the arms that need no model (XO and the automation tool): they give the same result on every run, and a test checks this file against the code. Run `npm run bench:vs-model -w @xo/api` with a provider key to add the model and agent arms.

| Measure | XO | An automation tool (a flow built once) |
| --- | --- | --- |
| Months exactly right | 3 of 3 | 2 of 3 |
| … April | 1 of 1 (100.0% of records) | 1 of 1 (100.0% of records) |
| … May | 1 of 1 (100.0% of records) | 1 of 1 (100.0% of records) |
| … June | 1 of 1 (100.0% of records) | 0 of 1 (68.8% of records) |
| Records right | 100.0% | 89.7% |
| Wrong claims | 0 | 0 |
| Reconciliations invented (an insurer the register does not cover) | 0 | 0 |
| Totals right | 18 of 18 | 17 of 18 |
| Model calls | 0 | 0 |
| Steps a person took | 6 | 24 |
| Steps that stopped, files not picked up | 0 | 1 |
| Answers not in the shape asked | 0 | 0 |

## How each arm works

- **XO** composes the workflow from the goal, reads each file, and asks a person what a document is and which column holds what, once per layout, and to confirm how the files relate. When a sender’s layout changes, it asks again rather than guess. It keeps the work, so it is scored on everything reconciled so far. The person’s answers are counted as steps.
- **An automation tool** runs a flow a person built once from the first month: the columns of each statement and of the register, skipping the totals row, and leaving an insurer the register does not cover unchecked (each mapping and rule counted as a step). It runs with no model. A column it was built on that is not there stops that step, loudly; it never guesses.
- **A model given the files** gets each month’s files whole as text, with the same rules, in one call, at temperature 0 (ADR 0086).
- **A general agent** gets the same rules and general tools (list the files, read rows a page at a time, arithmetic), decides what to read, and answers; each month starts afresh, as a chat does.

- A model given the files: not run here (it needs a provider key: `XO_BENCH_PROVIDER`, `XO_BENCH_MODEL` and the key).
- A general agent with tools: not run here (it needs a provider key: `XO_BENCH_PROVIDER`, `XO_BENCH_MODEL` and the key).

What stopped the automation tool:

- Birch_Assurance_June_statement.xlsx: column "POLICY_NUMBER" not found
