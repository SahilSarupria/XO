# ADR 0093 — Experience Objects at the centre: installed XOs, Application XOs, the organisation as a package, and goals worded far from XO's words

- Status: accepted (owner direction, 12 Dec 2026: "have the model propose needs for goals worded far from the built-in list, and
  test against one real system's sandbox … check what I've pasted, and implement that"; the pasted architecture review asked for
  XOs as the central abstraction, Application XOs, XO's intelligence exposed to applications, and the organisation as a
  distributable package, without a second registry)
- Builds on: ADR 0011 and 0082 (one engine), ADR 0014 (one approval primitive), ADR 0048 (emergency stops), ADR 0086 (the
  benchmark), ADR 0091 (the organisation model), ADR 0092 (the capability registry)
- Workstream: goal planning. The frozen master and runtime roadmaps are unchanged.

## Direction

Two direction questions in the review are decided here, under the authority the owner delegated:

- **XO is both a product and a platform.** XO is a product people use directly. It is also a platform: applications plug their
  abilities into it (Application XOs), and applications call its intelligence (the app-facing API).
- **The organisation is live, with controlled, versioned, private snapshots.** What people say and approve keeps changing what XO
  understands (ADR 0091). A snapshot is a signed package of that understanding at one moment, kept in the workspace, never
  published by XO, and imported only as a proposal.

## Context

ADR 0092 gave XO capability contracts and one place to resolve them. Three things stayed outside that place:

- **The `.xo` packages** (`specs/SPECIFICATION.md`): decision trees, safety rules and capability declarations were installed and
  verified, but goals could not use them.
- **Applications** could not describe themselves; a manager declared every operation by hand.
- **The organisation's knowledge** could not leave the workspace that held it.

Goals also had to use XO's own verbs and nouns ("verify the payment"). A goal worded otherwise ("find out from Ledgerly whether
each member has settled up") became a gap. And the registry had only been tested against fakes of its own making.

## Decisions

### 1. The model proposes; XO decides (`propose.ts`)

The rules read what they can. A model is then asked about three kinds of clause:

- clauses the rules left unread;
- clauses read to a need no contract meets;
- clauses whose rows ("the ones who did") no read's flag could answer.

**What the model sees:** the clauses, the contracts (id, title, whether each changes anything, what each takes), the rows' column
names and roles, the names a business gave its operations, and the yes/no words of flags that reads add. Never a value, an
address or a key.

**What it may answer:** one or more contracts per clause, the clause's own words for the object and the system, and which rows
the clause is for.

**What XO keeps, deterministically:**

- The clause must be one XO gave; the contract must exist and must not be an orchestration contract.
- Every word given for the object, the system or the rows must be a word of that clause.
- A condition may name a flag's own word ("paid" for "settled up") only if a read declares that word.
- A change for every row, when the clause picks some rows, is refused.
- What survives is discovered like any other need: inputs from the rows, an authorized means. Every change still waits for a
  person's approval on every run.

Refusals are said in the design's evidence. With no model reachable, nothing is proposed and the clause stays a gap. Answers are
cached by what was asked.

### 2. Reads feed later needs

Discovery now finds reads first and adds their outputs to the row shape, so a later change can take what an earlier read found.
For example, a refund takes the payment id and the amount actually paid, read from the payment system.
`finance.payment.verify` gains an optional `Payment id` output.

### 3. Form bodies, and a test against Stripe's own API

- Declared operations may send `application/x-www-form-urlencoded` bodies (`bodyFormat: 'form'`), with bracketed field names
  (`metadata[source]`), as Stripe and older REST APIs require.
- The HTTP connector encodes nested values in bracket notation.
- What a manager confirms before a change is checked includes the format.

`stripe-flow.ts` declares Stripe with its secret key and two operations against Stripe's real paths and wire format:

- `GET /v1/payment_intents/{id}`;
- `POST /v1/refunds` as a form, amounts in the smallest currency unit, capped per call and per run.

It then designs, approves and runs "verify each payment in Stripe, then refund the payment in Stripe for those who have paid".
Two tests run that flow:

- **`stripe-fake.test.ts`, everywhere.** A fake that speaks Stripe's documented wire format exactly: Bearer `sk_test_` keys,
  `Idempotency-Key`, form bodies, Stripe's error shape. The test proves:
  - only paid PaymentIntents are refunded, as forms, each with an idempotency key;
  - the payment over the per-call cap is left out and said;
  - a second run refunds nothing.
- **`stripe-sandbox.test.ts`, only with `XO_SANDBOX_STRIPE_KEY=sk_test_…`.** It refuses live keys. It creates real test-mode
  PaymentIntents with Stripe's test card, runs the same flow, and reads the refunds back from Stripe itself.

The workspace this was written in cannot reach `api.stripe.com`, so **the sandbox test has not yet been run against Stripe.** It
skips cleanly and is the owner's to run once. Passing it shows XO drives a real system's API correctly under governance. It does
not show XO beats a general-purpose model; that claim needs the ADR 0086 benchmark run on such goals.

### 4. Installed XOs are capability providers: one registry, not two

Each decision tree in an installed package becomes a decision capability:

- **Id:** `decisions.<package>__<tree>.decide`.
- **Inputs:** the tree's facts. Each fact is filled only by a column whose header says it (`match` words: the fact's name and the
  package's evidence cues), never by any column of a fitting role.
- **Outputs:** the leaves' fields. Booleans become flags, whose yes/no words come from the field name.
- **Decided by:** the rules that applied, or why no decision was given.

The package is a provider (`via: 'package'`). It is resolved by the same `resolveCapabilities`, stopped by the same `cap:` stops,
and validated by the same `registryProblems`. XO runs the tree itself (`decide`, a read operation on the `xo` connector), row by
row:

- **Verified load:** the package is read through the installer's verified load, so every component's bytes are hashed against
  the manifest on every read.
- **One safety gate:** the package's safety rules go through the capability layer's own gate (`evaluateSafetyRules`, extracted
  from `safetyGate`, so there is one implementation), over the facts and the answer.
- **Blocked decisions:** a blocking rule withholds the decision, or replaces it with the rule's safe answer. A withheld decision
  leaves its flag blank, so a change conditioned on it leaves the row out, saying why.
- **Pinned version:** a design pins the package version. A run refuses to decide with any other version.

### 5. Application XOs: an application's abilities plug in when XO is attached

An application publishes `<its API address>/.well-known/xo-application.json` (format `xo.application/1`) with:

- what it is and which kind of system;
- its entities, with field roles;
- its operations, each mapped to a catalogue contract with its exact request;
- the events it sends.

A manager attaches it with its address and key (manage role, recent sign-in):

- XO seals the key like any integration's, fetches the manifest through the same pinned egress, and checks every operation with
  `checkOperation`.
- The operations are declared on the application's integration. **Discovered is not permitted:** every operation starts not
  checked, and a manager checks each one (a live read, or the exact request of a change) before any workflow may use it.
- The integration belongs to the application: deleting it alone is refused.

When the application changes, a manager syncs, or the application calls `POST /apps/v1/changed`. XO fetches the manifest again
and keeps any change as a **proposed upgrade**: operations added, removed and changed, entities, and events. Nothing changes until
a manager applies it by its digest (recent sign-in). Then:

- a changed operation is declared again and is no longer checked, so an approved workflow does not use it until it is checked;
- operations that did not change stay checked;
- subscriptions to events the application no longer sends end.

App operations map to catalogue contracts; applications do not add contracts of their own. That keeps one authority. App
entities are kept and shown, but not yet mapped into the organisation model (see Not in this slice).

### 6. XO's intelligence, exposed to applications (direction B)

An attached application gets its own key (`xoapp.<workspace>.<app>.<secret>`). It is shown once and kept only as a hash. Managers
can rotate it.

**Endpoints:**

- `GET /apps/v1/me`: what XO knows of the application, and the decisions it may ask for.
- `POST /apps/v1/decide`: one decision of an installed XO over the facts sent, with the rules that applied and its safety outcome.
  Only ids and counts are audited.
- `POST /apps/v1/events`: an event the application declared. Workflows a manager subscribed to it start a run (trigger
  `application_event`) under every approval they have, one run at a time. The same event id twice starts nothing more.
- `POST /apps/v1/changed`: as in decision 5.

**Rules:**

- These paths are exempt from person authentication and check the application's key themselves, in constant time.
- Each application is limited to 600 requests a minute.
- A person's key is not an application's key.

### 7. The organisation as a private, versioned package

`POST /organisation/snapshots` builds a `.xo` package (`org_<workspace>`, versions 1.0.0, 1.0.1, …):

- **`knowledge_graph`:** the approved organisation statements, with subject, predicate, value and text.
- **`workflows`:** approved workflows' goals and the capability kinds they use; integrations' and applications' shapes; installed
  packages.

It never holds an address, a key, a row or a value. It is signed with the workspace's own Ed25519 key, which is generated once and
sealed under the instance credentials key. The public key is given with every export.

**Import** (manage role, recent sign-in):

- Every component is checked against the manifest's hashes.
- The signature is checked with the key given, or the workspace's own. A signature that does not verify refuses the import.
- Only the organisation's predicates are taken. They are **proposed** as one change set (origin `import`) for a person to
  approve under Knowledge, never approved by importing.
- Integrations and applications are listed for a manager to attach again with their own keys; packages are listed to install
  from the Library.

## Consequences

- A goal can name a system's own words and still be built, with every word the model used traceable to the goal.
- A business can install expertise (a package) and a system (an application) and use both in one plain-words goal on the one
  engine, under the package's safety rules and a person's approval.
- An application changing its API can no longer silently change what an approved workflow does.
- An organisation's understanding can be kept as versions and moved between workspaces under review.

## Not in this slice (said in KNOWN_LIMITATIONS)

- A marketplace, payments or public distribution of XOs. Snapshots are private and nothing is published.
- Conflict resolution between XOs beyond "every package's safety rules apply to its own decisions; a blocking rule wins".
- Learning that produces new XO versions.
- Mapping an application's entities into the organisation model from live data.
- An application's own contracts.
- Passing an event's fields into the run it starts: an event starts a run over the workspace's own data.
- A periodic manifest check. Sync is by a manager or by the application saying it changed.
- An SDK for applications. The API is small and documented, and an SDK is a packaging step.
- Model-run (non-deterministic) package capabilities through the registry. Only decision trees are providers.
- Running the Stripe sandbox test, and the benchmark that would compare XO with a general-purpose model on goals like these.

Note, 2026-12-30 (C9): an application's own contracts, a periodic manifest check (hourly by default) and SDKs for applications
(TypeScript, Python, Java, Go) now exist; see ADR 0094's note of the same date.
