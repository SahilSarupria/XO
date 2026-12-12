# ADR 0095 — Is this a job for an XO? Governed XO proposals, privacy modes that do what they say, and a demo to try it all

- Status: accepted (owner direction, 12 Dec 2026). The owner asked for:
  - Studio screenshots of the Experience Object screens;
  - "automatically deciding whether the goal is XO worthy or a simple workflow does their job", and XOs proposed from what people
    do and their goals;
  - fixes to chat persistence, the Home scroll and the privacy modes ("I wanna mask only sensitive data while still sending prompts
    to Gemini");
  - a sample XO package and application that start with one command.
- Builds on:
  - ADR 0091–0094: the organisation model, the capability registry, Experience Objects at the centre, and their audit and
    composition;
  - ADR 0019/0020: residency;
  - UW-14e: the leak guard.
- What stays unchanged: ADRs 0093 and 0094; the frozen compiler and runtime roadmaps; the single engine (Workflow IR on
  `@xo/workflow-runtime`). There is no second goal pipeline and no second registry.
- Interface changes: optional fields and new routes only. The one change in meaning is to `open` residency (decision 4).

## 1. Is a goal a job for an XO? Read from the design, not from the words

### How it fits the existing pipeline

The goal pipeline already does the hard part. `POST /workflow-designs` produces, in order:

1. reads the goal into needs (`@xo/capability-registry` `readNeeds`);
2. discovers the capabilities that can meet them, including every installed package's decisions and judgments;
3. synthesises who does each part, with conditions and agreement;
4. plans the steps over the business's lists (`@xo/understanding`);
5. returns the gaps.

Classification is one more pure step at the end of that same route: `classifyGoal` in `apps/api/src/capabilities/classify.ts`. It
reads the design that was just made. It is not a keyword list, so it works the same way in every domain.

The design's trace carries the result as `classification`. Studio shows it on the design card under **"Does this need an XO?"**,
with a heading, a badge and each factor in plain words.

### The three situations

**`workflow`.** Every part is deterministic: read, filter, count, compute, send, schedule. A workflow does the whole job, even when
an XO about the same subject is installed. Example: "Every Friday, email me the number of policies due for renewal" uses no XO.

**`xo`.** An installed XO decides or judges a part of the work. Its name and the version the design pins are given, with what it
does.

**`no_xo`.** A part needs judgment that nothing installed provides. These are the signals:

- a condition whose rows nothing can tell apart (the synthesiser's own gap);
- a judgment the catalogue only offers as a generic model reading (classify, summarise or draft);
- a planner `judge` step;
- a clause the design could not do that asks about a column of **prose** (sentences that differ from row to row, which no filter
  can compare). For example, "flag those whose indemnity clause is unlimited" over an "Indemnity Clause" column.

A generic model reading is said to be judgment without expertise: there is no approved knowledge, rule or worked example behind it.

### The factors behind each answer

Each answer is stated as factors:

- **judgment:** which part rests on judgment;
- **domain knowledge:** which XO brings it, or that none does;
- **deterministic:** every step is deterministic;
- **coverage:** what is covered, and what XO cannot do yet and why;
- **reuse:** a schedule, or new documents arriving;
- **human review:** whether a person approves every change.

## 2. XOs are proposed, never made by themselves (`capabilities/xo-proposals.ts`)

### How a proposal starts

A `no_xo` design records its gap as a proposal at stage `detected`. The gap's **signature** is the order-free words of what the
judgment is about. For a prose column, that is the column itself, because a question about the same text is the same expertise.

When the same gap is seen in another goal, it is the same proposal with another entry in `seenIn`. That is a pattern, not a
duplicate. A gap that an installed XO's own contract already covers is not proposed. A rejected proposal is never revived: a later
gap starts a new one.

### Each stage is a step a person takes

Every stage below is taken through `POST /xo-proposals/:id/advance { to }` and re-checks what it rests on when it is taken. A step
that is not the next one is refused, so nothing is skipped.

1. **proposed** (author): a person asks for an XO for this gap.
2. **knowledge**: a person chooses the claims it may rest on, and writes worked examples (facts and the expected answer).
   - Only claims the knowledge base's own gate says are executable can be chosen: approved, active, and resolving to their
     evidence.
   - Studio offers those claims, the most relevant first.
3. **drafted**: XO builds the package with the real package SDK from exactly what was chosen.
   - Contents: a knowledge graph, guidance (a persona and fragments), the examples as reasoning traces, empty safety rules, a
     benchmark set, and one model-run judgment whose inputs are the examples' facts.
   - Provenance: the creator is `did:xo:workspace:<ws>`, and the scope and limitations are in the manifest.
   - The draft is kept with the proposal. The registry has not seen it.
4. **validated**:
   - the package validator must pass;
   - the examples must be at least three and cover more than one answer;
   - where a model is reachable, the draft is run on its own examples through the governed model path, and the score is recorded.
     Where no model is reachable, that is said, and nothing is pretended.
5. **reviewed**:
   - every claim it rests on is still approved and in force;
   - its only capability is a judgment, so it never acts;
   - **no protected value of the workspace is in the package.** It is scanned with the workspace's own dictionary.
6. **approved** (manage): approval of this exact draft, given by its digest.
7. **installed** (manage): XO publishes the draft to the workspace registry (archive retained, publisher recorded) and installs it
   through the package installer. This is the only step that changes what XO can do.

**rejected** ends a proposal at any stage, with a reason.

Every step is audited as `xo_proposal.advanced`, with ids, the stage and the package id only.

### Guarantees

- A proposal is not an authorization.
- Nothing is published silently.
- No knowledge that has not been approved is used.
- No duplicate is created: the signature, the name and installed packages are all checked.
- Proposal records are the one mutable store here. They are written one at a time per proposal.

## 3. A decision may say "a person must look" (`needs_person`)

A decision tree's leaf may output the reserved boolean `needs_person` together with a `reason`. In the approval of changes, a row
whose XO says it needs a person:

- is never acted on;
- is listed under **For a person**, with the XO's name, version and reason.

The organisation's own rules still speak first (ADR 0094's order): if a rule forbids the row, that rule is the reason given.

## 4. Privacy modes that do what they say

The flow traced was: submission → residency → masking → provider → restore → logs.

### Why every message was refused

- **Over-broad dictionary.** It took any column whose header looked identifying, whatever its values. Categories like "Policy
  Status" (active, approved) and amounts like "Account Balance" made ordinary words protected. On top of that, an identifier with
  letters matched inside other words.
- **The guard scanned XO's own text.** The leak guard scanned XO's own literal templates, so a protected ordinary word there blocked
  every request in `masked_hosted`, whatever the person typed.
- **`open` behaved like `masked_hosted`.** It blocked the same way, and hosted calls were tokenised anyway.

### The modes now

**`strict_local`:** no hosted call. This is unchanged.

**`masked_hosted`:**

- Only the protected values become placeholders. The rest of the message goes as written.
- The reply is restored here.
- Placeholders live in the conversation's own vault (`GovernedDeps.conversationId`), so they are restored in that conversation and
  nowhere else.
- The guard still blocks anything that tokenising missed, and the request fails closed:
  - with no workspace context;
  - with no vault;
  - on a boundary error;
  - on a leak.

**`open` (development only, still refused in production):**

- The request is sent as written.
- The guard records what it found (kinds and hashes) and never blocks.
- Earlier tests that relied on `open` masking now name `masked_hosted`, the mode whose promise they test.

### What changed to make that true

- Column classification confirms a header by its values: categories and amounts are not identities. A column that a manager lists
  is always protected.
- Identifier values with letters match only as whole words or codes.
- The guard skips only a typed request's literal templates, record headers and response schema. It skips them by exact text,
  recorded by the boundary when the request was built.

### Evidence

`apps/api/test/privacy-modes.test.ts` inspects the payload the provider actually receives, in each mode. Its masked, open and
"cannot collapse" tests fail on the previous code. The cases it covers:

- `strict_local` makes 0 calls;
- masked mode sends "Check whether customer PERSON_…, account ID_…, is due for renewal" and restores the reply;
- an ordinary question goes out unmasked;
- placeholders do not cross between conversations;
- the audit log holds no protected value;
- `open` sends the original;
- the three payloads for the same message differ as they should.

## 5. Chat persistence

### Why chats came back empty

Card answers were never saved: a refusal, a question back, a place to go, a prepared start. With no usable model, every answer was a
card, so a conversation reopened empty. The open conversation was also not in the address.

### What changed

- The Ask route saves a card in its conversation, after its question, in one append.
- Studio reads the conversation back after every answer and shows saved cards in place.
- An answer that arrives after the person switched conversations never replaces the one they are reading.
- A pending message shows once.
- `/w/<ws>/ask/<conversationId>` reopens the conversation on reload.
- This uses the existing store; there is no new database.

## 6. The Home scroll

The glide logic between the chat and the dashboard is kept. Two causes of glitching are removed:

- **The top bar moved the page.** It was inserted into the flow mid-glide, a 56 px shift. It now hangs from a sticky anchor with no
  height.
- **Trackpad momentum caused a second move.** Momentum outlasted the fixed settle time. A wheel gesture now lasts as long as its
  events keep coming (gaps under 140 ms); its first event moves the page and the rest are absorbed.

## 7. The demo: `npm run demo`

`npm run demo` starts XO's API and Studio, and **PolicyDesk** (`scripts/demo/policydesk.mjs`). PolicyDesk is a fictional policy
application that offers:

- an `xo.application/1` manifest and key authentication;
- policy listing, get and update (each update emits `policy.updated` to XO);
- renewal quote find and create;
- a test record;
- a "Ship v2" button that changes its quote API.

It then seeds a workspace through XO's own HTTP API (`scripts/demo/seed.ts`):

- the policy list;
- the **Insurance Renewal Specialist**, built with the package SDK (`scripts/demo/renewal-specialist.ts`) and installed through the
  registry. It carries:
  - knowledge;
  - a decision tree covering eligible, ineligible, missing information and needs a person;
  - a model-run judgment;
  - safety rules (block and warn);
  - worked examples;
  - provenance;
  - a benchmark set;
- PolicyDesk attached, with its operations checked on its test record;
- an organisation rule;
- a kept version;
- the renewal workflow, approved, subscribed to `policy.updated` and run to its approval;
- a second design that is left unapproved.

Development settings are used: `XO_TRUST_MODE=development` and `XO_ALLOW_PRIVATE_SYSTEMS=true`. Both are refused in production. The
fixtures are fictional and are not marketplace packages. `docs/DEMO.md` walks through the seven demo checks.
`scripts/demo/screenshots.mjs` produced `docs/screenshots/experience-objects/`.

## Consequences and limits

- Classification is only as good as the design it reads. A goal whose judgment the deterministic planner silently treats as a
  filter would be called a workflow. With a model, the planner's `judge` steps make such judgment visible.
- A drafted XO judges with the workspace's model. Without a reachable model its benchmark is not run (this is said), and it cannot
  answer once installed. The benchmark score is recorded, not used as a pass mark: a manager decides.
- Prose detection is a heuristic over the values: long, mostly distinct sentences. Short free text, such as one-word notes, is not
  detected.
