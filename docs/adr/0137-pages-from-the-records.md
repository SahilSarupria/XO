# ADR 0137: A page written from the records

Date: 2026-12-27. Status: accepted (engineering).

## Context

What people use an assistant for most is writing: messages, summaries, reports, difficult replies. What goes wrong is a figure or a promise
nobody gave. A text that reads well and holds one invented number costs more to check than it saved.

## Decisions

1. **A page is made of spans, and each says what it is**: a value from a record, with the file, row and column behind it; a sum of such values;
   something the person said or wrote; a blank only they can fill; or something the records do not hold, which is marked. There is no sixth.
2. **XO looks up, a model may word.** Without a model the page is made from set forms. With one, the model gets the facts under tokens and
   writes the tokens; XO puts the values in. A figure, a date or a name the model writes itself is marked as not found.
3. **Which record is meant is shown**, not assumed: the likeliest is taken, the others are one tap away. Where the request contradicts the
   record ("ready" where it says Collected), the page says so.
4. **What is not certain is left open.** A price that has varied is offered with its values. Cancelled rows are left out of a sum, XO says so,
   and one tap puts them in.
5. **A page is the writer's own** until they do something with it: send it (through the same approval as any message), copy it, take it as a Word
   file, keep its figures right (ADR 0127), or use it for everybody like this person, which is a workflow (ADR 0133).
6. **A page somebody used is a finished piece of work** (ADR 0135), once. One that XO sent is counted as the email it became. A draft nobody
   used counts for nothing.
7. **The audit log holds that a page was used and how**, never what it says.

## What it does not do

Invent a reason, an apology, an offer or a date. Write what only an authority can state, such as a certificate. Draw a poster: the words are
written, the artwork is not. Send by itself.

Evidence: `packages/drafts/test/drafts.test.ts`, `apps/api/test/drafts.test.ts`, `apps/studio/test/ui/drafts.test.tsx`.
