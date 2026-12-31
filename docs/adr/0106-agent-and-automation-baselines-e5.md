# ADR 0106: XO next to a general agent and an automation tool (E5)

Date: 2026-12-31. Status: accepted (engineering). Extends the benchmark against a model (ADR 0086, E1).

## Context

E5 asks for the same goals to be run through a general agent and an automation tool, and reported next to XO's. ADR 0086 measured
XO against one model call given the files. Buyers compare XO with two other things: a chat assistant or agent framework with
tools, and a no-code automation (a flow of triggers, lookups and branches) built once by someone who knows the documents.

## Decisions

1. **The same goal, data and scorer.** All four arms reconcile the same generated months (`reconcile-bench`). Each answers in one
   shape, and one scorer counts records right, wrong claims and invented reconciliations. A third month is added (`drift: true`),
   in which one insurer changes its statement layout (columns renamed and reordered). Arms that rely on a configuration they never
   revisit, or that start afresh each month, meet the same change.
2. **The general agent.** It gets the model arm's instructions and general tools, none of XO's. It can list the files, read rows
   a page at a time, and do arithmetic (a small evaluator, no `eval`). It decides what to read and when it is done (at most 40
   turns, 400,000 tokens), and starts each month afresh. Calls, tokens, cost, bytes sent and tool calls are measured.
3. **The automation tool.** A person builds the flow once from the first month, with the same knowledge XO's simulated person has
   (each statement's columns, the register's, skip the totals row, leave an uncovered insurer unchecked). Each mapping and rule
   counts as a step. The flow runs with no model. It is the strongest fair version: it fails loudly on a missing column and never
   guesses.
4. **What runs where.** XO and the automation tool need no model. They give the same result on every run of a seed, so their
   report is committed (`evaluation/reports/reconcile-baselines.md`) and a test checks it against the code. The model and agent
   arms run with a provider key from `npm run bench:vs-model -w @xo/api`, which writes all four arms side by side.
5. **What the benchmark found, fixed in the product.** On the changed layout XO placed the statement by its file name and read
   none of its records, so the register's records for that insurer were all called missing. Now, when a sender whose documents a
   person confirmed sends one whose header is not like any confirmed layout, XO asks (a drift question) instead of placing it by
   name. A document a reconciliation compares that is placed by name but cannot be read, or is read without a column it
   requires, is always asked about.

## Consequences

- On the committed seed, XO is exact on all three months with six steps by a person. The automation tool needs 24 steps to build,
  is exact while the layouts hold, and stops on the changed statement, leaving 31% of that month's records unanswered.
- The live arms' numbers exist only once someone runs them with their own key and model; until then the comparison page (M9)
  can cite only the deterministic arms.
- Recorded in KNOWN_LIMITATIONS [E5]: one domain, generated data; the agent's tools and the flow are this project's
  constructions of each kind of tool, not a named product.
