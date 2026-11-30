# ADR 0060: the meaning tier of need matching (G-2b)

- Status: accepted
- Date: 2026-11-30

## Context

Needs are matched to the capability catalogue by name, then by their words (G-2). A need named in other words ("chase late payers"
for "Send a reminder to an overdue account") is a gap. The plan asks for matching by meaning, but a model must never decide what a
workflow does, and nothing may be matched outside the catalogue.

## Decision

1. **The free tiers come first,** unchanged and exported as `matchNeeds`: a person's choice, then name, then words.
2. **The meaning tier only proposes.** It runs when a need is still a gap without a tie, and only when the workspace has model
   steps on. It uses the workspace's governed model: the daily budget applies, and under `hosted_tokenised` the need and catalogue
   are tokenised. The model is shown the usable catalogue (ids, names, descriptions). It replies with
   `{ capabilityId, why, sure }` or `{ capabilityId: null }`.
3. **Deterministic checks decide whether a proposal is shown.**
   - The reply is the asked JSON.
   - The capability is in the catalogue (membership).
   - It is usable.
   - `why` is a short sentence that shares a content word with the capability's name or description.
   - `sure` is high, medium or low.
   - A refused reply is counted by reason and never shown.
   - A shown proposal says whether the capability can run yet, and why not.
4. **A person chooses.** The compose response carries `needProposals`, and composes nothing. The person composes again with
   `goal.needChoices: { <need>: <capabilityId> }`, which is the `confirmed` tier. It is honoured only for a usable capability of the
   catalogue; otherwise the need stays a gap, with why.
5. **Measured on a labelled set** (`packages/evaluation/sets/need-matching.json`): three domains, 6 capabilities and 12 needs each,
   2 of them unanswerable. `xo need-matching --set <file> [--mode meaning]` scores precision and recall per tier.

## Measured

- **Free tiers, all three domains:** precision 1.0, recall 0.4 (4 of 10). No wrong or spurious match. The loosely named needs are
  gaps, which is why a meaning tier exists.
- **The property test:** 20 rounds of a model answering junk (invented ids, ungrounded reasons, bad JSON). No proposal outside the
  catalogue was ever shown.
- **Not measured:** the meaning tier's precision and recall with a real model (wave T,
  `xo need-matching --set … --mode meaning`).
- **Not blind:** the set was labelled by the implementer before the matcher ran on it. A blind set in the same schema is a
  wave T item.

## Consequences

- A loosely named need now gets a question with a candidate instead of a dead end, and the person still decides.
- The CLI prompt and the governed template carry the same instructions in two places. They must be kept in step.
