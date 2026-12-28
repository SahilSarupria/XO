# ADR 0153: A plan from anywhere

Date: 2026-12-28. Status: accepted (engineering).

## Context

The plans people have were written by an assistant, a colleague or themselves: a table, weeks with bullet points, a numbered list, lines typed on
a phone, a file of tasks. Making somebody type it again is what keeps the plan where it is.

## Decisions

1. **Paste it, drop it, or say it** (`packages/roads/src/read.ts`, `asks.ts`, `apps/api/src/ask/roads.ts`). Tables in any order of columns, headings
   with weeks or days, bullets with people and lengths in them, lines without marks, a file whose rows are steps.
2. **What was read is on the card**: each step with its person and day; what waits for something that is no step; what was guessed about the order;
   what was left out, like a list of risks.
3. **What nobody said is asked, one tap each**, and only when it matters: the day, how long a step takes, when the first week begins. Until then
   it counts one day, and that is said.
4. **What is no plan is left alone.** A list of customers, a recipe, a question about a plan, a rota (ADR 0148) go where they went before.
5. **A model helps at three places, if there is one**: it may name steps for a goal nobody gave steps for, without people or dates; write a plan that
   stands in long sentences as a table; and say a change again in plain words. The program reads what it wrote and works out every date. A day
   or a name that nobody said is not taken. The card says that it helped.
6. **An assistant may hand a plan over** through XO's address (`keep_plan`, ADR 0123). It waits on Home with who handed it over, counts for
   nothing, and is taken up or put away by a person.

## What it does not do

English only. The number of days between two steps ("two weeks after the order") is kept as a note at the step, not worked with. A plan in
long sentences needs a model; without one XO asks for a line for each step. No pictures of plans yet.

## Evidence

Fifty plans in the ways assistants and people write them, in five sets, each tried once before anything was repaired: 14 were right in
everything (every step, person, day and what it waits for), and 284 of their 380 steps were; the last set, 69 of 77. All 60 kept plans are read
as they stand in `packages/roads/test/plans.json` now, 46 of the 50 as they were meant to be. Of 54 requests, 49 were taken for what they are
on the first try; none that asked for something else was taken for a plan (`asked.json`). Of 33,715 other sentences from the project's tests
and evaluation 9 were taken: bits of code, a release checklist, and XO's own cards. The plans were written by the one who built the reader. No
live model was tried: the tests use one made for them.
