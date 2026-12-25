# Load test (O12)

How many workspaces, sources and runs an hour one XO instance carries, at a stated latency. `scripts/load-test.mjs` drives an
instance over HTTP the way people do, measures every request, and reports the capacity at the latency target. This page is the
internal publication of its results: every run worth keeping is added to the table below, with its report.

## What it does

1. Creates the workspaces.
2. In each, uploads and compiles the sources (a small procedure each, every one different), approves the first one's capabilities,
   makes a workflow from it and checks it is ready.
3. At each concurrency of the ramp, drives runs to completion: starts a run, approves each of its two steps as a person would, and
   reads the workflow as Studio does.

It reports throughput (workspaces, sources and completed runs an hour), request latency percentiles per operation and per
concurrency, errors by status, the server's memory and CPU (when it starts the instance itself), and the **capacity**: the most
completed runs an hour at any concurrency whose request p95 stayed within the target, with every run completed.

## Running it

On the reference host, against the deployed instance (give several access keys: each is limited per minute, and a 429 is reported
as throttled, not as a failure of capacity):

    node scripts/load-test.mjs --url https://<instance> --keys <key1>,<key2>,<key3> \
      --workspaces 50 --sources 5 --ramp 1,2,4,8,16,32 --runs-per-level 200 --target-p95-ms 1000 \
      --out evaluation/load/<host>-<date>.md --json evaluation/load/<host>-<date>.json

Run the load generator on a different machine from the instance, so the two do not share CPU. On one computer, `--local` starts
the built API (`npm run build`) the way `npm run dev` does, in a fresh data directory with its own key and the per-client rate limit
off, and stops it at the end.

## Results

| Date                                                            | Instance                                                                        | Load from                   | Configuration                                                               | Capacity                                                                                                 | Server         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------- |
| [2026-12-26](../../evaluation/load/dev-container-2026-12-26.md) | local, development start-up, on the same 2-core container as the load generator | 2-core Xeon 2.1 GHz, 7.8 GB | 20 workspaces, 3 sources each, 60 runs at concurrency 1, 2, 4, 8; p95 ≤ 1 s | 50,784 completed runs an hour at concurrency 2 (request p95 42 ms); at concurrency 8, request p95 172 ms | see the report |

The development container is not the reference host, and its load generator shares the instance's two cores, so its numbers set a
floor, not the reference host's capacity.
