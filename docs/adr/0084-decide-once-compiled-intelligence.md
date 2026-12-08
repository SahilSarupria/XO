# ADR 0084 — Decide once: compiled intelligence, a decision ledger, and proof of what it saves

Status: accepted (owner delegation, 8 Dec 2026: "implement P3 and P4 how you see fit")

## Context

The owner's goal is a better outcome than a model or another product gives on the same work: more accurate, cheaper, faster,
and with the business's data kept in. A model answers every question from the beginning, every time: it pays again, may answer
differently, and sends the data again. XO already has the parts that can do better, but they do not yet add up to something that
can be shown:

- deterministic tiers before any model (mapping by alias, words and shape; roles from structure);
- remembered layouts and confirmed placements, which stop XO asking the same question twice;
- governed model access (off, local, or hosted with tokenised values and a leak guard), metered per plan;
- a learning loop for field corrections that promotes only on independent evidence.

What is missing: one rule for when a model is used and what its answer is worth; a record of how every decision was made and what
it cost; a check of new knowledge against the past before it is approved; watching approved knowledge after; and a way to show the
customer, in numbers, what XO did not have to send, call or spend.

## Decisions

1. **The rule for every decision that is not fixed in advance.** Four tiers, cheapest and most trusted first:
   `rule` (deterministic), `knowledge` (an answer a person confirmed before, approved and compiled), `model` (a proposal that
   deterministic checks must accept, never authority on its own), `person`. A person confirming an answer is what turns it into
   knowledge, so the same question is never sent to a model, or asked of a person, again. Deterministic workflows stay
   deterministic; this rule governs everything else.
2. **A decision ledger (`@xo/decision-ledger`).** Every such decision is one append-only record: kind, scope, subject, tier, the
   knowledge it used, the model call's cost, tokens, latency and bytes sent, a digest of the case's structure, and an id-shaped
   answer. Outcomes (a person confirmed or corrected it, and what that compiled) are appended later; nothing is rewritten. Records
   are checked before they are written: ids, kinds, digests and counts only, unknown fields refused, so no value, name or sentence
   can reach the ledger.
3. **Replay before approval.** New knowledge (a layout, a mapping) is run against every past case of its kind before a person
   approves it. It _agrees_, _conflicts_ with an answer a person stood behind, _overrides_ one only a rule or model gave, or
   _covers_ a case a person or a model had to answer. Knowledge that conflicts with a person's decision is reported as not safe;
   the replay changes nothing. The saving is measured on the workspace's own history, not promised.
4. **Watching after approval.** Each decision made by knowledge counts as a use; a person correcting one counts against that
   knowledge. Knowledge corrected even once is listed for review (retirement is proposed, never silent).
5. **The value report.** Per workspace and workflow: decisions by tier and by month, what models cost and were sent, what was
   waiting for a person, what a person compiled, and how checked decisions stood. Beside it, an estimate of a model reading every
   document whole, on stated assumptions returned in words (tokens per byte, tokens written, prices as configured, no money
   without prices). It is labelled an estimate everywhere.
6. **Organisation learning stays the organisation's.** The ledger and the knowledge it compiles are the workspace's. Moving
   learned knowledge to another organisation is a separate, explicit export with no values in it (ADR 0085), never a side effect.

## Consequences

- The question "is XO better than a model here?" has an answer per workspace, from its own records, which improves as people
  confirm answers.
- A model is called only where no rule or knowledge decides, and what it costs is visible.
- More records per run (one per decision). They are small and append-only; compaction can come later.
