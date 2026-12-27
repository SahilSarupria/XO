# ADR 0140: The same for the next file

Date: 2026-12-27. Status: accepted (engineering).

## Context

The same untidy export comes every month. Asked again each time, an assistant does it a little differently: the columns in another order, the
sums in another place. People are told to write a long instruction and paste it each time.

## Decisions

1. **"Every time" on a finished piece of work keeps its steps for files of that shape**: at least four in five of its headings, whatever the file
   is called. It is a person's tap, never XO's own idea.
2. **The next file is written as the one before**: the same days, the same spelling of each word, the same columns in the same order.
3. **What was answered once is not asked again.** Only what no file before it had is asked, of the person who kept it.
4. **A file that comes is looked at within minutes**, whether somebody brought it or an app did. If nothing is asked it is ready; if something is,
   it waits on Home, in the daily brief and under what needs a person.
5. **Home shows each kind of file as a row of dots**, one for each that came, and the dot that has something to ask can be tapped.
6. **It ends with one tap**, and nothing it made is taken away.
7. **The audit log holds which file and which steps by number**, never a cell.

## What it does not do

Go out and fetch a file. Send what it made to anybody: that is a workflow with its approval (ADR 0133). Change its own steps.

Evidence: `packages/list-work/test/list-work.test.ts`, `apps/api/test/list-jobs.test.ts`, `apps/studio/test/ui/lists.test.tsx`.
