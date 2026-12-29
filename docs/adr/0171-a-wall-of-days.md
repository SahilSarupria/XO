# ADR 0171: A wall of days

Date: 2026-12-29. Status: accepted (engineering).

## Context

A log is a long table nobody looks at. Three things matter: was it done, was something odd, and what came of it.

## Decisions

1. **A tile for each day** (`apps/studio/src/ui/routines/Wall.tsx`), five weeks at a glance: a tick, a mark where something was odd, half where it was begun, a dash
   where nobody came. Sign and colour say the same. One tap opens the day, with what is worth a look first and the rest behind one line.
2. **A reading is a line against its limits**, with every figure in a table for whoever cannot see it.
3. **What was raised stands as said, with a place for the answer beside it.**
4. **Steps are signs**: what a step is answered with is a picture that is tapped to be changed.
5. **For each new one a ring that closes**, with a link of their own.
6. **What was asked is all that is shown**, as in ADR 0167. On Home stands what is to be done today, what was left and what was raised.

## What it does not do

No editor to be learned, no board to be kept in order, no ranking.

## Evidence

`apps/studio/test/ui/routine.test.tsx`; walked in Chrome on a phone in both themes and on a desktop, with four weeks of days checked by hand against what was put in.
