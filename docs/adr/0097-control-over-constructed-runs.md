# ADR 0097: a person's control over the runs of workflows XO constructed

Status: accepted, 13 December 2026. Closes audit items RT1, RT2, RT3 and RT4 (ADR 0096).

## Context

Workflows XO builds from a goal (approvals, procedures, plans) run on the one engine (`@xo/workflow-runtime`), but their host
gave a person less control than a generated run has. A run could not be cancelled. A run whose process ended mid-step stayed
`running` for ever, and a plan's schedule never started again behind it. A batch where 3 of 400 items failed said only
"completed", with no way to run just those 3 again. And an approval was decided by run and approval id alone, while what a
plan sends lives in a batch file outside the journal: what was sent was not provably what the person saw.

## Decision

**Leases on every constructed run.** `engineRunner` drives every run under the engine's cross-process lease (fencing tokens,
heartbeat every 20 s, 60 s TTL), as generated runs do. A decision that meets a held lease waits for it (`whenFree`).

**Cancel (RT1).** `POST …/constructed-workflows/:wf/runs/:run/cancel` (author role, optional reason ≤ 500 characters) calls the
engine's own cancellation (ADR 0024): recorded first, applied before the next step or call, completed steps stand, a call in
flight becomes an unknown outcome, a batch's decided items stand. A run that another runner drives applies it at its next
checkpoint. A run that has ended gets 412. Audited as `constructed_workflow.run_cancelled`.

**Interrupted runs (RT2).** A run is listed (`runs.jsonl`) before it starts, under an id chosen first. The scheduler's lease
holder sweeps constructed runs on its first tick and every 5 minutes, in the background. A run that is not finished, has no
live lease and is not held by an emergency stop is resumed by the engine. If its journal shows a step started and never
settled, it is recorded as interrupted (`interruptions.jsonl`: steps, when found, what it became) and audited
(`constructed_workflow.run_interrupted`). The engine decides what happens on resume: a read runs again; a write whose
destination dedupes on a key is sent again with the same key; a call that may have taken effect and cannot be checked is never
repeated and goes to a person with the reason. The run view shows `interrupted`.

**Partial status and retry (RT3).** The run view adds `items` (a batch's outcomes), `delivery` (a plan's sent / not sent / in
doubt, and `all_completed`, `partially_completed` or `none_completed`), `failure` (the step and the engine's reason) and, on a
finished run, `retriable`. `POST …/runs/:run/retry` (author role) starts a new run of the same workflow over only what failed:
for a batch, its failed, cancelled or never-started items, less any decided since; for a plan, its emails, rows and changes that
were refused or not sent, as worded then. Nothing that went is retried, nor anything in doubt. A retry waits for its own
approval. Only one retry of a run may be open at a time. A procedure is run again whole, because each of its steps dedupes.
Supporting changes: an email not sent because sending was off is recorded as not sent, and a destination row that was refused
can be prepared again.

**Approvals bound to what was shown (RT4).** Each pending approval in a run view carries `digest`. This is a SHA-256 over the
journaled request (summary, case, evidence, actions, time) and, for a plan, over everything its run prepared to leave the
workspace: each email's recipients, wording and file hashes, the sending account, each destination row, and each change for
another system.

- A decision must name that digest. Otherwise it is 400, or 412 if what the approval covers changed since it was shown; a 412
  moves nothing and is audited as `constructed_workflow.decision_refused`.
- The digest is signed into the decision as the engine's new optional `DecisionPayload.subject`. The engine checks its form
  and journals it.
- Before a plan's `send` and `do_*` steps call out, a guard recomputes the digest and compares it with the signed one in the
  journal. Any difference refuses the call (`DENIED`, nothing sent), and the run fails with that reason.
- Decisions journaled before this change carry no digest, and those runs act as they did then.

## Consequences

Studio shows these facts on a run and offers "Cancel this run" (with a reason, after saying what it does) and "Try again what
did not go (n)" to people who can manage. Its decisions send the digest. API clients of the decide route must send the digest
from `waitingFor`.

Tests: `apps/api/test/constructed-run-control.test.ts`, `apps/studio/test/ui/run-control.test.tsx`,
`packages/workflow-runtime/test/approvals.test.ts`. They cover 400 emails with 3 refused, a retry of exactly those 3, a cancel
half-way through a batch, a lapsed lease with keyed and unkeyed calls, a guard refusal, and the scheduler picking up a plan run
that stopped while it gathered.
