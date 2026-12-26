# ADR 0133: Say what you want, see the ways

Date: 2026-12-26. Status: accepted (engineering).

## Context

Twenty-six ordinary requests ("email every customer whose repair is ready", "I want fewer repairs sitting uncollected", "which items are we
going to run out of?") were put to the chat of a workspace with no model. It turned down 23, although XO already had the parts for most of
them: the list, the conditions, the draft, the approval, the goal. People do not know which part of a program does what they want, and should
not have to. An assistant that answers with a plausible plan leaves them to find out later which people it had left out.

## Decisions

1. **A request becomes a want with parts**: the list it is about, which of its rows, what is to be done, what is to be said, and when. The
   parts are shown as one sentence, each a tap to change, and the rows are counted again at once. The words of a business come from its own
   files; the program knows only the verbs.
2. **What was said and not used is named on the card.** So is a "not" that was not understood, a verb XO has no way for ("refund"), somebody
   named to be written to whose address the list does not hold, and a channel XO does not have (a call, a text message). Where a "not" was
   lost, writing to people is never the way that comes first.
3. **Every way is tried on today's rows before it is shown**: how many it reaches, who is left out and why, what it takes of the person and
   what is missing. Each is bound and measured by the same code that runs it.
4. **The best comes first, with why.** The order comes from what was asked for, what is ready to use, how many it reaches, what this business
   chose for the same kind of list and how that went. What was chosen counts in full from the third time: once is no habit. Nobody can pay
   for a place, and no effect is promised.
5. **A way that does something is a workflow like any other**: `POST /workflow-designs` with `way`, approved, run, and approved again before
   anything leaves. There is one engine. The first email is shown as its reader gets it, and can be reworded on the card.
6. **A question is answered as a list only where all of it was found in the list.** Otherwise it is left to the picture, the documents or the
   model.
7. **With a model, it reads what the words alone leave open**, and nothing more: it is given the lists, their headings and, for a column that
   sorts, some of what it says, never a row. Each part it names is held against the list, and one that does not fit is dropped and said.
8. **An aim is a number of rows.** "Fewer repairs sitting uncollected" is counted every day as a kept goal (ADR 0102), with the ways to move
   it beside it. Where more are wanted that have something, the ones to write to are those that have not.
9. **A list brought again under the same name, in the same folder, is the list as it is now.** Until this round its earlier rows were worked on
   as well, so somebody who had paid since could have been written to. Other documents are kept side by side.

## What it does not do

Read a request in another language than English without a model. Join two lists by itself, except for an address. Say which way will work
better: it says what each reaches and how the earlier ones went. Send, call or pay by itself.

Evidence: `packages/ways/test/ways.test.ts`, `apps/api/test/ways.test.ts`, `apps/studio/test/ui/ways.test.tsx`.
