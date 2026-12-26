# ADR 0109: What was agreed, held against every line

Date: 2026-12-26. Status: accepted (engineering).

## Context

A ledger knows what was asked for and what came. It does not know what should have been asked for. When a line is recorded at an old
rate, or paid below the agreed one, nothing is overdue and nobody is chased, so the money is lost quietly. Any model can read an
agreement. Holding every line, for years, against the rate that was in force on its day takes a record that stays.

## Decisions

1. **A rate is a dated record, not a setting.** It holds from a day, for one company, or for its references that start in one way. It is
   a per cent of a line's base, or an amount for each unit. A new rate starts on its day; one recorded by mistake is withdrawn and stays
   on record as withdrawn.
2. **Each says where it comes from**: words in a document, which must be there and state the rate; the business's own lines, confirmed by
   a person; or a person's word. For a document XO lists every per cent it states with the words around it, and a person picks. XO does
   not decide what a clause means.
3. **What history shows is a question.** XO offers the rate most of a company's lines carry and says that a rate wrong from the start
   looks the same.
4. **Every line is held against the rate of its own day**, old lines too: asked for too little, paid too little, asked for too much. What
   is simply not paid yet is not counted; it is followed up as before.
5. **It counts nothing where there is doubt**, and says why: no base, no day, a rate that changed inside the month, or within 120 days
   of a due date when the line has no month; a line in dispute, written off or reversed. A short payment is a lower rate only when the
   payment's own paper says so, or when the company paid two lines or more at the same round rate; one short payment may be a part of
   what is owed, and is followed up as such.
6. **What was asked for beyond the agreement is shown too**, to the business alone.
7. **A person asks.** The letter goes through the one governed path (ADR 0076): approved, to the ledger's contacts, checked against the
   ledger as it goes. A person can say instead that they asked themselves. An open question is kept to what is still short, every hour;
   a reconciliation does not end it, and it never enters a fair test or an earned permission.
8. **A goal can be about it**: money short of the rates agreed, down to nothing, with the company to ask next.

## What it does not do

Read a contract's meaning, tiers, minimums or bonuses. Change the ledger's own amount: the line keeps what it was recorded with, so money
that comes in by the agreement shows there as more than expected, and a person matches it.

Evidence: `packages/agreements/test`, `packages/ledger/test/agreed.test.ts`, `apps/api/test/agreed-know-how-results.test.ts`,
`apps/studio/test/ui/agreed.test.tsx`.
