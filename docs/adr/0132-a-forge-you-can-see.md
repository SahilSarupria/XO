# ADR 0132: A Forge you can see: the chat first, and pictures before words

Date: 2026-12-26. Status: accepted (product owner's direction, engineering).

## Context

The product owner asked for a Forge that is chat first, that shows rather than tells, and that does not ask people to read. Until now most of what
XO does stood on pages, behind names a newcomer cannot know, each with its paragraph.

## Decisions

1. **The chat is where a person starts and where most things can be finished.** Home is a box to write in, what needs the person, and their
   pictures. The rest is one scroll below.
2. **What needs a person is decided in the chat.** "What needs my attention" gives cards; Decide opens what would be sent or changed on the spot, with
   the same checks, the same rights and the same record as on the page for approvals.
3. **Everything XO does is on one page, in drawings with a line each**, in the order people think of it: see how things stand, hand work over,
   keep things right, use it with others. Each is a way in. Asking "what can XO do" shows the same page in the chat.
4. **An answer that is tall is read from the question down**, not from its last line.
5. **How careful XO should be is one button in the box**, not a row of three.
6. **The nine places stay the same nine, as pictures with a name**, so that the chats have the room.
7. **A drawing never carries a meaning alone.** Every one has its words, each chart can be read as a table, and a change is told by an arrow and a
   figure as well as by its colour.

## What it does not do

Take a page away: whatever was on a page still is. Decide by itself what a person wants to see: a first look is offered only until they keep a
picture of their own.

Evidence: `apps/studio/test/ui/ask-and-see.test.tsx`, `apps/api/test/ask-and-see.test.ts`, `apps/studio/test/ui/work.test.tsx`.
