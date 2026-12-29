# ADR 0174: Nothing goes stale unseen

Date: 2026-12-29. Status: accepted (engineering).

## Context

A list is asked more often than it is read: what is ready, who still has something of ours, what is late. And what nobody has touched for weeks is what nobody sees.

## Decisions

1. **Questions are answered from the lines** (`packages/tracks/src/asks.ts`), in any conversation and by any assistant that is signed in for a person: one thing and
   where it stands, those of a stage, what is late, due or new, how many, what a column adds up to. The lines it is about are shown with the answer.
2. **A question need not name the list.** "What is ready?" and "is the lamp done?" find it by its stages and its lines, once nothing else took the question; every word
   has to be one the list knows. Of two lists the one whose whole name was said is meant; where it stays open, XO asks.
3. **Late is told by the day that counts; still by the list itself** (`stand.ts`): longer in a stage than such lines usually are, or three weeks without a word.
4. **It stands on Home only while something needs somebody.**
5. **The rest of XO works on the same list** (`apps/api/src/tracks/list.ts`): pictures, letters, watches, jobs and reminders see its lines as rows, as they are now.
6. **A tracker that was used in a month counts as one finished piece of work** (ADR 0135), however many lines it has. Whoever only has a link needs no seat.

## What it does not do

No figures on how fast or how well a person works, no forecast, and nobody is written to by itself.

## Evidence

`packages/tracks/test/reading.test.ts`, `apps/api/test/tracks.test.ts`. Eleven short questions that name no list: 3 were answered when they were first tried. Now 8
are, and the other 3 ask which of two lists is meant. Of 3,106 texts kept with the other readers 4 are such a question by their words.
