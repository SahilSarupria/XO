# ADR 0099: The four P1.5 deferrals (RT15)

Date: 2026-12-14. Status: accepted (engineering). P1.5-3 is implemented; P1.5-4, P1.5-5 and P1.5-6 are closed by the decisions
below, each with the condition that reopens it.

## Context

The P1.0 closure (`P10_CLOSURE_BASELINE.md` §9) left four follow-ups recorded but unscheduled: finer approval-denial codes at
human-task resume (P1.5-3), a crash-window reconciler between execution storage and audit storage (P1.5-4), an attribution model
for local CLI execution (P1.5-5) and the decision record's §D key-migration helper (P1.5-6). Register item RT15 asks that each be
closed by an ADR or deferred to a date by the owner.

## Decisions

### P1.5-3: finer approval-denial codes at resume — implemented

The resume approval gate (`ResumeApprovalGate`, `apps/api/src/executions/resume-human-task.ts`) now returns the approval verdict's
own reason code with its message. A resumed human task whose capability's approval no longer holds fails with that code
(`APPROVAL_STALE`, `APPROVAL_TARGET_MISMATCH`, `APPROVAL_LEGACY_UNBOUND`, `APPROVAL_MALFORMED`, `APPROVAL_ATTRIBUTION_INVALID`,
`APPROVAL_STATE_UNAVAILABLE`), and the `humantask.resolved` audit event carries it as `reasonCode`, as `execution.denied` already
did at execution time. A missing approval keeps `XO_RUNTIME_PERMISSION_DENIED`, so M4's audit contract for an unapproved execution
is unchanged. Evidence: `apps/api/test/approval-integrity.test.ts` ("human-task resume is an enforcement point").

### P1.5-4: crash-window reconciler — closed: detect and reconcile by hand, never invent an outcome

No automatic reconciler or outbox is built. The audit log is evidence; an outcome written after the fact by a reconciler, from a
record the same process wrote, would be an event nobody observed. The current behaviour stays the contract: the execution starts
only after a durable `*.started` event, the execution record is the source of truth for what happened, and a started event with no
outcome is detectable by its correlation id and reconciled by an operator with the procedure in `docs/audit-operations.md`
("Operational recovery"; exercised by `apps/api/test/audit-durable-e2e.test.ts`). The product's run path since ADR 0097 adds two
cross-checks that did not exist at P1.0: every constructed run keeps its own journal, and the auditor's bundle (V5) carries the
chained workspace history with its verification, so a gap is visible to an auditor as well as an operator.

Reopened when XO runs on more than one host (O2): a store shared between hosts needs a transactional outbox, and that design then
replaces this decision.

### P1.5-5: attribution for local CLI execution — closed: audited work goes through the API

Production work is run through the API, where every request carries an authenticated principal and is audited. The CLI reaches an
instance through the same API with an API key (`--api-key`), so its work there is attributed to that key's principal like any other
client's. A local `xo run` with no instance stays what P1.0 decided: a trusted operator's tool, unaudited unless `XO_AUDIT_*` is
set, and not a production path. No second identity model is invented for the CLI. D3 (the CLI on a par with Studio) extends what
the CLI can do through the API; it does not change this decision.

Reopened if a customer needs audited runs on a machine that cannot reach an instance (an air-gapped, single-user install).

### P1.5-6: the key-migration (`bind`) helper — closed: revoke and re-issue

The helper would bind an API key issued before M1 (with no principal kind) to a kind in place. It is not built. Re-issuing a key
with an explicit kind and revoking the old one is the documented procedure (`apps/api/README.md`), it leaves an audit trail of both
steps, and it gives the holder a fresh secret. No customer deployment carries keys from before M1: the first pilot starts on the
current key format. An unbound key keeps getting 401, which is the safe failure.

Reopened only if an instance with keys from before M1 is found in use.

## Consequences

P1.5-3 to P1.5-6 leave the follow-up list. P1.5-2 (tamper-evident audit history) was answered by later work: the per-workspace
logs were chained and anchored in UW-1, and the platform log in S7. P1.5-1 (M7 hardening) and P1.5-7 (an approver role model,
carried by V1 and V2 in the register) are not decided here.
