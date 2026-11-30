# ADR 0076: sending chasers for real

- Status: accepted (decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The pilot runs through three phases:

- **Shadow:** nothing is sent.
- **Assisted:** every batch is approved before it goes out.
- **Live:** sending works under standing limits.

Its first must-pass gate is zero wrong emails. Until now a chaser could only be drafted; sending one was left to a workflow's email
step, and nothing checked a chaser against the ledger at the moment it went.

## Decision

- **Sending starts off.** A ledger sends nothing until a manager, recently signed in, switches sending on and names the email
  connection. Until then drafts stay drafts: this is the shadow phase. Anyone who works on the ledger can switch sending off. A
  batch that is being sent stops at its next draft.
- **A person approves each batch** (`POST …/chasers/send`, review permission). XO then sends each draft through the same governed
  email adapter workflows use. That adapter applies the recipient policy and the limits, and gives the message a Message-ID fixed
  by the draft.
- **Each draft is checked against the ledger just before it goes.** It must cover the same items, at the same amounts, all still
  owed and overdue. Its recipients must be the case's own contacts. Items paid less an allowed deduction, items paid at another rate,
  and disputed items are never asked for.
- **No chaser is ever sent twice.** `chaser.send_started` is written before the send. If the outcome is in doubt, XO never sends the
  draft again by itself. A person checks the Sent folder and records the result: sent, or not sent
  (`…/chasers/:draftId/not-sent`).
- **Chasers that run out are escalated.** When a case has had the policy's number of chasers with no settling reply, the case is
  escalated to the named person.

## Consequences

- The assisted phase works as the pilot definition describes it. The live phase's standing approvals (ADR 0051) can call the same
  send path later.
- Audit records counts and states only: never an address, a subject or a body.
