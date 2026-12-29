# ADR 0177: The day, and how it was counted

Date: 2026-12-29. Status: accepted (engineering).

## Context

"Three months' notice" helps nobody in October. What helps is the 31st of October, in time. In a study of November 2026 a small model that wrote down what is counted from
where, with a calendar doing the counting, was right on 90% of the deadlines both ways answered, against 61% when it answered directly. Its errors on contracts were
hardly ever sums: they were in which day the counting starts from.

## Decisions

1. **Lengths of time become days** (`times.ts`, `term.ts`, `stand.ts`): notice, renewal, "within 14 days of the date of this letter", "28 days after it ends". Counted
   by a program with months of their true length.
2. **Each worked-out day says what it was counted from**, and that can be changed by a tap or by saying so: "it started on 1 March". All other days follow. Where the
   paper does not say when it starts, XO asks and shows no day.
3. **"Nothing found on it" is an answer.** For cost, a higher price, the end, the way out and being late the card says when nothing was found. It does not say that
   the paper says nothing: it may be there in other words.
4. **Asked in everyday words it answers with the sentence** (`seek.ts`, `asks.ts`), or that nothing was found; on the paper at hand, and in any later conversation by
   a word of its name. Where two papers fit, XO asks which. An assistant asks with `our_papers` and hands one over with `keep_paper`; a person keeps it.
5. **A kept paper comes up on Home by itself**: the last day to give notice 45 days before, a duty 14 days before, until it is ticked off. All its days go into one's
   own calendar as a file.
6. **A letter back is a draft** (ADR 0136): questions about what the paper leaves open, an answer, or notice with the day it takes effect. A person reads, changes and
   sends it. Nothing is signed and nothing sends itself.
7. **A kept paper counts as one finished piece of work** (ADR 0135). Reading, comparing and asking cost nothing.

## What it does not do

Holidays, working days of a country and what a law adds to the paper are not known; the card names the day that follows from the words.

## Evidence

`packages/small-print/test/reading.test.ts`, `apps/api/test/small-print.test.ts`. Start, end and notice of 28 contracts: 16 right on the first try, all 28 now. 96
questions in everyday words, each asked in a new conversation with six to eight papers kept: 51 were answered right on the first try, 15 were answered with something
else without a word, and 30 were not answered. Now 93 are answered and none wrongly. All were written by the one who built it.
