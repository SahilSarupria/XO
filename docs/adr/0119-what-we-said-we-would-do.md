# ADR 0119: What we said we would do

Date: 2026-12-26. Status: accepted (engineering).

## Context

ADR 0103 keeps what others promised. Nobody keeps what this business promised: "you have it by Friday" is said on the phone or in an
answer, and the other company remembers it better than whoever said it.

## Decisions

1. **What, to whom, by which day, and who keeps it.** A person writes it down, or adds it to an answer to a question from outside
   (ADR 0118). XO reads no promise out of a letter or a chat.
2. **The day first given is the one that counts.** A day can be moved, with why, and the first stays on record: kept means done by the first
   day, because the other company was told that one.
3. **It is on Home, in the daily brief and on the company's page**: three days before, on the day, and after. Whoever manages sees what is
   late with others and what nobody here keeps any more. It is part of a handover.
4. **The other company sees it, if it may ask**, in the words it was given.
5. **How this business keeps its word is a goal's number.** What nobody needs any more is not counted.

## What it does not do

Check that it was done: a person says so. Tell the other company that a day moved.

Evidence: `packages/own-word/test`, `apps/api/test/asked-from-outside.test.ts`, `apps/studio/test/ui/questions-quiet.test.tsx`.
