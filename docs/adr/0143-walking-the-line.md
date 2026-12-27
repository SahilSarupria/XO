# ADR 0143: Walking the line to its end

Date: 2026-12-27. Status: accepted (engineering).

## Context

An assistant that says "done" when it has done some of it is the complaint heard most about long tasks. XO has the list, the day and the
mailbox, so it can know who is done, and it can know whether everybody has been dealt with.

## Decisions

1. **Everybody on the list walks the line, each at their own pace** (`packages/whole-job/src/walk.ts`, no I/O, tried on 1,500 made-up jobs).
   XO looks every two minutes, or at once after a person has decided something, and does what is due.
2. **Whoever is done leaves the line and is written to no more**: the list says so, a reply came in where that is what was waited for, or a
   person took them off. Letters that wait for a yes for somebody who is done meanwhile are taken back, and written again for the others.
3. **Each step that writes is a workflow of the one engine** (ADR 0089), with its own test release, its approval each time, its sending limits
   and its messages on the meter. It runs over the people who are due there, never by itself over everybody. The same letter goes to the same
   person once on each occasion.
4. **A job is finished only when everybody is accounted for**: done, still open, to the end, or not on the list any more. The parts add up to
   everybody who came on. Whom an email did not reach is named with the reason and the phone number the list has.
5. **Nobody counts as done who is not.** Where a last step waits for somebody to be done (a thank-you), those who are left stand at the end of
   the line by name, are counted as left, and XO looks for up to 90 days whether they are done. Every card of a job shows where it stands now.
6. **Where the list cannot be read, nobody moves**, and that is said once.
7. **What no list shows waits for a person** ("when it's back"): one button, and it goes on.
8. **A job is kept by its name.** "Do the renewals" shows it, ready to begin with whoever is on the list now. It can come round every week or
   month, or take each one as their day comes. When the next time begins, the time before is closed with whoever was left.
9. **Who is where is kept as fingerprints.** Names, addresses and phone numbers are read from the list when somebody looks.

## What it does not do

Nothing leaves without a yes. A job does not change its own steps. A running job cannot be edited: it is ended, and started again as wanted.

Evidence: `packages/whole-job/test/whole-job.test.ts`, `apps/api/test/whole-jobs.test.ts`, `apps/studio/test/ui/whole.test.tsx`.
