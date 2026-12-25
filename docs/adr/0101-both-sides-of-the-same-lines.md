# ADR 0101: Both sides of the same lines

Date: 2026-12-26. Status: accepted (engineering).

## Context

Much of the work XO does (reconciling, chasing, confirming a balance) is half of a conversation with another company. XO read one
side's records and drafted emails; the answer came back as prose and a person read it into the ledger. A ledger both companies
answered is worth more than either one's own, and it is something no assistant working for one side can produce alone.

## Decisions

1. **A request is a list of lines, and an answer is one of five things.** Agree, a different amount, already paid (when, which
   reference), not accepted (why), or no record of it (`@xo/both-sides`). No prose has to be interpreted.
2. **The other company needs no account.** It gets a private link to a plain page: no script, no cookies, only the lines it is asked
   about. The link's secret is stored only as a hash, a new link ends the old one, and it ends by itself (30 days unless set).
3. **Nothing in the asker's records changes until a person takes the answers in.** Taking them in marks what was not accepted as
   disputed, with the reason. "Already paid" is a claim with a reference to look for, never money received.
4. **Nothing is sent without a person.** The link is copied by hand, or emailed through the same governed path as every other email
   (allowed contacts, limits, one send per dispatch, a record of the outcome).
5. **If the other company uses XO, its XO prepares the answer.** It opens the link in its own workspace, XO finds the lines in its own
   lists and proposes an answer to each with the reason, and a person reads, changes and sends it. A list that knows under half the
   lines never makes XO say "no record".
6. **A connection needs both.** The answering company offers to keep one and the asker's admin accepts. From then on requests go
   straight across, still answered by a person, and either side ends it at any time. Neither can see anything of the other's but the
   lines asked about.
7. **Both can keep a signed record** of what was asked and answered, checkable against the instance's public key.

## Consequences

Every request brings a company that may not know XO into the work, with a reason to answer. How each company answers (how fast, how
often it agrees) builds up for the asker. That history is the asker's own; it is not shared or pooled across customers.

Not built: requests between two XO instances (the link still works across them, answered on the page), and pages in other languages.
Evidence: `packages/both-sides/test`, `apps/api/test/both-sides.test.ts`, `apps/studio/test/ui/lasting-edge.test.tsx`.
