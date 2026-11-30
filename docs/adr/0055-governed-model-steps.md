# 0055: Governed model steps (`needs_model`, IR step type `model`)

## Status

Accepted under the owner's delegation (cofounder authority, plan decision D-C1), 2026-11-29. Builds the `needs_model` step that
ADR 0043 moved out of W3 and that ADR 0037 named as the token vault's first consumer. Keeps ADR 0045's refusal of free-form model
actions: a model step is a typed step with a validated output, not an action.

## Context

XO's generality depends on letting a model do what fixed rules cannot: classify an exception, summarise a case, draft a message,
read a value out of prose. Until now no workflow step on a data path could call a model (design rule R-DET). The `extract` step
existed in the IR, but the instance never bound an extractor, so in the product it always escalated. The reversible-token vault,
its sealed store, erasure and sweep were built and tested with no consumer.

The owner's viability tests (`scripts/viability.mjs`, branch `stage1-abstention-safety`) showed that a model used as a grounded
tool can be made to fail closed: 0 of 216 silent non-escalations on missing or contradicted facts. The same discipline applies here.

## Decision

1. **A new IR step type `model`** (feature `model_step`, determinism `model_assisted`). Fields:
   - `task`: one of `classify`, `summarise`, `draft`, `read`. The host maps each to fixed instructions of its own; the workflow
     cannot replace them.
   - `instruction`: what this step asks, up to 2000 characters. It is treated as untrusted text, filtered like a person's request.
   - typed `outputs`: string (with `maxBytes`, at most 8000), number, integer, boolean or enum. `json` is refused.
   - optional `restore`: the string outputs in which placeholders are turned back into real values.
   - `maxModelCalls`: 1 to 3, default 1.
2. **What the validator refuses** (`@xo/workflow-ir`):
   - a model step without outputs;
   - a `json` output;
   - a string output without `maxBytes`;
   - `restore` naming anything but a string output;
   - an idempotency key or compensation on a model step.
   - **`MODEL_OUTPUT_UNAPPROVED`:** an `act` or `compensate` step with a `write` or `irreversible` side effect that depends on a
     model step must also depend on an `approve` step that itself depends on that model step. A person always sees and decides
     what a model produced before it causes an effect.
   - **`MODEL_OUTPUT_FORBIDDEN_INPUT`:** a model output may never be bound to an act input that names who receives something or
     what is attached or paid (`to`, `cc`, `bcc`, `recipient(s)`, `attachment(s)`, `amount`, and names ending in `_amount` or
     `Amount`).
3. **The engine** (`@xo/workflow-runtime`):
   - It calls a `ModelStepHost` when one is configured. Without one, a workflow with model steps is refused at start, as every
     unsupported feature is.
   - It re-checks every output against the declared field types, and counts model calls against the step's budget and the
     run's daily caps.
   - A host refusal (`ModelStepRefused`) escalates the run with its code. In a preview, a model step escalates
     (`PREVIEW_NOT_EXACT`), as `extract` does: what follows cannot be shown exactly. So a workflow with a model step is never
     batch-approved or covered by a standing approval; every run's approval is decided by a person, live.
4. **The instance's host** (`apps/api/src/model-steps/`) applies the workspace's setting `modelSteps.mode`:
   - **`off`** (the default): every model step escalates with `MODEL_STEPS_OFF`. An admin turns model steps on.
   - **`local`:** only a model on this instance's own network (Ollama) may be used. It receives the step's inputs as they are; a
     local model may see the workspace's own data (ADR 0037).
   - **`hosted_tokenised`:** a hosted model may be used, and only through a typed egress request:
     - Every string input is first tokenised: each value the leak guard recognises (the workspace's dictionary and the pattern
       packs) is replaced by the workflow's reversible placeholder (`CLIENT_0001`).
     - The guard then scans the whole request again, and any remaining hit blocks it.
     - The model's answer is checked by the vault: an unknown or mangled placeholder rejects it, and so does a placeholder in an
       output that is not in `restore`.
     - Placeholders are put back only in `restore` outputs.
     - **The residual risk is stated in Settings:** a name XO was never given (it appears in no list and no setting) is not
       recognised and would reach the model as written. The NER sidecar that would catch it is still deferred (ADR 0037).
   - Residency still decides first (ADR 0045, UW-14): in `strict_local` no hosted provider can be reached at all.
   - **Budgets:** per workspace and per day, `modelSteps.callsPerDay` (default 200) and `modelSteps.outputTokensPerDay` (default
     200 000), counted in `<data>/<ws>/model-steps/usage-<date>.json`. A step over budget escalates with `MODEL_BUDGET`. This
     ledger is the first meter that P-3 (plans and quotas) builds on.
   - **Audit:** `model-step.completed` and `model-step.refused`, carrying the run, step, task, provider, call count, output tokens
     and placeholder count, with a reason code for a refusal. Never the instruction, an input, an output or a value.
   - Calls made outside an HTTP request (a scheduled run) run inside the workspace's protection context, so the leak guard has the
     dictionary there too.

## Consequences

- The vault has its first consumer; its retention and its erasure when a workflow is archived now protect real data.
- A model step can be authored through the definitions API and run end to end. The composer does not yet add model steps for
  unmatched needs; G-2 (semantic matching) and G-3 (rules from manuals) decide where they belong.
- Model behaviour is tested with scripted providers only; live models are wave T.

## Reopen if

- A real workflow needs a model step's output to reach an effect without a live approval (then it needs an approved, recorded
  preview of that exact output; see the payload-bound approval of ADR 0046).
- The NER sidecar ships (then `hosted_tokenised` can also tokenise names XO was never given).
