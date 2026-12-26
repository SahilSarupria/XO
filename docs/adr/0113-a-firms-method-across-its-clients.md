# ADR 0113: One firm's way of working, across the clients that let it in

Date: 2026-12-26. Status: accepted (engineering).

## Context

An accountant or a consultant does the same work for many businesses and answers for all of it. Each client's workspace in XO is closed to
every other. A role in it (ADR 0061) opens the whole workspace, which is more than most clients want to give and more than a firm wants to
hold.

## Decisions

1. **The client lets the firm in**, with a code the firm made for that client. The code is shown once, works for 14 days and for one
   client, and only its digest is kept. Entering it first shows whose it is and what they would see. Nothing changes until a person who
   manages the workspace says yes.
2. **A firm sees four things**: the due dates the client took from it (done, due, late), which of its rules the client uses or stopped,
   which suggestions are unanswered, and how many of its due dates were kept in a year. No amount, document, name, or due date of the
   client's own. If a client rewrites a due date it took, the firm goes on seeing its own words.
3. **The client is shown the same**, now, from the same function that answers the firm. What is added there must be added to the list a
   client reads first.
4. **The client's record decides.** It is read every time the firm looks. When the client ends it, the firm sees nothing from that
   moment. Either side can end it.
5. **A method is offered, never pushed.** Each client takes or leaves each part. A change to a part it took is offered again, and nothing
   changes there until it says so. What a client took is its own and stays when the firm is gone.
6. **Being let in opens no workspace.** The firm can open one only where a person of the firm has a role in it.
7. **The morning's list** groups what is late or due by the work, with the clients it is late at.

## What it does not do

Bill clients, let a client let in a firm on another instance, or show one client that another exists.

Evidence: `packages/practice/test`, `apps/api/test/due-dates-and-practice.test.ts`, `apps/studio/test/ui/due-dates.test.tsx`.
