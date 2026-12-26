# ADR 0108: Leaving with everything

Date: 2026-12-26. Status: accepted (engineering).

## Context

A business asked to put its decisions into a young company's product asks what happens if that company closes. "You can export your data"
is a weak answer: a folder of JSON decides nothing.

## Decisions

1. **One file holds what the business settled, and still works.** It opens in a browser with no XO, no model and no connection, and answers
   a settled question exactly as XO does, for one row or for a whole CSV list. The page's rules are tested against XO's own on the same
   questions.
2. **It holds** settled answers, approved rules, what is owed and what came, promises, follow-up, what other companies confirmed (signed),
   goals with their readings, what fair tests showed and each workflow's steps in words. Every list saves as a spreadsheet, and all of it as
   JSON.
3. **It holds no password, key, connection or document**, and settled questions only by their digest: the file can answer one but not list
   them.
4. **Taking it is an admin's act** with a recent sign-in, and is in the audit log.

## Consequences

Leaving is easy on purpose. What keeps a customer is what XO goes on adding: new answers, tests, promises and proofs. The file runs no
workflow and sends nothing; the workflows themselves run on the open-source runtime.

Evidence: `packages/sealed-files/test`, `apps/api/test/proofs-look-back-takeout.test.ts`, `apps/studio/test/ui/proofs.test.tsx`.
