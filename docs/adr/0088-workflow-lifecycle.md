# ADR 0088 — The lifecycle of a workflow

Status: accepted (8 December 2026)

## Context

A workflow extension (ADR 0075) was installed by approving a composition and then simply existed: no states, one design
forever, no record of its runs beyond the ledger, no owner, no way to change it except composing a new one. A product
people use every day needs a workflow to be changed safely, paused, retired, copied and reused, and its runs seen, retried
and stopped, without anyone needing to know about blueprints or the engine.

## Decision

**States.** A workflow never published shows its draft's stage: *draft → validated → shadow → approved*. Once published
it is *live*, *paused* or *archived*. Composition (ADR 0075/0080) keeps doing all of this in one step: a manager approves a
scored or acknowledged design and it is published as version 1.

**Versions are immutable.** Publishing makes version N+1 from an approved draft and keeps every earlier version as it was.
A rollback publishes an earlier version's design again as the next version. Each run records the version it ran.
Publishing, pausing and archiving wait for a run in progress (one run or change at a time per workflow), so a run always
finishes on the version it started with: editing never silently changes an execution.

**A change is a draft.** Editing the name, goal or design starts (or changes) the draft; the live version keeps running.
Any change sends the draft back to *draft*.
- *Validate*: the fixed blueprint checks and the design's own needs (routing and reconciliation name schemas it reads).
- *Shadow*: the draft routes the workspace's current documents beside the live version and reports what it places the
  same, differently, newly, or no longer. Nothing is written.
- *Approve*: needs `review`. The editor may approve their own change only when no one else in the workspace may review;
  the version records that it was self-approved.
- *Publish*: needs `publish`. Installs the schemas the version reads (a changed one as its next schema version) and updates
  the ledger's policy; the ledger and its history are kept.

**Who may do what.** Each workflow has an owner (who approved it, by default) and editors. Changing the design needs
`author` and being the owner, an editor or a manager. Pause and resume need `publish`. Archive and restore need `publish`
and being the owner, or `manage`. Changing owner and editors needs the owner or a manager. A restored workflow comes back
paused, so a person resumes it on purpose.

**Runs.** Every run (by a person, by the schedule, or a retry) is journaled: version, trigger, who, outcome (`running`,
`succeeded`, `failed`, `cancelled`, `interrupted`) and counts. Only a live workflow runs; the scheduler skips the rest.
- *Cancel* stops a run between documents. What it recorded stays recorded; the rest waits for the next run.
- *Recovery*: a run the server stopped in the middle of reads as `interrupted`.
- *Retry* runs again after a failed, cancelled or interrupted run. A run reads only documents not yet processed, so it
  continues where the earlier one stopped.

**Dependencies.** For each workflow (or its draft): the kinds of document it reads, whether each is installed, and which
other workflows read the same (a change to one is a change to them); its ledger; whether its chasers need a sending account;
its reconciliation; the workflows and templates made from it; and what it was made from.

**Duplicates and templates.** Duplicating, or creating from a template (the workspace's own, or an instance pattern),
makes a new, unpublished workflow with its own ledger. It goes through the same stages to its first version.

**Audit.** Every change is audited with ids, versions and counts only.

## Consequences

- Extensions installed before this ADR read as live at version 1, owned by whoever approved them. No migration is needed.
- Shadow compares routing (which kind of document each version reads a document as), not the full reading and matching. A
  deeper shadow that reads and matches without writing is possible later on the same draft record.
- Cancelling takes effect between documents, not inside one.
- The Ask box creates workflows (compose) and can now ask back when a request is ambiguous (ADR 0087). Managing them
  (pause, publish, duplicate) stays on the workflow's own page, where the state and permissions are visible.
