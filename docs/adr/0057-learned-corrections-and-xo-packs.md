# ADR 0057: learned corrections change the next run, through XO's own pack (amends ADR 0050)

- Status: accepted (G-4)
- Date: 2026-11-30
- Amends: ADR 0050 (claims learned from runs were never executable), ADR 0050 decision 1 (the dependency root)

## Context

UW-11b let a person record what a field of an item should have been and propose it as a claim. A reviewer could approve it, but
nothing read it: no pack covered the `xo-run` namespace, so the executable-use gate refused every such claim, and the next run made
the same mistake. The owner's tests asked for the opposite: a correction, once reviewed, should be used the next time.

## Decision

1. **XO ships its own pack, `xo.run-learning`** (namespace `xo-run`). It declares `corrected-field` with a schema
   (`{ field, value }`: a lower-case field name and a string, number or boolean) and the other run-observation predicates without one.
   An owner installs it like any pack (manage role, recent sign-in), by id: `POST …/knowledge/packs { "builtin": "xo.run-learning" }`.
   It is not installed by default: whether what runs teach may change runs is the owner's decision.
2. **One predicate for corrections**, `xo-run:corrected-field`, with the field in the object. The per-field predicates
   (`xo-run:field.<f>`) could not be declared ahead of time. Earlier claims keep their predicate and are never applied.
3. **A correction is tied to the exact record it was made on.** Its scope is `item:<digest of the item as the run read it>`. It is
   applied only to an item that is identical to that one, field by field; no other record changes, and nothing is generalised.
4. **It is applied only through the one gate (UAC-12).** At a preview or start of an item run, XO reads the corrections in the
   knowledge head and keeps those `executableKnowledge` passes: approved, interpreted by the installed pack, with authority, no
   conflict, and evidence that still resolves (the run it came from still stands). A proposed or rejected correction, or one approved
   while no pack interpreted it, changes nothing.
5. **The person approving sees it.** The preview lists `itemsSource.learnedCorrections` (`{ item, field, claimId }`) and its actions
   show the corrected value. The certificate pins the installed packs (RX-1d).
6. **A state interprets a record when the record is approved.** A correction approved before the pack was installed stays
   uninterpreted in every later state until it is reviewed again. Re-interpretation is a reviewed act, not a side effect of an install.
7. **The dependency root no longer includes the state's pack bindings** (v2). A state records the packs installed when it was made,
   so a pack installed after the head entered the root only at the next approval, of anything, and every certificate went stale then.
   Packs are pinned directly in the certificate and checked at every start. Certificates issued under v1 go stale once.

## Consequences

- The owner can teach XO a fix once and see it applied, with the claim named, before the next send is approved.
- XO's resolution claims (`xo-resolution`) are covered by a second built-in pack (ADR 0059).
- Only `corrected-field` has a consumer. Rejections, escalations and loose matches are recorded and typed, but do not yet change runs.
