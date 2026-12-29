# ADR 0170: What the days show, and what they speak for

Date: 2026-12-29. Status: accepted (engineering).

## Context

In millions of checks one seller of audit software counted, five in six found nothing. A list that never finds anything, or a step that is always left out, stops being
read. The days themselves show it.

## Decisions

1. **A day is done, done with something odd, begun, or not done** (`packages/routines/src/wall.ts`). A weekly list that was left can be done until it comes round again.
   What was done under an older version is shown with the steps it had.
2. **Questions are answered from the days, in any chat** (`apps/api/src/ask/routines.ts`, `service.ts`): "did anyone check the fridge yesterday?", "what was left out last
   week?", "how do we close?". An answer says who did it, when, and what was read.
3. **A figure said in any chat is a reading**, where one list that is in use has it. Where several lists fit alike, as the fridge when opening and when closing, XO
   asks which one is meant and one tap answers. Two lists in use never have the same name: the second is called "Closing 2".
4. **It gets better with a yes.** A step left out most of the time, or always on one weekday; a check that was ticked twenty times and never found anything; limits that
   do not fit; too many steps. One suggestion at a time, with its figures; a no is kept.
5. **Any assistant may hand a list over and ask** (`keep_routine`, `our_routines`). A person looks it over before anybody can open it.
6. **Everything leaves as an Excel file**: a row for each time, a column for each step.
7. **A month in which a list was gone through to its end is one finished piece of work**, once for each list, however often it was.

## What it does not do

No figure of a person: not how fast, how often or how well. Nothing about a list changes by itself.

## Evidence

`packages/routines/test/routine.test.ts`, `apps/api/test/routines.test.ts` (four weeks of made-up days).
