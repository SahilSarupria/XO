# ADR 0124: Side by side, until somebody lets XO take over

Date: 2026-12-26. Status: accepted (engineering).

## Context

Setting work up is not the last step of moving it. The last step is letting go of the way it is done today, and people let go of something
only when they have seen the new way be right. Checking costs time, so it is put off, and both ways go on for ever. Accountants and engineers
know the answer: run both for a while and compare. Nobody does that with an assistant's answers, because the two never look alike.

## Decisions

1. **The person goes on as before and hands over the result they have**: pasted, as a file, or handed over by the assistant itself (ADR 0123,
   `compare_with_xo`). XO works out its own for the same day in the runtime's preview (G4): nothing is sent, changed or called.
2. **No model compares them** (`packages/side-by-side`). A result is read by its shape: a table, cells of a sheet, a CSV, a list. Columns are
   paired by their headings and by what they say of the same row, corrected for what would agree by chance. Rows are paired by what names
   them. ₹1,20,000 and 120000.00 are the same, so are 3 Jan 2026 and 2026-01-03, and a longer form of the same name. What could not be
   compared is listed, and wording is never judged.
3. **Only what differs is shown and kept.** Neither result is stored, and XO's own working is removed. A difference names its row, its column
   and the two values.
4. **A person says who was right**: XO, the other, or that it makes no difference. The assistant that handed its result over hears what
   differs and is told not to decide.
5. **XO counts, and does not decide that it is ready.** So many times in a row as the person asked for, without a mistake of its own. The same
   two results again count once. A changed workflow starts the count again and goes on being compared.
6. **Until then it starts nothing for real**, by a person, a schedule, an event or an assistant, and nobody can switch that on by the way.
   This is asked for a workflow that never ran, and offered for one in use.
7. **A person lets it take over**, from the next time on. Documents that came until then count as dealt with, so nothing is done twice.
   Approvals and sending stay as they are set. Letting it take over earlier than asked is possible and written down.

## How well it compares

Eight made-up kinds of work (leave, marks, stock, guests, tasks, rents, donations, campaigns), five ways of writing a result, columns
renamed, reordered and left out, dates and amounts written differently: 20,000 results with 58,726 mistakes put in. 16 were missed, each in a
column listed as not compared, and 8 differences were reported that were none, in 1.1 million values. Results of other work were compared by
mistake in 8 of 4,000 cases.

## What it does not do

Compare a workflow that asks what it needs when it runs (an approval flow, a ledger): there is nothing to work out beforehand. Judge wording.
Show XO's result for a day in the past as the documents stood then: it reads them as they are now, for the day given. Know whether both are
wrong in the same way.

Evidence: `packages/side-by-side/test/compare.test.ts`, `apps/api/test/side-by-side.test.ts`, `apps/studio/test/ui/side-by-side.test.tsx`.
