# ADR 0164: Notes of a meeting, however they were written, into what was agreed

Date: 2026-12-29. Status: accepted (engineering).

## Context

Assistants write good notes now, Claude's own among them. What is in them is then read once, if at all: a page in one place, with nobody who sees whether it
happens. Tests others published found that about one in five "action items" had only been talked about, or had been turned down.

## Decisions

1. **Three things come out of a meeting** (`packages/agreed/src/model.ts`): what was decided, who does what by when, and what is open. Each keeps the line it was
   read from, and the card shows it.
2. **A program reads them** (`read.ts`, `rows.ts`, `said.ts`): headings, lists, tables, scribbles, sentences, and a conversation with its names. The same notes
   give the same result every time, with no model connected.
3. **A second look by rules of its own** (`doubt.ts`). What stands under a heading that says what it is, or says in plain words who does what, counts. Of all else a
   person is asked, one line at a time: to do, decided, still open, or left out. A "maybe" never counts by itself.
4. **No line disappears.** What nothing was read from is listed under "lines left out", and one tap makes something of it. What sounds like something to do stands
   first there.
5. **Notes without headings are called so.** More of them is read wrong, and the card says to look before keeping them.
6. **A model of the workspace may say which of the lines left out hold something** (`apps/api/src/meetings/model.ts`): with the number of the line, words that stand
   in it, and always as a question.
7. **A plan stays a plan** (`notes.ts`). Steps with people and days that lead to a day belong to ADR 0153, whatever the talk they came from was called, unless
   something was plainly decided or left open beside them.
8. **Nothing counts before a person keeps it.** That is one finished piece of work; reading is none.

## What it does not do

It records nothing, joins no call, gives nobody a score, says nothing of who talks how much, and adds no task nobody agreed to.

## Evidence

`packages/agreed/test/reading.test.ts`: about 150 notes, all written by the one who built the reader. The last two sets were read once before anything was changed
for them. With headings: 52 of 53 things right, 4 of them after a yes, 2 wrong without a word. Without headings: 16 of 39 right, 9 of them after a yes, 9 wrong
without a word, 14 not read. `apps/api/test/meetings.test.ts`.
