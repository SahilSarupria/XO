# ADR 0056: joins, branch failure and calls (amends ADR 0045)

- Status: accepted (G-6)
- Date: 2026-11-30
- Amends: ADR 0045 §3 (parallel branches and subworkflows were refused)

## Context

The engine already runs independent steps at the same time: the step graph is a DAG, and ready steps start in document order up to `maxConcurrency`. What it lacked for real flows is:

- **Joins with stated semantics.** A merge after two `runIf` branches ran even when neither branch ran.
- **Failure on one branch.** A branch could not fail without failing the run.
- **Calls.** One workflow could not call another as a step.

The "understand my business" proposals (G-5) produce all three.

## Decision

1. **`join`** applies to a step with several `needs` (feature `join_any`).
   - **`all`** is the default and is today's behaviour: every need succeeded or was skipped.
   - **`any`**: at least one need succeeded and every other is finished. When every need was skipped, the step is skipped too, and the skip propagates to what follows.
   - A failure that stops the run (`onError: fail`, `escalate` or `compensate`) is unchanged by either join.
2. **`onError: 'skip'`** (feature `skip_on_error`): a failed step is journaled as failed and then skipped, and the run goes on.
   - It is allowed only on a step without a side effect (`SKIP_ON_EFFECT`).
   - An effect whose outcome is unknown still escalates (EFFECT_UNKNOWN), whatever the step says.
3. **`call`** (feature `subworkflow`) runs another workflow of the same component as one step.
   - **Inputs and outputs.** Its inputs are bound like any step's. Its declared `outputs` are read from the callee's result and type-checked (CALL_OUTPUT_INVALID).
   - **Child run.** The callee runs as a child run with the caller's runner options, so it uses the same store, connectors and the component's own policy. Its id is derived from the parent run and the step (`callRunId`), so a replayed or resumed parent finds the same child, and the child's journal can be explained and replayed on its own.
   - **Authority is never widened.** A call can only name a workflow of the same signed component, which runs under the same grants. A test checks that a called workflow is refused exactly what it would be refused when run directly, over every grant set.
   - **Outcomes:**
     - the callee's escalation escalates the caller (`CALLEE_ESCALATED`, naming the child run);
     - its failure fails the step, under the step's `onError`.
   - **The validator refuses:**
     - an unknown callee (`CALL_UNKNOWN_WORKFLOW`);
     - a cycle (`CALL_CYCLE`);
     - a callee that runs a batch (`CALL_CALLEE_WAITS`); a callee that waits is allowed since RT13 (below);
     - unbound required inputs (`CALL_INPUT_MISSING`);
     - unknown inputs (`CALL_INPUT_UNKNOWN`);
     - unknown outputs (`CALL_OUTPUT_UNKNOWN`);
     - a declared determinism weaker than the callee's steps (`DETERMINISM_MISMATCH`).
   - **Model output.** A call whose callee uses a model counts as a model step for ADR 0055's rule: its output reaches an effect only through an approval.

## Consequences

- **What is refused before start.** ADR 0045's refusal of "parallel branches" and "subworkflows" now applies only to what the engine still does not do:
  - a race (first success cancels the others);
  - a call into another component.
- **No composer emits these constructs yet.** They are written in Workflow IR. Compiled capability strategies that would need them are still refused by the readiness answer.
- **Future work.** ~~A waiting callee needs parent-and-child waiting and approval routing.~~ Done in RT13 (below).

## Amendment (RT13, December 2026): a called workflow may wait

- **The parent waits on the child.** When the child run waits (for a person's approval, a date or an event), the call step is
  journaled `child_wait_started { step, child }` and the parent run waits. Its other waiting steps, a tick, a restart or a resume
  leave it waiting; nothing in the parent or the child runs twice.
- **The child's approval goes to the child's approvers.** The request is the child's own (its run, its step, its summary), delivered
  by the runner's approval sink and listed by a runner of the child's workflow, not the parent's. A store that holds both runs reads
  each with its own workflow (`listApprovals` and `tick` skip another workflow's runs).
- **The parent resumes once.** The child's `run_started` names its parent and the parent's workflow. When the child ends (a decision,
  an event, a timer), the parent is resumed by a runner of its own workflow, which takes the child's outcome as the step's, once:
  completed fills the outputs; escalated escalates the parent (`CALLEE_ESCALATED`); failed fails the step.
- **Cancelling the parent cancels the child**, which reads its parent's cancel request as a batch item does.
- **Still refused:** calling a batch (`CALL_CALLEE_WAITS`). Call it once per item, or start it on its own.
- Tested in `packages/workflow-runtime/test/call-waits.test.ts`. No composer emits `call` yet, so workflows built from goals do not
  use it; a workflow written in IR does.
