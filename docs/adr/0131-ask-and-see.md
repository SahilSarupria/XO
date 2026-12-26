# ADR 0131: Ask and see: pictures XO works out itself, and what our words mean

Date: 2026-12-26. Status: accepted (engineering).

## Context

People ask an assistant for a figure and act on what it says. A figure that a model writes can be wrong and look right, and a picture made in a
chat is gone with the chat. Two things decide whether a figure can be used: that it is counted and not written, and that a word such as
"turnover" means the same column every time, whoever asks.

## Decisions

1. **A question about the workspace's tables is answered in the chat with a picture**: the figure, one sentence, bars, a line or a table. The
   sum is done by XO. No model is needed, and none gives a number.
2. **The rows are one tap away**: tap a bar and see what it is made of. "How" says in words which column, which rows and which days were used.
3. **What was said and is not understood is never passed over.** Every part of a question that names something here is in the picture, or XO asks,
   or it leaves the question to the model. Answering a slightly different question is the mistake this rule is for.
4. **A word is asked about once.** "What does turnover mean here?" is answered with a tap, and from then on it means that for the team, in the
   chat, in the board and for an assistant that asks XO. The list of words is on the page of the team's memory and in the takeout.
5. **With a model, it may say what is asked and nothing else.** It is given the headings and, for a column that sorts, some of what it says,
   never a row, and it answers with a column, a way of dividing and a time. That is held against the columns that are there.
6. **What could not be counted is said**: cells with no number, rows with no day, a month that is not over yet. An unfinished month is never
   called the lowest.
7. **A picture is a question and not a drawing.** Kept on Home, it is worked out again each time it is looked at, and one that cannot be drawn any
   more says why and stays until it is taken off.

## Next to the dashboards of ADR 0074

A dashboard is a page made for a goal, checked and published. A picture is one question, asked by anybody in one line. Both read the same
files; neither replaces the other.

## What it does not do

Two measures in one picture, or two ways of dividing. Join two files. Say why something happened, only where the change is. Forecast. Read a
question in another language than English without a model. Search inside long texts: that is what an ordinary question is for.

Evidence: `packages/pictures/test/pictures.test.ts`, `apps/api/test/ask-and-see.test.ts`, `apps/studio/test/ui/ask-and-see.test.tsx`.
