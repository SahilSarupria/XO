# ADR 0147: A page for each, and answers that go where they belong

Date: 2026-12-27. Status: accepted (engineering).

## Context

Whoever is asked has no account here and wants none. What they send by email has to be opened, renamed, checked and typed in by somebody.

## Decisions

1. **Each has a page of their own**, opened by a link that is made from a secret of that asking and kept nowhere. One thing at a time, made for
   a phone, no script on it, no account. It names nobody else, and says nothing of what the list knows about others.
2. **It is held against what makes sense while they are there.** What cannot be is said; what is only odd is asked about once and then taken,
   with the reason kept for somebody here to look at. A paper is read on this machine (ADR 0144): its last day is filled in for them to check,
   one that is over is noticed, and one without their name on it is shown to whoever asked, not to them.
3. **They can say no**: "I can't give this" and why, "remind me later", "this is not for me". What stands on a paper they cannot give is not
   asked for either. A person here settles it with a tap.
4. **Answers go into the empty cells of the list**, written the way the list writes such things. What would change a cell that is filled waits
   for a person. The file somebody brought is never touched: the list as it is now takes its place here. Where the list has no column for it,
   it gets one.
5. **One link for anybody** is the same page without a list: a sign-up, a survey. Each answer is a row of a new list, which can be asked and
   drawn like any other. The link is drawn as a square to scan, on this machine.
6. **What they said is added up by XO**: how many in all, how many of each. An answer that waits to be looked at is left out, and said to be.
7. New links end the old ones; closing it ends them all; it ends by itself 30 days after its day, or after 60 days where it has none.
8. The audit log holds who did what and when, with ids and counts, never an answer. A request to see or erase a person's data reaches these
   too. Somebody who has given everything counts once as a finished piece of work (ADR 0135).

## What it does not do

Whoever holds a link can answer for its person; that is why it carries nothing worth having. It is no legal signature. The page is in English.
The check of names and last days on papers can be wrong, and is a question, never a verdict. Colours and formulas of the file somebody brought
are not carried into the list XO keeps.

While this was built it was found that a list with gaps could lose its headings: a full row further down counted as better headings. It does
not any more (`packages/understanding/src/profile.ts`).

## Evidence

`packages/gather/test/gather.test.ts`, `apps/api/test/gather.test.ts`, `apps/api/test/organization-isolation.test.ts`,
`apps/studio/test/ui/gather.test.tsx`. Forty answers as people type them, tried once: 39 taken, refused or asked about as they should be. The
square was read back by another program for ten addresses of 20 to 550 characters.
