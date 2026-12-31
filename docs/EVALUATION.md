# Evaluation harness (UW-13, wave W1 skeleton)

One harness measures what XO claims, on labelled sets whose provenance and content hash are part of every result. Thresholds are the
owner's, and the commercial readiness register says what still blocks a first pilot.

```bash
npm run eval                    # every suite; prints the report
npm run eval -- --fast          # skip slow suites
npm run eval -- --suite tabular-reading,document-kinds
npm run eval -- --write         # also update evaluation/REPORT.md and evaluation/report.json
npm run eval -- --check         # exit 1 if a ratified threshold fails, or the thresholds or register are invalid
```

The current report is [evaluation/REPORT.md](../evaluation/REPORT.md). A test fails when it is stale, so the committed numbers are
always the numbers the code produces.

## Suites

| Suite                       | Measures                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Evidence for   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `tabular-reading`           | Header, column-type and record-count accuracy on UW-3's 170-table labelled corpus.                                                                                                                                                                                                                                                                                                                                                                           | UAC-19         |
| `document-kinds`            | Right document kind proposed first, abstention, certificate precision and recall.                                                                                                                                                                                                                                                                                                                                                                            | UAC-19         |
| `egress-boundary`           | Real values reaching a typed request over 200 random tables, and hosted calls passing `strict_local` (both must be 0).                                                                                                                                                                                                                                                                                                                                       | UAC-24, UAC-25 |
| `intelligence-oracle`       | Customer intelligence per category, with a deterministic stand-in model; restricted-content leaks.                                                                                                                                                                                                                                                                                                                                                           | UAC-17, UAC-19 |
| `v1-vertical`               | The V1 path: reading the client list, pairing each row with its document by name, wrong pairings (must be 0), rows and documents left out with the right reason.                                                                                                                                                                                                                                                                                             | UAC-5, UAC-19  |
| `reconciliation`            | The reconciliation path a workflow extension runs: route each document by the blueprint, read its fields by the schema, record it, match. Measures routing, field accuracy (pilot gate 3), false matches (gate 2, must be 0), match recall, and documents not recorded (gate 5, must be 0). Synthetic set: the made-up broker. A labelled month: `--set reconciliation=<dir>` with `labels.json` (format in `packages/evaluation/suites/reconciliation.ts`). | UAC-5, UAC-19  |
| `organisation-reading`      | K1: columns given the right role (values and headers together) and kinds of document told apart by content, now and as before K1, and the questions added. Synthetic set in `packages/evaluation/sets/organisation-reading`; the acceptance set (30 real workbooks): `--set organisation-reading=<dir>`.                                                                                                                                                     | K1             |
| `goal-kinds`                | G2j: goals planned right, kind by kind (list, message, documents, missing-documents, judgment, alert, filing, system-change, follow-up, composed), and goals XO cannot do said so. `--release-goals` writes `apps/api/goal-releases.json`: a kind is released only by a real blind set (`--set goal-kinds=<dir>`) with at least 30 goals of it passing its threshold (`goal-kinds/<kind>`).                                                                  | G2j            |
| `multilingual-reading`      | K5: fields read right in English, Hindi and mixed Hindi-English documents (20 each, the same records), how far Hindi and mixed fall behind English (gate: 5 points), and values read wrong (0). A blind real set: `--set multilingual-reading=<dir>`.                                                                                                                                                                                                        | K5             |
| `expert-interview`          | K11: an expert interview compiled into a decision: five simulated experts answer 45 cases, then 50 fresh cases blind; agreement per expert, the lowest (gate: 90%), and the lowest when they slip on one answer in twenty.                                                                                                                                                                                                                                   | K11            |
| `v2-invoice-reconciliation` | E6: the second vertical through the composed workflow (accounts-receivable pack): invoices and credits right after each month, wrong claims (0), steps a person took, model calls. A real set: `--set v2-invoice-reconciliation=<dir>` (`xo-reconcile-set/1`).                                                                                                                                                                                               | E6             |
| `v3-order-release`          | E6: the third vertical compiled from its manual with no hand-edited tree (ACCEPTANCE row 13): decision sentences recognised, agreement with the rules, wrong confident decisions (0), disagreements sent to a person. A real set: `--set v3-order-release=<dir>` (`xo-decision-set/1`).                                                                                                                                                                      | E6, row 13     |
| `injection-corpus`          | The UW-1 injection corpus's structural checks in the compiler, intelligence layer and workflow runtime (slow).                                                                                                                                                                                                                                                                                                                                               | UAC-17         |

Each suite does three things in every result:

- names its labelled sets with version, provenance (`synthetic` or `real`) and a SHA-256 of their content;
- says which acceptance criteria it is evidence for;
- states its limits.

Notes never contain customer content.

**Adding a suite.**

1. Write a `Suite` in `packages/evaluation/suites/` and add it to `suites/index.ts`.
2. Give each measure a proposed threshold in `evaluation/thresholds.json`.
3. Run `npm run eval -- --write`.

## Labelled sets

A labelled set records how its labels were made: by whom, and with what in view. A set written with the code in view shows that a
mechanism works, not how well it works on real documents. UAC-19 needs real sets: real customer workbooks and certificates for the
first vertical, labelled by someone who has not seen the code's output. Those come with the pilot (R12, R13).

Real customer documents never go into the repository. A real set is read from a path given at run time, and only its hash, size and
measures enter the report.

### Labelled V1 sets

Format `xo-v1-set/1`: a folder holding `labels.json`, the client list (`.csv` or `.xlsx`) and a `documents/` folder. `labels.json`
states `provenance` (`real` or `synthetic`), `labelledBy` (a role, never an email), `labelledWith` (`blind`, `code-in-view` or
`construction`), the list path, the name and email column headers, and, for every row, the true document or the true reason it is left out
(`no_name`, `no_document`, `several_documents`, `name_on_several_rows`, `blank`), and for every document, the row it belongs to or the
reason it is left out (`matches_no_one`, `matches_several`). Labels state the truth, not what XO is expected to do.

Run on a sample: `npm run eval -- --suite v1-vertical --set v1-vertical=/path/to/sample`. A real set inside the repository is refused, as is a
set with a symbolic link. **Ratify the thresholds before measuring** (at least `wrong-pairings` at most zero). A fully blank line is dropped by
the table reader before pairing; the suite counts such a row as left out.

### Generality gates (Revision 4)

- **G-1**, the generic-code-diff gate: `node scripts/generic-diff-gate.mjs --base <ref> --head <ref> [--strict]` lists changed files outside
  `evaluation/generic-allowlist.json`. The CI job `generic-diff` runs it on pull requests and is informational until a vertical run makes it
  strict.
- **G-3**, domain isolation: `apps/api/test/domain-isolation.test.ts` runs the V1 flow with no pack, an unrelated pack and its own pack, and
  compares the safety behaviour.

## Thresholds (UAC-19)

`evaluation/thresholds.json` holds one bound per measure, with its rationale.

- **Proposals do not gate.** Every threshold starts as `proposed`. A proposal is shown beside its measure and never gates anything.
- **The owner ratifies.** A threshold becomes `ratified` when the owner sets `status`, `ratifiedBy` and `ratifiedAt`. Ratify before
  looking at new numbers, not after.
- **Failures surface.** A ratified threshold that fails appears in the verdict, and `--check` exits 1.

**Where the proposals come from.**

- Most are engineering proposals made from the current measurements.
- The intelligence ones are carried over from `packages/intelligence-eval`.
- The egress ones restate ADR 0019 and 0020, and tests that fail the build enforce them anyway.

## Commercial readiness register (UAC-20)

`evaluation/register.json` lists R1 to R18. Each item has a title, an owner, a status (`open`, `in_progress`, `closed`, `accepted`),
evidence and the next step. Ten items block a first pilot with real customer data: R1, R2, R3, R4, R6, R10, R11, R12, R13 and R17.
The pilot gate stays **blocked** until each of them is closed, or explicitly accepted by the owner (`acceptedBy`, `acceptedAt`).

A test checks four things:

- every item is present;
- every item has an owner;
- an accepted item records who accepted it;
- every cited file exists.

R8, R9, R15 and R16 are not titled in the plan text this was built from; they are marked `titleUnconfirmed` until they are
confirmed from the A1 audit.

## Release gate (E7)

`npm run eval -- --check --baseline evaluation/report.json` fails when a ratified threshold or floor fails, when the thresholds
or the register are invalid, or when any measure of a deterministic suite is worse than the committed scorecard on exactly the
same labelled sets. It runs on every pull request (CI, `Scorecard gate`), before any package is published (`release.yml`), and
before any image is released (`image-release.yml`, which also attaches the release's scorecard as `xo-scorecard.md`).

- A suite whose labelled sets changed is not compared until its new report is committed; a live suite (a real model) is judged
  by its thresholds only, since its numbers vary run to run.
- An improvement is shown; commit it (`npm run eval -- --write`) so the gate holds the new level from then on.
- An XO’s own test suite runs in the product on the workspace’s model, with the XO and without it, before install
  (`POST /workspaces/{id}/library/packages/{id}/suite-runs`, X3); a publisher can also record a benchmark run
  (`POST /workspaces/{id}/registry/packages/{id}/benchmarks`). Either is the workspace’s scorecard, not the release’s.

## XO next to a model, a general agent and an automation tool (E1, E5)

The reconciliation benchmark (ADR 0086, 0106) runs one goal on generated months through four arms, scored by one scorer: XO
through its API, an automation tool built once from the first month, a model given the files, and a general agent with general
tools (list files, read rows, arithmetic). In the third month one insurer changes its layout.

```bash
npm run bench:vs-model -w @xo/api                      # XO and the automation tool (no model)
XO_BENCH_PROVIDER=gemini XO_BENCH_MODEL=... GEMINI_API_KEY=... npm run bench:vs-model -w @xo/api   # all four arms
```

`evaluation/reports/reconcile-baselines.md` holds the arms that need no model, for seed 31337; `apps/api/test/agent-baseline.test.ts`
checks it against the code (regenerate it with `XO_BENCH_TRIALS=1 XO_BENCH_OUT=../../evaluation/reports/reconcile-baselines.md`).
The same command writes `reconcile-baselines.json`, which the public comparison page (`website/compare.html`, M9, ADR 0108) is
built from. To fill the page's model and agent columns, run all four arms with a key and commit the
`evaluation/reports/reconcile-vs-model.json` it writes; the page then takes every column from that run.

## Not yet

- **Live-model evaluation (Q1).** It exists for customer intelligence (`npm run eval -w @xo/intelligence-eval -- --mode live`) but is
  not part of the harness report. A live run is not reproducible and costs money, so it will be a separate, stamped report.
- **Real labelled sets** for the certificate vertical (R12, R13).
- **The generality wave.** The V2 and V3 vertical runs (they need labelled data written by someone other than the engineer and a read-only
  database connector).
- **The benchmark package's cross-domain corpus** (`packages/benchmark`) is not yet a suite here.
