# ADR 0160: A sum is named quantities, worked out by a program, and can be turned round

Date: 2026-12-29. Status: accepted (engineering).

## Context

"How many tickets cover it", "what do I charge", "what is left" are among the first things people take to an assistant. What comes back is a sentence or a
small page: nobody sees which figure is which, another price means asking again, and the figure itself was written by a language model.

## Decisions

1. **A sum is quantities and lines** (`packages/reckoning/src/model.ts`): each number has a name, a unit, what it is paid for, and the words it came from;
   each line is an expression over them. A program works the lines out (`work.ts`). Nothing in it was calculated by a model.
2. **It turns round.** Any quantity can be the one that is found: "71 tickets at £12", "what price for 70 people?". What is straight in the quantity, or
   straight in one divided by it, is solved in one step; the rest by halving. Where there are only whole ones, it is the first for which the goal holds.
3. **What moves it most** is each quantity a tenth more and a tenth less, against the longest of them.
4. **The curve** along each quantity is worked out here, point by point, with its words. The screen only goes from one point to the next.
5. **What it is made of** comes as bars: the parts of a total, what comes in beside what goes out, one against another.
6. **In Studio** the answer stands large; below it a slope that is pulled, with the point where short turns into left over; tiles with a little more and a
   little less; and on each tile whether it was read as coming in or going out, so that a wrong reading is seen at a glance.

## What it does not do

No forecast of how customers react, no price it recommends, no loan, tax or investment advice, no spreadsheet editor.

## Evidence

`packages/reckoning/test/work.test.ts`: 400 made-up sums against what the language itself makes of the same expression; turned round, the number that is found
holds and one fewer does not. `apps/api/test/sums.test.ts`, `apps/studio/test/ui/sum.test.tsx`.
