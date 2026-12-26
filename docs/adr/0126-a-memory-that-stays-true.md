# ADR 0126: A memory that stays true

Date: 2026-12-26. Status: accepted (engineering).

## Context

A line is written once and read for years. When it stops being true, nobody tells the memory, and an assistant repeats it as confidently as
before. The makers of assistants settle this by letting a model rewrite the memory, where nobody sees what was decided.

## Decisions

1. **XO changes no line. It asks**, with the reason beside the question, and one tap answers:
   - a document that came after the line says something else about the same thing;
   - another line here does;
   - the day the line speaks of has passed;
   - it was said for the time being, a while ago;
   - nobody has said it again for long: half a year where it holds a figure or a day, a year otherwise, half of that where whoever said it
     has left.
2. **A newer document that says the same counts as said again.**
3. **"Something else" is judged by words, and strictly** (`team-memory/otherwise.ts`): nearly all of the line's words are there, whoever and
   whatever is named is the same, and a figure, a day, a time or a "no longer" is not. A false alarm costs a person's attention, a miss
   leaves things as they were.
4. **Until somebody answers, whoever is told the line is told of the doubt**: XO itself and every assistant that asks (ADR 0123), with both
   sides. An assistant is told to give the person both.
5. **What a line said before is kept with it**, with who said it and when. One taken from a document names the document.
6. **Only what presses is asked at once** and counted on Home and in the daily brief. Of the rest, five at a time.

Tried on 12,605 sentences of this repository's own documents, each against all the others: 82 of them were said to be contradicted, nearly
all the same status sentence with another date. In 533 sentences from published guides of two public bodies, two were, both a heading.

## What it does not do

See a contradiction in other words, or in a language whose "no longer" it does not know: the words for time and denial are English. Tell
which of two documents is right. Ask a particular person.

Evidence: `apps/api/test/memory-stays-true.test.ts`, `apps/studio/test/ui/side-by-side.test.tsx`.
