# ADR 0152: A plan that lives until the day

Date: 2026-12-28. Status: accepted (engineering).

## Context

An assistant writes a good plan in half a minute. Then it is a text in a chat: it has no place of its own, nobody ticks it off, nobody hears of
it, and when something slips the dates have to be worked out again by hand. Guides tell people to copy it into a board or a spreadsheet.
What helps a team is the same plan on the day it goes wrong: what moves with it, and which one change still makes the day.

## Decisions

1. **One small model** (`packages/roads/src/model.ts`): steps with people, a length or days that were given, what each waits for, and a day it all
   leads to. Working days are the business's own; days it is closed are left out.
2. **Every day is worked out, none is kept** (`look.ts`): from the front, when each step can be done; from the day backwards, when it has to be.
   The difference is what it can spare. What is for the day itself or for the day before it holds nothing up. When only that is left, the
   plan is "ready for the day".
3. **What still makes the day is searched for, not advised** (`ways.ts`): a step shorter, two at the same time, one earlier, one left out,
   weekends too, another day; alone first, then two together. Each is put into the plan and worked out again before it is shown, and none is done
   without a tap. What was guessed about the order is tried before what somebody said.
4. **Nothing changes by itself.** A person says or taps; XO says what moved in a sentence; one step back takes it back. A step that is not done
   by its day is said to be due, and the rest moves on the picture, not in what was agreed.
5. **The rope** (Studio): from today to the flag. It hangs while there is time, is tight when there is none, and runs over the flag, in red and in
   words, when it is too late. The steps that hold the day are knots in it.
6. **A plan somebody uses is one finished piece of work** on the meter; looking, asking and changing are not.

## What it does not do

No odds, no forecast, no score of who is slow. No costs. No levelling of people who have two steps on one day: the card says how many steps
each has open. No entries in anybody's calendar.

## Evidence

A second program that counts day by day finds the same days for 1,500 made-up plans, some of them half done. In 500, slipping by exactly what a
step can spare makes the day and one day more does not. In 900, every way shown makes the day when it is worked out again, and none that one
could find alone (a step in one day, one left out, one that does not wait) is missing (`packages/roads/test/road.test.ts`).
`apps/api/test/roads.test.ts`, `apps/studio/test/ui/road.test.tsx`.
