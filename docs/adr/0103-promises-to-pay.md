# ADR 0103: What somebody promised to pay

Date: 2026-12-26. Status: accepted (engineering).

## Context

A reply that says "we will pay on Friday" moved a case to "promised" and was then forgotten: the next promise from the same company
was taken as if it were the first. A day given on the other company's own page (ADR 0101) or on the phone had nowhere to go. A
business plans its own payments on these days, and knows only from memory whose word holds.

## Decisions

1. **A promise is an event in the ledger's own log** (`expected.promised`): which line, by when, who took it down and where it came
   from: a reply, the other company's answer on Both sides, or a person here. An agreed line on Both sides may carry the day it will be
   paid; it counts once a person takes the answers in, like every answer there.
2. **What became of it is worked out, not entered**: waiting, kept, paid late, moved to a later day, or not paid. Money counts by the
   day it came, and two days' grace cover a transfer that takes time to show. A line disputed, reversed or written off since is not held
   against anyone.
3. **A promised line is not chased** until its day and the grace have passed. Then the case says the promise was broken.
4. **A company's word is worth what it kept.** Nothing is said before three promises have finished; two in three kept or better is a
   word to plan on. The words give the count and how late the late ones usually came, never a score.
5. **Goals use it.** What is promised, and how far that word goes, is the reason a company holds a goal back, and the next step follows
   from it: wait, or ask them to confirm the day.

## Not done

XO does not predict when an invoice will be paid. Accounting products offer that already, and a forecast nobody can check is worth less
than a count of what was said and done. Nothing about a company's record leaves the workspace or is pooled with other customers' records.

Evidence: `packages/ledger/test/promises-and-ways.test.ts`, `apps/api/test/promises-and-fair-tests.test.ts`,
`apps/studio/test/ui/following-up.test.tsx`.
