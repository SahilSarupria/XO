# ADR 0125: Bringing again, and giving back

Date: 2026-12-26. Status: accepted (engineering).

## Context

People do not change assistants in a day. For months they use one, the other and XO. A download brought once (ADR 0122) is old a month
later, and going through all of it again is work nobody does. And an assistant that cannot sign in (ADR 0123) needs a copy of what the team
knows, which is wrong from the day the original changes.

## Decisions

1. **A later download shows only what is new**: not what the team remembers already, and not what the person passed over the last time.
2. **What was passed over is remembered as marks, never as lines.** The browser makes them: the first eight characters of a hash of the line
   and a value of the person's own. XO never sees the line. A mark is short on purpose: it says "seen before", and is a poor proof of what was
   seen. One press shows everything again.
3. **Work XO can do that is still asked for elsewhere is shown**, with how often since. That is the measure of whether anybody let go, and
   the next step is to compare the two (ADR 0124). It is worked out in the browser, like everything about a download.
4. **Copies go out in the open Agent Skills format**, a folder for each way of doing something and one with the lines. The format is read by
   Claude, ChatGPT and others and is looked after by a foundation, not by one maker.
5. **The original stays here.** A copy carries a label: what it is a copy of, and a mark of what it said. So XO can say which copies are out
   of date, and when one comes back changed, it shows the change and asks. The one before is kept.
6. **Lines somebody has to look at first are left out of a copy** (ADR 0126): a copy cannot be told of a doubt later.

## What it does not do

Put a skill into an assistant: the person uploads it. Notice a change made there before the person brings a download or the file. Match a
request to work that uses none of its words.

Evidence: `apps/api/test/memory-stays-true.test.ts`, `apps/studio/test/arrivals/again.test.ts`, `apps/studio/test/ui/side-by-side.test.tsx`.
