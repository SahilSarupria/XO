# Acceptance measurements, 2026-12-25

Host: Intel(R) Xeon(R) Processor @ 2.10GHz, 2 cores, 7.8 GB, Node v22.23.5, linux 6.18.44-fc-v5705 x64. Measured 2026-12-25T22:04:31.571Z.

| Row | Criterion                                                       | Target                                                                                                      | Measured                                                                                                            | Result       |
| --- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------ |
| 4   | Latency, deterministic path (structured input, no model, local) | p95 <= 50 ms per run excluding connector time                                                               | p95 6.54 ms (median 3.76, p99 11.97, max 20.15) over 1000 runs; 1000 completed                                      | met          |
| 5   | Latency, one model-assisted extraction                          | p95 <= 8 s with a hosted model, <= 20 s with a small local model                                            | not measured here                                                                                                   | not measured |
| 6   | Maximum cost per successful task, free-text path                | <= 1 model call per case; <= 20% of the plain-model arm's cost per correct answer                           | not measured here                                                                                                   | not measured |
| 7   | Model calls on structured input                                 | exactly 0                                                                                                   | 0 model calls over 1000 structured cases; 1000 completed                                                            | met          |
| 8   | Memoization effectiveness                                       | >= 90% of repeated identical cases served without a model call                                              | 100% of 900 repeated cases served without a model call (100 calls for 100 distinct cases in 1000); 1000 completed   | met          |
| 9   | CPU / RAM, local operation                                      | deterministic runner <= 256 MB RSS and <= 1 core sustained for 50 runs/s; low-resource mode <= 128 MB       | normal: 104.9 MB at most, 0.229 cores, 50 runs/s; low-resource: 97.5 MB at most, 0.216 cores, 50 runs/s (30 s each) | met          |
| 15  | Determinism ratio                                               | reported per workflow with its reasons; no target is set because it depends on the organization's documents | bench_decide 100%, bench_read 0%, refund_desk 100%                                                                  | reported     |

## How each row was measured

- **Row 4.** Structured cases through a durable two-step decision workflow (rules, then a decision tree), each run journaled to disk, one at a time; 20 warm-up runs not counted. No connector step, so no connector time.
- **Row 5.** Not measured here: no model provider is configured. Run with --provider and --model (and the provider’s key in the environment).
- **Row 6.** Not measured here: give the report of `xo ab-eval --arms plain,xo_tools --price-in <usd/Mtok> --price-out <usd/Mtok> --out <dir>` on a real model with --ab-report <dir>/report.json.
- **Row 7.** Structured cases through a workflow whose extract step reads structured input first, with a model reader that counts every call it is asked to make.
- **Row 8.** A traffic sample of 100 distinct free-text cases, each sent 10 times in a shuffled order, through the extract step with its memo; a counting stand-in answers for the model (memoization does not depend on its answer).
- **Row 9.** A separate Node process runs the deterministic decision workflow at a paced 50 runs a second for 30 seconds, journaling to disk, sampling its own resident memory every 250 ms; cores are its CPU time over wall time. Then again in low-resource mode (one batch item at a time, small journal segments).
- **Row 15.** Declared by each workflow’s steps (`xo flow report`); the observed ratio comes from shadow runs on the organization’s own cases.

## Determinism, per workflow (row 15)

- **bench_decide**: 100% of steps deterministic (2 deterministic, 0 model assisted, 0 human)
  - verdict: deterministic
  - tier: deterministic
- **bench_read**: 0% of steps deterministic (0 deterministic, 1 model assisted, 0 human)
  - read: model assisted, skipped when structured input is given (reads free text into structured facts with a model)
- **refund_desk**: 100% of steps deterministic (2 deterministic, 0 model assisted, 0 human)
  - decide_refund: deterministic
  - record: deterministic

## Ratification

These numbers are this host’s. A target becomes a release gate only when the owner ratifies it against the reference host’s run:

| Row | Ratified target | By  | On  |
| --- | --------------- | --- | --- |
| 4   |                 |     |     |
| 5   |                 |     |     |
| 6   |                 |     |     |
| 7   |                 |     |     |
| 8   |                 |     |     |
| 9   |                 |     |     |
