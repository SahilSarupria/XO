# ADR 0080 — Constructing a workflow from the workspace's own documents and knowledge

- Status: accepted (owner delegated the decisions, 7 Dec 2026)
- Builds on: ADR 0043 (intent composition: no new planner; model proposals have no authority), ADR 0075 (model-assisted
  composition: blueprints are data, shadow scoring, approval, pinned by digest), ADR 0079 (understanding: roles, layouts,
  relationships, record reconciliation, coverage).

## Context

ADR 0079 described composition at three levels:

1. selecting an existing workflow from a goal;
2. adapting it to unfamiliar data;
3. constructing a workflow from discovered knowledge and capabilities.

Levels 1 and 2 existed. Level 3 did not: with no pack whose goal words fit, XO answered "no pattern fits", even when the workspace
held everything a comparison needs. The owner's direction is model-assisted composition whose best result becomes the deterministic
truth, and a product that is not limited to the packs it ships.

## Decisions

1. **Construction produces a blueprint, not a new kind of workflow.** It is the same data a pack ships (ADR 0075). It therefore
   goes through the same checks, the same shadow scoring on a labelled month, the same approval, digest pinning and runtime
   (ADR 0079's extension run). This is not a new planner (ADR 0043).
2. **What it builds from, in order of authority:**
   - **The documents (the evidence).**
     - Documents with the same layout are one dataset, named by the words all their file names share.
     - Each dataset's columns become a schema, named by their own headers and typed by the shape of their values.
     - The relationship is the pair of identifier columns two datasets share most, with counts.
     - The amounts are the pair of amount columns that agree most often on the shared identifiers.
     - The reference is the dataset that holds more of the other's identifiers.
     - The party is a reference column whose single value covers all the rows each reported document matches.
   - **Approved knowledge.**
     - A remembered layout (ADR 0079) names its dataset.
     - An approved claim that says what is checked against what is a hint.
   - **The goal.** Read as a hint the same way ("check A against B" makes B the reference).
   - **A model**, when the workspace allows one. It sees dataset names, headers and value shapes, never a value, through
     the governed model (plan meter, daily cap, tokenisation). Its reading is a hint.
3. **Hints have no authority (ADR 0043, 0075).** A hint chooses between readings the data supports and lifts a plan's score
   slightly. A hint the data contradicts is not followed, and the design says so ("not followed, because …").
4. **Several counterparties, one design.** Other layouts that report against the same reference join the reported side: their key
   and amount headers become names of the same columns, and their layouts place their documents. A document of a different
   layout is a question at run time (ADR 0079), proposed against the built schemas.
5. **Placement by layout.** A constructed blueprint's routing names the layouts it was built from (`routing.layouts`, additive).
   A document whose header is at least 80% like one is placed by it. Pack routing words are not needed.
6. **Capabilities are named, never assumed.**
   - A constructed design uses only what XO runs itself: reading documents and comparing records.
   - What it would take to go further is reported as not built. For example, chasing differences by message needs a ledger of
     expected and received items, which a record comparison does not create.
7. **Approval makes it deterministic.**
   - Approving a constructed design pins it by digest and pre-confirms its relationship, which was shown with its counts.
   - It also saves the design as the workspace's own pattern. The same goal then selects it by words, with no construction and
     no model: model-assisted once, deterministic from then on.
8. **When nothing can be built, XO says why and what would help.** This uses the ADR 0043 outcomes: `gap` (fewer than two kinds
   of table) and `needs_clarification` (tables that share no identifiers). A goal that is not a comparison is told what XO builds
   itself and what the packs cover.
9. **What the data cannot settle is a warning a person must acknowledge.** A constructed design carries `warnings`, and approving
   one that has any needs `acknowledgeWarnings: true` (otherwise 412, naming each point). The audit records that they were
   acknowledged. Three are raised today:
   - **Amounts chosen by name only.** The amount pair is _verified_ only when the two columns agree on at least half of the shared
     records. Otherwise the pair was chosen by header similarity, and the design says so: it is never presented as a financially
     verified mapping. An unverified pair is not used to merge other counterparties' layouts into the design.
   - **An undecided direction.** When each dataset holds about the same share of the other's identifiers (within 15 points) and
     neither the goal nor approved knowledge says which is the reference, both readings are offered as separate designs, each with
     a warning. Naming the sides in the goal ("check A against B") settles it and removes the warning.
   - **No party column.** When the reference has no column that says whose each record is, records found only in the reference
     cannot be attributed. The design warns, and every run's coverage label says that such records "may belong to parties that
     sent nothing", so coverage is never read as complete.
10. **Every table is read.** Each distinct table of a workbook (one per layout per document; the reader's whole-sheet grid and the
    table found in it are the same table) is a candidate dataset, up to 20 per document and 400 in all. A dataset that lives on
    one sheet of a file holding several is named by its sheet.
11. **Generic.** The constructor has no domain words. The domain-term guard covers it, and a test builds a design in a domain no
    pack or test fixture elsewhere describes (carrier invoices against a shipment manifest).

## What level 3 covers now, and what it does not

- **Covered: comparing records between datasets** (reconciliation, matching, checking A against B), built from any workspace's
  documents with no pack.
- **Not covered: other kinds of work**, such as approvals, distribution of documents and multi-step procedures with actions.
  These are composed from compiled procedure documents and the capability catalogue (ADR 0043), which selects and lowers but does
  not invent steps no document describes.
- **Not covered: a constructed ledger with receipts, due dates and chasers.** That needs a model of expected and received items
  that construction does not yet infer.
- **Not covered: one engine for both workflow families.** Blueprint extensions and Workflow IR remain separate runtimes.
- **Measurement.** Construction is checked on synthetic data only, like everything in ADR 0079. Real documents are the blind
  test.
