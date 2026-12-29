# ADR 0175: Where is mine?

Date: 2026-12-29. Status: accepted (engineering).

## Context

Whoever waits for something asks how far it is, and somebody has to stop and look. Half of the people in a large survey said that asking somebody is the only way to
get what they need to know.

## Decisions

1. **A tracker is seen as stations on a line** (`apps/studio/src/ui/tracks/Rail.tsx`) with a dot for each thing that is there; what is late has another colour and
   what has stood still is hollow. An ending where it came to nothing looks different from one that worked out. On a phone one station is open at a time and a card is
   swiped or tapped on to the next; where there is room every station has its cards under it.
2. **One box takes a new line and the news of one.** Filling in field by field is there for whoever likes it.
3. **People outside add one by a link or a square to scan** (`apps/api/src/tracks/page.ts`), with no account and no script. What they are asked is what the tracker
   needs of them; a note, a price or anybody else is never shown.
4. **Each gets a page of their own that says where theirs stands**, the day it is meant to be ready by, and what was said to them; they can ask something on it, and
   the answer stands there. It shows the stages it was in and those it can still reach.
5. **The link can be closed or changed with one tap**; the old ones then open nothing.

## What it does not do

A link does not prove who somebody is. Nobody gets a message when something moves: a letter is drafted, and a person sends it.

## Evidence

`apps/studio/test/ui/track.test.tsx`; `apps/api/test/tracks.test.ts`; walked in Chrome to the end on a phone in both themes and on a desktop, and the pages for people
outside with scripts switched off.
