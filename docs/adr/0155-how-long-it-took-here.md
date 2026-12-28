# ADR 0155: How long it took here

Date: 2026-12-28. Status: accepted (engineering).

## Context

People plan too short, and shown how long the same kind of thing took them before they are much less wrong (Lorko, Servátka and Zhang, 96
people: 492 seconds too short without it, 115 with it, where the work took about 1,090). An assistant knows how long things take in general, at
best. A business that has done it once knows how long it takes there.

## Decisions

1. **Counted, not told** (`packages/roads/src/past.ts`): from the day a step could begin to the day it was done, in plans that were really used.
2. **Shown where it matters**: at a step whose words are the same as one done before: "It took 6 working days in “First café”". A tap takes that
   length. After five steps with a length the whole is said too: "Here, steps took 1.4 times as long as planned", and one tap uses the times it
   really took.
3. **The same again**: the steps of a plan for another day, with nothing done yet, the same number of weeks before it.
4. **It stays with the business.** Nothing is pooled across customers. It goes when the plan goes, and each plan can be
   taken along as an Excel file.

## What it does not do

No forecast and no chance of making it: it says what happened. Not per person: how long somebody takes is not counted or shown.

## Evidence

`apps/api/test/roads.test.ts` (the same again a year on, with the times that were really taken), `apps/studio/test/ui/road.test.tsx`.
No business has done the same thing twice in XO yet.
