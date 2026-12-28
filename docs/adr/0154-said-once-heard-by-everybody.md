# ADR 0154: Said once, heard by everybody

Date: 2026-12-28. Status: accepted (engineering).

## Context

A plan dies because nobody tells it what happened. People say it all day, in passing: "the lease is signed, but the kitchen will be two weeks
late". They do not open a board and move a card for each of it. And those who do the work are often not in the tool at all.

## Decisions

1. **What is said is done** (`packages/roads/src/change.ts`): done, begun, later, stuck, somebody else, longer, on a day, left out, added, one after
   the other, another day; and questions: how does it stand, what is late, what comes next, what if. In the plan's own conversation, or in any
   other where one plan plainly has that step.
2. **Several things in one message are each done for themselves**, what came of them all is said once, and one step back takes all of them back.
   What names a step and is not understood is given back in the words it was said in; it is never guessed. "Everything is done except the
   posters" is read as that, and the day itself is not over before it has come.
3. **Everybody has a page of their own** without an account: only their steps, four buttons: done, on track, needs longer, stuck. The link is the
   key, made for one person of one plan, and closes with the plan. What they say is in the plan at once and stands as news until it was seen.
4. **Letters wait for a yes.** "Ask how far they are" shows who would hear what; they go as a whole job of the one engine (ADR 0143), so approval,
   sending limits and the emergency stop hold unchanged. Whoever has no address is named.
5. **What XO can do itself is offered at the step** (`means.ts`): a rota, letters, asking people for something, a page, a list put right. A tap puts
   the sentence into the chat; it is a person who sends it.
6. **Any assistant can ask how it stands today** (`plan_to_a_day`), instead of going by the copy in its own conversation.

## What it does not do

No reminders that go by themselves. No text messages. A change in a letter's reply is not read; the page is where people say it. No scores.

## Evidence

Eighty things said about a plan, 55 of them written before they were tried: 35 were read right on the first try, 2 in part, 2 wrong and 16 not
at all; all 80 are held now (`changes.json`). Fifty-five messages that say several things at once: read one thing at a time, 10 came out right; on
the first try of reading each part, 38, with 5 wrong and 12 in part; all are held now (`many.json`). `apps/api/test/roads.test.ts` goes from the pasted plan to the letters,
the pages and the news, and tries links of another plan and of somebody else.
