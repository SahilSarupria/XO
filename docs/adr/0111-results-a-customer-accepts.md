# ADR 0111: Results a customer accepts

Date: 2026-12-26. Status: accepted (engineering). Whether XO charges for results, and how much, is the owner's decision and is not made
here.

## Context

Buyers say they would rather pay for results, and few vendors can price that way, because nobody can say which money the software
brought in. XO can say it for some money: it holds what was agreed, when it was asked for, when it came (ADR 0109), and what chance
alone would have given (ADR 0104).

## Decisions

1. **Two kinds count, and nothing else.** Money below an agreed rate that came in after it was found and asked for, beyond what was
   coming anyway; and what the better way of a finished fair test brought in, at the low end of its range. Money is never in both.
2. **Coincidence is shown beside it.** What came within 14 days of a reminder is listed as not counted, with why.
3. **The customer accepts.** Each line is accepted, or struck out with a reason, by a person who signed in, never by a key, a service or
   XO. What nobody accepted is not a result.
4. **A month is closed once**: after it ends, when every line is decided and the months before it are closed. Its lines, what was said and
   the totals are sealed.
5. **A closed month stays.** Money that goes back is taken off the next open month, and money found on record later is added there, each
   once.
6. **A plan may charge a share of what is accepted, up to a cap a month** (`results` in the plans file: `sharePercent`, at most 50;
   `capAMonth`; `currency`). The plans XO ships with set none. A month that gives back more than it brings costs nothing, and the rest is
   carried. XO says what it comes to; it takes no payment.

## What it does not say

That these are all the results. Time saved, mistakes avoided and money kept from being lost are real and are not here, because XO cannot
show them.

Evidence: `packages/results/test`, `apps/api/test/agreed-know-how-results.test.ts`, `apps/studio/test/ui/agreed.test.tsx`.
