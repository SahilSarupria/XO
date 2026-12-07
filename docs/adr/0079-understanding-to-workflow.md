# ADR 0079 — From understanding to workflow: roles, remembered layouts, relationships and record reconciliation

- Status: accepted (owner delegated the decisions, 6 Dec 2026)
- Workstream: the understanding workstream, tracked separately from the frozen master and runtime roadmaps (D6). Its first test case
  is brokerage reconciliation; nothing in its generic code is about brokerage.
- Briefs: "Brokerage Reconciliation Vertical: End-to-End Implementation Brief" and its customer-journey companion (owner, Dec 2026).
  The Phase 0 audit is in the XO project docs (`XO_BRV_PHASE0_REPORT.md`).

## Context

The first real pilot run placed 1 of 17 documents and showed ₹0. The governed substrate (sources, knowledge base, change sets,
ledger, runtime, approvals, audit) was real; reconciliation did not use its understanding. Documents were routed by words in their
names, columns were read only by exact aliases, an unplaced document was a dead end, and an empty ledger looked like a result. The
synthetic rehearsal data had been written with the pack's own file names and headers, so it could not reveal any of this.

## Decisions

1. **Never false-green.** Every extension, run and ledger dashboard carries a coverage summary: received, placed, recorded, set
   aside, and every gap (unreadable, unplaced, awaiting confirmation, not recorded, awaiting reference), each with why and what to
   do next. Anything short of complete is `incomplete`, and Studio says so before it shows a number. A zero over a partial intake is
   shown as "nothing recorded yet". A file XO cannot open is "unreadable", not "could not place".
2. **A failed placement is a question.** When no rule places a document, XO asks with ranked role proposals. Each proposal comes
   with its evidence: matched headers and how, value shapes, what is missing, and hints from file name, subject and the compiler's
   kind cues. If a document placed by name lacks what its schema needs, XO asks rather than recording nothing.
3. **Roles are inferred from structure, generically.** `@xo/understanding` scores a document against the schemas a pack already
   declares (their columns, types and aliases), plus the pack's `vocabulary`. It has no domain words; a test fails if any pack's
   `domainTerms` appear in the code this workstream added. Routing by name stays as the pack's first attempt, never the only one.
4. **Column mapping in tiers.** Tier 1 is alias. Tier 2 is shared words, with abbreviations spelt out and the pack's synonyms
   folded. Tier 3 is value shape. Tier 4 is optional: a governed model proposes headers, sees headers and shapes only (never a
   value), and runs within `XO_MAPPING_MODEL_CALLS_PER_RUN`, which is off unless the instance sets it. Every tier gives a
   proposal. The field reader takes a confirmed `columnMaps` before the schema's names (additive), and records the row each table
   value came from.
5. **D12 — where a confirmation lives.**
   - A person's answer about _one document_ (its role and columns) is an operational binding of the workflow, kept on the
     extension record, as ADR 0038 says confirmed roles are.
   - What _generalises_, the layout (a tolerant header fingerprint) with its column mapping, becomes knowledge: a claim
     `xo-understanding:layout` in the workspace knowledge base, under XO's own `xo.understanding` pack. Its evidence is the
     document's header row. It is proposed and approved in the same act by the person who confirmed: the confirmation is the
     review. It is used only through the executable-use gate.
   - Forgetting a layout retires the claim in a new change set (a rollback with history).
   - A confirmed relationship and an accepted tolerance are operational bindings of the workflow.
6. **D7 — scope.** A layout is scoped to the workspace (the organization) and never crosses workspaces. Per-source narrowing (a
   connection, a sender) is a recorded `scope` field, set to `workspace` for now. Insurers' layouts differ, so the fingerprint
   already separates them. Promoting a layout into a pack is a pack edit, through normal pack review.
7. **D10 — auto-apply.** A first-time layout is never applied without a person. A confirmed layout is applied when the
   fingerprint similarity (Jaccard of normalised header sets) is at least 0.8 and every header its mapping reads is present.
   Application is visible: the run lists applied layouts with the claim and similarity. Anything less is drift, and drift is a
   question.
8. **D2 — the record model.** A blueprint may declare `reconcile`: a reported dataset (one row per record, no payment event)
   compared record by record against a reference dataset. Each side names a schema, table, key and amount; the reference may
   name a party. Schemas it reads need no ledger rule. Receipts, the ledger journal and payment matching are untouched.
   - **D1, the mode.** It is inferred from structure: a document placed as the reported schema is reconciled per record; one
     placed as a receipt goes to the ledger.
9. **D3 and D4 — missing reference and tolerance.**
   - **Relationship.** It is proposed from identifier overlap, with counts (matched, only in each side, ambiguous). Nothing is
     reconciled until a person confirms it.
   - **Missing reference.** A reported document none of whose records appear in the reference is "not reconciled: no
     reference", and XO says which input it needs. A reference row for a party no reported document covers is not "missing".
   - **Totals.** They are labelled with their coverage.
   - **Arithmetic.** Amounts are compared in whole minor units, exactly by default. XO may propose a tolerance with evidence;
     only that value can be accepted.
   - **Ambiguity.** A key that appears more than once is held as ambiguous, never matched by itself.
10. **D5 — `.xlsb`.** The compiler reads Excel binary workbooks (BIFF12) into the same typed cells as `.xlsx`, and every path
    that reads workbooks accepts them. Near-miss formats (`.xls`, `.xlsm`, `.doc`, `.ods`) are refused with the one step that
    makes them readable.
11. **D9 — genericity proof.** A second pack, accounts receivable (bank statement credits against invoices), runs the same journey
    with only pack data and files changed.

## Composition, honestly

- **Selecting an existing workflow from a goal.** Exists: goal words select pack patterns; Ask now also recognises "I'm a … and
  I want to automate …" with no model. "No pattern fits" says why and what the packs cover.
- **Adapting a workflow to new data.** Delivered by this ADR: new layouts become confirmed mappings, not pack edits.
- **Constructing a workflow from discovered knowledge and capabilities.** Not delivered by this ADR. ADR 0080 delivers it for
  comparing records between datasets.

## Consequences and known debt

- Older generic code still holds domain words, outside the guard:
  - `@xo/connect` discovery (insured, policyholder, policy, certificate);
  - `@xo/ledger` comments (UTR, TDS, narration);
  - `@xo/document-fields` schema comments (premium, invoice);
  - the compiler's default kind cues.
- Studio's source-connection "What did XO find?" still shows only the four structural discovery roles. The shared record
  between Studio and a workflow is the layout claim (visible in What XO knows and `GET …/understanding/layouts`), not the
  connection's proposals.
- Measured on synthetic, anonymized fixtures only. The 17 real pilot files are kept back as a blind test. Nothing here is
  production-validated.
