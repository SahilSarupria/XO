# ADR 0074: generated dashboards, as checked specifications

- Status: accepted (Phase 2.2; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The owner wants each customer's dashboard personalised. The pilot's gate 9 asks that every number open its evidence. A dashboard
written as code per customer would not scale. A dashboard a model writes freely could show numbers that are not there.

## Decision

1. **A dashboard is a versioned specification** (`@xo/dashboards`). It has views per role, and each view is built from a fixed
   catalogue of tiles (metric, bars, table) over the datasets the workflow's data has, each dataset with typed fields.
2. **It is checked before it is saved.**
   - A tile names only fields that exist.
   - It sums only numbers.
   - It filters with operations that fit the field's type.
3. **It is resolved by XO, not drawn by the model.** Every number carries the ids of the items behind it. Studio draws the
   resolved tiles with its kit.
4. **Generated first.** A ledger's first dashboard comes from the ledger itself:
   - two views: the people who do the work, and the owner;
   - deduction and follow-up tiles only when the ledger has deductions or follow-up;
   - the party named in the source documents' own words (an "Insurer", a "Customer").
5. **Changed by asking.** The governed model (ADR 0055) receives the catalogue, the current specification and the request. It
   never receives the data. Its proposal is checked like any other, or refused with the reasons. Every version is kept and can be
   restored.

## Consequences

- Personalisation is safe by construction: a request cannot show data the workflow does not have.
- New kinds of tile are a change to the catalogue, and to Studio's kit.
