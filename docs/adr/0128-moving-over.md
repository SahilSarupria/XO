# ADR 0128: Moving over, one piece of work at a time

Date: 2026-12-26. Status: accepted (engineering).

## Context

Nobody leaves an assistant in one day. The work is spread over people, nobody has it in one list, and the subscription renews before anybody
has decided. On a yearly plan the day it renews is often the only day to pay for less. What is needed is small: what is still done there,
what to move next, and what would be lost if it ended today.

## Decisions

1. **One list of work, in people's own words**, put there by the person who does it or from their download: where it is done today, how often,
   and, if they like, how long it takes.
2. **Where each piece stands is worked out, not reported**: nothing here does it, a workflow is set up, it is being compared (ADR 0124), XO
   does it, or it is not asked for over there any more. The last is told from the person's own later download.
3. **XO names one to move next, and why**: what is nearly through, then what is set up, then what takes the most time by the person's own
   count. Minutes put the list in order and are used for nothing else; no person is compared with another.
4. **Work may stay where it is**, with a reason, and is not brought up again.
5. **A subscription has a day it renews and days before that to say so.** Whoever manages the workspace writes them down. In time, Home and
   the brief name the last day to decide.
6. **What would be lost is said beside it**: work still done there, documents that are only links in the download, and documents, instructions
   and lines that were not brought. It is counted in the person's browser. The counts are sent, never what they count, and the page says in
   how many people's downloads they were counted.

## What it does not do

Sign in to anybody's account with an assistant. Cancel or change a subscription. Look into a colleague's download. Know about work that nobody
put on the list and that is in nobody's download. Work whose workflow is worded quite differently is not recognised; a person then says so.

Evidence: `apps/api/test/moving-over.test.ts`, `apps/studio/test/ui/finished-moving-mail.test.tsx`.
