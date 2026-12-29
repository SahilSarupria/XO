# ADR 0172: Things that are kept track of

Date: 2026-12-29. Status: accepted (engineering).

## Context

"Make me a tracker for repairs" is one of the first things people ask an assistant for. What they get is a page or a table that somebody has to open, own and keep
true. In a published survey, keeping what is there up to date and typing it in were the two things people found hardest about such systems.

## Decisions

1. **A tracker is a list with a way each thing goes** (`packages/tracks/src/model.ts`): what is known of each, the stages it passes, and what was said of it with who
   said it and when. It is no table editor.
2. **One sentence is enough** (`read.ts`, `wanted.ts`): what it is about, the columns, the stages, the day that counts, whether people outside may add one. Read by a
   program, with no model; the same sentence gives the same tracker.
3. **What was not said is said to be XO's idea.** Stages nobody named are shown as a guess; columns such lists often have stand beside it to be tapped
   (`lexicon/usual.ts`, kinds of things any business has). Words nothing was made of are listed as not used.
4. **Where the words do not settle it, the workspace's model reads them once** (`apps/api/src/tracks/model.ts`), and only what stands in the sentence counts; the rest
   becomes an idea.
5. **One that is there already is brought** (`bring.ts`): a pasted table, a spreadsheet, a list of XO, or the page an assistant made, as a file or as its code. The code
   is read as text and never run. Values the page works out as it runs are counted and said to be missing.
6. **Nothing opens before a person has looked at it**, and each change of its make-up is said or tapped and can be taken back.
7. **No passwords, codes or card numbers** are kept on any list, and a column that holds them is left behind when a tracker is brought.

## What it does not do

No scores for people, no template for one trade, no formulas.

## Evidence

`packages/tracks/test/reading.test.ts`: 196 requests in five sets, all written by the one who built the reader, each set read once before anything was changed for it:
7 of 34, 7 of 28, 8 of 28, 16 of 28 and 14 of 30 were set up as meant. Of the last 30, 9 more needed one change that is seen on the card before it opens, and 7 were
not understood. Ten tables and pages it had not seen: 5 read right, 3 with something missing and nothing said of it, 2 not read; all ten are read now, and 6 more.
None of the texts kept with the other readers is taken for a wish for a tracker. The model's part was tried with one made for the test only.
