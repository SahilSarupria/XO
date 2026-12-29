# ADR 0169: One step at a time, on any phone

Date: 2026-12-29. Status: accepted (engineering).

## Context

Whoever closes up or checks a machine has a phone and no time, and mostly no account. Studies of checklists that were made a duty found nearly full marks on paper and
no change in what happened. What counts is what is seen at the spot.

## Decisions

1. **A link, or a square to be scanned off a wall** (`/do/<token>`, `apps/api/src/routines/page.ts`): no account, no app, no script, no cookie. The token is an HMAC
   over the routine; a new link closes the old one. For each new colleague or customer there is a link of their own that opens only that one.
2. **One step fills the screen.** The name is asked once and kept with the list; the address carries a mark in its place. The page names nobody.
3. **A figure outside its limits is noticed on the spot** (`packages/routines/src/check.ts`): it is drawn beside where it should be, with what the list says to do, and
   the person either looks once more or says what they did about it.
4. **"Not today, because…" is a proper answer.** It is easier than a false tick, and its reasons are what makes the list better.
5. **Several people go through one list.** Whoever opens the link goes on where the last one stopped. What was not finished in the evening can be finished until five in
   the morning.
6. **What was raised goes to somebody, and the answer stands on the page next time**, at the step it is about. What is known already is shown, so that nobody writes
   it twice.
7. **Photos are documents of the workspace** in a folder of the routine; no list is read out of them. The audit log keeps ids and counts, never a name or an answer.

## What it does not do

It does not prove who somebody is, reminds nobody by itself, and never says how long anybody took.

## Evidence

`apps/api/test/routines.test.ts` goes through the page as a phone does; walked in Chrome without scripts at 360 and 390 pixels in both themes, to the last page.
