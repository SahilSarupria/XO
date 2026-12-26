# ADR 0127: Finished documents that say when they are not true any more

Date: 2026-12-26. Status: accepted (engineering).

## Context

What a business makes with an assistant stays with that assistant. A download from Claude lists newer documents as links and not as text, and
the links are not to be relied on once the account is closed. And a finished document is true on the day it was made: the sheet it came from
is corrected a week later, and the report, the letter and the price list go on saying the old figure. Some assistants offer pages that read
their data again each time. An ordinary document that was sent, printed or filed is not one of those.

## Decisions

1. **A finished document is kept as the file it is**, whoever made it and with what: Word, PowerPoint, Excel, a web page, Markdown, text, CSV
   or PDF. It is not made anew in a format of XO's.
2. **XO works out where each figure came from** (`packages/made-from`): one cell, a total, an average, a count, the highest, the lowest, a
   share, narrowed by what the words around the figure say (a name, a month, a year), or the same figure in a sentence of another document.
   No model takes part. The words around the figure have to name the same thing; a figure that only happens to be equal is not claimed.
3. **What cannot be told is said to be unknown.** Where two places fit and would say different things today, both are shown and neither is
   ticked for the person.
4. **When a newer version of a source comes, every figure is worked out again** in its place, and written the way the old one was: the same
   currency sign, grouping, decimals and date form. A document with a figure that is not true any more is on Home and in the morning's brief.
5. **A person puts it right.** They tick the figures; the file is changed in those places and nowhere else, and the version before is kept.
   Nothing changes by itself. "It is right as it is" is kept too, and XO asks again only when the source says yet another thing.
6. **Some documents are records of their day.** Marked as one, nothing in it is out of date.
7. **An assistant can hand a finished document over** (`keep_finished_document`, ADR 0123). It waits until a person here keeps it. Everybody's
   assistants are told which figures in a kept document are not true any more.

## How well it does it

3,000 made-up documents about made-up tables, changed afterwards: 28,603 figures. 14,203 of them became wrong, 13,895 were found with the
right new figure (97.8%), none was given a wrong new figure, and none of the 14,400 that had not changed or came from nowhere was called wrong.
In six real documents of this repository, 18 of 225 figures could be traced, and none was called wrong. Real prose names its sources less
clearly than made-up prose, so the share that can be traced in a customer's documents has to be measured on theirs.

## What it does not do

Change wording: "rose", "the most", "its best month" are the writer's. Trace a figure that compares two times ("12% more than in May").
Correct a PDF, which can only be read. Change a cell that holds a formula in a spreadsheet, which works itself out.

Evidence: `packages/made-from/test/made-from.test.ts`, `packages/made-from/test/measure.ts`, `apps/api/test/finished-documents.test.ts`,
`apps/studio/test/ui/finished-moving-mail.test.tsx`, `apps/studio/test/arrivals/made.test.ts`.
