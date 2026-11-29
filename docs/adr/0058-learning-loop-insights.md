# ADR 0058: the learning loop: insights from independent corrections (amends ADR 0057)

- Status: accepted (G-7)
- Date: 2026-11-30

## Context

G-4 applies a reviewed correction to the exact record it was made on. The same misreading on the next batch's new records still
needs a person every time. The plan's loop is outcome → observation → validated insight → reviewed pack change → a measured
improvement, with one hard rule: an insight without independent evidence is never promoted.

## Decision

1. **An insight generalises corrections of one field of one workflow definition:** "when `field` reads `from`, it should read `to`".
   `GET …/generated-workflows/{id}/insights` lists every one the stored corrections suggest, with its evidence counts.
2. **Independent evidence:** corrections of at least 2 different records in at least 2 different runs, and no correction of the
   same reading to another value. Several records in one batch can share one cause (one bad export) and say nothing about the
   next batch, so they are not independent. An insight that fails is listed with why, and `POST …/insights/{id}/propose` refuses
   it (412 `not_independent`).
3. **A promoted insight is one claim,** `xo-run:rewrites-field` `{field, from, to}`, scoped to the definition. Each run it came from
   is evidence (the run manifest), and its origin is `inferred`. It goes through the one executable-use gate: approved by a
   reviewer other than the proposer, interpreted by XO's `xo-run` pack (1.1.0 declares the predicate), and every run still
   standing.
4. **It applies at previews and starts of item runs** to fields that read exactly `from`, never over an exact-record correction.
   The preview lists each one under `itemsSource.learnedRewrites` (item, field, claim, insight).
5. **A contradicted insight stops at once.** A correction of a value an insight rewrote is evidence against that insight. It is not
   a new reading to generalise. From then on the insight no longer applies (stopping is the safe direction, so it needs no
   review), and it is listed as contradicted. Retiring its claim is a reviewed change, as for any knowledge.

## Measured

`apps/api/test/learning-loop.test.ts` runs a benchmark of 6 repeated batches of 20 new records in each of the three
organisations. Each export has a systematic misreading, an ambiguous one (one value standing for two truths) and one-off mistakes.

| Organisation             | Corrections a person made, per batch | Promoted | Withdrawn | Wrong rewrites  |
| ------------------------ | ------------------------------------ | -------- | --------- | --------------- |
| Certificate distribution | 8 → 9 → 5 → 3 → 5 → 4                | 1        | 0         | 0               |
| Payments desk            | 6 → 10 → 5 → 4 → 3 → 0               | 1        | 0         | 0               |
| Freight claims desk      | 7 → 10 → 1 → 2 → 4 → 2               | 2        | 1         | 1, in one batch |

- The systematic misreading stops needing a person from the third batch. What remains are the one-off and ambiguous corrections,
  which no generalisation may fix, and these are held back.
- In the freight desk, two batches agreed by chance on one meaning of an ambiguous value. That insight was promoted and was wrong
  once, and the first correction of what it rewrote stopped it. Independent evidence lowers that risk but cannot remove it. The
  reviewer and the contradiction rule are what contain it.

## Consequences

- Improvement on repeated work is real and measured on synthetic batches. Real batches are a wave T measurement.
- Insights are exact-value rewrites only: no patterns, no normalisation, nothing across definitions.
- Rejections, escalations and loose matches are still recorded and do not change runs.
