# ADR 0059: reviewed identities through XO's entity-resolution pack (amends ADR 0040, 0057)

- Status: accepted (G-4b)
- Date: 2026-11-30

## Context

UW-5 (ADR 0040) proposes resolved matches as `xo-resolution:same-as` claims. Before this ADR, no pack covered the namespace, so an
approved identity was never executable. Each time the resolver ran, a person had to settle the same ambiguous pair again.

## Decision

1. **XO ships a second built-in pack,** `xo.entity-resolution` (namespace `xo-resolution`). It declares `same-as`, whose object is
   the candidate ref (a string of at most 200 characters). An owner installs it by id. It is not installed by default.
2. **A person can confirm an ambiguous subject.** `POST …/entity-resolutions/proposals` accepts
   `confirmations: [{ subject, candidate }]`, but only for a subject the resolver left ambiguous with that candidate among its
   candidates. A person picks between what the evidence offered, never anything else; anything else is refused with 400
   `confirmation_not_offered`. Evidence is required on both sides. The claim is `stated`, with derivation `human`.
3. **Reviewed identities settle later resolutions of the same relationship.** Both resolution routes read the `same-as` claims
   that the executable-use gate passes (approved, interpreted by the pack, authority, evidence still resolving), scoped to the
   request's relationship:
   - **Ambiguous or unmatched subject:** it resolves, with basis `reviewed` and `reviewedBy` naming the claim.
   - **Subject the evidence resolves the same way:** it is confirmed (`reviewedBy`).
   - **Subject the evidence resolves to another candidate:** it becomes ambiguous (`review_disagrees`), never silently one or
     the other.
4. **Afterwards:**
   - The cardinality is checked again over the result.
   - Reviewed links are not proposed again.
   - The audit holds a count of reviewed results, never names.

## Consequences

- A person settles an ambiguous identity once, and the decision is reused while its evidence stands.
- Refs are the caller's. A reviewed identity helps only when the same refs come again, for example row keys or account ids.
