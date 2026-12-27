# ADR 0142: The whole job, read as a line

Date: 2026-12-27. Status: accepted (engineering).

## Context

People rarely want one step. "Email everyone who hasn't paid, remind them after a week, then tell me who is left" is one wish. Of 20 such
requests XO's chat did one in full before this: mostly one step was done and the rest dropped without a word. A general assistant plans such
work well and then forgets it, because the week in the middle is not in the conversation.

## Decisions

1. **What is said in one go becomes a plan: who it is for, what shows that somebody is done, and up to twelve steps** from a closed set: write,
   tell the team, a list to call, an Excel file, a page, figures, put the list right. Each has a time: at once, days after the step before, a
   weekday, a date, a day of the person's own row, as soon as somebody is done, or when a person says so.
2. **The words are read by rules first** (`@xo/whole-job`), held against the lists that are here. What the words leave open goes to a connected
   model, which names steps of the same closed set. It sees headings and what a sorting column says, never a row. Its plan is checked the same way, and is dropped if it does
   not hold.
3. **What was not understood stands on its own step, in the person's words.** A part that no step was made of is said on the last one.
   Nothing said is passed over in silence as far as XO can tell.
4. **Later letters are for who is left.** Where a list shows who still needs it, a second letter, a reminder or a call never goes to those who
   are done, also where nobody said so.
5. **It is seen before it starts**: a line of stops, a dot for each person, today's counts, the first letter as its reader gets it, the figures
   as they are today. A stop opens to change its wording or its day, or to take it out.
6. **What seems to be missing stands on the line as an outline**: a reminder, a list to call for those with no address, a thank-you, a last word
   to whoever asked. At most three, those this business added before first. One tap adds one; none is added by itself.
7. **One email to everybody has "See it through" beside it**, which turns it into such a job.

## What it does not do

No editor of boxes and arrows, no branches within branches, no steps inside other people's apps, and no promise of a result.

Evidence: `packages/whole-job/test/whole-job.test.ts`, `apps/api/test/whole-jobs.test.ts`, `apps/studio/test/ui/whole.test.tsx`.
