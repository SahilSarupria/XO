# ADR 0115: Exceptions with their reasons

Date: 2026-12-26. Status: accepted (engineering).

## Context

A rule can ask for a person (`review`, V10). Until now the row was named and left there: whoever looked at it did the work somewhere else,
and the reason stayed in their head or in a message. The next person met the same rule and started from nothing. Systems of record keep
that a thing is so, not why it was allowed.

## Decisions

1. **A row a rule left is decided in XO, with a reason.** Go ahead or no, in the person's own words. XO never writes or guesses a reason.
2. **A go-ahead covers exactly that row.** The same values, under the rule as it is worded now, for 90 days unless another number is
   given. Anything changed in the row, or in the rule, asks again. XO does it in the next run, under the same approval as everything else.
3. **A no is kept too.** The row is not asked about again while it stays the same, and the run says who said no and why.
4. **Only a rule that asks can be set aside.** One that forbids is final (V10).
5. **The next time, the nearest earlier decisions come first**: the same company, then the nearest facts, then the latest, with how often
   the rule was set aside. They are shown. They decide nothing.
6. **Decisions show a better rule.** After five or more, with eight in ten going ahead, XO looks for the smallest change (one number, or
   one company left out) that would not have asked in any case that went ahead and would still have asked in every case refused. Where
   there is none that fits in a sentence, it offers none. A manager takes it; no rule changes by itself.
7. **A decision can be taken back**, and stays on record as taken back.
8. **A row that lacks what the rule needs is asked about**, and the screen says what is missing.

## What it does not do

Cover rules met outside a workflow built from a goal. Learn reasons from chats or emails. Say that a decision was right: it says what was
decided and why, and a person reads it.

Evidence: `packages/precedents/test`, `apps/api/test/exceptions-accounts-companies.test.ts`,
`apps/studio/test/ui/exceptions-companies.test.tsx`.
