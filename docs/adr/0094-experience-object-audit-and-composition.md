# ADR 0094 — Experience Objects, audited and composed: the organisation's rules first, several XOs on one question, model-run expertise, applications in full

- Status: accepted (owner direction, 12 Dec 2026: "implement everything that remains … then implement everything in studio … production quality"; the review asked for an audit of ADR 0093 before broadening it, then multi-XO composition as the next objective)
- Builds on: ADR 0091 (organisation model), ADR 0092 (capability registry), ADR 0093 (Experience Objects at the centre)
- Workstream: goal planning. The frozen master and runtime roadmaps are unchanged; this ADR adds no execution engine and changes no
  existing interface except to add optional fields.

## The audit of ADR 0093, and its evidence

Each requirement of the review is either shown to hold by a test or was fixed:

| Requirement                                                                                     | Finding                                                                                                                                                                                                                                                                                                                                                                                                  | Evidence                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A workflow genuinely uses the installed XO's packaged decision logic, not a hard-coded function | Holds: decisions are read through the installer's verified load, run by the capability layer's evaluator, pinned to the approved version                                                                                                                                                                                                                                                                 | `experience-objects-audit.test.ts` A: after a package upgrade, the old workflow's decision step refuses and nothing is created; a new design uses the new version; `GET /xos` names which workflows are on which version                                                       |
| An application change invalidates only the affected approvals                                   | **Fixed.** Applying an upgrade used to re-declare a changed operation under a new id, so the workflow lost the operation rather than waiting for a check                                                                                                                                                                                                                                                 | Test D: the upgrade lists exactly the workflows using what changed; a workflow not using the application is not among them; after it, the changed operation is "not checked" under its same id (the workflow waits, then runs again once checked); unchanged ones stay checked |
| The trust boundary for attaching applications                                                   | Holds: HTTPS only (plain HTTP only where the operator allows private networks), no address literals or `localhost`, no credentials in the address, DNS-resolved private addresses refused, no redirects, a JSON manifest of at most 256 KB checked against the contracts, keys sealed, nothing left behind on refusal                                                                                    | Test D (a server without private-network permission)                                                                                                                                                                                                                           |
| Snapshot integrity and governance                                                               | Holds, and **strengthened**: a tampered component is refused before anything is proposed; signatures are checked against the given key or the workspace's own; imports are proposed and never approved                                                                                                                                                                                                   | Test F                                                                                                                                                                                                                                                                         |
| Snapshots are reproducible and hold no data                                                     | **Fixed.** Statement texts named the source file (a file name can carry a person's name); they are now replaced by "a file". Snapshots now also carry the organisation's rules, its lists (names and column roles), and references to its data (source id, kind, size, SHA-256: never a file name or a value). The same state gives the same fingerprint, and a version says which earlier one it equals | Test F                                                                                                                                                                                                                                                                         |
| Restoring what was forgotten                                                                    | **Fixed.** Importing a statement that was retired here failed (a record keeps its id). It is now proposed as a new record that names the snapshot it came from; the same holds for re-stating a rule or answer that was retired                                                                                                                                                                          | Test F                                                                                                                                                                                                                                                                         |

The 1,082 passing API tests were evidence of progress, not proof of correctness. This audit adds targeted evidence for each
requirement. It is still not a security review by someone other than its author.

## Decisions

### 1. The organisation's own rules, and an order of authority

A manager states a rule (`xo-policy:rule`, a new XO pack, approved knowledge with author and basis):

- **What it applies to:** one capability, a family of capabilities, or anything XO decides or does.
- **When it holds:** a closed expression in the capability layer's own grammar, over a row's columns (named `claims_last_year`) and
  the answers of its decisions.
- **Why, and when it is in force:** a reason, and optional `from` and `until` dates.

Authority is fixed, highest first, and never decided by installation order:

1. **The organisation's rules.** A prohibition is final. A rule that cannot be checked for a row (a fact it names is missing) also
   stops that row: rules fail closed.
2. **An installed XO's safety rules.** They run through the one gate the capability layer exposes (`evaluateSafetyRules`).
3. **An installed XO's decision or judgment.**

The rules run in three places, and every row they stop is reported with the rule's name and reason:

- before any change is prepared;
- on every decision and judgment, after the tree or the model answers;
- on every decision an application asks for.

### 2. Several XOs on one question (composition)

**In a plan:**

- When more than one installed XO can answer the same question for a goal, every one that can run is asked. None is picked
  silently over the others.
- A change conditioned on that answer (`when`) also carries every other XO's answer (`agree`), and runs only for rows where they all
  agree.
- A row where they disagree, or where one gave no answer, is left out for a person: "needs a person: the answers disagree". XO never
  settles a disagreement.

**For applications and people:** an application (`decisions: […]`) or a person (`POST /xos/decide`) can ask several decisions
over the same facts. The answer includes where their yes/no answers agree.

Conflicts that go beyond yes/no agreement are not detected (see Not in this slice).

### 3. Model-run expertise: package judgments

A package capability declared with `execution.mode: 'model'` and an input schema becomes a judgment:
`judgments.<package>__<id>.judge`. It is a read whose outputs are:

- a verdict flag (yes or no; "not sure" is never a verdict and is left blank);
- the answer in words;
- its basis;
- what judged it (package, version, model, components used).

How a judgment runs:

1. **The package is opened by the capability layer.** XO calls `createCapabilityLayer` with integrity enforced, as the workspace
   model's family. The layer consumes exactly the components the package declares for that family: knowledge graph, worked
   examples, guidance and safety rules.
2. **The context is assembled for the row.** `assembleContext` picks the knowledge and examples relevant to that row's facts.
3. **The workspace's own model is asked**, through the governed path: metering, residency, and protected values replaced before
   anything leaves. The model sees only the facts the capability takes.
4. **Rules run around the model.** The package's input safety rules run before the model is asked; the organisation's rules and the
   package's output safety rules run after.

A judgment needs a chosen model: until one is chosen, it is `available` (not `authorized`) and the reason is given. At most 200
rows are judged in one run.

This is the first slice of model-agnostic package consumption. Any provider the workspace configures can run it, and the package
decides what each family consumes. The runtime's own model-run executor stays switched off; nothing here depends on it.

### 4. Applications in full

- **Their data in the business's words.** Each manifest entity is mapped onto the organisation's list whose columns name at least
  half of its fields, with its key field mapped to a column. The mapping is computed fresh every time, never stored.
- **Events focus runs.** An event that names its entity and sends the key in `data` runs each subscribed workflow on that record's
  rows only. The rows are fixed for the run before it starts (`focus/<runId>.json`) and read once by its first step. An event
  without a mappable key runs over everything, and says so.
- **Which workflows a change touches.** An application view lists the workflows waiting for a check and those that must be
  designed again (they used an operation that is gone). A proposed upgrade lists the workflows it touches.
- **Daily checks.** The scheduler fetches each attached application's manifest once a day. A change is proposed, never applied. An
  application that cannot be reached is tried again the next day, and the attempt is audited.
- **An SDK** (`@xo/app-sdk`): the manifest's types, `checkManifest` (what XO would refuse, checked early against the same
  contracts; XO checks again and trusts nothing it says), and `XoAppClient` for `/apps/v1`. The vertical tests use it.

### 5. Studio

- **Settings → What XO can do:**
  - Expertise installed here: each XO's decisions, its judgments, its number of safety rules, and the workflows using it with the
    version each was approved with. Try a decision, with several XOs at once and their agreement.
  - Applications: each operation checked or not, the data mapping, the workflows waiting or to be redesigned, an upgrade and the
    workflows it touches, event subscriptions, a new key, and detach with confirmation.
  - Kept versions: take one, download it as a `.xo` file, show the public key, and take one in for review.
- **What XO knows:** your organisation's rules (state, list, retire).
- **Designs:** "Who does each part" names the installed XO and its version, or the application, says what changes, and says where
  several XOs must agree.

## Consequences

- A business's own rules outrank every installed XO's, visibly. Every record XO did not act on says which source of authority
  stopped it.
- Several XOs compose on one goal without one silently overruling another.
- A package's knowledge and examples now reach a model, under the same governance as everything else.
- An application's lifecycle (attach, map, check, subscribe, upgrade, re-check, detach) can be run entirely in Studio.

## Not in this slice

- **A marketplace, payments, or publishing XOs.** Both reviews deferred these on purpose.
- **Learning that produces new XO versions.** Deferred: it needs validated outcome data and a release process for packages.
- **Contracts defined by an application.** Deferred on purpose: one capability list stays the authority, and an application maps its
  operations onto it.
- **Conflicts other than yes/no.** Conflicts between XOs' numeric or text answers, and between rules with overlapping scopes and
  dates, are not detected. Rules are not ordered among themselves: any applicable prohibition stops the row.
- **Hybrid and human-in-the-loop package capabilities, and reasoning traces as tools.** Only decision trees (deterministic) and
  `model` capabilities (judgments) become capabilities.
- **The Stripe test-mode run** (ADR 0093) **and a benchmark against a general-purpose model.** Neither has been run.

## Note, 2026-12-30: contracts an application defines itself (C9)

The deferral above is lifted without giving up its reason. The capability list is still the one authority: an application only
**proposes** a contract in its manifest (`contracts`, and `"capability": "own:<name>"` on the operations that do one). XO builds
each with its own rules (capability-registry `application-contracts.ts`): a change is approved every run, done once per row
through the ledger with an idempotency key, checked afterwards by a receipt or a read-back, and goes to a person when its outcome is
unknown; it never moves money; its read-back and undo name only its own contracts or XO's. Its id carries the application's name
(`records.loyalty_hub_points.award`), so it can never stand in for XO's contracts or another application's. A manager accepts
each by its digest (`POST …/applications/{id}/contracts/{name}/review`, audited) before it joins the workspace's catalogue, before
any operation doing it may be checked, and before a design may use it; the accepted contract is kept on the operations that do it,
so a run never uses a contract a manager no longer accepts. An upgrade that changes a contract makes it proposed again and
declares its operations again, not checked. Manifests are now checked every hour by default (`PUT …/applications/{id}/sync`, 15
minutes to a day), and application SDKs exist for Python, Java and Go beside the TypeScript one (`sdks/app`), each held to the
same cases as XO's own code.
