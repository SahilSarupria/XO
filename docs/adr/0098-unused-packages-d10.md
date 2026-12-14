# ADR 0098: Unused packages (D10)

Date: 2026-12-14. Status: accepted (engineering), open to the owner's reversal on the two prototypes.

## Context

The register's D10 listed packages nothing depended on: `graph-ui`, `graph-engine`, `di`, `runtime-core` and `database-creator`, the
API's second `.docx` reader, and two prototypes without tests, `atlas` and `marketplace-world`. A package nothing uses still costs a
build, a review and a dependency update, and it misleads a reader about what XO is made of.

## Decision

- `di`, `graph-engine`, `runtime-core`: removed. Each was an interface or an in-memory reference of about 90 lines from the first
  scaffold; the code that does these jobs now lives where it is used (`packages/runtime` for mounting and safety, the organisation
  model and knowledge base for the graph).
- `database-creator`: wired, not removed. The owner decided on 8 December 2026 that XO hosts databases for its customers first. The API
  now plans a database from a workspace's lists, creates exactly the plan that was reviewed (by its digest), reads every cell back,
  and serves its rows and its file (`apps/api/src/databases/hosted-databases.ts`, `apps/api/test/hosted-databases.test.ts`). XO
  creates new files only and never writes into a customer's existing database.
- `atlas` and `marketplace-world`: kept as a prototype pair for the marketplace surface the ecosystem vision describes (`atlas` is the
  spatial interaction engine, `marketplace-world` maps the XO ecosystem onto it). Nothing in the product depends on them and nothing
  may until each has tests; they are not part of any release guarantee. If the marketplace surface is dropped, both go.
- `graph-ui` (34 tests, no dependent) and the API's second `.docx` reader stay for now: `graph-ui` may serve Studio's views of the
  organisation model, which the Studio work decides; the second `.docx` reader is replaced when the compiler's reader covers what
  the API's upload preview reads. Both remain open under D10.

## Consequences

Three fewer packages to build and keep current. Database creation is a product feature with an API, an audit entry and tests.
