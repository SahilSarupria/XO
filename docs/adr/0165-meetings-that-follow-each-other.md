# ADR 0165: Each meeting begins where the last one ended

Date: 2026-12-29. Status: accepted (engineering).

## Context

Most things agreed in a meeting are not done by the next one, and nobody lays the two pages side by side. What was decided is decided again, or differently, without
anybody noticing.

## Decisions

1. **New notes are laid against what is open** (`packages/agreed/src/series.ts`): done, moved to another day, decided differently, answered, or still open, and since how
   many meetings. The notes themselves say it; XO only finds the pairs, and each can be taken apart with one tap.
2. **A person says that they are the next ones.** XO asks where the name, the people and what is open speak for it.
3. **What is said in between counts** (`change.ts`): "the grinder is ordered", "Anna needs another week", "the sign: we need a permit". In any conversation, where one
   meeting plainly has it. What somebody has to do is a step, so the words for it are read by the reader of plans (ADR 0153).
4. **The next meeting begins with what is there**: what is to be decided, what is not done, what is due by then, and how much is due only after it.
5. **Asked at any time**: "What did we decide about the prices?" is answered with the decision, its day and its line, and with what was decided instead later. By any
   assistant of the team too, through its private address; and an assistant can hand its notes over, which a person looks at before they count.
6. **Everything goes one step back.**

## What it does not do

Nothing is closed because time has passed, and no reminder sends itself. Look-alikes are not joined without a person.

## Evidence

`packages/agreed/test/series.test.ts`, `apps/api/test/meetings.test.ts`.
