# ADR 0178: What did they change?

Date: 2026-12-29. Status: accepted (engineering).

## Context

A contract comes back "with two small changes". A maker of comparison software (who sells the alternative) had an 18-page contract compared in August 2026: its own
kind of program found 143 differences, ChatGPT named 11 when asked simply and 95 with a long instruction. It called Claude the strongest assistant it tried, without a
count, and wrote that moved text and changed numbering were still missed.

## Decisions

1. **A program holds the two against each other** (`packages/small-print/src/compare.ts`), paragraph by paragraph and word by word. What it says of the changes, put
   into the first paper, gives the second one letter by letter; that is tested, and it is why nothing is passed over.
2. **What counts comes first**: who has to do it or may, another figure, day or length with the difference counted ("16 days shorter"), what is new and what is gone. Then
   other words, moved paragraphs, other numbering, and marks only.
3. **What it does to the dates that matter is said as well**: until when it ran and runs, by when one had to tell them and has to now.
4. **Two files, or one file and the paper kept here.** A new version of a kept paper is known by its words and laid against the old one without being asked. Which is the
   newer one is read from the names and can be turned round.
5. **Each change can be asked about** with a tap, which puts it into a letter to them.

## What it does not do

It does not say whether a change is good or bad, and it does not write a counter-proposal.

## Evidence

`packages/small-print/test/reading.test.ts`: 2,000 papers changed by chance: the changes always give the second paper, and each one planted is told. Three pairs of
versions not seen before, with 20 changes counted by hand: 20 told on the first try, two of them as other words where a figure had changed; put right. 300,000
characters take 1.5 seconds.
