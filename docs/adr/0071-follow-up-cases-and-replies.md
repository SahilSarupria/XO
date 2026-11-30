# ADR 0071: follow-up cases, and replies brought into them

- Status: accepted (Phase 1.4; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The pilot chases what is overdue, and replies must update their case. Its gate 1 allows zero wrong emails. A reply attached to the
wrong case leads to wrong next steps and, eventually, wrong emails.

## Decision

1. **A case per party with overdue items**, as its own event log next to the ledger. Its status is derived, for any day, from:
   - the ledger: what is still outstanding;
   - its own events: chasers drafted and sent, replies, escalations, resolutions.
2. **Drafting is not sending.** Chasers come from the follow-up templates and go only to the policy's addresses for the party. The
   governed email step sends them, with its approvals, recipient policy and emergency stop. The step then records the Message-ID.
   This module never sends.
3. **Linking is by thread or token only.** A reply is linked when its `In-Reply-To` or `References` names a chaser's Message-ID, or
   when its subject carries the case token. The sender alone is never enough: a party has many open matters.
4. **Reading a reply is deterministic.**
   - Phrases by intent, supplied by the pack, decide what the reply says. The matching sentence is kept as the quote.
   - Quoted earlier messages are left out.
   - A reply that says several things, or nothing the phrases know, is `unclear` and goes to a person.
   - A promised date without a year is the next such day after the reply.
5. **A case resolves itself** when everything in it is settled. A person can resolve, reopen or escalate it, or link a reply by
   hand.

## Consequences

- Replies in other languages need the pack's phrases. A model reading of replies could come later, behind the same governance as
  ADR 0069.
- Escalation is a status and a named person in words. Notifying that person belongs to the workflow.
