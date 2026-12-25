# Load test, 2026-12-25

Target: a local instance started by the load test (same start-up as npm run dev), rate limit off. Load generated from Intel(R) Xeon(R) Processor @ 2.10GHz, 2 cores, 7.8 GB, Node v22.23.5, linux 6.18.44-fc-v5705 x64.

Configuration: 20 workspaces, 3 sources each, 60 runs at each concurrency of 1, 2, 4, 8, 1 client; latency target p95 ≤ 1000 ms.

## Capacity

**50784 completed runs an hour** at concurrency 2, request p95 41.8 ms (target 1000 ms).

| Phase                                                                    | Asked | Done | Seconds | An hour |
| ------------------------------------------------------------------------ | ----- | ---- | ------- | ------- |
| workspaces created                                                       | 20    | 20   | 0.06    | 1213120 |
| sources uploaded and compiled (and each workspace’s workflow made ready) | 60    | 60   | 1.67    | 129467  |

## Runs at each concurrency

| Concurrency | Runs | Completed | Seconds | Runs an hour | Request p50 / p95 / p99 ms | Run p95 ms |
| ----------- | ---- | --------- | ------- | ------------ | -------------------------- | ---------- |
| 1           | 60   | 60        | 4.96    | 43558        | 14.1 / 27.3 / 38.4         | 96         |
| 2           | 60   | 60        | 4.25    | 50784        | 21.9 / 41.8 / 53.4         | 170.3      |
| 4           | 60   | 60        | 4.43    | 48792        | 47.4 / 76.3 / 84.3         | 326.6      |
| 8           | 60   | 60        | 5.11    | 42285        | 101 / 172 / 180.2          | 748        |

A run is started, each of its two steps approved as a person would, and its workflow read as Studio does, until it completes.

## Requests

| Operation          | Requests | p50 ms | p95 ms | p99 ms |
| ------------------ | -------- | ------ | ------ | ------ |
| create workspace   | 20       | 20.2   | 31.5   | 32.8   |
| upload source      | 60       | 63.6   | 108    | 109.4  |
| compile source     | 60       | 54.4   | 270.9  | 273.4  |
| read capabilities  | 20       | 26.1   | 34.1   | 35.9   |
| approve capability | 40       | 43.6   | 52.4   | 53.9   |
| make workflow      | 20       | 62.2   | 70.7   | 75.1   |
| check readiness    | 20       | 35     | 51.6   | 53.5   |
| start run          | 240      | 53.4   | 167.1  | 180.2  |
| read workflow      | 720      | 23.5   | 92     | 103.5  |
| approve step       | 480      | 48.1   | 157    | 177.2  |

Errors: none. Throttled (429, the per-client limit): 0.

Server process: 187.4 MB resident at most, 1.08 cores on average over the test.
