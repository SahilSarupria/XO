# ADR 0141: Any of several values, and the oldest few

Date: 2026-12-27. Status: accepted (engineering).

## Context

"Broken or worn" and "the five oldest" were limits of ADR 0133: one sentence could name one value of a column and no order. Both came up in
nearly every set of requests written down since.

## Decisions

1. **A condition on a column may hold several values**, and a row that says any of them counts. It is the same condition everywhere: a request in
   the chat, a watch, a goal's plan, a workflow, work on a file.
2. **The oldest, newest, largest or smallest few are an order and a number**, on the column the words point to; where there are several days and
   none is named, the choice is on the card to tap.
3. **What a person writes to many people has its days written the way this business writes them** (ADR 0136), read from the list however it has
   them.
4. **A row is called by its work, not by its day**, where XO sums up what will be sent.

## What it does not do

Several values of different columns joined by "or". That is said as not understood.

Evidence: `packages/ways/test/ways.test.ts`, `packages/understanding/test/template.test.ts`, `apps/api/test/drafts.test.ts`.
