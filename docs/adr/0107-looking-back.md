# ADR 0107: Looking back

Date: 2026-12-26. Status: accepted (engineering).

## Context

A corrected answer was used from the next run on (ADR 0100). The rows answered wrongly before it stayed wrong, and nobody knew how many
there were.

## Decisions

1. **Every lesson is held against the past.** XO compares the answers in the runs it still keeps with the answer a person settled for the
   very same question, or with a rule a person approved, and lists the ones that disagree.
2. **An answer somebody looked at on its own is never listed**, and two whole runs approved with different answers say nothing about which
   was wrong.
3. **A person puts them right in one step, or leaves them.** Putting one right corrects the record; a run that already sent or changed
   something is not touched, and the screen says so.
4. **It is said when it matters**: on correcting an answer, on approving a rule, and in the daily brief until somebody has looked.

## Consequences

The same correction is worth more to a business with three years of runs than to one with three weeks. It reaches back only as far as
runs are kept (the workspace's retention).

Evidence: `packages/judgments/test/look-back.test.ts`, `apps/api/test/proofs-look-back-takeout.test.ts`,
`apps/studio/test/ui/proofs.test.tsx`.
