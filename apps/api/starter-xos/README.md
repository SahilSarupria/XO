# Starter XOs (X14)

Ready-made Experience Objects XO offers to every workspace, written as plain data so a practising professional can read, correct
and sign them off. Each folder is one XO:

| File             | What it holds                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `xo.json`        | name, version, what it is for, its scope and limits, the public sources it was drafted from, and its review status        |
| `knowledge.json` | the knowledge it reasons with, each piece with where it comes from                                                        |
| `decisions.json` | its decision trees (`branch`, `compute`, `leaf`), run by XO's deterministic evaluator; `needs_person` reserved (ADR 0095) |
| `safety.json`    | safety rules checked on every decision (`block`, `warn`)                                                                  |
| `traces.jsonl`   | worked examples a model is shown                                                                                          |
| `prompts.json`   | how a model is asked to explain a decision                                                                                |
| `benchmark.json` | cases with the answer the desk expects, by category, including a missing fact                                             |
| `REVIEW.md`      | what a practising professional checks before signing it off                                                               |

**None of these is signed off yet.** They were drafted by XO from public rules (cited in each `xo.json`) and are marked
`awaiting professional sign-off`. A workspace that requires an author's and a reviewer's signatures (Settings → Trust and
signing, X12) cannot install one until a practising professional has reviewed and signed it. Every benchmark case is checked
against its own decision tree in `apps/api/test/starter-xos.test.ts`.
