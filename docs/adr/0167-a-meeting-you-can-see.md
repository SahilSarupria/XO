# ADR 0167: A meeting is a table with everybody around it

Date: 2026-12-29. Status: accepted (engineering).

## Context

Notes are text, and a list of tasks is more text. Two things matter and are hard to see in either: what nobody has taken, and who has too much in front of them.

## Decisions

1. **A table** (`apps/studio/src/ui/meetings/Table.tsx`): people around it, a sheet in front of each for every thing of theirs, red where it is late, with a tick where
   it is done. **What nobody has lies in the middle.** One tap on it, one on a name, and it is given.
2. **One question at a time** with the line it is about, before anything else on the card.
3. **What was asked is all that is shown**: "What is still open?" gives the open things, and the table comes with one tap.
4. **Since last time** as a row of numbers that open: done, moved, decided differently, answered, still open.
5. **On Home** what is late comes first; "What is running?" holds meetings as well.
6. **A file dropped without a word is read in the conversation**: notes become a meeting, any other file is read for what it is. Before, such an answer stood beside
   the conversation and was gone with it.

## What it does not do

No board to be kept in order, no columns to drag things through, no picture of who spoke.

## Evidence

`apps/studio/test/ui/meeting.test.tsx`; walked in Chrome on a phone in both themes and on a desktop, with two to nine people around the table.
