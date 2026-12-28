# ADR 0157: Options from anywhere, and only what matters is asked

Date: 2026-12-28. Status: accepted (engineering).

## Context

Options come as they come: a table another assistant wrote, three quotes as files, a mail in which three people answered, a list kept in XO, one
sentence. And they never say the same things. An assistant that fills a gap with a likely value does so without a word (Vincent Schmalbach,
December 2026, on supplier quotes).

## Decisions

1. **Read by a program** (`packages/choosing/src/read.ts`, `facts.ts`, `align.ts`): tables, blocks, lines, sentences, papers with their places, a list
   kept here. "Minimum contract" and "minimum term" are one line, four weeks and a month are held against each other.
2. **Nobody said it, so it is open.** A gap is a dashed block as high as it could be. It is never filled in.
3. **Asked is only what could change the answer.** A gap whose every likely value leaves the first one first is shown and not asked. Otherwise: put
   in what you know, or let XO write to them.
4. **For how many is asked in the words of what is paid for**: "How many payments a month?" A year is taken where nobody says how long, and that is
   said.
5. **One question of another kind**: of the first two, with what each has over the other, which would you rather have? The answer moves what counts by as
   little as it takes to hold, and earlier answers still hold. Where none can hold together, XO says that something else counts.
6. **Said later is done**: "price matters most", "Tideway would do it for £780", "it has to be quiet", "leave the Mill out", "which has the longest
   guarantee?". What is not understood is given back in its own words.
7. **A figure from a paper leads to its place**: a tap shows the spot cut out of the page, and one more the page.
8. **A model helps at two places, if there is one**: it writes options that stand in long sentences as a table, and says a change again in plain
   words. The program reads what it wrote; a figure that does not stand in the text is not taken. It never says which one to take.

## What it does not do

English only. A photograph of a quote is read as well as the reader for pictures reads it (ADR 0144). A price that depends on a table of its own ("up to 50, then ...") is taken
at its first step. What stands in long sentences without a model is read in part.

## Evidence

68 texts with 178 options in five sets, each tried once before anything was repaired: 24 were right in everything. Of 421 things they said 252 were
read right, 153 not read and left open, 16 read wrong. All 68 are read as they stand in `options.json` now, so the next new one is the measure, not
these. Of 134 things said afterwards 93 were done right the first time, 11 wrong, one in part, 29 not understood and said so (`said.json`; 133
now). Of 89 messages 79 were taken for what they were (`asked.json`); two that asked for a poster and a menu were taken for a choice. Of five
quotes as files that nobody had tuned it for, four came to the right sum at once. Of 36,572 other sentences from the project's tests 22 were taken,
most of them bits of code or "A vs. B". All of it was written by the one who built the reader, and no live model was tried.
