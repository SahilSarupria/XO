# Architecture

This is how XO is built on `main` today. It replaces the Module 1 description (when the compiler, runtime and registry
were interfaces only). What each part can be trusted to do, and how that is known, is in [`STATUS.md`](STATUS.md);
what it cannot do is in [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md). The frozen design documents (`SPECIFICATION.md`,
`XO_PROTOCOL.md`, `EXPERIENCE_COMPILER.md`, `RUNTIME_ARCHITECTURE.md`) remain the specifications of record (ADR 0026).

A test (`packages/evaluation/test/status.test.ts`) fails if a workspace package is added without being placed here.

## The shape of the system

```
 Studio (web, desktop)      xo CLI        MCP adapter        (clients: no business logic, ADR 0022)
          \                   |              /
           +---------- XO API (apps/api) ---+   one authorization point (ADR 0010), one audit trail
                              |
   +-----------+-------------+--------------+---------------+----------------+
   |           |             |              |               |                |
 Sources    Knowledge     Pre-execution   Workflows      Runtime          Chat
 (Connect)  (BKB)         (compile, check) (entities, IR) (engine, effects) (ASK→DECIDE→DO→LEARN)
                              |
                    one instance, one data directory (ADR 0016, 0023)
```

- **One instance per customer** (ADR 0016) holds one data directory, its settings, secrets, a single-runner lock and
  migrations (`@xo/instance`). It runs on a laptop (`xo up`) or a server (container, VM or Kubernetes template, ADR 0054).
- **The API is the only door.** Studio, the CLI and the MCP adapter reach the platform only through `@xo/api`, which
  decides every request at one authorization point and writes one audit trail. No client decides what a person may do.
- **Deterministic core, model at the edges.** Compiling, checking, deciding and executing are deterministic (ADR 0021). A
  model is used only where a person converses (chat) or a compiler stage asks a typed question, always through
  `@xo/ai-core`, under path-level model policy, residency and egress rules (ADR 0019, 0020; `RESIDENCY.md`). No workflow
  step calls a model yet (`KNOWN_LIMITATIONS.md`; plan G-1).

## The path from an organization's sources to governed work

1. **Connect sources** (`@xo/connect`, `@xo/environment-intelligence`; ADR 0038, 0039, 0068). Local folders, Google Drive,
   OneDrive and SharePoint, folders on a person's computer through the XO agent, and mailboxes (IMAP, POP3, Outlook and
   Gmail; every message an `.eml` source). XO Connect's directory lists every outside system XO talks to. Read-only toward sources. Sync
   detects changes, retires replaced versions and tracks freshness. Discovery proposes source roles (a list of people, a
   collection of documents) for a person to confirm; observation, inference and authorization are kept apart.
2. **Read and compile** (`@xo/pre-execution`, `@xo/compiler`, `@xo/xoir`, `@xo/capability-contract`; ADR 0027 to 0031).
   Source content checks and source-set identity, structural reading of PDF, Word, scans, web pages and Markdown into one
   block model, compilation into XOIR (the typed property graph every compiler frontend targets), and projection of
   discovered capabilities into portable capability contracts.
3. **Know** (`@xo/knowledge-base`; ADR 0012, 0017, 0034, 0040, 0050). The Business Knowledge Base holds domain-agnostic
   claims, entities, relationships and evidence, each with lifecycle and authority. Evidence is verified against the
   source's bytes, pages, rows and quotes. Knowledge changes only through governed change sets; each knowledge state is
   reproducible and identified by a digest. Domain Knowledge Packs give a namespace its executable meaning and are pinned
   by exact digest. Entity resolution links records across sources. The **organisation model** (ADR 0091, `@xo/understanding`
   `organisation.ts`, API `organisation/`) is what XO understands about the business in terms every business shares:
   - the things it keeps (keys, the column that names a row, contacts, each column's role, inside or outside parties, deadlines,
     activity), how they relate, and its kinds of documents and whose they are;
   - the words its people use, with where each came from (derived, guessed by the model from headers, learned from an approved
     workflow, confirmed by a person);
   - what the structure cannot settle, asked as questions.

   What the organisation says is kept as `xo-org` claims under XO's own `xo.organisation` pack. Goals are read through the model. A PostgreSQL store exists for a hosted, multi-node
   BKB (`@xo/knowledge-store-postgres`, ADR 0030); the instance itself stores files in its data directory.

4. **Check before starting** (`@xo/pre-execution`). Completeness, the capability inventory, workflow lowering and the
   readiness certificate. A workflow starts only with a valid certificate that pins its packs and knowledge state.
5. **Compose** (`@xo/workflow-composer`, API `intent` and `workflow-entities`; ADR 0032, 0043, 0044). A person's goal
   becomes a structured intent proposal, matched against the capability catalogue (by normalised name today; plan G-2),
   with explicit outcomes: composed, missing capability, needs clarification, invalid. The result is a **Workflow
   entity**: a persistent object, separate from the conversation that made it, with immutable versions, lifecycle,
   schedules, triggers, drift checks and reuse (`@xo/automation`). Goals become plans (ADR 0089, 0090) read through the
   organisation model (ADR 0091). Needs that XO's own steps cannot meet are found among the **capability registry**'s contracts
   (`@xo/capability-registry`, ADR 0092): each capability states what it takes and gives, what it changes, whether it can be
   undone, how a repeat is prevented and how it is checked, and has a state per workspace (authorized, unverified, available,
   unavailable). A manager declares another system once (an integration, sealed, each operation checked before use). Capability
   steps lower onto the same engine:
   - reads that add columns;
   - one approval;
   - each change on its integration's own connector;
   - an escalation for failures and unknowns;
   - an undo on cancel;
   - money ceilings.

   Since ADR 0093, the registry also covers the following:
   - **Installed XO packages are providers.** Their decision trees are decision capabilities that XO runs row by row, under the
     package's safety rules.
   - **Applications describe themselves.** An Application XO's manifest (`/.well-known/xo-application.json`) declares operations
     mapped to contracts; none of them is checked until a manager checks it, and an application's upgrades are proposed, never
     applied silently.
   - **Applications call XO.** With their own key, they ask for decisions and send events (`/apps/v1/*`).
   - **Clauses worded unlike XO's words.** A model proposes which contracts these mean; XO checks each proposal against the goal
     and the catalogue.
   - **The organisation can be exported.** It becomes a signed, versioned private `.xo` package; importing it proposes its
     knowledge for review.

   ADR 0094 orders authority and composes several XOs:
   - **The organisation's rules come first.** They outrank every XO's safety rules and decisions, and a rule that cannot be checked
     stops the row.
   - **Several XOs on one question.** Every XO that can answer is asked; a change acts only where they agree, and a disagreement goes
     to a person.
   - **Model-run package capabilities.** They are judgments, run through the capability layer's context builder on the workspace's
     governed model.
   - **Application entities map onto the organisation's lists**, so an event focuses its run on the record it names.

6. **Execute under governance** (`@xo/workflow-ir`, `@xo/workflow-runtime`, `@xo/connectors`, `@xo/adapters`,
   `@xo/permissions`; ADR 0011, 0014, 0015, 0024, 0033, 0035, 0045 to 0049, 0051, 0052).
   - Workflow IR 1.0 is the signed, host-independent execution contract; a fail-closed validator refuses anything outside
     the runtime support envelope (no parallel branches, subworkflows or free-form model actions; ADR 0045).
   - One canonical engine runs it: a hash-chained journal, at-most-once acceptance, idempotent external calls, retries,
     circuit breakers, compensation, authority ceilings, durable cancellation and explicit unknown outcomes. It is not an
     exactly-once system (`WORKFLOW_RUNTIME.md`).
   - Every external effect goes through an adapter (ADR 0015), is authorized at the effect boundary, and is rate-limited
     per provider and connector.
   - People decide through one approval primitive (ADR 0014): payload-bound batch approvals (the person approves exactly
     what will be sent), standing approvals within limits and expiry, separation of duties, step-up sign-in.
   - Emergency stops at instance, workspace, workflow, connector and capability level; run manifests, signed audit
     bundles, replay and explanation.
7. **Learn** (API `learning`; ADR 0050). Completed runs yield observations; people's corrections are recorded; both can
   become knowledge change-set proposals that a reviewer approves. Learned claims are not yet executable (no pack covers
   their namespace; plan G-4).

## Conversation and intelligence

- **Customer chat** (`@xo/intelligence`; ADR 0008, 0013): one orchestrator routes a message through ASK, DECIDE, DO and
  LEARN, grounded only in knowledge the person may see, with citations and honest uncertainty. DO never acts directly: it
  proposes work that goes through the same gates as everything else.
- **The AI capability layer** (`@xo/ai-core`): the only interface to model providers (OpenAI, Anthropic, Gemini, Azure
  OpenAI, Ollama, and deterministic replay and scriptable test providers). It routes, retries, falls back, caches,
  rate-limits, circuit-breaks, redacts and accounts cost. Callers ask typed questions; they never depend on a vendor.
- **The grounded tool** (`@xo/capability-layer`, measured with `@xo/ab-eval` and `scripts/viability.mjs`): a model may use an XO's
  decision tree as a tool, but every fact it supplies must quote its evidence in the case text. Unknown or contradicted facts are
  withheld, derived values are recomputed, structured facts need provenance, and the tree decides or the case escalates. Grounding
  a package declares cannot be dropped without a recorded waiver. Domain vocabulary (evidence cues, value patterns) is data in
  the BKB (`xo:EvidenceLexiconEntry`), never code in the runtime; a test enforces this.
- **Evaluation** (`@xo/evaluation`, `@xo/intelligence-eval`, `@xo/benchmark`, `@xo/ab-eval`): one harness with labelled
  sets, suites, owner-ratified thresholds and the commercial readiness register (`evaluation/`); a chat evaluation; a
  per-stage pipeline benchmark; and an A/B harness measuring whether loading an XO makes a model better.

## Identity, security and data protection

- Sign-in by OIDC, password or session; expiring, rotating API keys; operator grants in `_instance/policy.json`
  (`apps/api/src/auth`; ADR 0010, 0036).
- Credentials and OAuth for connectors in a vault with redaction (`@xo/connectors`; ADR 0036).
- The leak guard and reversible tokenisation (ADR 0037), residency (`RESIDENCY.md`), and an egress boundary with an
  allowlist and pinned public addresses (`@xo/connectors`).
- A durable, fsync-backed audit trail with typed events and access control (`@xo/audit`). Audit events carry ids and
  counts, never content.
- Server hardening is in `SERVER_HARDENING.md`; what is not yet ready for the public internet is in `KNOWN_LIMITATIONS.md`.

## Experience Objects: packages, registry and package runtime

- **The `.xo` package** (`@xo/package-sdk`, `@xo/crypto`, `@xo/types`): build, validate, sign (Ed25519 over a Merkle
  root), pack, install and diff; `SPECIFICATION.md` §1.
- **The registry** (`@xo/registry`, interfaces in `@xo/registry-core`): a local-filesystem implementation of packages,
  benchmarks, licenses (with royalty-split validation) and a ledger, behind a client facade. There is no networked
  registry service and no marketplace (`STATUS.md`).
- **The package runtime** (`@xo/runtime`, interfaces in `@xo/runtime-core`): discovers, verifies and mounts installed
  packages and plans requests against their capabilities; `@xo/capability-layer` turns a package into prompt fragments,
  retrieval, exemplars, decision-tree tools and a safety gate for a tool-calling loop over any `@xo/ai-core` provider.
- **Procedures** (`@xo/procedure`, `apps/mcp`): a strict procedure definition lowered to a workflow graph; approved
  procedure versions are exposed as MCP tools, with the API deciding every call.
- **Multi-XO linking** exists for the workflow component only (`xo flow link`, with precedence and conflict reporting);
  knowledge, decision trees and safety are not linked across XOs.

## Clients

- **Studio** (`apps/studio`): React 18 and Vite; User mode for the people who run the work, Builder mode underneath. It
  talks to the API over HTTP only. The desktop build wraps the same app in Tauri. `docs/studio/`.
- **CLI** (`apps/cli`): package lifecycle, compilation, `xo flow` (the runtime from the terminal), instance operations,
  deployment rendering.
- **MCP adapter** (`apps/mcp`): approved procedures as MCP tools over stdio.
- **Local runner API** (`@xo/server`, client `@xo/sdk`): the localhost HTTP API of the workflow runner (runs, approvals,
  loader resolution, receipts, leases, ledger sync), used by the CLI.

## Every workspace package

| Package                        | Role                                                                                                                                                                                  | Used by the product            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `@xo/api`                      | The HTTP service: every route, the authorization point, audit, OpenAPI.                                                                                                               | Yes (the hub)                  |
| `@xo/studio`                   | The customer interface.                                                                                                                                                               | Yes                            |
| `@xo/cli`                      | The `xo` command.                                                                                                                                                                     | Yes                            |
| `@xo/mcp`                      | MCP adapter for approved procedures.                                                                                                                                                  | Yes                            |
| `@xo/instance`                 | One instance: settings, data directory, secrets, lock, backup, restore, upgrade, erasure.                                                                                             | Yes                            |
| `@xo/connect`                  | Connecting sources (business logic over Environment Intelligence).                                                                                                                    | Yes                            |
| `@xo/environment-intelligence` | Discovery of the authorized environment; source-state inventory; read-only connectors.                                                                                                | Yes                            |
| `@xo/pre-execution`            | Source checks, compile configuration, completeness, inventory, readiness certificate.                                                                                                 | Yes                            |
| `@xo/document-fields`          | Reading typed fields and tables out of a document against a schema (ADR 0069).                                                                                                        | Yes                            |
| `@xo/ledger`                   | Standing reconciliation ledgers: expected vs received, matching, statuses (ADR 0070).                                                                                                 | Yes                            |
| `@xo/improvements`             | Improvement suggestions from generic patterns over the facts of the work (ADR 0073).                                                                                                  | Yes                            |
| `@xo/decision-ledger`          | The decision ledger: how each decision was made (rule, knowledge, model, person), what it cost and sent, replay of new knowledge against past decisions (ADR 0084).                   | Yes                            |
| `@xo/judgments`                | Answers a business stands behind, the rules they show, its own exam for any model, and what runs without one (ADR 0100).                                                              | Yes                            |
| `@xo/both-sides`               | Lines two companies confirm to each other: the request, the five answers, preparing an answer from a list (ADR 0101).                                                                 | Yes                            |
| `@xo/kept-goals`               | A goal as a number and a target: where it stands, its pace, and what was achieved (ADR 0102).                                                                                         | Yes                            |
| `@xo/fair-tests`               | Two ways compared on cases chosen by chance: which is better, how sure, and what it brought in (ADR 0104).                                                                            | Yes                            |
| `@xo/earned-trust`             | What a record of approved actions supports: when to ask, within what limits, and when it ends (ADR 0105).                                                                             | Yes                            |
| `@xo/sealed-files`             | Files anyone can open and check without XO: proofs of what is owed, and everything a business settled (ADR 0106, 0108).                                                               | Yes                            |
| `@xo/agreements`               | The rate agreed with each company, dated, held against every line: what is short, what is too much, what cannot be told (ADR 0109).                                                   | Yes                            |
| `@xo/know-how`                 | What rests on one person here, the notes they leave, and a handover list (ADR 0110).                                                                                                  | Yes                            |
| `@xo/results`                  | What XO can show it brought in, what does not count, and what a closed month owes the next one (ADR 0111).                                                                            | Yes                            |
| `@xo/duties`                   | Work that comes back: its periods and days, what is late, and how it was kept (ADR 0112).                                                                                             | Yes                            |
| `@xo/practice`                 | A firm's method offered to its clients: what a lesson would carry, and how it does on a client's own answers (ADR 0113, 0114).                                                        | Yes                            |
| `@xo/precedents`               | What people decided when a rule asked, the nearest earlier decisions, and the rule those decisions show (ADR 0115).                                                                   | Yes                            |
| `@xo/paid-at`                  | The accounts a paper names, kept as fingerprints, and whether one is new, confirmed, refused or no longer used (ADR 0116).                                                            | Yes                            |
| `@xo/desk`                     | What another company or its assistant may ask, how it is answered from records, and the protocol assistants speak (ADR 0118).                                                         | Yes                            |
| `@xo/own-word`                 | What this business said it would do, by which day, and whether it did (ADR 0119).                                                                                                     | Yes                            |
| `@xo/rhythm`                   | How often something comes, and since when it has not (ADR 0120).                                                                                                                      | Yes                            |
| `@xo/side-by-side`             | Two results of the same work held against each other: read by shape, paired by what they say, and how often XO was right (ADR 0124).                                                  | Yes                            |
| `@xo/made-from`                | Where each figure of a finished document came from, what is there now, and the file with its figures put right (ADR 0127).                                                            | Yes                            |
| `@xo/look-ups`                 | What an app's tool asks for as a form, the days in it that move, and its answer as a table or a text (ADR 0130).                                                                      | Yes                            |
| `@xo/pictures`                 | A question held against tables: what it asks for, the figures and rows behind them, and what a word means here (ADR 0131).                                                            | Yes                            |
| `@xo/ways`                     | What a person wants, read from their words and held against the lists that are here, and the ways to it, tried on today's rows, best first (ADR 0133).                                |
| `@xo/drafts`                   | A message, a quote, a report, steps or a notice written from the records, where each word says whether it is a value, a blank or not found; and its Word file (ADR 0137).             | Yes                            |
| `@xo/house-writing`            | How a business writes, as rules: read from a sentence, learnt from what people change, applied and checked (ADR 0136).                                                                | Yes                            |
| `@xo/list-work`                | What is asked of a list as steps from a closed set, done with every change kept: what it needs, what was asked, what came of it, two lists compared (ADR 0139).                       | Yes                            |
| `@xo/whole-job`                | Several steps said in one go as a plan, what is missing from it, and everybody walked along it until all are accounted for; no I/O (ADR 0142, 0143).                                  | Yes                            |
| `@xo/papers`                   | Papers of any kind as a table: words with their places into lines and cells, what each value is, a place shown once, lists on papers, and what to ask about; no I/O (ADR 0144, 0145). | Yes                            |
| `@xo/gather`                   | What is asked of people: who lacks what, each answer held against what makes sense, who is done, what they said added up; no I/O (ADR 0146, 0147).                                    | Yes                            |
| `@xo/placing`                  | Who goes where and when: places, rules, a search that fills them, a second program that checks, why something is empty, and what is said of a plan; no I/O (ADR 0148 to 0151).        | Yes                            |
| `@xo/roads`                    | A plan that leads to a day: read from anywhere, worked out from the front and the back, what still makes the day, what is said of it later; no I/O (ADR 0152 to 0155).                | Yes                            |
| `@xo/choosing`                 | Choosing between options: read from anywhere, what each really costs, what counts, which comes first and what would change that, which gaps matter; no I/O (ADR 0156 to 0159).        | Yes                            |
| `@xo/reckoning`                | Sums said in a sentence or pasted as formulas: named quantities, worked out, turned round, what moves them most, the curve; no I/O (ADR 0160, 0161).                                  | Yes                            |
| `@xo/agreed`                   | What was agreed in a meeting: notes into decisions, who does what by when and what is open; joined with the last one, and what is said later; no I/O (ADR 0164, 0165).                | Yes                            |
| `@xo/routines`                 | How something is done here: a list or instructions into steps, when it comes round, answers held against limits, what the days show; no I/O (ADR 0168, 0170).                         | Yes                            |
| `@xo/tracks`                   | What is kept track of: a sentence, a table or a page into a list with stages; what is said of a line, asked, late or forgotten; no I/O (ADR 0172 to 0174).                            | Yes                            |
| `@xo/small-print`              | A letter or contract from somebody else: who has to do what and by when, days worked out, what nothing was found on, questions, two versions compared; no I/O (ADR 0176 to 0178).     | Yes                            |
| `@xo/voices`                   | What people say in their own words: comments taken apart into things said, sorted into groups that stay, counted, held against an earlier time, asked about; no I/O (ADR 0180, 0181). | Yes                            |
| `@xo/capability-registry`      | What a business can have done, as contracts; which systems implement each; each workspace's states; a goal's needs found among them (ADR 0092).                                       | Yes                            |
| `@xo/app-sdk`                  | For an application that plugs into XO: the manifest's types and an early check of it, and a client for `/apps/v1` (ADR 0094).                                                         | Yes                            |
| `@xo/database-creator`         | A new XO-hosted SQLite database from tables XO has read: schema inference, a transactional write to a new file, a read-back check of every cell.                                      | Not wired into the API yet     |
| `@xo/dashboards`               | Generated dashboards: checked specifications, resolved with evidence, changed by asking (ADR 0074).                                                                                   | Yes                            |
| `@xo/blueprints`               | Composing workflow extensions from a goal: candidates, checks, shadow scoring, pinning (ADR 0075).                                                                                    | Yes                            |
| `@xo/understanding`            | What a document is and how to read it: table profiles, tiered column mapping, role proposals, layout fingerprints, join proposals, record reconciliation, coverage (ADR 0079).        | Yes                            |
| `@xo/compiler`                 | The Experience Compiler frontend (document reading to XOIR).                                                                                                                          | Yes                            |
| `@xo/compiler-core`            | Compiler interfaces (IR stages), implemented by `@xo/compiler`.                                                                                                                       | Yes, as interfaces             |
| `@xo/xoir`                     | The Experience Object Intermediate Representation.                                                                                                                                    | Yes                            |
| `@xo/capability-contract`      | Capability contracts and binding resolution.                                                                                                                                          | Yes                            |
| `@xo/knowledge-base`           | The Business Knowledge Base.                                                                                                                                                          | Yes                            |
| `@xo/knowledge-store-postgres` | PostgreSQL store for a hosted BKB.                                                                                                                                                    | Built, not deployed            |
| `@xo/workflow-composer`        | Capability-to-workflow composition.                                                                                                                                                   | Yes                            |
| `@xo/workflow-ir`              | Workflow IR 1.0 types, schema, validator, evaluator.                                                                                                                                  | Yes                            |
| `@xo/workflow-runtime`         | The canonical engine.                                                                                                                                                                 | Yes                            |
| `@xo/automation`               | Triggers, schedules, decision trees, run ledger, escalation outbox.                                                                                                                   | Yes                            |
| `@xo/procedure`                | Procedure definitions and lowering.                                                                                                                                                   | Yes                            |
| `@xo/connectors`               | Connector framework, grants, vault, egress, built-in connectors.                                                                                                                      | Yes                            |
| `@xo/adapters`                 | The external-tool adapter contract and fail-closed dispatcher.                                                                                                                        | Yes                            |
| `@xo/permissions`              | Permission identity, scopes, policy, consent, grants, revocation.                                                                                                                     | Yes                            |
| `@xo/audit`                    | The durable audit trail.                                                                                                                                                              | Yes                            |
| `@xo/intelligence`             | The chat orchestrator (ASK, DECIDE, DO, LEARN).                                                                                                                                       | Yes                            |
| `@xo/intelligence-c6`          | Adapter from the C6 knowledge agent to the chat's knowledge port.                                                                                                                     | Not wired into the API         |
| `@xo/ai-core`                  | The only interface to model providers.                                                                                                                                                | Yes                            |
| `@xo/evaluation`               | The evaluation harness, thresholds, readiness register, capability status.                                                                                                            | Yes (CI and reports)           |
| `@xo/intelligence-eval`        | The chat evaluation.                                                                                                                                                                  | Yes (through `@xo/evaluation`) |
| `@xo/benchmark`                | The per-stage pipeline benchmark.                                                                                                                                                     | Yes (API, CLI)                 |
| `@xo/ab-eval`                  | Whether an XO makes a model measurably better.                                                                                                                                        | Yes (CLI)                      |
| `@xo/package-sdk`              | The `.xo` package format.                                                                                                                                                             | Yes                            |
| `@xo/registry`                 | Local registry implementation.                                                                                                                                                        | Yes                            |
| `@xo/registry-core`            | Registry interfaces.                                                                                                                                                                  | Yes, as interfaces             |
| `@xo/runtime`                  | The package runtime (mount and plan).                                                                                                                                                 | Yes (CLI)                      |
| `@xo/runtime-core`             | Package runtime interfaces.                                                                                                                                                           | Yes, as interfaces             |
| `@xo/capability-layer`         | A package as prompts, retrieval, tools and a safety gate.                                                                                                                             | Yes                            |
| `@xo/server`                   | The local runner HTTP API.                                                                                                                                                            | Yes (CLI)                      |
| `@xo/sdk`                      | Client for the local runner API.                                                                                                                                                      | Yes (CLI)                      |
| `@xo/crypto`                   | Hashing and signing.                                                                                                                                                                  | Yes                            |
| `@xo/storage`                  | Blob storage interface and local implementation.                                                                                                                                      | Yes                            |
| `@xo/serialization`            | Versioned serialization envelopes.                                                                                                                                                    | Yes                            |
| `@xo/types`                    | Shared types.                                                                                                                                                                         | Yes                            |
| `@xo/errors`                   | Shared errors and codes.                                                                                                                                                              | Yes                            |
| `@xo/logger`                   | Structured logging.                                                                                                                                                                   | Yes                            |
| `@xo/config`                   | Environment-based configuration.                                                                                                                                                      | Yes                            |
| `@xo/observability`            | Tracing and metrics interfaces.                                                                                                                                                       | Yes                            |
| `@xo/testing`                  | Shared test doubles.                                                                                                                                                                  | Tests only                     |
| `@xo/graph-ui`                 | Framework-agnostic graph visualization.                                                                                                                                               | Not imported by Studio today   |
| `@xo/graph-engine`             | Knowledge-graph store interface (in memory).                                                                                                                                          | Not used                       |
| `@xo/di`                       | Dependency-injection container.                                                                                                                                                       | Not used                       |
| `@xo/atlas`                    | A spatial interaction engine (prototype, no tests).                                                                                                                                   | Not used                       |
| `@xo/marketplace-world`        | The ecosystem in Atlas's spatial model (prototype, no tests).                                                                                                                         | Not used                       |

Packages marked "Not used" are kept for later work and carry no product claim in `STATUS.md`.
