# ADR 0162: Calculators of the team, with its own figures, and Excel that goes on working

Date: 2026-12-29. Status: accepted (engineering).

## Context

A calculator made in a chat belongs to one person and to one conversation. Its rates are typed in once and grow old.

## Decisions

1. **Keep it under what one would say**: "Price a job". From then on "price a job: 8 hours, £120 materials" is a sum of its own, and the calculator stays as
   it is (`apps/api/src/sums/service.ts`).
2. **A number can come out of a list here**: "average hours in Jobs". XO looks it up again each time, says from which list and how, and what it was before.
   Typed over, it is looked up no more.
3. **Excel with formulas** (`file.ts`): the numbers in cells of their own, every line a formula, and what was turned round is a formula too.
4. **An assistant uses them** instead of its own guess: `our_calculators` and `work_out` (`apps/api/src/inside/tools.ts`).
5. **A kept calculator is one finished piece of work**, once. Trying numbers is none.

## Evidence

`apps/api/test/sums.test.ts`. 758 workbooks, made of every sentence, formula and change of the tests, were worked out anew by LibreOffice with the kept results
taken out: all 3,785 cells were the same.
