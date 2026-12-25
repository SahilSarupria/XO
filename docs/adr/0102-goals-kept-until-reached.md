# ADR 0102: Goals XO keeps until they are reached

Date: 2026-12-26. Status: accepted (engineering).

## Context

XO turns a goal into a workflow, and a run ends when its steps are done. The business's goal does not: "get overdue money under two
lakh by March" is reached when the number is, whichever runs, emails and people got it there. XO could show what it did but not what
came of it.

## Decisions

1. **A goal is a number, a target and perhaps a day.** The number is one XO measures from the business's own records: money open,
   overdue or disputed in a ledger, the share settled, what a workflow's latest run reached or left over, how much other companies
   agree with (ADR 0101), or how much judging still needs a model (ADR 0100). Only a number XO cannot see is entered by a person, and it
   is always shown as theirs.
2. **It starts from the number as it is.** The first reading is taken when the goal is set. A measured number cannot be typed in, and a
   goal already met cannot be set.
3. **XO measures it every day** (the scheduler, once a day) and says where it stands: on course, behind, not moving, reached, slipped
   back or missed. The pace is a robust slope over the readings, and nothing is forecast before 4 readings over 7 days.
4. **It says what is holding it back, with one next step each**: a company not asked yet, one that has not answered, answers to take in,
   a claimed payment to find, a dispute to settle, a run waiting for a person.
5. **What was achieved is computed, not claimed**: from the first reading to the latest, whoever closes the goal. A target moved later
   is kept as moved.
6. **The daily brief carries it**: goals reached since the last brief, and those off course.

## Consequences

A business has a dated record of what changed while XO worked, which is also what a price by result would need. It shows what happened,
not what caused it: XO does not claim the whole change as its own work. No pricing changes here; that is the owner's decision.

Evidence: `packages/kept-goals/test`, `apps/api/test/kept-goals.test.ts`, `apps/studio/test/ui/lasting-edge.test.tsx`.
