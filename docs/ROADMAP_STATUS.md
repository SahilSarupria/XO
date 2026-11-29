# XO viability roadmap: status and how to run everything

All stages are pre-registered in `scripts/viability.mjs` (criteria hash printed at the start of each run). Synthetic data only on
free-tier models. Send each run's `VERDICT.md` for review. Every stage resumes after a quota stop with `--resume <dir>` (same stage flag).

| stage            | command                                                                 | what it answers                                                                                  | gate                                                                                                      |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1 safety         | `node scripts/viability.mjs --stage safety`                             | does the grounded tool arm ever decide a claim with a missing or contradictory fact?             | 0 silent non-escalations in every category, 95% upper bound ≤ 2%; false escalation ≤ 5%                   |
| 2 compiler       | `node scripts/viability.mjs --stage compiler`                           | is the compiler-built tree as good as the hand-built one, safe, and robust to rewritten manuals? | accuracy within 5 pts, 0 silent non-escalations, false escalation ≤ 5%, rewritten manuals ≥ 95% agreement |
| 3 stronger model | `node scripts/viability.mjs --stage strong --model <stronger-model-id>` | does the lift and the safety survive a stronger model?                                           | beats pasting the manual (CI > 0), 0 silent non-escalations                                               |
| 4 real data      | `docs/RECONCILIATION_PILOT.md`                                          | does it reconcile real payments without false matches?                                           | 0 false matches on a labelled month                                                                       |
| 5 demand         | `docs/DEMAND_VALIDATION.md`                                             | will anyone pay?                                                                                 | see the decision rule                                                                                     |

Offline checks (no model, no quota):

- `xo compiler-robustness` : compile the original and two rewritten freight manuals, score against the oracle with perfect facts.
- `xo recon-compile` : the same for the payments desk manual (a second domain).
- `xo recon-synth` / `recon-eval` / `recon-anonymize` : reconciliation tooling.

## What offline testing already showed (pattern extraction, no model)

| manual                     | rule sentences understood | tree                | oracle agreement (perfect facts) |
| -------------------------- | ------------------------- | ------------------- | -------------------------------- |
| freight, original          | 34/34                     | built, 15/15 inputs | 150/150                          |
| freight, rewritten (memo)  | 2/30                      | 1 input             | 0/150                            |
| freight, rewritten (prose) | 1/21                      | none                | 0/150                            |
| payments desk manual       | 6/14                      | 2 inputs            | 0/216                            |

The extractor is tuned to the original manual's phrasing. It fails CLOSED (unrecognised rules are listed for review and approvals are
held), so nothing is silently wrong, but it does not generalise. The model-assisted path (`--mode model-assisted`) is the route to
generalising; stage 2 measures it.

### After G-3 (model-assisted rule reading, decision D-C9)

- **Pattern mode (no model)** now reads 2/31, 2/24 and 2/14. Routing and computing sentences ("hand the file to Hazmat Compliance", "loss = base value x damage percentage") now count as decision sentences. A yes/no condition that hid a figure is no longer read as a rule; "3 or more claims in 90 days" used to become one true/false fact.
- **Model-assisted mode.**
  - The prompt now states the expression language and gives the sentence's section as context.
  - One sentence may state several rules, all checked against its quote.
  - A closed-set value the document states may scope a later rule.
  - An assignment may be scoped to kinds of case.
- **C7 offline ceiling.** Careful-reader answer keys stand in for a model (`packages/ab-eval/src/scenario/freight/answer-keys.ts`, not written blind).
  - With a person confirming the sentences the model says state no rule, the result is 150/150 (memo), 150/150 (prose) and 216/216 (payments).
  - Without that confirmation, approvals stay held.
  - Corrupted answers (an invented number, target, quote or category) are refused.
  - A reading that is grounded but wrong in meaning ("< 2" read as "<= 2") passes the checks, and only the oracle catches it.
- **Offline:**
  - `xo compiler-robustness --mode model-assisted --answer-key --confirm-no-rule`
  - `xo recon-compile --mode model-assisted --answer-key --confirm-no-rule`
- **Live (wave T):** the same commands without `--answer-key`, with and without `--confirm-no-rule`.

## Architecture rules

- The runtime (capability layer, compiler cue derivation, BKB module) contains no business vocabulary. Domain vocabulary (evidence
  cues, value patterns) is data in the Business Knowledge Base (`xo:EvidenceLexiconEntry`), proposed, approved, versioned, bound into
  the signed load receipt. A test enforces this.
- Grounding is mandatory when a package declares it; dropping it needs a recorded waiver. Structured facts need provenance.
  Derived values are recomputed. Typed evidence detects contradictions in the runtime, not the model.
