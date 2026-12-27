# ADR 0151: Asked when they can, the same again, and fair over time

Date: 2026-12-28. Status: accepted (engineering).

## Context

The hours of planning go into finding out who can when, and into doing it again next week with last week in mind. An assistant has neither: it
cannot ask twelve people, and each chat begins with nothing.

## Decisions

1. **"Ask them when they can"** sends each of them the page of their own (ADR 0147) with the days of this plan to tap. What they say counts for
   this plan; whoever has not answered goes by what the list says; the list itself is left alone. The plan is worked out again when a person taps
   "Use what they said".
2. **The same again**: the next week, the next turns, other pairs, with the same rules.
3. **Used plans are history.** Who had more before has less now, those who sat together sit with others, turns go on where they stopped. The card
   says how many plans it counts.
4. **A plan becomes one that counts when a person uses it.** It stands on Home while it runs, and counts as one finished piece of work (ADR
   0135), whatever is changed in it later. The letters that tell people their part do not count beside it.
5. The plan is taken as an Excel file as well: the board, each one's part, and rows to go on with.

## What it does not do

No plan makes or changes itself. History is counted from plans used in XO; what was before that is not known. Nothing is compared between
businesses.

## Evidence

`apps/api/test/placing.test.ts` (asked on real pages, nobody heard twice, the list unchanged, the same again), `apps/studio/test/ui/placing.test.tsx`,
and walks in the browser to the end of each path, on a phone in dark and light and on a desktop.
