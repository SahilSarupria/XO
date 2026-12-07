# ADR 0082 — One engine for every workflow XO runs; constructed approvals and procedures

- Status: accepted (owner-delegated, 7 Dec 2026)
- Builds on: ADR 0011 (one workflow authority, one engine), 0043 (composition from intent), 0048 (emergency stops), 0055 (model
  steps), 0075/0079/0080/0081 (blueprints, understanding, construction, constructed ledgers)

## Context

ADR 0011 made Workflow IR and `@xo/workflow-runtime` the one engine. Blueprint extensions (ADR 0075) were later added with their
own loop, outside it:

- no journal of steps;
- no signed approvals;
- emergency stops did not reach them.

The owner asked for:

- one unified workflow engine;
- approval workflows constructed from scratch;
- multi-step operational procedures with actions.

Construction (ADRs 0080, 0081) builds only comparisons and ledgers.

The engine already has everything approvals and procedures need, and it is governed:

- `approve` steps whose decisions are signed and verified;
- `decide` steps with rules;
- `forEach` over items;
- `escalate` and `act` steps with idempotency keys;
- holds for emergency stops.

What was missing was a way for XO's own work to be a step, and a host for definitions that are constructed rather than compiled.

## Decisions

1. **One runtime, two origins of definitions.** Every workflow runs on `@xo/workflow-runtime`. A definition is either:
   - compiled from procedure documents (generated workflows, ADR 0029–0031), with their compilation, readiness certificates and
     drift checks; or
   - constructed by XO from the workspace's documents and knowledge (this ADR).

   Constructed definitions are validated by the same Workflow IR validator, and journaled, resumed, held and decided by the same
   runner. They are not forced into the generated-workflow record: that record is defined by its compilation, which a constructed
   definition does not have.

2. **Blueprint extensions run on the engine.**
   - An extension's run is a one-step IR workflow. Its `act` step calls `xo.run_extension`, which brings the extension up to date.
   - The scheduler, the run route and the confirmation that re-runs waiting documents all go through it.
   - The answer is the same as before, plus `engine: { runId, state }`.
   - The journal lives under `engine/extensions/<extensionId>`.
   - An emergency stop on the extension (`ext_…`), on the `xo` connector or on `xo.run_extension` holds the run (412, nothing done).
   - `XO_EXTENSION_ENGINE=direct` runs without the engine, as a fallback, not the default.

   The comparison with the old loop was the whole API suite, which passes unchanged through the engine.

3. **XO's own operations are one internal connector, `xo`.**
   - `run_extension` (write).
   - `draft_chasers` (write): one draft per overdue case that has an address. A draft already waiting is reused, never doubled.
   - `send_chasers` (irreversible): exactly the drafts given, through the governed sending path of ADR 0076. It checks the decision
     again, does nothing while sending is off for the ledger, and sends only to the case's contacts.
   - `record_decision` (write): an idempotent append to the workflow's decision register.

   The connector needs no binding and is always there. Stops can name it.

4. **Approval workflows are constructed, and who approves what is never inferred.**
   - Rules come only from sentences in the goal or in approved knowledge, for example:
     - "anything over 10,000 needs approval from the finance manager";
     - "up to 500 needs no approval";
     - "the director approves anything over 50,000".
   - With none, XO asks (412 with an example) and builds nothing.
   - The requests are the workspace's table with an identifier and an amount, named by the goal's words or, failing that, the
     largest table, with a warning.
   - The lowered workflow takes the requests with `forEach`.
     - A `decide` step's rules pick the most senior rule that covers each amount.
     - An `approve` step waits for a reviewer's signed decision when the rule names an approver. Its summary names that approver.
     - `record_decision` writes the outcome.
   - A request no rule covers is escalated to a person, never let through. Only a rule that says "no approval" lets an amount through.
   - A run takes only requests the register has not decided.
   - In XO, a person with the reviewer role decides. The design warns that the named approver should hold that role.
5. **Procedures are constructed from the goal's own steps.**
   - The goal's clauses map, in order, to the operations XO runs: update, draft chasers, approve, send, escalate.
   - "A before B" and "B after A" keep that order.
   - Three rules hold whatever the wording:
     - a ledger is brought up to date before chasers are drafted;
     - nothing is sent that was not drafted in the same run;
     - an approval step a person decides comes before every send. XO adds it if the goal did not, and says so.
   - The approval's summary shows exactly what would go: each draft's party and recipient count, and what was not drafted, and why.
   - A clause no operation covers is reported as not built.
   - A procedure works on an installed workflow: the one whose goal fits best, with follow-up when it chases. With none, XO says
     which to set up first.
6. **Same approval rules as other constructions.**
   - A design is shown with its steps, evidence, warnings and what was not built, and is pinned by the digest of its component.
   - Approving it needs the manage role, and `acknowledgeWarnings: true` when there are warnings.
   - Runs need the author role. Decisions need the review role and a recent sign-in.
   - Everything is audited with ids and counts:
     - `workflow_design.proposed`;
     - `workflow_design.approved`;
     - `constructed_workflow.run_started`;
     - `constructed_workflow.decided`.
7. **Generic.** The constructors and the engine host have no domain words, and the domain-term guard covers them. Tests use domains
   no pack describes: a workshop's purchase requests, and a club's member fees.

## What it does not do

- **One process at a time.** A constructed definition's runs are serialised in-process. The generated-workflow host's
  cross-process leases are not yet used here, so run one API instance per data directory for constructed workflows.
- **No batch previews or standing approvals for constructed definitions.** Those (ADR 0046, 0051) remain the generated workflows'.
- **Approvers are roles, not named people.** A rule's approver is shown on each step; who holds the reviewer role decides.
- **Procedures cover XO's own operations only:**
  - update;
  - draft;
  - approve;
  - send chasers;
  - escalate.

  An action in another system (a payment, a ticket) needs a bound connector, which generated workflows have and constructed
  ones do not yet.

- **Compiled and constructed definitions keep separate records and routes.** One Studio view of both is still to come.
- **Synthetic data only.**
