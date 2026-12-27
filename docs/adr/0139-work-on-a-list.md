# ADR 0139: Say what a file should be, and it is done

Date: 2026-12-27. Status: accepted (engineering).

## Context

The commonest thing people still take to an assistant is a file: put this right, take out the doubles, one sheet for each branch, what changed
since last month. XO could read a file, answer about it and set work up from it, but not hand it back changed. Twenty-four such requests on
an attached file got "I can't do that" twenty-four times. An assistant does it, by writing a program each time, and the person has to find out
for themselves what it touched.

## Decisions

1. **A request becomes steps from a closed set** (`@xo/list-work`): put spellings, days, amounts, capitals and phone numbers one way, take out
   doubles, keep or leave out rows, sort, sum up, work a column out, split, join, rename, one sheet for each, bring columns from another
   list, put below, compare, lay out like another file. The program does the steps. No model ever writes a cell.
2. **The words are read first, and the model fills in what they leave.** The model sees the headings and what a sorting column says, never a
   row; it names steps, and each is held against the lists. What nobody understood is written on the card.
3. **Every change is shown, by kind, with a switch.** Each kind says how many cells and one of them before and after. Switched off, it is as it
   was. The whole file is drawn from above, one small bar a cell, with the changed ones lit, and a row that came out is a line.
4. **What can be two things is asked, once, with the choices to tap**: a day that can be read two ways, a word that looks like a misspelling, two
   rows with one number and different things in them. Until it is answered that cell stays as it was. A missing value is never filled in.
5. **The file that came is never changed.** What is taken is a new file. "Use it in XO" makes it a list of the workspace, in the place of the
   first only where nothing of the first is missing.
6. **A list dropped without a word is looked at**, and XO shows what it would put right. A question about what a file is, or a figure from it, is
   answered as before (ADR 0087, 0131).
7. **What comes next in the chat goes on from there**: "and only the ones from March", "undo that", "as Excel".
8. **A cell that would be a formula is written as text** in what is taken, so that a file from outside cannot run something in Excel.

## What it does not do

Guess a value that is not there. Join two people who only look alike without asking. Give a list marks. Keep the colours, formulas or widths of the
file that came. Be a spreadsheet: a cell is not typed into.

Evidence: `packages/list-work/test/list-work.test.ts`, `apps/api/test/list-jobs.test.ts`, `apps/studio/test/ui/lists.test.tsx`.
