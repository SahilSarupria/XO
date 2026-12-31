# @xo/conformance

XO_PROTOCOL §4: the conformance suites, one per role. Each suite returns a report: the role, the suite and protocol versions, what
was checked, and for each check the requirement it tests, whether it held, and what was seen.

| Role                          | Suite                  | What it needs                                                                                                                    |
| ----------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Registry (§8)                 | `checkRegistry`        | A catalogue address (and a token for a private one); a publish token only to check immutability, which publishes a probe package |
| Distribution client (§9.2)    | `checkDistribution`    | A `verify(bytes)` that unpacks and checks an archive (default: `@xo/package-sdk`)                                                |
| Loader / Runtime (§10.2–10.3) | `checkLoader`          | Nothing: it loads fixture packages with `@xo/capability-layer`                                                                   |
| Benchmark Engine (§12)        | `checkBenchmarkEngine` | The engine's suite reader, scorer, report signer and verifier                                                                    |

`xo conformance` (the CLI) runs the registry, distribution and loader suites; an XO instance's `GET /registry/v1/conformance` runs
the distribution, loader and benchmark-engine suites against itself.
