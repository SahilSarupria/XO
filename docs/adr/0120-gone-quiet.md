# ADR 0120: Gone quiet

Date: 2026-12-26. Status: accepted (engineering).

## Context

A customer who leaves seldom says so: the orders stop. Nobody notices what does not arrive, and an assistant that is asked questions is
never asked this one. XO holds the days of every line for years, so it can.

## Decisions

1. **How often work comes from a company is read from the days of its lines** in each ledger. Nothing else is stored.
2. **Only a rhythm is watched.** With fewer than five days, or where the longest gap is more than 2.2 times the usual one, XO says nothing,
   and the screen says how many companies that is.
3. **Quiet is 2.25 usual gaps, or 1.5 times the longest one, whichever is later**, over the last twelve; a little more where few are known. A
   monthly customer is named when the second month in a row has passed. On simulated companies over a year, steady ones had no false alarm,
   ones that skip a month in ten had one in about 1% of cases, and of those that buy at random 12% of their gaps were watched at all.
4. **Nothing is missing from a stretch nobody has recorded yet.** How far a ledger reaches is the second latest day any company in it has.
5. **A stretch that was empty a year before as well is said as such.**
6. **A person says what happened**: they left, a pause, the season, or something else, in their own words. XO then stops naming the company,
   for good if it left. The reasons are kept: over the years they are why companies leave.
7. **New work brings a company back by itself**, beside what was written when it stopped.
8. **No score and no message.** XO does not say who will leave, and writes to nobody.

## What it does not do

See work that never reaches a ledger. Notice a company that buys less each time but as often. Say why.

Evidence: `packages/rhythm/test` (keeps the measurement of false alarms), `apps/api/test/asked-from-outside.test.ts`,
`apps/studio/test/ui/questions-quiet.test.tsx`.
