# ADR 0112: Work that comes back, and what shows it was done

Date: 2026-12-26. Status: accepted (engineering).

## Context

Much of what a small business must do comes back: a return every month, a renewal every year, a report somebody waits for. A chat answers
when it is asked. It does not remember that nobody asked this month, and it does not hold what shows that last month's was done.

## Decisions

1. **The days are the ones people give.** How often, by which day of which month, from when. XO holds no calendar of any law, tax or
   trade, fills in no date, and says so on the screen. A wrong date from XO would cost the business a penalty.
2. **Something shows it was done.** A due date says whether a person's word is enough, or only a document that holds certain words. XO
   checks that the words are there. It does not judge whether the document is genuine.
3. **The day counts, not that it was done.** One done after its day is recorded as done late. The due day at the time is kept with it, so
   changing the terms later does not change what was kept.
4. **A moved day needs a reason**, and applies to one period. So does "not needed this time".
5. **Somebody keeps it.** They see it on Home and in the daily brief. Whoever manages the workspace hears of a colleague's only once it is
   late, and of any that nobody still here keeps. It is an item in a handover (ADR 0110).
6. **A goal can be about it** (ADR 0102): the share kept on time over a year, or how many are late now.
7. It is searched, corrected and erased with other data about a person, and goes out with everything else (ADR 0108).

## What it does not do

Know what a business must file, file it, or send a reminder to a phone. It reminds on Home and, for those who turned it on, in the brief.

Evidence: `packages/duties/test`, `apps/api/test/due-dates-and-practice.test.ts`, `apps/studio/test/ui/due-dates.test.tsx`,
`apps/studio/test/ui/home-due.test.tsx`.
