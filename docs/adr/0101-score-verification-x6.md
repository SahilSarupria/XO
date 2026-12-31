# ADR 0101: Independent verification of published scores (X6)

Date: 2026-12-31. Status: accepted (engineering). Builds on the suite runner (X3), the hosted registry (X4) and ADR 0096 §10 (no
blockchain).

## Context

SPECIFICATION §3.4 and XO_PROTOCOL §12.6 and §13 require that a published score can be disputed with evidence. The dispute is re-run
by an engine other than the one that produced the score. Certified and self-reported scores are kept apart, and every result is
kept. X6's acceptance: an independent runner re-runs a challenger's set, a score beyond tolerance is revised, and both results are
kept.

## Decisions

1. **A score report is a signed statement of one complete suite run.** It names the XO, the suite's digest, the exact task ids
   asked, the host model, the scorer, and the scores with the XO and without it. It is a DSSE envelope signed with the instance's
   governed key and carries that key's public half. Anyone can check it; the key id is the key's own digest.
2. **A published claim is self-reported.** The publisher chose to publish it, so its signer does not matter. Certification comes
   only from a verified runner measuring the score in a challenge.
3. **A verified runner is a runner token made with the runner's signing key.** The catalogue's owners decide who is independent. XO
   refuses the runner whose key signed the disputed score (§13.3).
4. **A re-run repeats the claim exactly, then tests it on new cases.** The runner asks the claim's own task ids on the claim's host
   model, then the challenger's set on that model. It signs both reports. The catalogue checks the signatures, the package, the
   model, the task ids and the set's digest.
5. **The outcome follows a fixed rule.** The challenge is upheld when the claim and the first re-run differ by more than the
   tolerance in either direction (3 points by default; the owners may set 0.5 to 20). It is also upheld when the second re-run is
   more than the tolerance below the claim. Upheld: the claim is overturned and a certified revision stands, at the lower of the two
   re-measured scores. Otherwise the claim stands, marked reproduced. A revision is never replaced by a self-reported claim; only a
   new version or a new challenge changes it.
6. **The record is append-only.** Each score keeps its history of statuses with reasons. The re-runs are kept as evidence, and
   challenges keep their outcome. Each challenger's counts are public (§13.5). The challenger's set is shown only to runners
   (§3.3).
7. **No bonds.** The consequence of a false claim or a bad-faith challenge is the record (ADR 0096).

## Consequences

- A runner's suite runs are kept apart from its Library's own (`verification-runs/`), so a re-run never becomes the score the
  runner's Library shows.
- Limitations are recorded in KNOWN_LIMITATIONS [X6]: the fixed rule, no arbitration track, and independence as the owners'
  judgement.
