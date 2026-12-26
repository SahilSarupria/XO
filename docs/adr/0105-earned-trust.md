# ADR 0105: Trust XO earns, and loses

Date: 2026-12-26. Status: accepted (engineering). Fills the "standing limits" left open by ADR 0076; follows the precedent of ADR 0051.

## Context

Every reminder needs a person's approval. That is right at first and wasteful after the hundredth one approved unchanged, and people who
approve everything without reading are no safeguard. Elsewhere the choice is all or nothing: approve each action, or let everything go.

## Decisions

1. **XO may ask after 20 approved reminders in a row on a ledger with nothing wrong.** A wrong address, a reminder about something already
   paid, one a person reports as wrong: each is a mistake and starts the count again.
2. **The permission covers only what the record shows.** The companies a person has approved reminders to, no more than the largest amount
   approved, no more in a day than was approved in one. The person may give less, never more. It lasts 90 days at most.
3. **A person gives it, signed in recently; never a key or a service.** What was given is signed by the workspace's key, and a permission
   that is not as it was signed ends.
4. **One in ten at least still goes to a person first**, picked by chance from the draft's own id, so the record keeps being checked.
5. **One mistake ends it**, before the next round. So does switching sending off, an emergency stop or a paused workspace, for as long as
   it lasts. Anyone who may write in the workspace can take it back.
6. **Nothing else changes.** The reminders go through the same governed sending: the ledger is read again before each, what is paid,
   disputed or promised is not sent, and the log says which permission each went under. From 9 to 6 in the giver's time zone, Monday to
   Saturday. Formal letters about differences are always for a person.

Evidence: `packages/earned-trust/test`, `apps/api/test/earned-trust.test.ts`, `apps/studio/test/ui/following-up.test.tsx`.
