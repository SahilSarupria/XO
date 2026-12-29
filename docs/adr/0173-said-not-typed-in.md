# ADR 0173: Said, not typed in

Date: 2026-12-29. Status: accepted (engineering).

## Context

A tracker is wrong from the day somebody forgets to open it. News is there, but it is in what people say: "Tom brought the projector back".

## Decisions

1. **What is said is put where it belongs** (`packages/tracks/src/said.ts`): a new line, a stage, a day, another person, a note. It works on the card, in the
   conversation, and in any other conversation where the thing itself is named.
2. **Which one is meant is found by its words** (`find.ts`), by its number, or by who it belongs to. A word half the lines share counts little. Where two fit alike, a
   person points at one, and what was said is done to that.
3. **Words for a stage are learned.** "It is with the courier" where no stage is called so: XO asks where it is now, and knows it next time.
4. **A line is read out of a sentence** (`line.ts`): each part goes where its kind belongs, and what found no place is kept as a note, in the words it was said in.
5. **Each change can be taken back with one tap**, and says who made it and by which assistant.
6. **What belongs to something else is left alone.** While a plan, a letter or a meeting is spoken of, only words that name the list are taken for it. A table that is
   pasted is not taken for a line.

## What it does not do

It is not told by mail or by a message in another app. It does not guess which of two is meant.

## Evidence

`packages/tracks/test/reading.test.ts`: 89 sentences for eight trackers, written by the one who built the reader and read once before anything was changed: 55 did what
was meant, 15 did something else, which stands on the card and can be taken back, 19 were only noted or done in part. Of 3,106 texts kept with the other readers one
is taken for news by a tracker that is in use. `apps/api/test/tracks.test.ts`.
