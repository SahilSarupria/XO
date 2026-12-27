# ADR 0138: Scheduled tasks brought over from an assistant

Date: 2026-12-27. Status: accepted (engineering).

## Context

A task that runs by itself every Monday is the thing somebody least wants to set up again. An assistant's own download holds these tasks, and
its desktop app keeps them as files. ADR 0122 brings what was said; this brings what was running.

## Decisions

1. **A task becomes one of three things XO already has**: a page written at that time (ADR 0137), a figure said at that time (ADR 0134), or work
   on a list with its approval (ADR 0133). Which one, and what it gives today, is shown before anything is kept.
2. **What XO has no means for is said and stays where it is**: the web, an inbox or a calendar, another app.
3. **The time is read from its cron line or its words.** Where XO keeps no such time, the nearest one is named with the reason.
4. **Nothing is switched on by reading it.** A person turns on one, or all that are ready. Work on a list is set up in the chat, where its
   approval is chosen.
5. **A schedule may be Monday to Friday**, for these tasks and for every workflow.
6. **A page at a set time is written without a model**, from the same forms each time, and is ready in the chat and the daily brief.
7. **The file is read in the browser.** Only the tasks somebody pasted or chose go to XO, as with everything else in the download.

## What it does not do

Sign in to somebody's assistant, switch the task off there, or run a task it did not understand.

Evidence: `apps/api/test/drafts.test.ts`, `apps/studio/test/arrivals/tasks.test.ts`, `apps/studio/test/ui/drafts.test.tsx`.
