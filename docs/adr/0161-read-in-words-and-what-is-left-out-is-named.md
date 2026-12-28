# ADR 0161: Sums are read from words, and what was not used is named

Date: 2026-12-29. Status: accepted (engineering).

## Context

People say sums in every order. A reader that is wrong now and then is dangerous if it does not say so.

## Decisions

1. **Numbers are read with what they count and what they are paid for** (`terms.ts`): a rate by the hour, seven hours each, so many litres on a hundred
   kilometres. Units say how they go together (`chain.ts`); the kind of question says what for (`ask.ts`, `build.ts`).
2. **Whatever was said and is not used is named**: "Not in it: 25 kids". So are words that change a sum and that nothing made anything of: twice, except,
   already, do not.
3. **Where a number has no place, the numbers are laid out as cards** (`sort.ts`): comes in, goes out, so many, on top; once, or times what. XO lays them
   as far as it can, asks "Is it like this?", and that is no answer until somebody says so.
4. **Formulas are read as they are pasted**: `Price = (Hours × Rate + Materials) × 1.2`, with the numbers above them (`paper.ts`).
5. **What is said later** changes that and nothing else: "at £14", "and a DJ for £120", "without the hall" (`change.ts`). Two numbers for one place are
   another question, and are never dropped.
6. **Nothing counts as an answer that may have been meant otherwise** (`doubt.ts`). Whatever was read is held against the words a second time, by rules of
   its own: do pounds, hours and months come out as what was asked; is a price multiplied by something nobody said it is paid for; does what comes in stand
   among what goes out; and is every word one of a plain sum, or the name of one of its numbers? "Manages", "gives", "again" or "each way" may say anything.
   Where one of these does not hold, the card shows how it was read, asks "Is that how you meant it?", and one tap opens the rest.
7. **A model may write the lines, never the result** (`apps/api/src/sums/model.ts`), only where the program is not sure, read nothing or left something out,
   and no number that nobody said is taken from it. Where both read it the same way, nobody is asked. Where they differ, a person says which it is.
8. **A change that has no place in a sum was not understood**, and is never said to be done.

## What it does not do

It guesses no number that is missing. Twelve months a year and 52 weeks are the only ones it brings along, and a guess is marked on its tile.

## Evidence

Sentences nobody had tuned the reader for, each tried once, without a model. They were written by the one who built it.

- **Before decision 6**, 472 sentences in eleven sets: 207 right, 98 wrong without a word (21%), the rest not read or with what was left out named. Repairing
  the reader after each set did not bring that down for good: the last three sets had 48 in 180.
- **After it**, 100 sentences in two sets: 55 right, 22 of them at once and 33 after a tap; 6 wrong without a word; 11 wrong and asked about; 11 wrong with what
  was left out named; 17 not read.
- Things said later about a sum: of 76, 44 right and 12 wrong; after repairs, of 65 new ones 52 right, 7 wrong and 6 not understood.

`packages/reckoning/test/reading.test.ts` keeps all 614 sentences and 191 changes, and fails if one is wrong without a word.
