# ADR 0168: The way we do it, read into steps

Date: 2026-12-29. Status: accepted (engineering).

## Context

People have an assistant write a checklist or instructions, print it or paste it somewhere, and that is the end of it: nobody sees whether it is gone through, and
the next version is another text. A list of ticks also says little. Published advice is to ask for the value and not for a tick, and to keep a list short.

## Decisions

1. **A list is read into steps, and each step is answered with what tells most** (`packages/routines/src/{read,lines,limits}.ts`): a number with its limits, a photo,
   a choice, yes or no, a few words; a tick only where nothing else would do. A checklist of an assistant, one's own instructions as a file, a table, a scribble and
   a sentence are read by the same program, with no model, and the same text gives the same steps.
2. **Limits are read the right way round** (`limits.ts`): "should not fall below 3 bar" is a least, not a most. XO names no limit of its own.
3. **Where the words leave it open, a person is asked**, one step at a time: a tick, a number or a photo. Lines nothing was made of are listed.
4. **When it comes round** (`when.ts`): days of the week, every second week, a day of the month, the first Monday, several times a day, for each new one, or whenever
   it is needed. Where nobody said, it is asked.
5. **A list that was asked for without steps stays empty** (`asked.ts`, `lexicon/usual.ts`). Ideas for situations any business has are shown as tiles, or a model of the
   workspace names some; none of them is on the list before it is tapped, and a limit a model names is left out.
6. **What belongs to other readers stays theirs**: steps with days are a plan, who works when is a rota, amounts are a recipe or a price list. What is only likely to
   be a list is taken last, where nothing else knew what to do with it.
7. **It is changed by saying so** (`change.ts`): "the fridge below 4", "windows only on Fridays", "also water the plants". Steps keep their ids, so past days still
   belong to them; each change can be taken back.

## What it does not do

No legal or safety advice, no limits filled in, no library for one trade.

## Evidence

`packages/routines/test/reading.test.ts`: 92 lists, all written by the one who built the reader. Two sets were read once before anything was changed for them: 96 of
109 and 54 of 64 steps right, with 12 and 13 wrong without a word. 28 of those 32 lists were seen as lists. None of 2,413 texts and phrases kept with nine other
readers is taken for one. Of 30 things said later 22 were right on the first try, 1 was wrong and 7 were not seen. `apps/api/test/routines.test.ts`.
