# ADR 0134: Tell me when

Date: 2026-12-26. Status: accepted (engineering).

## Context

A task that runs every morning and reports every morning teaches people to stop reading it. The other way round is worse: a watch that has
gone blind says nothing, and nothing sounds like good news.

## Decisions

1. **A person points at rows or at a figure**: another row like these; a figure over or under a number; the same figure every day, week or
   month. It is asked for in words, on any picture, or as one of the ways to a want.
2. **A thing is said once.** What was there when it was asked for is no news. A row is news once, and again only if it went away and came back.
3. **When XO cannot look any more, it says so**, once, with the reason: the list is gone, a column was renamed.
4. **No model takes part**, and nothing is worked out while neither the files nor the day changed. The scheduler looks every five minutes. A
   time that passed while XO was not running is said when it runs again.
5. **It is for one person.** Whoever may read a workspace may ask to be told; nobody sees what another asked for. It is said on Home and in
   what waits for them, and by email if they want that, without a row or a name in the email.
6. **From the news it is one tap to the ways** (ADR 0133).
7. **A day, week or month that is still going on is never called low.**

## What it does not do

Watch anything that is not in the workspace's files, connected apps or ledgers. Act by itself on what it saw. Guess what somebody would want to
be told.

Evidence: `apps/api/test/ways.test.ts`, `apps/studio/test/ui/ways.test.tsx`.
