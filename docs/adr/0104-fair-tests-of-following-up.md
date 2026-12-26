# ADR 0104: Fair tests of how a ledger follows up

Date: 2026-12-26. Status: accepted (engineering).

## Context

XO could show what changed while it worked (ADR 0102) but not what it caused. Anyone can write a better-sounding reminder; whether it
brings in more money from this business's customers is known only by trying both, on cases chosen by chance, and waiting. That takes
being the system that acts, waits and sees the money, for months.

## Decisions

1. **Two ways, chosen by chance.** A way differs in when the first reminder goes, how soon it is repeated, its words, or in sending
   nothing at all. Sending nothing is what shows how much following up brings in.
2. **Alike cases in pairs, one to each way.** Cases ready when the test starts are paired by size; later ones in the order they open.
   Which way each goes is drawn from the test's own seed and the case's place in the log, so it can be worked out again and nobody can
   choose it.
3. **The way is part of the follow-up policy.** Drafts obey it: a case told to wait is `held`, a draft for it is refused, and the
   wording and timing the test compares cannot be changed while it runs. Every reminder still needs a person's approval, or a permission
   (ADR 0105).
4. **Every case is counted where chance put it**, also when a person followed up otherwise; how many is shown beside the result.
5. **The result is shown once, at the end**: two days after the last case's window. While it runs only the number of cases is shown. A
   test stopped early has no result.
6. **It may say it cannot tell.** The comparison is a randomisation test on the pairs, better only when chance alone would show as much
   less than 1 time in 20, with the money the better way brought in and the range it lies in. Before it starts, it says the smallest
   difference a test of each size could show and how long it takes to fill.
7. **A person puts the winner to use**, once. Sending nothing is never offered as a way to adopt.

## Why the arithmetic is trusted

On simulated tests with no difference it named a winner in 1 to 3 of 100; its range held the true difference in 94 to 96 of 100; and it
found a difference of the size it said it could spot in 72 to 85 of 100. The package is plain code: no model decides who won.

Evidence: `packages/fair-tests/test`, `packages/ledger/test/promises-and-ways.test.ts`,
`apps/api/test/promises-and-fair-tests.test.ts`, `apps/studio/test/ui/following-up.test.tsx`.
