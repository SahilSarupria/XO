# ADR 0136: How this business writes, as rules that can be checked

Date: 2026-12-27. Status: accepted (engineering).

## Context

People say writing with an assistant has made their messages sound like everybody's. A style kept in one person's assistant account helps that
person only, and nothing checks whether it was followed. A business writes with many hands, and it should sound like one.

## Decisions

1. **A way of writing is a rule**, and most rules can be checked on a text by looking: spelling, a mark never used, short forms, one word for
   another, how a message begins and ends, how long a sentence or a message may be, how a date is written. What cannot be checked ("be warm")
   is told to whoever writes, and XO never says that it was kept.
2. **A rule comes from a person.** It is said in the chat, or proposed from what somebody changed in a draft: the same change in two drafts is
   asked about once, and holds once somebody says yes. A value that was changed says nothing about writing.
3. **Rules are lines of the team's memory** (ADR 0121), so they are seen, changed, forgotten, brought in and given back where the rest is. The
   later of two rules about one thing takes the place of the earlier.
4. **They are applied after the writing, by XO**, whether a model wrote the page or not: what can be put right is, what cannot is pointed at.
   Values from records are never touched.

## What it does not do

Copy how a named person writes, give writing a mark, or learn from texts nobody offered.

Evidence: `packages/house-writing/test/house-writing.test.ts`, `apps/api/test/drafts.test.ts`.
