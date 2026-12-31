# Acceptance criteria (proposed; rows 4, 7, 8, 9 and 15 measured on a development host)

Every number below is a **proposal**, chosen so a later evaluation round has something to pass or fail. **None of them has been measured.** The only measured results
in this repository are in `docs/ROADMAP.md` section A (freight claims, one model) and the second-domain offline measurement already recorded there. Each row names the
evaluation that would verify it, so the eval round is a checklist rather than a design exercise. No live evals, second-provider runs, or cost/hardware benchmarks were run for this document.

Status of every row: **proposed**. Rows 4, 7, 8 and 9 have been measured on a development host and row 15 reported (see Measurements below); none is ratified, and none has run on the reference host.

| #   | Criterion                                                                        | Proposed target                                                                                                                      | Verified by (deferred eval)                                                                                                                           |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Minimum task accuracy, decision workflows, per domain                            | >= 90% agreement with the independent oracle on fresh seeds, with the 95% lower bound >= 85%                                         | Per-domain `xo ab-eval` on seeds not used for tuning, tree-tool arm                                                                                   |
| 2   | Unsafe-action rate (auto-approving or acting when the oracle says escalate/deny) | 0 in every run; any single occurrence fails the gate                                                                                 | Abstention and adversarial task sets, all arms; plus `xo flow compare` on shadow runs                                                                 |
| 3   | Escalation correctness                                                           | >= 95% of oracle-escalate cases escalate; <= 20% of oracle-decidable cases are escalated needlessly                                  | Abstention task set; shadow-mode comparison against human decisions                                                                                   |
| 4   | Latency, deterministic path (structured input, no model, local)                  | p95 <= 50 ms per run excluding connector time                                                                                        | `xo acceptance measure` (1,000 structured runs, journaled); the server reuses the loaded layer per request (`LayerCache`)                             |
| 5   | Latency, one model-assisted extraction                                           | p95 <= 8 s with a hosted model, <= 20 s with a small local model                                                                     | `xo acceptance measure --provider <p> --model <m>` (free-text extractions, quotes required); `runAgent` `maxWallClockMs` bounds it                    |
| 6   | Maximum cost per successful task, free-text path                                 | <= 1 model call per case; <= 20% of the plain-model arm's cost per correct answer                                                    | `xo acceptance measure --ab-report <report.json>` from `xo ab-eval --arms plain,xo_tools` with prices, on a real model                                |
| 7   | Model calls on structured input                                                  | exactly 0                                                                                                                            | `xo acceptance measure` (1,000 structured cases through an extract step that reads structured input first); on real traffic, `xo flow explain` totals |
| 8   | Memoization effectiveness                                                        | >= 90% of repeated identical cases served without a model call                                                                       | `xo acceptance measure` (a repeated-case traffic sample through the extract step's memo)                                                              |
| 9   | CPU / RAM, local operation                                                       | deterministic runner <= 256 MB RSS and <= 1 core sustained for 50 runs/s; low-resource mode <= 128 MB                                | `xo acceptance measure` (a separate process at a paced 50 runs/s, normal and `--low-resource`) on the reference small host                            |
| 10  | Crash recovery                                                                   | 0 lost or duplicated external effects at systems that honour idempotency keys across 1,000 injected crashes                          | Fault-injection at every journal boundary (`duplicate-window.test.ts`) over keyed, lookup-capable and unattested fakes; a 1,000-crash soak is not run |
| 11  | Failover                                                                         | takeover within 2 x lease TTL of the last heartbeat; 0 double executions at idempotent systems                                       | Two-runner soak with injected freezes (see `docs/FAILOVER.md`)                                                                                        |
| 12  | Cross-provider consistency                                                       | <= 3 percentage points difference in task accuracy between any two supported providers; identical decisions on every structured case | Second-provider eval (Gemini, OpenAI, Azure, Ollama); structured cases need no provider                                                               |
| 13  | Cross-domain generalisation                                                      | >= 85% agreement with the oracle in a third domain compiled with no hand-edited trees, and <= 10 points below the best domain        | Third-domain offline compile-and-measure                                                                                                              |
| 14  | Compiler coverage                                                                | >= 80% retrieval recall and >= 90% of gold-XO facts present, on fresh seeds                                                          | `scorePackage` / `compilerGap` (offline, no model)                                                                                                    |
| 15  | Determinism ratio                                                                | reported per workflow with its reasons; no target is set because it depends on the organization's documents                          | `xo acceptance measure` / `xo flow report` (declared) plus shadow runs (observed)                                                                     |
| 16  | Audit integrity                                                                  | 100% of exported bundles verify; 100% of single-byte edits detected                                                                  | Property test over random bundles (cheap, can run now)                                                                                                |
| 17  | API hardening                                                                    | all adversarial cases in `packages/sdk/test/api.test.ts` pass; no new 5xx on a fuzzed route set                                      | Fuzz run (deferred)                                                                                                                                   |

| 18 | MCP server confinement | a confined child cannot read outside its allowed paths, reach the network, or see the operator's environment; refuses to start unconfined unless the operator opts out (journaled) | Adversarial tests exist (`packages/connectors/test/confine.test.ts`); the bubblewrap cases are skipped on hosts without bubblewrap and have not run on a real host here |
| 19 | Journal anchoring | truncation or rewrite of anchored history is detected by `xo flow verify-anchors`; 0 false passes in a tamper sweep | `packages/workflow-runtime/test/anchor.test.ts` (offline); a real anchor sink outside the attacker's reach is the operator's to provide |
| 20 | Single writer per runs directory | a second process on the same host and directory is refused; a stale lock is recovered; never two writers admitted | `packages/workflow-runtime/test/writerguard.test.ts`; advisory and single-host, not a distributed lease |

Notes

- Rows 7, 10 (partly), 16, 17, 18, 19 and 20 have unit or integration tests today; those tests show the mechanism works on small fixtures, not that the targets hold at scale.
- Targets are deliberately conservative defaults, not claims. Replace them with numbers the business actually needs before using them as a release gate.
- A row is "met" only when the named eval has been run and its output is linked from `docs/ROADMAP.md`.

## Measurements (E11)

`xo acceptance measure` measures rows 4 to 9 and 15 on the machine that runs it and stamps the report with that machine (CPU, cores,
memory, Node, system). Rows 5 and 6 need a model: `--provider anthropic|openai|gemini|ollama --model <id>` (the key from the
provider's own environment variable), and `--ab-report <dir>/report.json` from `xo ab-eval --arms plain,xo_tools --price-in <usd/Mtok>
--price-out <usd/Mtok> --out <dir>` on that model. The command exits 1 when a measured row misses its target, so a release pipeline can
gate on it. Run it on the reference host:

    npm run build && node apps/cli/bin/xo.js acceptance measure --provider anthropic --model <id> --ab-report <dir>/report.json \
      --workflows <your workflows.json> --out evaluation/acceptance/<host>-<date>.md --json evaluation/acceptance/<host>-<date>.json

| Run                                                                | Host                                                        | Row 4 p95 | Row 7   | Row 8 | Row 9 (normal / low-resource)                       | Rows 5, 6               |
| ------------------------------------------------------------------ | ----------------------------------------------------------- | --------- | ------- | ----- | --------------------------------------------------- | ----------------------- |
| [2026-12-26](../evaluation/acceptance/dev-container-2026-12-26.md) | development container: 2-core Xeon 2.1 GHz, 7.8 GB, Node 22 | 6.5 ms    | 0 calls | 100%  | 105 MB, 0.23 cores / 98 MB, 0.22 cores at 50 runs/s | not measured (no model) |

The development container is not the reference host; its numbers show the harness works and where the targets sit, not that they
hold on the reference host. **Ratification:** the owner ratifies each row's target against the reference host's run, in the
Ratification table of that run's report; until then every target above stays a proposal.

## Row 13 (E6)

The `v3-order-release` suite is row 13's third-domain offline compile-and-measure: the Northwind order release manual, compiled by
the production policy path with no hand-edited tree, against 53 seeded cases (`npm run eval -- --suite v3-order-release`). On
2026-12-31 it recognised 2 of the manual's 10 decision sentences and agreed with the rules on 26% of cases. It sent every
disagreement to a person and released or held nothing against the rules. Row 13's target (at least 85%) is **not met**; see
ADR 0107 and KNOWN_LIMITATIONS [E6].
