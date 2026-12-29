# Known limitations (read before relying on this baseline)

This is the single list of what is **not** true or **not** verified. What **is** known to work, and how, is in `docs/STATUS.md` (generated from `evaluation/capabilities.json`). Detail lives in `docs/ROADMAP.md` (historical), `docs/ACCEPTANCE_CRITERIA.md`, `docs/SERVER_HARDENING.md`, `docs/CONNECTORS.md` and `docs/WORKFLOW_RUNTIME.md`.

## Measurement

- [E3] Nothing about accuracy, latency, cost, CPU or RAM is measured on real traffic or a live model. The only measured results are freight claims on one model and one offline second-domain run (ROADMAP section A).
- [E3] Efficiency controls (request coalescing, prompt budget, layer reuse, `--low-resource`, agent wall-clock cap) are tested as mechanisms only. Savings are **not yet measured**. Token counts default to an estimate (characters / 4).
- [M6] The help centre (Studio's Help, and `/help` for anyone, signed in or not) has eight written articles: getting started, how XO decides, approvals, privacy in plain words, members and roles, connecting systems, ready-made XOs and measuring a pilot. It has no videos yet (they are to be recorded on the released Studio), no translations, and no way to ask a question or rate an article; customers' own questions have not shaped it yet.
- [O12] The load test (`scripts/load-test.mjs`, results in `docs/operations/LOAD_TEST.md`) has run only on a 2-core development container with the instance and the load generator sharing its cores, against the development start-up (not production settings), not on the reference host. Its load is one kind of work: small procedures compiled, and two-step workflow runs approved at once by the same client; it does not yet include ledgers, mail or model calls, and its workspaces each hold one workflow.
- [E11] Every row in `ACCEPTANCE_CRITERIA.md` is a proposal, unmeasured.
- [E1] Deferred by instruction: live evals, a second domain or provider, cost and hardware benchmarks.

## Reliability and duplicates

- [RT5] XO is **not** an exactly-once system. A duplicate external effect is still possible when a destination lies about idempotency, a lookup lags, two runners share one run directory (guarded on one host, advisory only), or an effect happens outside a connector.
- [RT5] The single-writer guard is advisory, single-host, and not a distributed lease. A reused pid can make a stale lock look live.
- [RT5] The journal detects tampering, not whole-directory deletion. Anchors cover only entries up to the last anchor, and the sink must be outside an attacker's reach.
- [C7] Connector rate limits (`XO_CONNECTOR_RATE_LIMITS`) are per process; email caps and pacing are shared (C7). The forEach conformance vectors (`packages/workflow-ir/conformance/foreach-vectors-1.0.json`, ten vectors: isolation, refusals, an unknown outcome, bounded concurrency, limits, a repeated start, cancel) run on every test run (`packages/workflow-runtime/test/foreach-conformance.test.ts`).

## Public site

- [M1] The legal pages (terms, privacy, data processing) are placeholders until counsel writes them, and the prices are placeholders until launch.
- [U13] "Try it with a sample workspace" links to sign-up with `plan=free&sample=<id>`. The API creates the sample workspace (`POST /organizations/{orgId}/sample-workspaces`), but Studio's sign-up still has to pass the sample on (S1).
- [O14] The Lighthouse budgets are checked in CI on the static files, not on the hosted domain behind its CDN.

## Security

- [S1] Neither the API nor `xo serve` has had an independent security review. P-4 added per-credential limits, security headers on every response, certificate renewal without a restart, a signed rotating refusal log, CI scans and a threat model (`docs/security/THREAT_MODEL.md`); still open: limits are per process, bearer tokens replay if TLS is defeated, a holder of the log key can rewrite the whole log, and the ZAP and gitleaks jobs are informational until reviewed.
- [S17] MCP stdio servers are confined by default on Linux. The bubblewrap path has not run on a real host here (its adversarial tests are skipped without bubblewrap).
- [C12] On macOS, MCP stdio servers are confined by the system sandbox (`sandbox-exec`, a deny-by-default profile XO writes from the server's paths); it has not run on a real Mac here (its hostile-child test is skipped elsewhere), its list of allowed system services may need widening for some servers, and Apple marks `sandbox-exec` as deprecated. Windows has no confinement: a server is refused unless the operator opts out or wraps it (WSL with bubblewrap, a container).
- [C4] Connector recipes (Google Sheets, Zoho CRM and Books, Tally, WhatsApp Business, Razorpay, HubSpot, Salesforce, QuickBooks, Slack, Teams; `apps/api/connector-recipes/`) are tested against a fake of each system only (`apps/api/test/connector-recipes.test.ts`); none has run against the real system. They are shaped by XO's small contracts: a bill is raised to one customer per Zoho Books or QuickBooks integration (an option), a record is created with a reference, a name and an email, an update sets a status. Tally is read only (vouchers by number, receipts by reference), and is reached on a private address (an XO in the same office, with private addresses allowed) or through a tunnel's https address. QuickBooks bills cannot be voided (that needs its sync token), and Google Sheets rows are added and found but not updated in place.
- [E11] `xo acceptance measure` has measured ACCEPTANCE_CRITERIA rows 4, 7, 8 and 9 (and reported row 15) on a 2-core development container only (`evaluation/acceptance/dev-container-2026-12-26.md`), not on the reference host, and no target is ratified. Rows 5 and 6 are unmeasured: they need a model provider and a priced `xo ab-eval` report on a real model. Row 4 runs one case at a time with a local disk journal (no connector, no network store); row 8 uses a counting stand-in for the model (memoization does not depend on its answer); row 9 is one Node process at a paced rate, its peak resident memory sampled every 250 ms.
- [E4] The pilot report (`GET /workspaces/{id}/ledgers/{id}/pilot/report`, Studio's Pilot tab on a workflow) measures the pilot against a baseline the team records by hand (hours a month-end took, days to close, errors caught and made, unexplained balance, days sales outstanding, cost of an hour), and has been run only on test ledgers, not on a real month. Hours are the team's own logged hours (without them, an estimate from decisions at the stated minutes each, said so). Errors caught counts differences XO's ledger flagged (short or over payments, rate differences, receipts not placed or paid twice, query lines); errors made counts follow-ups reported wrong and matches a person undid. Field accuracy and blind-month false matches come from the labelled-month evaluation, entered as results; the core check is entered from the release check. The exit (convert, extend, stop) is XO's reading of the pilot definition's three rules, stated in every report, for the pilot owner to confirm.
- [X14] The five starter XOs for Indian insurance brokers (`apps/api/starter-xos/insurance-broking/`: motor renewals, health renewals, brokerage statement lines, cashless claim triage, KYC and proposal checks) are drafted by XO from public rules and published guidance, cited in each `xo.json`, and are **awaiting a practising professional's sign-off**: none is signed yet, each says so in its limitations and in the Library, and a workspace that takes only signed XOs cannot add one. Their benchmark answers are the ones the knowledge as drafted gives (every case is checked against its own decision in `apps/api/test/starter-xos.test.ts`); they have not been compared with a real desk's decisions. Tax rates and thresholds are those for tax year 2026-27 and change with each Finance Act. A reviewer corrects the folder, raises the version and signs it with `apps/api/scripts/starter-xos.ts sign`; the server reads the folders at start.
- [C1] The SQLite driver is synchronous. SMTP is tested only against a fake server. (C8 closed: every connector that opens a socket by name, `http`, MCP over HTTP, SMTP and IMAP, vets the DNS answer and connects to that same answer, so rebinding cannot reach a private address; `packages/connectors/test/dns-rebinding.test.ts`. An `http` connector given its own injected `fetch` is the caller's transport and is not pinned.)
- [D4] Event subscriptions cover workflows XO builds (runs, approvals) and the audited events in `docs/EVENT_SUBSCRIPTIONS.md`; runs of hand-written workflow definitions publish no `run.*` events yet.
- [G2e] A plan's wait before sending skips weekends but not public holidays, lasts at most 7 calendar days (5 working days), and ends within 5 minutes after its moment (the sweep of waiting runs).
- [O11] Release images are scanned, given an SPDX bill of materials, signed keyless by digest and verified by `.github/workflows/image-release.yml` (`docs/operations/SUPPLY_CHAIN.md`); the workflow has not run yet, and the base image and actions are pinned by version, not yet by digest.
- [A5] A file or photo sent in chat is read (a photo or a scan by the server's OCR, as when planning) and linked to a record only when one row's identifier (its key, a code with digits, an address) or name appears in the file's name or text, and no other row matches as well; a document naming several records is linked to none and says which. Linking reads the workspace's lists as they are when the message is sent.
- [G6] Plain-words and field-by-field changes apply to designs XO built from a goal (plans); an approval or procedure design is built again from its changed goal. A condition keeps one value per column ("only Mumbai"; "only Mumbai and Pune" is refused with how to say it). Words outside XO's own reading go to the workspace's model, so without a model those requests are refused with examples of what XO reads. Plain-words reading is in English.
- [S5] Data residency by region (`XO_INSTANCE_REGION`, `XO_DATA_RESIDENCY`, `GET /instance/residency`; docs/RESIDENCY.md): the machine's location is checked against AWS, Google Cloud, Azure and Oracle Cloud metadata services, and has not yet been checked on a real India deployment. Where a provider processes is its published statement as of December 2026, kept in `apps/api/src/residency/processing-locations.ts`; a change on their side is not noticed until that table is updated. Workflow connectors (a customer's own systems) are the customer's choice and are not listed.
- [S18] Quoted source sentences are scrubbed on every JSON answer (S18, `apps/api/src/protection/quote-scrub.ts`, applied where responses become bytes): credential-looking quotes are withheld, personal identifiers the pattern packs recognise become labels such as `[EMAIL]`, and the value a quote supports stays readable. Names are not masked in quotes (a quote must still say who decided), and downloads (exports, packages) are the customer's data, unscrubbed.

## Automation reach

- [K7] Reading approval documents works only for the few sentence shapes the extractor recognises; most policies still need a person to review what was compiled.
- [accepted: a loaded bundle is treated as immutable; a changed bundle is a new install] `LayerCache` reuses a loaded package by object identity; mutating a bundle after load is not detected.
- [D6] The developer site is `docs/developers/` in the repository (quickstart, reference generated from the API, guides for applications and packages, a sample program that a test runs end to end); publishing it at an address of its own, and the 30-minute measurement with a new developer, are not done.
- [G16] Reconciliation offers near-key pairs for review (a typo, look-alike characters, two characters swapped, the same number under another prefix; only a pair whose keys have no other near key), never matching them by itself. Pairing compares every record only in the reference with every record only in the reported data, so its cost grows with the square of the differences (not of the records). Query letters to a party come from a workflow's first relationship only: a further relationship's differences are shown and can be disputed, but are not written to the party. A design XO constructs from documents (ADR 0080) has one relationship; a second comes from a pattern or a model's proposal.
- [V9] Tasks are approvals: each has the person who holds it (assigned, reassigned or escalated), a due time from its workflow's approval policy, a reminder by mail and in the app three quarters of the way there, and escalation at the due time (`GET /workspaces/{id}/tasks`, the caller's own, theirs and the soonest first). Deciding from a phone is the same API through Studio's responsive inbox, which the reminder links to; a phone app (U4) and tasks that are not approvals ("call this client") are not built.
- [A7] Failover between the workspace's main and fallback model is tested with scripted providers (a hang, an error, recovery); the live test against two real providers waits for the model keys (E1). Each process keeps its own view of a provider's health, so after a failure each API process finds out on its own. Model steps pass over a provider whose circuit is open but do not retry a failed step on the fallback within the same step (the step is refused and said, as before).
- [A12] At the wall-clock cap the running model call is aborted (its HTTP request cancelled; XO never reads or counts its tokens) and a running tool gets the abort (the decision-tree sandbox kills its worker at once). A vendor may still charge for work it did before the cancellation reached it; XO cannot see that. A tool that ignores its signal is abandoned, not stopped.

## Reading documents (UW-3b; ADR 0027)

- [C4] **A manual step is understood, not bound.** A procedure step with no declared operation (TaskTest.pdf's 8 steps) is reported as "Understood, manual step" and stays unresolved. It is not bound to the human-in-the-loop executor. Prose tasks in Aastha.pdf do resolve to human-in-the-loop, because they carry action knowledge references that steps do not. The two paths should agree on how a person-performed step runs; that decision is W2 (workflow execution).
- [K7] **Table columns are matched by estimated glyph widths.** UW-3c matches a column on its left edge, its right edge or its centre. Right edges come from standard font metrics, so a table set in an unusual font, or with columns closer than about 4 pt, can still be rejected whole; its lines then stay as prose.
- [K5] **Routing a section is a heuristic, and its cues are English.** A section is routed when one kind holds at least 60% of the evidence. The threshold and the cue lists (instruction verbs, prohibition and modal phrases, heading cues) are English and uncalibrated, so the rules in a Hindi policy document are not yet read as rules (its fields and tables are). The document kind is reported as a proposal.
- [K6] **Confidence is not calibrated.** Quality penalties (cross-column, label-glued, leaked marker, fragment, unbounded) lower a prior; they are not fitted to measured error rates.
- [K19] **The model fallback for unrouted sections is a library function only.** `assistStructure` is off by default, enforces UW-14 residency and validates every proposal, but no product surface calls it yet.
- [K7] **Rule-outcome capabilities keep title-cased outcome text** ("The Claim Must Be Routed To An Authorized Manager"). They are decision-tree outcome identifiers pinned by golden expectations; renaming them is a separate golden change.
- [K7] **Real documents (UW-3c; ADR 0028).** On fourteen public-domain federal documents in six formats, the blind split reads 114/143 items right (79.7%), and 7 items are still lost without any report. Output precision is 114/168: XO still emits readings nobody labelled. Per format on the blind split: scanned PDF 16/21, PDF 22/29, Word 29/34, web page 20/27, Markdown 18/21. These are English documents about software delivery and administration; they are not a customer's documents. Do not claim that any source ingests correctly.
- [G2i] Composition across documents stitches steps only when every need of the goal matched a step by name or words; a need named far from any step is a gap, not a loose match. A stitched workflow's order is the goal's, confirmed by a person on its certificate. Up to 20 sources compile together. Its blind set (G2j, kind `composed`) is not yet run.
- [G2j] **No kind of goal is released yet.** The release gate is in place (`XO_GOAL_RELEASE_GATE`, `GET /instance/goal-releases`), but the only set of goals is synthetic and written with it (34 goals, all planned right without a model), so it releases nothing; each kind needs a blind set of at least 30 real goals of it. The gate is `warn` by default: designs say their kind is not yet released and can still be approved. A kind is read from what a plan does, so a composed workflow (a procedure or a request flow) is one kind, whatever it does.
- [G2h] Planning reads a scan or a photo with no text layer through the instance's own page reading (local OCR unless `XO_OCR=off`), up to 40 pages, and keeps what it read by the file's content; a scan read with nothing to show is tried again at the next plan. A judgment reads the first 60,000 characters of a row's first three files; past that it says so on the design and does not read on.
- [G2h] **OCR merges words.** A degraded scan can read "Fill in" as "Fillin"; the step is then not recognised and not reported (2 dev items).
- [accepted: an unordered list states no order, so XO does not invent one] **Bullets assert no order.** Unordered list items never become an ordered workflow; the order is a tie-break, reported as ambiguous precedence. A document that means an order but uses bullets needs a numbered list or an explicit precedence statement.
- [K7] **Measured on a small corpus.** The `document-structure` benchmark suite has 7 documents: 6 written for this work (4 PDFs, 2 Markdown) and TaskTest.pdf. Real procedure documents from a pilot are not yet measured.

## Found in UW-0 (main `26f0052`; see `docs/baseline/UW0_BASELINE.md`)

Each item names the workstream that owns the fix. None is fixed by UW-0 except where stated.

- [accepted: a revocation written to the policy file applies within 10 s; an API key is revoked at once] **Authorization (UW-1, ADR 0010):** one authorization point now decides every workspace route; operator grants persist in `_instance/policy.json`; API keys expire and rotate. Remaining: package-scoped `PermissionStore` grants stay in-memory in the API (no API path creates them); the policy file is re-read every 10 s, so a revocation written there takes up to 10 s to apply (API-key revocation is immediate).
- [S7] **Audit (UW-1):** per-workspace logs are hash-chained, externally anchored when `XO_AUDIT_ANCHOR_DIR` is set, and purgeable only by a recorded operator purge. The instance-level platform log (`FileAuditStore`, API/CLI/runtime events) is hash-chained line by line since S7 (HMAC with `XO_AUDIT_INTEGRITY_KEY`), its head is anchored after every append under scope `platform:instance`, and `GET /audit/verify` checks both; lines written before S7 are reported as unchained. See `docs/security/AUDIT_INTEGRITY.md`.
- [S20] **Step-up (UW-1):** an OIDC access token without `auth_time` can never satisfy step-up, so API clients that approve must request tokens that carry it. API keys are exempt from step-up by design (not interactive).
- [E8] **Trust boundary (UW-1):** the injection corpus checks are structural (where a payload sits, that it cannot escape its frame, that an obeying answer is refused or needs a human); they do not measure how often a live model is misled (UW-13). A document can state a harmful rule in plain words and the rule validator will accept the proposal; a named reviewer is the control (`specs/security/TRUST_BOUNDARY.md`).
- [E2] **Evaluation (UW-13, wave W1 skeleton):**
  - **Every labelled set in the harness is synthetic.** The document-kind set was written with the cue pack in view. The numbers show
    that the mechanisms work, not how XO does on real customer documents.
  - **No threshold is ratified.** Every threshold is a proposal until the owner ratifies it, so nothing gates on accuracy yet.
  - **Live-model evaluation is not in the harness report.** It exists separately for customer intelligence.
  - **Not yet suites:** the benchmark package's cross-domain corpus, the V2 and V3 vertical runs and the agent baseline (generality wave; ADR 0053). The V1 vertical is measured by `v1-vertical` on a synthetic set whose labels follow from how it was built; the owner's sample is still needed. The generic-code-diff gate (G-1) is informational.
  - **A document whose person is on two rows is not listed as left out** (both rows are), so `document-exclusion-accuracy` is below 1 on the synthetic set.
  - **Four register titles are unconfirmed.** R8, R9, R15 and R16 are not titled in the plan text available.
- [K15] **Source connections (UW-12a, ADR 0038):**
  - **Cloud drives and the agent (ADR 0039).** Google Drive in production needs Google's restricted-scope verification and security
    assessment for `drive.readonly`, and reading Google Forms adds `forms.responses.readonly` (sensitive). Google Drawings, Sites
    and other native formats are not read (Docs, Sheets, Slides and Forms are). The agent needs the computer on, and on macOS and Windows someone signed in (Linux starts it at boot).
  - **Discovery is rule-based.** It recognises a list by its name and email columns, and a document collection by its folder and
    file-name words. Name matching knows a fixed list of common short forms; an unknown nickname matches only as the start of the
    first name, and the surname is always needed.
  - **Large folders (K15).** A sync lists up to 50,000 files, 16 folders deep, 50 GiB (`XO_SYNC_MAX_*`); past a limit it is partial
    and retires nothing for being absent. A second sync opens only files whose size or time changed. Cloud drives are listed in full
    at each sync (their change feeds are not used yet), and one sync of a connection runs at a time across processes sharing a data
    directory (a lease file); hosts that do not share one need the distributed lease (O2).
  - **EI's device-code cloud manager is still in memory.** It is used by no product path; cloud connections will use the UW-9
    broker instead (ADR 0038 decision 6).
- [A10] **Residency and egress (UW-14):**
  - **Chat behaviour changed.** Chat with a hosted model (Anthropic, OpenAI, Gemini, Azure) is refused by default, because
    `strict_local` is the default residency. Use a local model (Ollama), or `XO_RESIDENCY=open` for development with test data.
  - **The leak guard knows the values it was given, and finds names it was not (UW-14c to 14e, ADR 0037; A2).** It knows the
    workspace's spreadsheet columns that identify someone, the values in its data-protection settings, and Indian identifier
    patterns. Since A2 it also finds people and companies named in free text by title, salutation, signature, role, known given
    names and surnames, company words and shape (`packages/ai-core/src/egress/protection/names.ts`), in process, with no model:
    95.0% of a fresh 500-sentence set masked, 0% false masks on business writing (`evaluation/REPORT.md`, `unseen-names`). It
    misses a lower-case name in English chat with no title or cue ("please update ruslan ismailov"), names in scripts other than
    Latin and Devanagari-after-a-title, and the set was written by the detector's author (an independent blind set is owed).
    A nickname or a spelt-out address ("dot", "at") is not detected either.
  - **Hosted chat in `open` mode refuses messages that name the workspace's own clients.** This is deliberate: use test data or a
    local model.
  - **Model work outside an HTTP request has no workspace context.** In `masked_hosted` it is refused; in `open` it is checked
    against the pattern packs only. Governed model steps (ADR 0055) set their own context from the workspace's scanner, so a run
    resumed outside a request is still checked.
  - **Token vaults have one consumer: governed model steps in `hosted_tokenised` mode** (ADR 0055, off by default). Tokenisation masks
    only what the workspace scanner knows; a name in no list and no setting reaches the hosted model as written.
  - **Detection thresholds are proposals.** The `pii-detection` set was written alongside the detectors, so it is not blind.
  - **The dictionary is bounded at 250,000 values per workspace.** The bound is reported, and workbooks are re-read when they change.
  - **Column names are disclosed in schema descriptors.** Exceptions: a header that looks like a value, and any column the caller
    withholds. A schema can be sensitive in itself, and combinations of fields can re-identify people.
  - **Locality is decided by address.** Local means Ollama at a private address or an internal name. An internal name that resolves
    to a public address is not detected.
  - **The command-line tools are outside the instance boundary.** `xo -p`, `xo run --provider` and `xo compile` with AI escalation
    run on the developer's machine, and residency does not govern them.
  - **Compliance artefacts (14f) are owner and counsel items.** These are the data-handling statement, processing agreement, provider
    terms review and legal position on masked data. They are not done.
- [O8] **Instance packaging (UW-17):**
  - **A deployment template exists (ADR 0054), for one instance only.** There is no high availability and one instance per customer. Off-site backups and the restore drill (P-5, `XO_BACKUP_STORE`) are tested against a folder store and a fake S3 server, not against a real bucket; uploads are single-part (up to 5 GiB). The vm target is written for Ubuntu 24.04 LTS images with cloud-init; Kubernetes needs 1.29 or later and a CSI storage class. CI renders both targets and validates the compose file; it does not start the rendered stack (that needs a pushed image digest and a public DNS name).
  - Storage is local (files in one data directory), apart from the knowledge base, which can live in PostgreSQL (O3). Object-storage
    adapters are not written yet.
  - The instance lock is a file on one host. Two hosts sharing one network volume would not see each other's lock.
  - Backups are full or incremental (`--base`, O8); a `--live` backup is a point-in-time snapshot (small files read until stable, large
    append-only files cut at the snapshot, SQLite copied by SQLite). Off-site pushes (`xo instance offsite push`) are still full.
    Incremental change detection is by size and modification time.
  - Erasure removes files and verifies they are gone. It cannot erase what the storage medium, snapshots or backups keep; use an
    encrypted volume for that. (S4: with `XO_ENCRYPT_AT_REST=on`, the production default, documents, conversations, settings,
    compilations, run records and approvals are sealed under per-workspace data keys an organization's own key can wrap, rotate
    and revoke; the knowledge database, run journals and audit logs are not sealed by this layer, and a customer's external key
    management service is not wired yet: `docs/security/ENCRYPTION_AT_REST.md`.)
  - Metrics cover HTTP requests, build, process memory and backup and drill freshness only; there are no per-feature metrics (compiles, OCR, workflows) yet. The SLOs (`docs/operations/SLO.md`) are targets, not measured on a real host.
  - The served Studio accepts a web sign-in return address (`XO_PUBLIC_BASE_URL/auth/callback`). Studio's own web Google sign-in page
    is not built yet; the desktop app and the access-key sign-in work.
  - The production image was not built in the development environment (its network blocks the Docker registry). The CI `image` job
    builds it, smoke-tests it and takes a backup. The same build steps were run outside Docker and the result smoke-tested.
- [K14] **Ingestion (UW-3):**
  - Photos are read by local OCR. Quality depends on the photo: a skewed, shadowed or low-resolution shot may read with low
    confidence or not at all, and then stays unread rather than guessed. Local OCR does not correct perspective; vision handles that
    better, but it sends the image off the machine and is off by default. Vision sends JPEG and PNG up to 5 MB only. HEIC photos
    are decoded on the machine with libheif (`libheif-js`, LGPL-3.0, an optional dependency) and then read like any photo. HEIC is
    HEVC-compressed; an owner who does not want an HEVC decoder on the server sets `XO_HEIC=off`, and HEIC photos then stay unread
    with the reason. An iPhone photo saved as a grid of tiles is decoded by libheif but is not among the real sample files.
  - Email attachments are opened at upload. An email uploaded before UW-3 shipped keeps its old listing until it is uploaded again.
    An Outlook `.msg` is read into the same email as an `.eml`; an embedded OLE object in it (not a file) is listed as not read. A
    `winmail.dat` is opened and its files become the email's attachments; one that fails its checksum or is not TNEF stays listed
    as an attachment, with the reason.
  - Google Slides (exported as PDF), Google Forms (read as their responses, a CSV) and Docs and Sheets past 10 MB (exported
    through the file's export link) are tested against Google's documented answers only, not yet against a real Google account;
    reading a form needs the `forms.read` permission, so a Google Drive connected before it must be connected again.
  - A headerless table of plain text is taken as having a header.
  - Measured accuracy is on a synthetic labelled set (`docs/INGESTION.md`); accuracy on real customer documents needs a real labelled
    set (UW-13).
  - The API still has its own `.docx` reader beside the compiler's.
- [K4] **Entity resolution (UW-5, ADR 0040):**
  - Accuracy is measured only on a synthetic labelled set of 72 cases written with the matcher in view (precision, recall and
    wrong-identity count all at their best value). Real name lists are not measured.
  - Names in non-Latin scripts and unusual transliterations are not covered; the nickname table is fixed.
  - A reordered name ("Rao Asha") resolves as a full-name match.
  - Resolution claims become executable only once an owner installs XO's `xo.entity-resolution` pack (G-4b); they then settle later resolutions of the same relationship, for the same refs.
  - There are no Studio screens; the API takes the item sets from the caller (batch preview wiring is UW-8).
- [C1] **Email (UW-10 part a, ADR 0041):**
  - Verified only against local fake SMTP, IMAP, Gmail and Graph servers. Real-provider behaviour (TLS/STARTTLS, OAuth, Message-ID
    handling, throttling, limits) was not verified.
  - Tier 1 (Gmail, Graph) looks up a sent message only with the optional `mail.lookup` capability (`gmail.readonly`, a Google
    restricted scope; Microsoft `Mail.ReadBasic`); without it, tier 1 behaves like tier 3 on an unknown outcome. Whether Gmail or Exchange keep our Message-ID is unverified.
  - Graph refuses messages over 3 MB; Gmail large messages use the upload endpoint, untested against Google.
  - (C7) Pacing, the daily cap and a provider's daily limit are kept per sending address in the workspace's send ledger (`state/send-ledger`), shared by every process under a lock file and kept across restarts (`apps/api/test/send-ledger.test.ts`, two processes). The ledger is on the shared data volume: processes on hosts that do not share it each keep their own.
  - (C6) Bounces are read from the sending mailbox when it is connected as a source: a delivery report (RFC 3464, or the X-Failed-Recipients form) that names a message XO sent marks that email `bounced` on its run, or the chaser bounced on its case (which then needs a person), at the next sync. Matching is by the original Message-ID only. Without the sending mailbox connected, bounces are not seen; provider webhooks for bounces are wired for XO's own system mail (O7) only. Not yet run against a real provider's reports. The transactional-email tier for XO's own mail is O7.
  - (UW-10c, ADR 0042) Runs reach the mail connectors through the `email` adapter, verified end to end only against a local fake Gmail with an injected
    credential. STARTTLS/TLS SMTP and IMAP, Graph and real OAuth connections have not been run through a workflow.
  - An app-password connection gets tier 2 only if its host reads `smtp-host[:port]|imap-host[:port]`; otherwise tier 3. There is no dedicated IMAP field.
  - Recipients: confirmed contact lists (re-confirm after the table changes) and explicit rules. UW-5 claims are not read as a recipient source.
  - (G8) One send takes several recipients, copies and blind copies, and up to ten attachments, from run inputs as well as steps: a list, a JSON list in a string, or a cell separated by commas or semicolons. Each address is checked and counted, and receives one copy. Verified on the fake SMTP server and fake Gmail; a real provider has not been run.
  - Email limits are instance-wide settings, not per connection. A connection revoked after a readiness certificate was issued is caught at use time, not by the certificate.
- [A11] **Intent composition (UW-6, ADR 0043):**
  - A bare instruction line planted in a source document compiles into a task for a person (or, if it sounds automated, an unbound capability that stops
    composition). It cannot act; each compiled capability must still be approved. Text alone cannot tell it from a genuine step.
  - Needs are matched by name, then by their words (G-2: every content word of the need, stemmed, in exactly one capability's
    name; a tie asks which). A need named with other words gets a meaning proposal only when the workspace has model steps on
    (G-2b, ADR 0060), and a person must choose it; its live precision and recall are not measured yet, and the labelled set is not blind.
  - Free text needs a selected model that may take a typed request (in `strict_local`, a local one); otherwise 501. It goes only through the UW-14 guard and the typed boundary. Model behaviour was tested only with stand-in providers.
  - Governed model steps (ADR 0055): with model steps on (Settings → Models and runtime), composition gives a person's task that is a judgment a model step first (classify into the categories the task names, summarise, draft a reply, read a value from a document), and the person checks its answer in the task. A judgment worded otherwise stays the person's task. They were tested only with scripted providers.
  - Composition builds on compiled sources only; it does not compose a workflow from nothing.
- [RT7] **Automation, drift and reuse (UW-15, ADR 0044):**
  - Schedules run on `@xo/automation`'s engine; webhooks stay on the API route (same policy layer, not the engine's ledger). The engine's schedule ledger is compacted past 50,000 entries (RT7): older entries go to `ledger-archive/` (the newest 12 kept) and a checkpoint continues the chain with the idempotency keys of the last 90 days; anchors from before the checkpoint are checked against the archive by hand.
  - The scheduler lease covers processes sharing one local data directory; a network-shared directory or several machines need a distributed lease.
  - The drift gate checks a compilation's own tables and the tables named in `reads` when the workflow was generated. Naming them is explicit until the UW-8 batch preview fills them from the list a person picks; a workflow generated without `reads` is not checked against other tables.
  - Format checks need a dominant value shape (80% of at least three cells); amounts of varying width are type-checked only. Shapes describe how values are written.
  - Reuse is within one compilation (definitions are bound to it); the key also includes bindings, which is stricter than goal + schema + catalogue.
  - Exception item rates count distinct steps named by approval and escalation events; no Studio screen for the exceptions queue.
- [G4] **Batch preview and approval (UW-8, ADR 0046):**
  - In production (`XO_RUN_APPROVAL=required`) a generated workflow that can send or change things starts only with a batch approval from someone other than whoever prepared it. Studio prepares the preview, and the approval and start are in its Inbox (UW-12b, ADR 0047).
  - A workflow whose sends depend on a model, an outside event or another call's result cannot be previewed exactly, so it cannot be batch-approved; in production it needs its own approval steps.
  - One approver; no delegation or quorum. A preview is held whole (bounded by the `forEach` limit) and kept 24 hours. Housekeeping (RT7, daily) removes a preview never approved a week after it expired and an approval never used 30 days after; a used approval and its preview are kept as evidence.
  - The sending account is bound by the connection's `accountRef` (or user@host); a reconnected account with the same id is caught, an account change the provider does not report is not.
  - A workflow XO built from a goal has a dry run before approval (`POST …/workflow-designs/{id}/dry-run`, G4): every row, every email as drafted, every change and call, nothing made. It runs reads and the model's judgments for real (they cost a model call); rows are capped at 5,000 in the answer. A design that is not a plan (an approval flow, a ledger) is not dry-run: its first run shows its requests.
- [RT7] **Control surface, minimal (UW-12b, ADR 0047):**
  - The control inbox reads only open runs (RT7: an index each run store keeps, `.open/`; a finished run leaves it, an escalated one once nothing is left to reconcile); each list is capped at 200 entries. Not yet measured at a million runs on the reference host (a test lists 2 open runs among 20,000 finished in under 100 ms). A 25-second inbox request in the browser's network panel is the long-poll below waiting for a change, not a slow read; while it waits, the server recomputes the inbox about once a second.
  - The Inbox is live: it long-polls `GET …/control/inbox/changes` (at most 25 seconds a wait) and reloads when the tag differs. The loop ends when the Inbox closes, but a request already in flight is not aborted (its late answer is ignored), and a failed wait backs off for 5 seconds. The change feed of Workflow entities is not used for runtime items.
  - Studio shows evidence, outputs and observations for runs on the workflow runtime that the Pre-start check lists (the generated-workflow routes). It does not yet start a catalog workflow through its Workflow entity: that swap is made with the composed runner's removal (PR 8, ADR 0052). Practice mode is still offered beside "Preview what it would do" until then.
  - Studio's What XO knows lists at most 50 records (search finds the rest) and proposes going back to an earlier state but cannot compare two states. The mobile experience is the responsive Inbox, not a separate app.
- [RT8] **Runtime operations (RX-1, ADR 0048):**
  - Emergency stops are in Studio under Settings → Operations (workflow, connector, operation; the instance stop is shown read-only) and over the API; the instance stop is set with `xo instance emergency-stop`. A held run still ages toward its run timeout.
  - The instance stop does not hold the older composed-workflow runner (development-only starts with no external calls).
  - Runs admitted before RX-1b have no manifest. The audit bundle holds full journals, so it needs the audit role.
  - Connector rate limits are per process and per workspace (`XO_CONNECTOR_RATE_LIMITS`); several processes each keep their own pace. A provider's requested pause is honoured by the process that received it.
  - (RT9) A pack is revoked without uninstalling it: an emergency stop of scope `pack` refuses every start whose certificate pins it, with the reason, and holds a run already going before its next step (a certificate issued before RX-1d answers for every installed pack). The hold is per run, not per step that reads the pack. Constructed workflows (cwf_) do not pin packs.
  - Replay rebuilds a run from its journal; it does not re-execute decisions against new inputs.
  - The runbooks describe today's tools. (S9 closed: a workspace is erased through the API and an organization after its grace period, files and knowledge rows in SQLite and PostgreSQL included, with a signed certificate of deletion; `apps/api/test/erasure.test.ts`, `docs/runbooks/deletion.md`.)
- [G12] **Steps by binding, and items from confirmed sources (V1-1, ADR 0049):**
  - Which steps XO carries out is stated by the operator, with a binding with `arguments`. Arguments are an item or input field, or a constant; message templates with fields and conditions (G7) are in plans XO builds from a goal, not yet in bindings.
  - Other steps of a batched procedure that stay a person's task wait for a person in each item unless the batch approver names them (ADR 0051).
  - Items come from a confirmed list or pairing of a source connection, not from a table uploaded directly as a source. A schedule names one through the API (ADR 0051); Studio's schedule editor does not offer the picker yet.
  - When several item sources fit, Studio asks which one (its item-source picker); the schedule editor does not offer it yet.
  - A table is read in full at each preview and start. Batches are capped at 10,000 items.
- [D1] **`cht_` chat routes are deprecated** (ADR 0013); workflows link to `cnv_` conversations (UW-2).
- [RT17] **Runtime roadmap R1 to R3.** Proved through the API (docs/WORKFLOW_RUNTIME.md). A run journaled before RT17 shows no
  `model` on its model steps and no `batch` on its items; a capability execution recorded before it has no `strategy`. The step view
  is an API (`…/runs/{runId}/steps`); Studio does not show it yet. A model step's `model` is what the provider reported answering,
  which for some providers is an alias.
- [RT17] **One execution engine (ADR 0052).** The composed-workflow runner is removed; its routes answer 410. Historic composed executions stay readable but cannot be resumed, and `xo instance upgrade` refuses while some are unfinished unless `--accept-unfinished-composed` is given. Daily-cap counting still reads historic composed executions, and a stored practice mode reads as draft. Webhooks run on the API route, not the automation engine (ADR 0044).
- [V8] **Knowledge rollback and branches (ADR 0050).** Rollback restores record content and lifecycle; conflicts are recomputed, not restored. A branch is the preview of a proposed change set; there is no three-way merge. A change set that resolves a conflict previews with a different digest than the state it creates.
- [K12] Conversations and the Ask box answer from one knowledge port; where XO Connect runs it includes connected systems through `@xo/intelligence-c6`, authorized per principal. That part is not scoped to the workspace: a person sees in every workspace's chat what Connect lets them see. C6 search is lexical (keywords), and the answer says so.
- [X17] **Capability contracts have no typed outputs or effect class**: extractors emit `outputs: []`. UW-7.

- [G12] **Standing approvals (UW-16b, ADR 0051).**
  - A policy pins at most 10,000 values per argument. An inline-input policy covers exactly that input; varying lists need a confirmed item source.
  - Period counts are kept per data directory (not shared between regions or copies) and in UTC.
  - The sample must be approved within 24 hours; a regenerated definition or a new certificate needs a new approval.
  - The `workflow` (entity) option is not exposed over HTTP. Standing approvals cover generated workflows.
  - The refusal of an approval by a stale sign-in is covered by the step-up tests, not by a standing-approval HTTP test (the test server issues only keys).
  - `xo instance standing-approvals` reads the default workspace data folder (`workspace-data` under the data directory).
  - Studio's form proposes from a confirmed item source only (no fixed input), and does not offer `presignSteps`: a step a person does still
    waits for a person in every item. The schedule screen does not yet offer a standing approval (UW-12b, PR 7).
  - The tests use a workflow with no approval step; the `presignSteps` path is covered by the UW-16a batch tests.

## Control surface (UW-12b, API)

- [RT7] The inbox cache is per definition (batch listing) and per run, not per preview file: a change to any preview of a definition re-reads that definition's previews. It never disagrees with a full walk (tested).
- [RT7] Outputs of a batch list deliveries and documents per item; a batch's `result` bindings are not listed (the batch run's result is the list of item outcomes). Output types are inferred from the value or the operation name.
- [V2] Delegation stores one record per step (latest wins; a stale `revision` is refused). (V12) The person it is handed to sees it in their notifications (`assigned_to_you`, shown to them only) and gets a mail where the instance sends system mail and they have a verified address; the mail never carries the reason. (V2) Workflows built from goals have an approval policy: a quorum of up to five on what each person was shown, named approvers, not the starter, reassignment, and escalation after a due time. The quorum and due times are not yet on generated workflows or Workflow entities, and escalation happens once (no second level).
- [V12] A request for changes (to a batch preview or a standing approval) is withdrawn by the person who asked or an admin (`withdraw-changes`); the withdrawn request is kept.
- [D7] A sandbox (`POST /organizations/{orgId}/sandboxes`) captures mail sent by workflows built from goals and calls to declared integrations; the mail connectors of hand-written workflows (UW-10) and MCP servers are not faked there yet. The sandbox's documents count against the organization's storage like any sample.
- [RT11] A plan waits for replies to the emails it sent ("if they have not replied in 3 working days, remind them") up to 14 days or 10 working days, skipping weekends and the workspace's `holidays`; a reply is a message in a connected mailbox whose In-Reply-To or References names the email, so replies that arrive after the mailbox's last sync are not seen until the next. It does not wait for a document or another event yet, and it does not end the wait early when everyone has replied. A step may now wait up to 31 days (was 7).
- [V5] The auditor's bundle (`GET /workspaces/{id}/audit/auditor-bundle`, `scripts/verify-auditor-bundle.mjs`) is signed with the instance's approval key: an auditor trusts it as far as they trust the key id the operator gives them separately. It covers one workspace; an organisation's bundle is one per workspace. Run journals are in the per-run audit bundles, not in this one.
- [D10] `graph-ui` has no dependent yet and the API keeps a second `.docx` reader (ADR 0098); `atlas` and `marketplace-world` are prototypes without tests that nothing may depend on. XO-hosted databases (database-creator) are built from the workspace's lists only (spreadsheets and CSV), up to 50 tables and 200,000 rows each; a database is not updated when the lists change (make a new one).
- [V3] The evidence view of a preview prepared before this change has no row or match (rows are recorded from now on).

## Learning from runs (UW-11b)

- [L8] Observations are listed for a person to choose from; none is proposed automatically.
- [L8] A correction changes the next run only after an owner installs XO's `xo.run-learning` pack, and only on the exact record it was made on (G-4). A correction approved before the pack was installed must be reviewed again. Other observations (rejections, escalations, loose matches) do not change runs.
- [L8] A correction does not change the source file, the run or its output. It is stored in the run folder with the customer's value, never in an audit event.
- [L8] The observations of a run are read from the run folder on each request; the evidence view of a run claim scans the workspace's definitions to find the run.

## Known test failures

- [U3] None on `26f0052` locally (7,145 tests, 0 failures, 4 opt-in skips; by-name list in `docs/baseline/tests-26f0052.tsv`). The earlier `packages/benchmark` `p09c-closure` (#147) and `baseline.test` (#35) failures and the `apps/api` 40 s cap no longer reproduce.
- [U3] GitHub CI on `26f0052` failed on formatting, one flaky `@xo/xoir` test and the Studio visual path filters; all three are fixed on the UW-0 branch.

## Understanding the business (G-5)

- [K16] The business map reads compiled procedures and connected folders only; it reads no mailbox, calendar or chat.
- [K16] Who does a step is only what the document states; nobody is inferred. A stated role is placed among the organisation's own
  people only when one of their lists holds it as a team or title value, or is named by it.
- [U15] A rule manual yields no understood steps, so its workflow candidate is not composable. Once its rules are read and reviewed, it is a decision candidate: a shadow decision run over one table, or, when its facts come from comparing two tables, a matching run (G-8) started by a person with the column roles. Column suggestions are only by shared words; a person can name others.
- [G5] Person actions are a count, not time: XO does not know how long a step takes.
- [K16] Matching a process to data is by shared words; a source can be placed on two processes that share as many words with it. A
  process is also linked to the organisation model's lists and kinds of documents by the words that name them; a word two lists are
  equally known by links neither, and a list named only by its file name is linked by that name (shown as such, to confirm).

## Learning loop (G-7)

- [K8] An insight is an exact-value rewrite of one field in one workflow: no patterns, no normalisation, nothing shared across workflows.
- [L8] Two runs can agree by chance on one meaning of an ambiguous value. Such an insight can be wrong until a person corrects what it rewrote; then it stops at once (in the benchmark: once, in one batch). The reviewer is the first defence.
- [L8] A contradicted insight stops applying, but its claim stays approved until a reviewer retires it.
- [E4] The improvement is measured on synthetic batches; real batches are a wave T measurement.

## Organizations (P-1)

- [O13] Workspaces created before P-1 have no organization until the operator moves them (`npm run workspaces:adopt -w @xo/api`, `docs/INSTANCE.md`); until then they are checked by workspace roles only and not metered. Usage before the move is not counted against the organization.
- [S8] Company domains (ADR 0077) join people as members, within the plan's member limit (V11). Single sign-on connections are OpenID Connect or SAML 2.0 (`docs/studio/SIGN_IN_API_CONTRACT.md`).
- [S8] SAML sign-in is started from XO only (IdP-initiated sign-in is refused), with unsigned requests, and does not accept encrypted assertions or single logout. It is tested against signed responses shaped like Okta's and Entra ID's (`apps/api/test/signin-saml.test.ts`), not yet against a customer's own identity provider (S20).
- [S8] SCIM 2.0 provisioning (`docs/CORPORATE_SIGN_IN.md`) offers the Users resource only (no group push, bulk, sort or ETags), filters of the form `attribute eq "value"`, and keeps userName, externalId, names, display name, emails and the active flag (other attributes are accepted and dropped). A provisioned user joins through a domain the organization verified; one at another domain is invited as before. Up to 50,000 provisioned users per organization, kept in one file per organization. Tokens are managed through the API; Studio has no screen for them yet. Tested with requests shaped like Okta's and Entra ID's, not yet against a live directory (S20).
- [O3] One database per organization holds for the SQLite knowledge store; with `XO_KNOWLEDGE_STORE=postgres` the instance has one database, separated by tenant id.
- [O3] The PostgreSQL knowledge store is tested in the production path: the BKB conformance suite, the instance start-up, readiness and
  shutdown (`apps/api/test/knowledge-postgres-instance.test.ts`), and the whole API suite with `XO_KNOWLEDGE_STORE=postgres` (CI job
  `postgres-path`). It is not yet run against a managed service (RDS, Cloud SQL) or through a connection pooler such as PgBouncer in
  transaction mode, which the advisory locks would need checked.
- [O3] `xo instance backup`, the off-site schedule and the restore drill do not include a PostgreSQL knowledge base: it is backed up with
  the database's own tools (`docs/INSTANCE.md`).
- [V1] Adding a person to a workspace makes them a member of its organization (role member); a workspace admin can therefore add people to the organization. Only its owners and admins change or remove organization roles.
- [S8] Instance operators are named in `XO_INSTANCE_OPERATORS` and added or removed by an operator through `/instance/operators` (step-up, in the instance audit). Those named in the setting change only with the setting. An added identity id is checked for its shape, not for whether anyone holds it yet.
- [O10] Workspace listings (a person's, an organisation's) read an index (`workspaces/index/`), 10,000 workspaces under 300 ms at the 95th percentile in a test; the organisations list and the API key store still scan their files.

## Sign-up and an organization's lifecycle (P-2)

- [S15] `POST /organizations/:orgId/export?format=archive` streams a tar archive of any size while it downloads, and `POST /organizations/import` restores one as it uploads (an owner of the exported organisation, or the instance operator). A 2 GB organisation round-trips in about a minute on two cores (`XO_TEST_ORG_ARCHIVE_GB=2`, `apps/api/test/organization-archive.test.ts`). The archive is not encrypted: it is the customer's data, handed to them; the JSON form remains for small organisations. One file in an archive is at most 8 GiB.
- [U1] The sign-up journey (J10) in Studio's visual suite is not built (Studio, S1).

## Plans, quotas and metering (P-3)

- [O5] Billing is Razorpay (`XO_BILLING_PROVIDER=razorpay`, `docs/operations/BILLING.md`): a payment link per month bought, its signed webhook changes the plan, and each payment gets one GST tax invoice. Tested against a fake Razorpay only: a real test-mode account (keys and webhook secret) is the operator's to connect, and the invoice's SAC and the supplier's details are the operator's accountant's to set. A plan is bought one month at a time (no automatic renewal or subscription yet); Stripe is not offered.
- [O6] Model use is metered in calls against the plan, and in tokens and money per workspace, purpose and run (`GET /workspaces/:id/model-usage`, and the organisation's total in its usage). Money needs the operator's price table: none is shipped but a local model's (prices change; the operator sets them from the provider's list). The token counts are the provider's own report.
- [O10] Storage is measured by walking the organization's directories at most every 30 seconds per folder, kept current in between by what the process stores; another process's uploads count at the next walk.

## From understanding to workflow (understanding workstream; ADR 0079)

- [G10] **Composition, at three levels** (ADR 0079, ADR 0080).
  1. _Selecting an existing workflow from a goal_: goal words select pack patterns and the workspace's own approved designs (at
     least half a pattern's words). A goal that shares a word with another domain's pack offers both, the better fit first; the
     person picks. Without a model the Ask box recognises "create … workflow", "I want to automate …" and "Reconcile …", with
     or without "I'm a … and" before it.
  2. _Adapting a workflow to new data_: delivered. A new layout becomes a confirmed mapping (remembered as knowledge), not a pack
     edit.
  3. _Constructing a workflow from discovered knowledge and capabilities_: delivered for one kind of work, comparing records
     between datasets (reconcile, match, compare, check … against …). XO builds the design from the workspace's documents,
     approved knowledge, the goal and, if allowed, a model, all checked against the data (ADR 0080).
     - Other kinds of work are composed only from compiled procedure documents and the capability catalogue (ADR 0043), which
       does not invent steps no document describes.
     - A ledger of what is owed and what came in, with due dates and chasers, is also constructed (ADR 0081). Its due dates come
       only from a due-date column, the later of two dates (a warning), or a payment term stated in the goal or approved knowledge;
       its addresses only from the documents, shown party by party; chasers are drafted for a person to send. Contacts are read at
       build time; receipts with lines, deductions and rate differences are not constructed.
     - Approval workflows and multi-step procedures are constructed on the canonical engine (ADR 0082). Who approves what comes
       only from sentences in the goal or approved knowledge; a procedure uses only XO's own operations (update, draft, approve,
       send chasers, escalate), and a send always follows an approval a person decides.
- [K9] **Who a rule means.** A workspace's people directory (Google Workspace or Microsoft Entra ID through a connected account,
  else its organization's SCIM provisioning) turns a rule's words into a person: "the team lead" (the person most of a team
  reports to: the request's team column, or the requester's team), "their manager" (the requester's), "the head of Finance", or a
  title held by exactly one person. The approval is assigned to them (`approval.delegated`, by directory); someone away is passed
  over to whom they report to. When no one can be named (two candidates, no such team, not a member who may approve), the
  approval waits for any reviewer, as before, and the task says why. Out of office comes only from Microsoft's free/busy (Google
  offers none to a directory reader), for the people others report to, over 14 days, refreshed every six hours. Constructed
  approval workflows built before K9 carry no team or requester to their approvals: build them again to route by team. Tested
  against a fake Graph with three teams (`apps/api/test/directory-approvals.test.ts`), not yet a live tenant.
  - One engine: blueprint extensions run as Workflow IR on `@xo/workflow-runtime` (journaled, held by emergency stops).
    Constructed definitions are serialised in one process (no cross-process leases yet); compiled and constructed definitions
    keep separate records and routes; Studio does not yet show constructed approvals and procedures.
- [K17] **Construction** reads every distinct table of each document (up to 20 per document, 400 in all), from up to the last 200 sources.
  The organisation model reads more: every spreadsheet up to 500, and up to 1,000 tables.
  - Datasets are layouts at least 80% alike. A header variant that adds a few columns stays in its dataset; one that renames the
    key or amount columns becomes a separate dataset (checked on synthetic layouts only; real header variation is the blind test).
  - Points the data cannot settle are warnings that must be acknowledged before approval: amounts chosen by name only (columns
    agreeing on fewer than half the shared records), a direction the data does not decide (both readings are offered), and a
    reference with no column saying whose each record is (every run's coverage then says unmatched reference records may belong to
    parties that sent nothing).
  - It needs two datasets that share at least one identifier (exact, normalised) and a pair of amount columns.
  - A party column is used only when it holds one value for every reference row each reported document matches.
  - A constructed design's currency is read from symbols in the documents (₹/Rs, $, €, £), else `XXX` (no currency).
  - It is offered beside pack designs, never in place of them; a person approves one.
- [E4] **Measured on synthetic data only.** Every test fixture is anonymized and synthetic, written without looking at the packs'
  names. The real pilot files are held back as a blind test, not yet run. Nothing here is production-validated.
- [K1] **Role proposals** come from the schemas a pack declares and its vocabulary. A role whose required columns cannot be found by
  any tier is not proposed (below a score of 0.3), and the question says nothing fits. File names, subjects and kind cues are
  weak hints only (15% of a score).
- [G2a] **Layouts** are scoped to the workspace. The `scope` field can narrow a layout to a source, but nothing sets it yet.
  - The fingerprint compares header sets (Jaccard ≥ 0.8). Two different layouts with the same headers in a different meaning
    would match; the mapping is then the confirmed one.
  - A layout is applied only if every header its mapping reads is present.
- [G16] **Relationship and reconciliation.**
  - Up to five relationships per workflow (`reconcile` and up to four `alsoReconcile`), each confirmed by a person on its own.
  - Exact normalised keys only (upper case, letters and digits). A key repeated on either side is ambiguous and held for a
    person.
  - A reported document is "awaiting reference" only when none of its keys is in the reference. A document with some keys
    found is reconciled, and its other keys are "not in the reference".
  - A re-run reads and summarises only documents whose reading or use changed; the others' summaries are reused unread. Deciding whether a document changed reads one small stamp per placed document, and every record is classified again (cheap: no document is read for it).
- [E12] **Mapping model tier**: off unless `XO_MAPPING_MODEL_CALLS_PER_RUN` is set (at most 50).
  - It runs through the governed blueprint model (plan meter, daily cap, tokenisation) and sees headers and value shapes,
    never a value.
  - It is tested with a scripted provider only.
- [K14] **`.xlsb`** is read from its BIFF12 records: typed cells, number formats for dates, hidden sheets, merges. Rich-text runs,
  phonetic strings and formula text are not read (formula results are). A workbook Excel encrypted, or an Excel 97–2003 `.xls`,
  is refused with what to do.
- [K13] **Domain words** are kept out of every package's generic code, the API and the CLI: the guard (`apps/api/test/domain-terms.test.ts`) reads every source file and finds none. They live only in packs, scenarios, evaluation sets and folders named `lexicon/` (the words an engine reads by, kept as data) or `domain/` (a pilot's or a demo's own content). Studio is guarded for the files listed in the test.

## The organisation model (ADR 0091)

- [K16] **What it reads.** It reads the workspace's lists and files only: no mailbox, calendar, chat or other system. Processes come
  from the business map (G-5), which reads the model; the organisation's read shows them, but approving a process does not yet teach
  the model a word the way approving a workflow does.
- [K1] **Reading meaning.**
  - A column's role comes from its values and its header together: the header's words are generic business English ("ID", "Qty",
    "Notes", "Due date", "Paid?"); a header in another language, or a trade's own word for a column, counts only through its values.
  - A kind of document is told by what its files say only where their names and folders say nothing, only from text had without
    recognising an image (a text layer, or a scan OCR already read for a plan or a compilation), and only for documents written on a
    form (labels and headings): letters and other prose stay where their names put them. Up to the latest 1,000 such files are read.
  - A folder is a kind only when it holds at least three files and there are fewer folders than a third of the files.
  - Measured on a synthetic set written with K1 (`organisation-reading`: 46 of 46 columns and 4 of 4 kinds right, against 35 and 1
    before K1, with no more questions). The acceptance, a blind set of 30 real workbooks, is not yet run.
- [K18] Inside and outside parties are told by email domain against the members' own; with no member address, the organisation's own domain is inferred from where it lists its own people (staff lists, "assigned to", "owner" columns, a domain spread across lists), public mail services mark private individuals, and a list without addresses is told by its name (27 of 28 on the labelled set in `packages/understanding/test/parties.test.ts`). A list named for nobody in particular, with no addresses, stays unknown.
- [K8] **Learning words.**
  - Approving a workflow teaches one word for the list it reads ("each …") and one phrase for the files it attaches
    ("their …"), and only when XO did not already know them from a person or an earlier workflow.
  - A word taught wrongly is forgotten in _What XO knows_. It is never corrected on its own.
- [E12] **The model's guesses** are asked once per layout, at most eight lists per call. They are tested with a scripted provider only.
  A guess is never knowledge: it stays a question until a person confirms it.
- [K17] **Size.** Up to 500 lists are modelled; owners are measured on every record (up to 200,000) and for kinds of any size (up to
  200,000 files). 100 lists and 50,000 files are modelled in about 15 s (`packages/understanding/test/organisation-scale.test.ts`,
  every test run) and in about 40 s through the API (`apps/api/test/organisation-scale.test.ts`, run with `XO_SCALE_TESTS=1`), most
  of it listing the workspace's sources, which the file store reads one record file each.
- [K17] **The cache.** The model is kept with the workspace's state under the digest of what it was derived from (sealed when
  encryption at rest is on), and in memory per process: one process derives it and every other reads it. Two processes needing a
  new model at the same moment both derive it (the same model; the last write stands). Reading it still lists the workspace's
  sources to check the digest (about 25 s for 50,000 files).
- [E4] **Validation.** Data is synthetic only. Nothing here is production-validated.

## The capability registry and declared integrations (ADR 0092)

- [C4] **Real systems.** No named-vendor adapter is built: Salesforce, HubSpot, Zoho, QuickBooks, Xero, Tally, Stripe, Razorpay,
  DocuSign and Twilio are listed as planned. A system with an HTTPS JSON API can be declared as an integration. Declared
  integrations are tested against a fake server on this machine, not against any vendor's sandbox.
- [C13] **What a declared integration can speak.** JSON, form or multipart bodies over HTTPS; a key in `Authorization: Bearer` or a
  named header, or OAuth 2 with a refresh token (refreshed before expiry and once on a 401, rotated tokens kept); cursor pagination
  for reads (up to 50 pages); answers in JSON, XML (read as JSON, no document type declarations) or text. Not yet: page-number or
  link-header pagination, the OAuth authorization-code step itself (the refresh token is pasted in once), XML request bodies,
  and an upload over 10 MB.
- [C10] **Checking an operation.** A read is checked by one live call. A change is checked only by a manager confirming the exact
  request XO would send; XO cannot know the system accepts it until the first approved run.
- [E12] **Reading needs.** Needs are read deterministically from the goal's clauses, with the catalogue's verbs and generic objects plus
  the business's own operation names. Since ADR 0093, a model proposes contracts for clauses the rules cannot read, checked
  against the goal's words and the catalogue. The model's proposals are tested with a scripted model, not measured on real
  models, and a model picking the wrong (but grounded) contract is caught only by the person reviewing the design.
- [G2c] **Conditions and branches.** A condition on rows is yes or no on a flag a read added ("those who have paid", "the rest"). Other
  conditions stay with the plan's own filters. Independent changes run one after another (no concurrency across branches).
- [RT12] **Verification.**
  - A change is read back only when the same integration has a checked read operation for its contract's read-back. Otherwise it
    is checked by its receipt or status, and the run says so.
  - A read-back compares values by role (an amount with an amount, a status with a status).
- [RT12] **Undo.** It runs only when a person cancels a run, and only for changes whose undo the same integration declared and a manager
  checked. A cancel stops the changes not yet started; one already sent finishes or fails as the other system answers. Each undo names
  the record by the identifier the system returned for it, and is read back afterwards when the integration has a checked read: one
  the system accepts but still shows is handed to a person. Tested end to end through the API against a records system on this
  machine (`apps/api/test/undo-end-to-end.test.ts`); not yet against a vendor's test mode, whose search-by-reference may lag a
  read-back (Stripe's search is eventually consistent), so a vendor whose records are found only that way may need a person to
  confirm.
- [G2f] **Limits per run.** A run works on at most `XO_RUN_MAX_ROWS` rows (default 20,000; a 20,000-row run reads, decides and changes in about a minute on the test host). Reads go in batches of 500 and decisions in batches of 5,000, each kept before the next, so a restart goes on from the last batch; rows past the limit are left out with the reason and counted for the person who approves. Judgments by a model stay at 200 rows a run. One process runs a run's batches in turn; spreading one run over several workers waits for RT6.
- [G14] **Admission.** An emergency stop on an integration, or on anything a constructed workflow calls, refuses the run when it
  starts (G14), with the reason, and holds a run already going before its next call there.
- [G2e] **Waiting.** A plan cannot wait a set time between steps yet (`orchestration.wait.timer` is planned).

## Installed XOs, Application XOs and organisation snapshots (ADR 0093)

- [C3] **Real systems.** Stripe's wire format is tested against a fake that speaks it. The opt-in Stripe test-mode test
  (`apps/api/test/stripe-sandbox.test.ts`, `XO_SANDBOX_STRIPE_KEY=sk_test_…`) has not been run against Stripe: the workspace it
  was written in cannot reach `api.stripe.com`. No benchmark yet compares XO with a general-purpose model on goals like these.
- [X16] **Package capabilities.** Decision trees and (ADR 0094) `model` capabilities with an input schema become capabilities. A judgment
  uses the knowledge, worked examples and guidance the package declares for the workspace model's family, and judges at most 200
  rows a run. Hybrid and human-in-the-loop declarations do not feed goals yet. A decision's facts come from columns whose headers name them, or (X16) are computed
  from them: days until or since a date, whole years since a date (an age), and one amount minus another, against the run's date
  and shown in the design. Other derived facts (a ratio, a count of related rows) still need their own column. When a package is upgraded, workflows approved with the old version stop at that
  step and must be designed again.
- [V10] **Several XOs.** ADR 0094 adds an order of authority (the organisation's rules, then each XO's safety rules, then its decision)
  and asks every installed XO that answers the same question, acting only where their yes/no answers agree. Conflicts between
  numeric or text answers are not detected; any applicable prohibition stops the row. Rules that overlap (same days, same work,
  conditions one row can meet) are shown with the rule that decides there (V10, below).
- [C9] **Applications.** An application's operations must map to XO's catalogue contracts; it cannot add contracts of its own (on
  purpose: one authority). Its entities map onto the organisation's lists by column names (at least half of the fields); a
  mapping is not confirmed by a person. An event's key focuses its run on that record; other event fields are not passed into
  the run. Manifests are checked daily by the scheduler. The per-application limit (600 requests a minute) is kept in memory
  on one instance.
- [X4] **Snapshots.** Snapshots are private to the workspace and are moved by hand (download, then import). There is no registry
  publication, marketplace or ecosystem distribution, and learning does not produce new XO versions. Importing proposes only
  the organisation's statements; integrations, applications and packages are listed for a manager to set up again. A signature
  is checked only when the exporter's public key is given (or it is the workspace's own).

## Organisation rules and judgments (ADR 0094)

- [V10] **Rules.** A rule prohibits, or asks for a person to check first (the row is named for a person and XO does not act on it;
  a person then does it by hand, as for any row an XO names for a person). It cannot rewrite a value or allow what an XO forbids.
  Rules apply in their stated order, and a prohibition is final over any check. Overlaps are found exactly only for conditions
  made of comparisons joined by `&&` (a fact against a number, a text or yes/no); a condition with `||`, a calculation or a
  function is said to "maybe" overlap. Its condition names columns by their words joined with underscores; a misspelt column
  makes the rule fail closed (the row is left out, or sent to a person for a check rule, and said), not silently pass.
- [X9] **Judgments.** A model's verdict is only as good as the model and the package. "Not sure" is never acted on, and every verdict
  keeps its basis. A package's accuracy is measured only by its own test suite (X3, below), on tasks its publisher chose.
- [X3] **An XO's tests on your model.** Before install, the Library runs the XO's own test suite on the workspace's model, with the XO
  and without it (`…/library/packages/{id}/suite-runs`), and shows both scores. The XO is given to the model the way an installed
  XO's judgments get it (guidance, knowledge and worked examples as context, its safety rules before and after); its decision trees
  are not run as tools here, so an XO whose strength is a decision tree its model would call scores lower here than in the
  offline evaluation (`packages/ab-eval`). The tasks and their expected answers are the publisher's: a suite can be easy, narrow or
  written to flatter the XO, and XO cannot tell; a task whose own words are in what the XO gives the model is left out of both
  scores. Scoring compares values (text evened out, numbers by value, objects field by field); an answer that is right in other
  words is counted wrong. A rerun at temperature 0 reproduced every answer with the scripted models in the tests; hosted models do
  not promise the same answer twice, and a rerun says which answers differed. Runs go on in the server process: a restart stops one
  (it is shown as stopped). Not yet run against a live provider (E1).
- [S1] **Audit.** The audit in ADR 0094 is by the author of the code, with tests as evidence; it is not an independent security review.

## Writing an XO in Studio (X1)

- [X1] **Not yet tried by an expert.** The done-when is a usability session: an expert with no command line creates, previews, signs and publishes an XO with one tree, two safety rules and five examples. The same path runs as a test against the real API (`apps/studio/test/ui/xo-editor.real-api.test.tsx`); a session with a real expert has not been held.
- [X1] **One decision per XO.** A draft holds one tree; an XO with several decisions, or a judgment capability that a model answers, is still made with `xo create` or as a starter's folder.
- [X1] **A key lives in one browser.** A signer's key is made and kept by their browser and cannot be exported; signing from a second device registers a second key, in force only after the rotation delay. A browser that keeps nothing (a private window) makes a key for that visit only.
- [X1] **Conditions beyond "and" are text.** The builder makes comparisons joined by "and"; an "or", a calculation or a check on two facts at once is written in the expression language.

## The expert interview (K11)

- [K11] **Measured on simulated experts.** About 30 minutes of answers (45 cases) gives a decision matching five simulated experts on 50 of 50 fresh cases, and at least 45 of 50 when they slip on one answer in twenty. The register's gate is an interview with a real expert, checked on 50 fresh cases they answer blind (the interview's own check step).
- [K11] **It learns only the values the expert names.** For an amount or a count the decision can turn only at the values the expert said make a difference; a boundary between them is not found. A fact the expert did not list cannot be learnt: their answers then look inconsistent, and the decision follows the most common answer.
- [K11] **Every combination grows fast.** With many facts or values, XO asks about a fixed sample of the combinations (4,000 at most); 30 minutes covers fewer of them.

## Next versions from corrections (X8)

- [X8] **A change is proposed only where two corrections agree.** XO groups corrections by the end of the decision they went against and proposes a check there only when at least two agree and none of the XO's own tests says otherwise; a single correction, or corrections that contradict a test with the same facts, are shown with why a person must decide. The register's gate is a month of real corrections producing a version a reviewer accepts.
- [X8] **It learns only at the values it has seen.** A proposed check on an amount or a count turns at a value between ones the corrections and tests gave; with few corrections the boundary is between those values, not where an expert would put it. The proposal shows the check in words for the reviewer to change in the draft.
- [X8] **Its safety rules and the organisation's rules are never corrected.** A row a safety rule or an organisation rule withheld cannot be corrected (412): those rules are changed where they are written.
- [X8] **Drafts need an "outcome".** A proposal works for any decision, but it opens as a draft only for a decision that answers in an `outcome` field and has one decision (as XOs written in Studio and the starters do); other XOs' next versions are written from their files.
- [X8] **The proposal reads the newest installed version.** Corrections made to earlier versions still count, scored against the newest decision.

## Is it a job for an XO, and XO proposals (ADR 0095)

- [G1] **Classification reads the design.** A goal whose judgment the deterministic planner treats as a plain filter is called a
  workflow; prose is detected only for long, mostly distinct sentences. With a model, the planner's own reading steps make judgment
  visible.
- [X1] **Drafted XOs.** A drafted XO rests only on the approved claims and examples a person chose. It judges with the workspace's model:
  without one its benchmark is not run (this is said) and it cannot answer once installed. Its benchmark score is recorded, not a
  pass mark.
- [A10] **Background model work.** A run driven by no request (the scheduler, a webhook, an application's event, recovery after a restart) runs in its workspace's protection context, so in `masked_hosted` its model calls are checked against the workspace's own values and may reach a contracted hosted model; a call made outside any workspace is still refused there (`apps/api/test/background-protection.test.ts`).
- [A10] **Open residency.** `open` (development only) now sends requests as written; what the leak guard finds is recorded, not refused.
  Use `masked_hosted` wherever data must not leave as itself.
- [A4] **Chat.** A conversation is reopened from the address, and Back and Forward move between conversations; a conversation deleted
  since is not reopened by Back.
- [A6] **Voice.** Speaking and hearing use the browser's own speech services: where a browser has none, voice is not offered; Chrome
  and Edge send the sound to their maker's speech service (the setting says so). What is heard is written into the Ask box to be
  checked before sending. English (India) hears Hinglish in English letters; Hindi is written in Devanagari. Requests in Hindi or
  Hinglish are routed by words for places, the latest or failed run and new work (a synthetic set of 50, all exact,
  `apps/api/test/hinglish-routing.test.ts`), the rest by the model; accuracy on real recordings is not yet measured. There is no
  voice in the phone app beyond the browser, and no other Indian language yet.

## Indian languages (K5)

- [K5] **Measured on sets written with the reader in view.** Field accuracy in Hindi and mixed documents, and Hinglish chat routing, are measured on synthetic sets; the register's gate needs a blind set of 20 Hindi and 20 mixed documents and a labelled chat log (`--set multilingual-reading=<dir>`, `npm run chat-routing -w apps/api -- --set <file>`).
- [K5] **Labels outside Devanagari need a pack's aliases.** Labels in Hindi and Marathi are compared word by word; labels in Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada and Malayalam are matched only by the aliases a pack gives (their digits, months and the rupee are read).
- [K5] **Loanwords are compared by their consonants.** "पॉलिसी" and "policy" share "PLS"; two English names with the same consonants in one schema cancel each other out, so neither is read from that label.
- [K5] **Amounts in words are not read** ("पच्चीस हज़ार रुपये", "Rupees twenty five thousand"), in any language; only the figures are.
- [K5] **Scanned Hindi documents need OCR with Hindi language data**; without it, a scan stays unread as it does today.
- [K5] **Chat words are a first layer.** Hinglish and Hindi requests the word rules do not recognise go to the model, which reads them as it reads English; how well the model chooses among answer, start and clarify is a live measure that needs a model key.

## Mail and calendars as sources (K2)

- [K2] **The cues are English.** Deadlines, promises, quoted replies and signatures are found by English phrasings and the date
  forms common in Indian business mail; a message in Hindi or another language yields only its parties and its cadence.
- [K2] **No chat source yet.** Mail and calendars are read; WhatsApp, Slack and Teams messages are not.
- [K2] **Not yet compared with a person's own list.** The done-when test, from one real mailbox and calendar for a month, against
  the recurring tasks, parties and deadlines a person on the team lists, has not been run; the fixtures stand in for it.
- [K2] **A confirmed proposal is recorded, not put to work.** Confirming one records the decision with its quote; turning a
  recurring task into a workflow is still done through the ordinary design and approval.

## Inbound webhooks (C5)

- [G9] `POST /hooks/:hookId` verifies Stripe, Slack, GitHub, Shopify, Razorpay, Svix and XO's own signatures over the exact bytes, refuses a delivery older than 5 minutes where the scheme carries a time, and accepts each event id once for 7 days (`apps/api/test/inbound-hooks.test.ts`). Each scheme is tested against signatures computed as the provider documents them, not against the providers themselves. A delivery starts a workflow XO built from a goal; it does not yet pass the delivery's fields into the run as inputs.

## Own judgments, both sides and kept goals (ADR 0100 to 0102)

- [accepted: measured only on made-up data until the first pilot runs on it] **None of the three has run on a customer's records or with a live model.** The tests use made-up businesses and stand-in models; how fast the share of judgments that need a model falls, how often other companies answer, and how many goals are reached are not yet known.
- [accepted: a near match would answer questions nobody approved] **An own answer covers exactly the question that was settled.** The same step and the same values (case and spacing aside) are recognised; a similar row is not, unless an approved rule covers it. Rows that carry a date or number the step does not need are new questions each time.
- [accepted: the simplest rule a person can check at a glance] **Learned rules have one condition.** What takes two columns together to decide stays with the model or with the person.
- [accepted: approving a run is how people already stand behind it] **Approving a whole run settles every answer in it**, also those nobody read one by one. A correction outranks it, and the exam puts corrected answers first; an exam made mostly of whole-run approvals favours the model that gave those answers.
- [accepted: the exam copies what a judging step asks] **An installed XO's own judgments are not covered** (ADR 0094): they are neither remembered nor on the exam, and the report on running without a model counts such a workflow by its last run only.
- [accepted: the link and its page work between any two companies] **A prepared answer and a kept connection need both companies on the same XO instance.** Between two instances the other company answers on the page. The page is in English only.
- [accepted: whoever holds the link answers, as with a paper confirmation] **The other company's name on an answer is what the person typed.** The link is the only proof of who answered; send it to the person who should.
- [accepted: only a comparison by chance can show a cause] **A reached goal shows what changed, not what caused it.** A fair test (ADR 0104) measures what one way of following up brought in on the cases in the test; that is not added up into the goal.

## Promises, fair tests and earned trust (ADR 0103 to 0105)

- [accepted: measured only on made-up data until the first pilot runs on it] **None of the three has run on a customer's records.** The arithmetic of a fair test was checked on simulated tests, not on real payments.
- [accepted: chance needs numbers, and saying so is the point] **A small business can test only big differences.** 12 cases show only an all-or-nothing difference and 50 about 50 points; with few new cases a month a test takes months to fill. The start form says this first, and a test may end with "it cannot tell".
- [accepted: the ledger is where XO both acts and sees the money] **Fair tests and earned trust cover a ledger's reminders only**, not workflows built from a goal, and only one test runs on a ledger at a time.
- [accepted: a case is what is followed up] **A company with two cases during one test can be on both sides of it.** A reminder on one may move the other, which makes a real difference look smaller.
- [accepted: the reason is shown with the result] **A person can still write to anyone outside XO.** XO cannot see that; cases followed up otherwise inside XO are counted where chance put them, and their number is shown.
- [accepted: too few to judge is said as such] **A company's word is not judged before three promises have finished**, and a promise made for one line of several is counted per company, day said and day promised.
- [accepted: the count is of what XO could see] **A mistake nobody reports is not counted.** Earned trust knows a wrong address, something already paid, and what a person reports. The one in ten a person still sees is there to find the rest.

## Proofs, looking back and leaving with everything (ADR 0106 to 0108)

- [accepted: whether a lender takes it is only learned by asking one] **No bank, auditor or lawyer has been shown a proof.** What each of them would need before relying on one is not known, and nothing here has had a legal review.
- [accepted: the seal is about change, not about truth] **A proof shows what was recorded, not that it was true.** A business that runs its own XO could record something false. The parts it cannot write are the other company's own answers, and those rest on who holds the link (ADR 0101).
- [accepted: XO knows only its own workspaces] **"Also in another file" covers proofs of the same workspace only.** The same debt offered through another system is not seen.
- [accepted: a file that has left cannot be called back] **A file already saved cannot be withdrawn.** Its link stops, and the file tells the reader to open the link.
- [accepted: the exact words of every entry are fixed when it is made] **The proof's pages are in English only.** The file needs a browser from 2023 (Safari), 2024 (Firefox) or 2025 (Chrome, Edge) or later to check its seal; an older one says it cannot.
- [accepted: only what is kept can be looked at] **Looking back reaches as far as runs are kept**, at most 400 of them, and only judgments: a changed figure in a ledger is not held against old matches. It says which answers were wrong, not what they cost.
- [accepted: running workflows needs a runtime] **The takeout decides what was settled and runs nothing.** It has no installed XO's own knowledge and none of the documents.

## What was agreed, handing over and results (ADR 0109 to 0111)

- [accepted: measured only on made-up data until the first pilot runs on it] **None of the three has run on a customer's records.** How much money real ledgers are short of agreed rates is not known.
- [accepted: what a clause means is a person's to say] **XO does not read an agreement's meaning.** It lists every per cent a document states and a person picks. Tiers, minimums, bonuses and rates that depend on something other than how a reference starts have no place yet.
- [accepted: without a base there is nothing to hold a rate against] **Only lines that say what they were worked out from can be checked.** The others are counted and named as not checked.
- [accepted: a wrong claim costs more than a missed one] **Some money short is not found on purpose**: a rate that changed close to a line's day, a small base, or a short payment that could be a part of what is owed.
- [accepted: the ledger keeps what was recorded] **Money that comes in by the agreement shows in the ledger as more than expected**, and a person matches it to its line. Until it is matched it is no result.
- [accepted: XO knows only what is settled in it] **What rests on one person is told from what is settled in XO**: payments matched, letters approved, answers checked. What people do by phone or in their heads is not seen, and shared work can still have a part only one person knows.
- [accepted: the owner decides the price] **No plan charges for results.** The share and the cap have no figures in the plans XO ships with, no payment is taken, and whether customers would accept such a plan has not been asked.
- [accepted: only what can be shown is counted] **Results leave out what cannot be shown**: time saved, mistakes avoided, and money that came after a reminder without a fair test.

## Due dates, and a firm's method across its clients (ADR 0112 to 0114)

- [accepted: a wrong date from XO would cost the business a penalty] **XO fills in no due date and knows no law.** The days are the ones a person or their firm gives. Nobody checks them against any office's calendar.
- [accepted: XO reads words, it does not judge papers] **A document shows something was done when it holds the words asked for.** Whether it is genuine, or for the right period, is a person's to see.
- [accepted: reminders go where XO can already write] **Due dates are shown on Home and in the daily brief**, which each person turns on. No message goes to a phone or a calendar.
- [accepted: measured only on made-up data until a firm uses it] **No accounting firm has used the clients' view.** Whether clients enter the code, and whether a rule learned at one holds at another, is not known.
- [accepted: one instance is one place where consent can be read] **A firm and its clients must be on the same XO instance.** A code from another instance opens nothing.
- [accepted: a doubt keeps a rule at home, and a person reads what is left] **The check for names in a rule can miss one**: a name XO has not seen, written as plain words. Every word that would leave is shown before it does.
- [accepted: the same words are the same question] **A rule travels only between questions asked in the same words.** Two clients whose workflows ask differently cannot use each other's.

## Exceptions, where companies are paid, and a page for each (ADR 0115 to 0117)

- [accepted: measured only on made-up data until the first pilot runs on it] **None of the three has run on a customer's records.** How often people write a reason worth reading, and how often a real paper names an account XO can read, is not known.
- [accepted: a run is where XO both acts and leaves a row] **Exceptions cover the rules of workflows built from a goal.** A rule met in an installed XO, or an exception made outside XO, leaves nothing here.
- [accepted: a rule a person cannot read is not offered] **A better rule changes one number or leaves out one company.** Conditions with an "or" or brackets get no suggestion, and neither does a rule decided on fewer than five times.
- [accepted: XO is not where money leaves] **XO pays nobody and cannot stop a payment made elsewhere.** It says that an account changed and leaves its own rows waiting. A row whose account stands in no column named like one is not held.
- [accepted: a doubt is said, not guessed] **Accounts are read from papers with text, when the paper names one company XO knows.** A picture without text, or a paper naming two companies, is not put down to anybody; the second kind is counted on the Companies page.
- [accepted: something has to come first] **The first account seen for a company is taken as it is.** If that first paper was false, XO says nothing until another one names a different account.
- [accepted: a number is not looked up anywhere] **An IBAN and a plain number of the same account are held as two**, so a company that writes both is asked about once.
- [accepted: one instance is one place where both sides can be read] **A company's own word works between two companies on the same XO instance that both keep the connection.**
- [accepted: the papers beside it hold the number itself] **The fingerprint of an account keeps the number out of sight, not out of reach** of somebody who holds the disk and has time.

## Questions from outside, what we said we would do, and gone quiet (ADR 0118 to 0120)

- [accepted: measured only on made-up data until the first pilot runs on it] **No other company has asked yet, and no live assistant.** The protocol was tested with its own official client, not from Claude or ChatGPT over the internet.
- [accepted: the address is the key, as with ADR 0101] **Whoever holds a company's address can ask about that company.** A name on a question is what somebody typed. The address ends after a year, when a new one is made, or when it is ended.
- [accepted: nothing leaves without a person] **XO does not tell the other company that an answer is there.** It is read where the question was asked.
- [accepted: the count is a brake, not a wall] **The limit of 30 questions a minute and 500 a day is kept by one process** and forgotten when it restarts.
- [accepted: a payment without its reference is a person's to find] **"Not yet" means no payment has been put to the line.** One may have come without its reference; the answer says so.
- [accepted: only a person knows what was meant] **XO finds no promise of ours in a letter or a chat**, and takes a person's word that one was kept.
- [accepted: a rhythm is all there is to go by] **Gone quiet covers companies with lines in a ledger that come with a rhythm.** One that buys less each time but as often is not noticed, and neither is anything that never reaches a ledger.
- [accepted: simulated companies, not real ones] **The bounds of gone quiet were chosen on simulated companies.** How many false alarms real customers cause is not known.
- [accepted: an English page first] **The page for the other company is in English only.**

## What the team knows, bringing it with you, and XO in your assistant (ADR 0121 to 0123)

- [accepted: tested with the protocol's own client, over an address made for the test] **No live Claude or ChatGPT account has signed in yet.** It needs a public address (`XO_PUBLIC_BASE_URL`), and a proxy in front has to pass `/.well-known/oauth-…` on to the API.
- [accepted: built from the makers' own descriptions and published accounts of the files] **No real download has been read yet.** The makers change their files; a part XO does not know is named, not guessed.
- [accepted: no model reads what a person has not chosen to send] **What repeats, what looks personal and which line says otherwise are told by words.** A request always worded afresh is missed, and so is a contradiction in other words.
- [accepted: only a person knows whether it still holds] **A line that has become untrue stays until somebody says so.** The day it was last said is shown.
- [accepted: one memory for one team is the point of it] **Everybody who may read a workspace reads all of its memory.** A line for some people only needs a workspace of its own.
- [accepted: the instance's promise about data comes first] **On an instance that masks names, an assistant gets them masked too**, which makes some answers less useful. On one that keeps everything local it cannot be used at all.
- [accepted: the terms the business has with that maker hold] **What an assistant looked up is with its maker from then on**, under the terms the business has with them. The page where it is switched on says so.
- [accepted: an account is looked at once a minute] **An account an operator switches off can be used from an assistant for up to a minute more.** Leaving the workspace, ending the access and switching it off act at once.
- [accepted: the count is a brake, not a wall] **The limit of 30 calls a minute and 500 a day for one assistant is kept by one process** and forgotten when it restarts.
- [accepted: only what XO can start by itself] **From an assistant only workflows made from a goal are started.** Others say where to start them.

## Side by side, bringing again, and a memory that stays true (ADR 0124 to 0126)

- [accepted: an approval flow or a ledger reads its requests when it runs] **Only a workflow made from a goal can be compared.** For the others there is nothing to work out beforehand.
- [accepted: nobody but the person knows which is right] **Two results that are wrong in the same way look right.** XO shows what differs, and nothing else.
- [accepted: wording has no one right answer] **Wording is not compared.** Two emails to the same people count as the same work; how they are written is for the person to read.
- [accepted: documents are kept as they are, not as they were] **For a day in the past XO reads the documents as they are now.** Compare on the day the work is done.
- [accepted: measured on made-up work, 16 of 58,726 mistakes missed] **A column that can be paired neither by its heading nor by what it says is not compared.** It is listed under “What was not compared”.
- [accepted: found by words, in the browser, without a model] **Work still asked for elsewhere is found by the words it shares with the workflow's goal.** Asked in other words, it is missed.
- [accepted: no maker offers a way to put a skill in from outside] **A copy is uploaded by the person**, and a change made to it there is seen only when it is brought back.
- [accepted: a false alarm costs more than a miss] **A document that contradicts a line in other words is not noticed.** The words for time and denial are English ones.
- [accepted: the person who knows is not always known] **A doubt is asked of everybody who may write**, not of one person.

## Finished documents, moving over, and XO by email (ADR 0127 to 0129)

- [accepted: a figure that only happens to be equal is not claimed] **Only figures whose words name their source are looked after.** The others are counted and said to be unknown. In six real documents of this repository that was 207 of 225 figures.
- [accepted: words are the writer's] **Only figures are put right.** “Rose”, “the most” and “its best month” stay as they were written, and the page says so.
- [accepted: a PDF has no text to change, only marks on a page] **A PDF is read and not corrected.** The person changes the file it was made from.
- [accepted: two times in one figure have two sources] **A figure that compares two times is not traced**, such as “12% more than in May”.
- [accepted: the makers' files hold no more than that] **Documents that a download only links to have to be saved by the person**, one by one, while the account is open. How that list looks in a real file was read by its shape; no real one with links has been tried.
- [accepted: nobody can know what was never said] **The moving list holds only what people put on it or bring from their own download.** What a colleague has in an account and did not bring is not counted, and the page says in how many downloads it was counted.
- [accepted: a person's own estimate, for the order alone] **Minutes are what the person says they are.** They are not measured and not compared between people.
- [accepted: found by words, like everything on that list] **A workflow for a piece of work is recognised by the words they share.** Where that is wrong, a person says so once.
- [accepted: XO signs in to nobody's account] **XO does not cancel a subscription.** It names the last day to say so.
- [accepted: tested against a mail server made for the test] **No real mail provider has carried a message to XO yet.** How it marks a sender it checked is learned from the first message, and what it does not mark is not acted on.
- [accepted: the mailbox is looked at, not listened to] **An answer by email takes up to a few minutes.** The mailbox is looked at every two.
- [accepted: a question can be in any language the model reads] **What is asked of XO by email beyond a question is understood in English only** (“start”, “remember that”, “compare”, “keep this”).

## Apps by their address, ask and see, and a Forge you can see (ADR 0130 to 0132)

- [accepted: tested with the protocol's own server and sign-in, made for the test] **No live app has been plugged in yet.** Each maker's sign-in has its habits; one that takes only clients it knows needs an id fetched there by a person.
- [accepted: one sign-in for one workspace is what makes it a source] **Everybody in the workspace reads what the person who signed in looked up.** An app for some people only needs a workspace of its own.
- [accepted: only the app knows what its tools do] **Whether a tool changes something is taken from the app's own description**, and from a person's word where it gives none.
- [accepted: asking is cheaper than a wrong figure] **A question is read by its words, in English, and only about one table.** On 45 questions nobody had tuned it for, over three new trades, 28 were answered rightly, one was not and is refused now, nine were met with a question and seven were left to the model.
- [accepted: one picture answers one question] **Two measures, or two ways of dividing, are not drawn in one picture.** “A day, by shop” is left to the model or asked in two steps.
- [accepted: rows say where, not why] **“Why” is answered with where the change is**, and by how much. The reason is for people.
- [accepted: no live model was used for the test] **What a model makes of a harder question was tested with answers prepared for it.** Whatever it says is held against the columns, and it gives no number.
- [accepted: words are kept as they are said] **A word means one thing in one file.** Where two files use it differently, XO asks once for each.
- [accepted: the English came first] **The new screens are in Hindi only in part.**

## Ways to a goal, tell me when, and work done (ADR 0133 to 0135)

- [accepted: what is not understood is said on the card] **A request is read by its words, in English.** On 30 requests nobody had tuned it for, over two new trades, 14 were read rightly, for 13 XO said what it had not used, asked which list was meant or left it to a model, and three were wrong and said nothing; those three are read rightly now. A connected model reads more.
- [accepted: what is not understood is said on the card] **Values of two different columns joined by “or” are not read from one sentence.** Several of one column are, and so are the oldest or the newest few (ADR 0141).
- [accepted: a sentence is about one list] **Two lists are joined only to find an address.** Anything more is planned step by step from a goal (ADR 0089).
- [accepted: a promise XO cannot keep is worse than none] **XO does not say which way will work better.** It says what each reaches, and how the earlier ones went.
- [accepted: files change when they are brought or synced] **“When it happens” means when the file says so.** A watch is as fast as the source it looks at.
- [accepted: a rename is told, not guessed] **A column that is renamed ends a watch until somebody asks again.** XO says so when it happens.
- [accepted: a name is what tells two exports apart] **A list under the same name and folder replaces the one before it.** Monthly files that are to be worked on together need names of their own.
- [accepted: an estimate, with its minutes said beside it] **The time XO saved is worked out at fixed minutes for each kind of work**, not measured.
- [accepted: the price is the operator's] **No plan charges by finished work yet.** The count and what it comes to are there; no invoice is made from them.
- [accepted: no live model was used for the test] **What a model makes of a harder request was tested with answers prepared for it.**
- [accepted: the English came first] **The new cards are not in Hindi yet.**

## Pages from the records, how a business writes, and tasks brought over (ADR 0136 to 0138)

- [accepted: what is not understood is a blank or is said] **Without a model, a page is plain and in English.** It is made from set forms. On 30 requests nobody had tuned it for, over two new trades, 18 came out right, five were right but mostly blanks, four were wrong and three gave nothing; the causes were put right afterwards.
- [accepted: a sentence is for a person to judge] **XO checks values, not claims.** Of 486 invented figures, days, years and names planted in 81 pages, all were marked, after an earlier try had shown years and names that begin a sentence to be missed; of 81 invented claims in plain words (“we are the oldest in town”), none was. A value that is in the records can still be put in the wrong sentence: a tap shows its row.
- [accepted: no live model was used for the test] **What a model makes of a page was tested with answers prepared for it.**
- [accepted: a choice belongs to the person] **A price that has varied is not chosen by XO.** It shows the ones that were used.
- [accepted: a draft is unfinished thought] **A page is seen only by the person who asked for it**, until they send or share it.
- [accepted: words are what XO can answer for] **Artwork is not made.** For a poster or a leaflet XO writes the words.
- [accepted: only a change that a rule can say is learnt] **Tone is not learnt from changes.** “Be warmer” can be told, and is passed on to a model, but is not checked.
- [accepted: the makers do not publish the format] **Scheduled tasks were read from files built to what is known of their form**, not from a real download.
- [accepted: the nearest time is named with its reason] **Several days a week, or several times a day, become one.** Monday to Friday is kept.
- [accepted: each has a place it is done well] **Tasks that read the web, an inbox or a calendar stay where they are.** XO says which.
- [accepted: the same words each week are what a set page needs] **A page at a set time is written without a model.**
- [accepted: the Bring screen reads it in the browser] **A whole download dropped into the chat box is not read there.** It opens the screen for bringing things over with the file in it.
- [accepted: the English came first] **The new cards are not in Hindi yet.**

## Work on a file, and the same for the next one (ADR 0139 to 0141)

- [accepted: every change is shown with a switch, and with a model fewer are left] **Without a model, about three in five requests are read rightly the first time.** Of 120 requests over four lists nobody had tuned it for, 72 came out right, 10 partly, for 22 XO said it had not understood, and 16 were read as something else, which only the picture and the switches show. They were read from English.
- [accepted: no live model was used for the test] **What a model makes of a harder request was tested with answers prepared for it.**
- [accepted: the data was made, so that the truth was known] **How well a list is put right was measured on made lists**: 60 files, 13,060 untidy cells, 12,294 put right, none changed wrongly, 766 left with a question. Real files will hold kinds of disorder these did not.
- [accepted: a missing value belongs to somebody who knows it] **Nothing is filled in that is not in the files.**
- [accepted: joining two people is not undone easily] **Rows that only look alike are asked about, never joined.** Names are matched between two files as they are written; a first and a last name in one are not held against a whole name in the other.
- [accepted: a new file, not the old one changed] **Colours, widths, formulas and other sheets of the file that came are not carried over.** What a formula gave is.
- [accepted: enough for a file a person looks at] **A list has at most 50,000 rows, and three files are worked on together.**
- [accepted: a word in a free text may be meant] **Spelling is asked about only in columns that sort**, where the same few words come again and again.
- [accepted: a shape is its headings] **Two different lists with the same headings are taken for one kind** by “Every time”.
- [accepted: XO is told of a file, it does not go looking] **“Every time” begins when the file is here**: dropped, sent, or brought by a connected app.
- [accepted: the English came first] **The new cards are not in Hindi yet.**

## The whole job, seen through (ADR 0142 and 0143)

- [accepted: the line is there to be looked at before anything starts, and with a model fewer are left] **Without a model, about two in five requests of several steps are read rightly in full the first time.** Of 56 over five businesses nobody had tuned it for, 23 were right, 18 partly, 10 were read as something else and 5 not at all. They were read from English, and used for repairs afterwards; most read well now, which is no measure.
- [accepted: no live model was used for the test] **What a model makes of a harder job was tested with an answer prepared for it.**
- [accepted: files change when they are brought or synced] **Somebody is done when the list says so.** Until the newer file is here XO cannot know; a person can take them off the line meanwhile, and every letter waits for a yes.
- [accepted: a person decides what leaves] **Every batch of letters waits for its own yes**, reminders and thank-yous as well.
- [accepted: ending and starting again is one tap each] **A job that goes cannot be changed.**
- [accepted: one line is what people can see at a glance] **One line, one way off it.** No branches within branches; a step may be for some of the rows.
- [accepted: rows are told apart by one column] **A list that is written to needs a column that tells its rows apart**: a number of its own or an address. Without one a job is not started, and that is said.
- [accepted: putting a list right may need answers from a person] **The list is put right once, when the job starts**, also in a job that comes round.
- [accepted: far more than the pilot has on one list] **A job takes up to 2,000 rows at a time, and 60 jobs are kept.**
- [accepted: the wording is a person's to change] **A letter nobody worded says little**: that something is still open, their rows, and to say if that is wrong.
- [accepted: the English came first] **The line is not in Hindi yet.**

## Papers as a table (ADR 0144 and 0145)

- [accepted: what is not sure is asked, and a person sees each value's place] **On papers of kinds it had not seen, 84% of the values were right the first time.** Of 201 values on 36 made PDFs of twelve kinds, 148 were right, 21 right with a question, 6 wrong with a question, 7 (3%) wrong without one and 19 empty. The same papers as scans and photos: 86% right, 2% wrong without a question. The two sets before it, used for repairs, began at 95% and 83% (PDFs). All were made for the test, in English; real papers will be worse in ways these are not.
- [accepted: pointing takes one tap and is checked by its looks] **Shown once on one paper, a value was found on 137 of 144 others of its make** (PDFs; 132 on scans and photos), without a word that says what it is; 2 and 5 were wrong without a question.
- [accepted: the columns are there to be changed, in words] **Of 40 requests nobody had tuned it for 28 were read rightly, then 17 of 20 after repairs.** They were read from English.
- [accepted: no live model was used for the test] **What a model adds on harder papers was tested with answers prepared for it.**
- [accepted: the engine here is made for print] **Handwriting is not read.** A form filled in by hand gives its printed words, and empty values.
- [accepted: enough for what one person drops] **Forty papers at once, 500 in a table, 5,000 rows; of a long PDF the first twelve pages, six where they are pictures.** One that is read in part says so. A page that is a picture takes about a second.
- [accepted: more kinds of file come as they are asked for] **Word files, emails and pages of text are not papers yet.** PDFs, JPEG, PNG, WebP, GIF and HEIC are.
- [accepted: both are asked about or shown] **Two senders whose papers come from the same program can be taken for one make.**
- [accepted: a sum that is not sure says so] **Amounts of several currencies are not added up**, and where some carry a sign and others none, the sum carries none.
- [accepted: the English came first] **The new cards are not in Hindi yet.**

## Asking people for what is missing (ADR 0146 and 0147)

- [accepted: every part is on the card before anybody is asked] **Of 96 requests nobody had tuned it for, 42 were read fully right the first time**, 33 in part, 3 wrong without a word and 18 not taken. The last 24 came after repairs and did no better. They were read by words, in English, without a model.
- [accepted: the links can be sent another way] **Letters go only where the list itself has a column with addresses.** An address on another list is not used.
- [accepted: nothing worth having is asked for or shown there] **Whoever holds somebody's link can answer for them.** It shows what that person gave and what the list has for the things asked, and nothing else.
- [accepted: it is a question to a person, never a verdict] **The name and the last day on a paper can be misread.** A paper of somebody with a short or common name can pass for theirs.
- [accepted: the file somebody brought stays as it was] **Answers go into the list XO keeps, not into the file or the app it came from.** Colours and formulas are not carried over.
- [accepted: enough for the pilot, and it says when it is over] **Up to 500 people, 12 things, 2,000 answers through one open link, four files of 15 MB for each thing.**
- [accepted: a person decides each time] **Each batch of letters waits for its own yes**, reminders too, and one that waits for days goes out late.
- [accepted: the next steps are known] **It is asked once for whoever is on the list then.** Each new one as they come, and again when a paper runs out, are not built.
- [accepted: a signature needs its own rules] **An answer is no legal signature.**
- [accepted: the English came first] **Their page and the new cards are in English only.**

## Who goes where and when (ADR 0148 to 0151)

- [accepted: what was not used is on the card, and each part can be changed there] **Of 194 requests nobody had tuned it for, 57 were read fully right the first time**, 47 in part with the rest said back, 20 wrong without a word and 70 left alone. They were written by the one who built it, for made-up lists; no real business has planned with it yet.
- [accepted: nothing is changed that is not understood, and each change can be taken back] **Of 157 things said about a plan that stands, 49 were read right the first time**, 12 wrong and 96 not at all. After repairs 111 of 137 kept ones are read. A model may say the rest again in words XO knows; that was tried with one made for the test, not with a live one.
- [accepted: the law differs by country and changes] **XO knows no law about working hours, rest, notice or young people**, and does not say so on every card. A rule holds when somebody puts it there.
- [accepted: the board claims it only where it is shown by counting] **A large plan is good, not proven best.** "No plan under these rules fills more" stands there only where that was proven.
- [accepted: the next steps are known] **Not read yet:** never alone, every other week, the third Sunday of a month, a weekend off in turn, different events in one sentence, other hours on one day only, seats at one table only.
- [accepted: enough for the pilot, and it says when it is over] **Up to 300 people and 400 places in one plan.**
- [accepted: what was planned elsewhere is not known here] **"Fair over time" counts plans used in XO**, and nothing from before.
- [accepted: a list of people with addresses is needed for it] **Whoever has no address in the list is named, and hears from a person.** No text messages, and no entries in calendars.
- [accepted: the English came first] **Plans are read and shown in English only.**

## A plan that leads to a day (ADR 0152 to 0155)

- [accepted: every step is on the card, and each can be changed with a tap] **Of 50 plans nobody had tuned it for, 14 were read right in everything the first time**, and 284 of their 380 steps. They were written by the one who built the reader, in the ways assistants and people write them; no real team has gone through a plan with it yet.
- [accepted: what names a step and is not understood is given back in its own words] **Of 110 things said about a plan before the reader had seen them, 73 were read right the first time**, 7 wrong (one step taken for another, or one thing read as its opposite). A model may say the rest again in words XO knows; that was tried with one made for the test, not with a live one.
- [accepted: without a model XO asks for a line for each step] **A plan in long sentences needs a model.** So do steps for a goal nobody gave steps for.
- [accepted: what was guessed is marked on the card, and is tried first when time runs out] **What waits for what is guessed** where a plan does not say it, from the order and the weeks.
- [accepted: the note stands at the step] **"Two weeks after the order" is kept as a note**, not worked with.
- [accepted: it is for whoever paints to say whether two can paint at once] **A way that makes the day is right by the calendar.** Whether it can be done, and what it costs, XO does not know.
- [accepted: the card shows how many steps each has open] **Two steps of one person on the same day are not levelled out.**
- [accepted: people are asked when somebody asks them] **Nobody is asked by itself every week.** Letters wait for a yes each time, and go only where a list has the address.
- [accepted: each plan has its own Excel file] **The one file for leaving XO (ADR 0108) does not hold plans, papers, rotas or lists**; they are taken along one by one.
- [accepted: the English came first] **Read and shown in English only**, and no entries in anybody's calendar.

## Choosing between options (ADR 0156 to 0159)

- [accepted: what was not read is an open spot on the card, and a tap or a sentence puts it in] **Of 68 texts nobody had tuned it for, 24 were read right in everything the first time**, and 252 of the 421 things they said; 153 were left open and 16 read wrong. They were written by the one who built the reader, in the ways assistants and people write them.
- [accepted: what is not understood is given back in its own words, and a change is taken back with one tap] **Of 134 things said about a choice before the reader had seen them, 93 were done right the first time**, 11 wrong.
- [accepted: each piece of a price is on the card with what it was multiplied by] **A price in steps is taken at its first step** ("up to 50, then £3"), and prices that depend on what is used in a way no line says are not summed.
- [accepted: the card says that a year is taken for granted, and one tap changes it] **Where nobody says for how long, monthly prices are summed for a year.**
- [accepted: only what is measured can be weighed, and the rest is still shown] **Words nobody can rank are not counted**, like "sunny side" or "wooden".
- [accepted: whoever chooses sets what counts, and one tap changes it] **Everything that can be measured counts the same at first.** What counts for a business is asked with one question at a time, or said.
- [accepted: a model is asked only where the program found nothing] **Options in long sentences are read in part without a model.** With one, that was tried only with one made for the test.
- [accepted: people are chosen by people] **Applicants, tenants or pupils are never put in an order**; a text about people that does not say so can be taken for one about things.
- [accepted: letters wait for a yes each time] **Nobody is asked by itself what counts for them**, and letters go only where a list has the address.
- [accepted: each choice has its own Excel file] **The one file for leaving XO (ADR 0108) does not hold choices yet.**
- [accepted: the English came first] **Read and shown in English only.** Money of several countries stands side by side only after somebody says what one is worth in the other.

## Sums, calculators and price pages (ADR 0160 to 0163)

- [accepted: the card shows how it was read, and asks wherever a word may say something else] **Without a model about six in a hundred new sums are read wrong without a word**, and of ten sums four are not read, or only in part. Before XO asked, it was one in five. The sentences were written by the one who built the reader.
- [accepted: one tap, and a workspace with a model is asked less] **Of those that are read right, more than half are asked about first**, because a word in them is none that XO knows from plain sums.
- [accepted: what was changed stands on the card, and one tap takes it back] **Of 65 new things said later about a sum, 52 were done right the first time**, 7 wrong and 6 not understood.
- [accepted: whoever looks sees the numbers it was worked out from] **Prices in steps, "one free for every ten", minimum prices and a rate that changes with the number** are not read; a formula can hold none of them yet either.
- [accepted: a model writes only lines, and a program works them out] **Without a model, long stories with several questions in them are laid out as cards or not read.** With one, that was tried only with one made for the test.
- [accepted: the person puts them right] **Cards know one kind of times**: what is paid for each of two things, but not a rate that is itself divided.
- [accepted: the list and the way it was read stand beside the number] **A figure out of a list is one plain question**, an average, a total or a count; it is only offered where a column is called like the number.
- [accepted: the owner writes it under the title] **The price page does not say whether tax is in the price**, and gives a price to the penny.
- [accepted: the page says that it is an estimate a person confirms] **Whoever opens the price page can try all its numbers** and could work out a rate from two answers.
- [accepted: the letter waits for a person] **Nobody who asked is answered by itself**, and one who left a phone number is called by hand.
- [accepted: each sum has its own Excel file] **The one file for leaving XO (ADR 0108) does not hold calculators yet.**
- [accepted: the English came first] **Read and shown in English only.** One currency in one sum.

## Meetings: what was agreed, and whether it happens (ADR 0164 to 0167)

- [accepted: the card says that such notes have no headings and asks to look them over before they are kept] **Notes without headings are often read wrong.** Of 39 things in eight such notes nobody had tuned it for, 16 were read right, 9 of them after a yes; 9 were wrong without a word and 14 were not read. With headings it was 52 of 53 right and 2 wrong without a word.
- [accepted: saying "these are the notes of our meeting" above them is enough] **Notes that do not say what they are may be taken for something else**, mostly for a plan: 129 of the 141 kept with the tests are taken for notes when they are pasted without a word. Of 60 plans none is taken for notes any more; before that was tried, 22 were.
- [accepted: whoever keeps the notes sees each line beside what was read from it] **All notes it was tried on were written by the one who built it.** How it reads real ones of a real team is not known.
- [accepted: the lines are listed, and one tap makes something of them] **The reading of what was left out by a model was tried only with one made for the test**, never with a live one.
- [accepted: a person says yes to every pair that joins two meetings] **Two notes of one meeting are found by its name, its people and what is open.** Where all three have changed, XO does not ask.
- [accepted: one tap takes a wrong match apart] **What was done, moved or decided differently is found by words that are the same**; said in quite other words, a thing stands there twice.
- [accepted: nothing is sent without a yes] **Nobody is reminded by itself**, however late something is; a person sends the letters again.
- [accepted: the page says who sees it] **Whoever has somebody's link can answer for them.** It opens nothing but what is theirs, and closes with the meeting.
- [accepted: the plan of ADR 0152 is made for that] **One thing does not wait for another in a meeting**, and nothing has steps of its own.
- [accepted: recordings stay where they were made] **XO takes text**, no recording and no video; whoever has only those needs an assistant that writes them down.
- [accepted: each meeting is copied as text with one tap] **The one file for leaving XO (ADR 0108) does not hold meetings yet.**
- [accepted: the English came first] **Read and shown in English only**, with a few German words for minutes.

## What people say in their own words (ADR 0180 to 0182)

- [accepted: what was not sorted is shown as a crowd of its own, and a tap puts one right for good] **Of what several people of a new small pile speak of, fewer than half stood together on the first try.** Of 360 things in 14 piles 161 were right, 33 were taken for another tone, 63 stood with others and 103 were left unsorted. After repairs it is 278 of 404 in all 15; the next unknown pile will be closer to the first figure. In larger piles more is said often enough to find each other; that has not been measured.
- [accepted: said here] **How much a live model adds** by sorting what is left over has not been measured. Without one, XO does not understand; it knows words.
- [accepted: every answer opens to the words behind it] **Of 72 everyday questions 35 were answered right and in full on the first try.** 16 missed some of the people or how they meant it, and 21 were answered with something else or not found.
- [accepted: it is found by words, and never the only look] **What must be read first is found by some hundreds of words.** Somebody hurt who says it in other words is not found. "Read this first" being empty does not mean that nothing happened.
- [accepted: irony is rare in what people write to a business, and a tap turns it round] **Irony is taken at its word**, and so is a complaint put politely ("the locker ate my euro").
- [accepted: a comment is what is counted] **One comment is counted as one person.** Somebody who writes twice is counted twice.
- [accepted: shown on the card] **A difference between two times is told only between months**, and it says nothing of why.
- [accepted: the groups a person kept stay] **When XO learns new words with a later version**, comments that had no group may get one.
- [accepted: each came with what it was tried on] **All piles and questions were written by the one who built it.** No real reviews and no public collection of them were used.
- [accepted: a business brings them] **Nothing is fetched from review sites, and nothing is posted to them.** Names of staff in comments get no score.
- [accepted: five thousand is a lot for one team] **5,000 comments are the most one pile holds**, and 40 groups.
- [accepted: a pile can be taken out as a file] **The one file for leaving XO (ADR 0108) does not hold kept piles yet.**
- [accepted: the English came first] **Read and shown in English only.** A comment in another language is kept, counted and not sorted.

## Letters and contracts from others (ADR 0176 to 0179)

- [accepted: each point opens at its place in the paper, and what nothing was read from is listed] **Of what new papers say, about one thing in seven was read wrong on the first try.** Of 316 things in 36 papers 225 were right, 46 wrong without a word, 39 listed as not read and 6 missing. In the last set, read after all repairs to the others, it was 27 right, 5 wrong and 3 listed of 35. They were put right afterwards; what the next unknown paper does is not known.
- [accepted: the answer is a sentence of the paper with its place] **Of 96 everyday questions 15 were answered with something else than was asked** on the first try, and 30 were not answered.
- [accepted: said on the card in these words] **"Nothing found on it" does not mean that the paper says nothing.** It may stand there in words XO does not know.
- [accepted: it is no lawyer] **No legal advice and no judgement**: not whether something is usual, fair or valid, and not what a law adds to the paper or takes from it.
- [accepted: the day is shown with what it was counted from] **Public holidays, bank days and rules on when a letter counts as received are not known.** Working days are Monday to Friday.
- [accepted: each came with what it was tried on] **All papers and questions were written by the one who built it.** How it does with real ones, and with scans of them, is not known. How much a live model adds on the sentences left over has not been measured.
- [accepted: a letter waits for a person] **Nothing is signed, sent or reminded of by email by itself.** Days come up on Home, and go into one's own calendar as a file that does not change afterwards.
- [accepted: fine for some hundreds] **A question without a name reads every kept paper anew.** With thousands it would get slow.
- [accepted: two sides are read] **Agreements between three or more** are read as this business and the others.
- [accepted: a paper can be read whole on its card, and its days taken out as a file] **The one file for leaving XO (ADR 0108) does not hold kept papers yet.**
- [accepted: the English came first] **Read and shown in English only.**

## Things kept track of (ADR 0172 to 0175)

- [accepted: a tracker is looked at by a person before it opens, and what was not used is listed] **About half of new requests are set up as meant on the first try.** Of the last 30 nobody had tuned it for 14 were, 9 needed one change and 7 were not understood. A workspace's model reads those that the words leave open; how well a real model does it has not been measured.
- [accepted: what was done stands on the card, with one tap to take it back] **Of 89 things said later, 15 were done to something other than was meant** on the first try, and 19 were only noted or done in part.
- [accepted: each came with what it was tried on] **All requests, sentences and pages were written by the one who built it.** How it does with a real team's words is not known.
- [accepted: the list is brought as it is now, and what is missing is counted] **From a page an assistant made XO takes the list that stands in its code**, not what people typed into the page afterwards: that is stored elsewhere, and has to be pasted or exported. Values the page works out as it runs are missing and counted.
- [accepted: it is one tap to add or leave out a column] **What people outside are asked is chosen by XO** from the columns of the tracker; it cannot be put in other words yet.
- [accepted: the link can be closed or changed with one tap] **Whoever has a link can add to the list, or see where that one thing stands.** It does not prove who somebody is.
- [accepted: messages nobody asked for were left out on purpose] **Nobody is told by itself when something moves.** A letter is drafted from the line, and a person sends it.
- [accepted: the photo opens from the line] **Photos are kept as they are and are not looked at.** On the list for the rest of XO only their number stands.
- [accepted: XO asks which one] **News of several lines at once** ("everything for Acme has arrived") is not taken for all of them.
- [accepted: each tracker has its own Excel file] **The one file for leaving XO (ADR 0108) does not hold trackers yet.**
- [accepted: the English came first] **Read and shown in English only.**

## The way we do it, and done (ADR 0168 to 0171)

- [accepted: a person looks the list over before anybody can open it, and one tap changes a step] **Of lists nobody had tuned it for, about one step in seven was read wrong on the first try.** Of 173 steps in 32 such lists 150 were right and 25 things were wrong without a word, mostly a tick where a number, a choice or a few words were meant. They were put right afterwards; what the next unknown list does is not known.
- [accepted: each step stands on the card with what it asks for] **All lists it was tried on were written by the one who built it.** How it reads the real ones of a real team is not known.
- [accepted: the link can be changed with one tap, and the old one closes] **Whoever has the link can go through the list** and write any name. It does not prove who somebody is, and is no signature.
- [accepted: reminders nobody asked for were left out on purpose] **Nobody is reminded.** What is due stands on Home; a list that nobody opens is seen as not done, and no more.
- [accepted: the card says what should be is said by a person] **XO names no limits and gives no legal or safety advice.** A list that has to satisfy an authority needs somebody who knows its rules.
- [accepted: a list can be set to several times a day] **A list belongs to a day.** It cannot be done ahead of its day, and one that comes round weekly is done late until it comes round again.
- [accepted: the card shows what was known] **The ideas for an empty list are few and general**, ten situations any business has; a live model was tried only with one made for the test.
- [accepted: each has its own folder of documents] **Photos are kept as they are and are not looked at**; they count towards the storage of the plan.
- [accepted: the answer says which list it is from] **Which list a question means is told by the words they share.** Where several fit alike XO asks; where one shares a word more it is taken, though the other may have been meant.
- [accepted: each list has its own Excel file] **The one file for leaving XO (ADR 0108) does not hold lists and their days yet.**
- [accepted: the English came first] **Read and shown in English only.**
