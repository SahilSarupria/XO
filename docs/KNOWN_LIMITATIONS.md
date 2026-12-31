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
- [RT6] **A batch's workers share one directory.** The job queue (`FsJobQueue`) and the runs' leases are files on a directory every worker sees; workers on separate machines need shared storage whose renames are atomic (a local disk, or a network file system that keeps that promise). Tested with two worker processes on one host, over 600 items on every test run.
- [RT6] **A batch's last item is not missed.** An item that ends while someone else is looking at its batch leaves a note (`<run>/nudges/`); whoever is looking looks again when done, and a recheck stays queued until the batch has been looked at since, even if that one stops first. One case is left: the worker of a recheck stops in the moment between ending it and looking whether a new note came, while whoever held the batch has stopped too; the batch then waits until it is next resumed (on a restart, or by a person).
- [RT6] **Looking at a batch reads every item.** Each look reads all of the batch's items, so while items keep ending, one worker slot keeps looking (the others drive items). A store without notes (a custom `RunStoreLike`) brings a batch up to date as before, and can miss an item that ends during a look.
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
  - **Not yet suites:** the benchmark package's cross-domain clause corpus (`packages/benchmark/xdomain`, a candidate script). The V2 and V3 verticals are the E6 suites, and the agent baseline is the E5 benchmark (below). The V1 vertical is measured by `v1-vertical` on a synthetic set whose labels follow from how it was built; the owner's sample is still needed. The generic-code-diff gate (G-1) is informational.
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
  conditions stay with the plan's own filters. Since G2d, independent branches run at the same time (below).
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
- [C9] **Applications.** An application may define up to 20 contracts of its own for what none of XO's says (C9, ADR 0094's note
  of 2026-12-30). XO builds each with its own rules (a change is approved every run, done once per row through the ledger with an
  idempotency key, checked afterwards by a receipt or a read-back, and goes to a person when its outcome is unknown) under an id
  carrying the application's name, and a manager accepts each by its digest before anything uses it. An application's own
  contract never moves money, has no preconditions beyond its required inputs, and its read-back and undo name only its own
  contracts or XO's. A design finds one from the goal's words and the contract's verbs and objects, like XO's own; how well
  depends on the words the application chose. Its entities map onto the organisation's lists by column names (at least half of
  the fields); a mapping is not confirmed by a person. An event's key focuses its run on that record; other event fields are not
  passed into the run. XO fetches each manifest every hour by default (a manager sets 15 minutes to a day), and at once when
  the application says it changed; the audit log keeps each change found and when an application stops or starts answering,
  not every check that found nothing. The per-application limit (600 requests a minute) is kept in memory on one instance.
- [C9] **SDKs.** The application SDKs for TypeScript, Python, Java and Go (`packages/app-sdk`, `sdks/app`) check a manifest early and
  call `/apps/v1`; XO checks everything again when the application is attached. The Python, Java and Go checks are ports of
  XO's own, held to the same cases (`sdks/app/conformance`); a rule added to XO reaches them only when a case for it is added
  and the ports are changed. They are not yet published to PyPI, Maven Central or a Go module proxy, and the Java SDK returns
  XO's answers as maps rather than typed objects.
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

## Filing into a person's drive, and messages read back (G2g)

- [G2g] **Folders XO makes.** On Google Drive, filing uses `drive.file`: XO reaches only the folders and files it made, so it files into folders it makes at the top of the drive (a folder of the same name the person made is not used; XO makes its own beside it). A person may move XO's folder anywhere in their drive afterwards and XO still reaches it. On OneDrive, `Files.ReadWrite` reaches the person's own OneDrive only: not a SharePoint library and not anyone else's drive.
- [G2g] **Read back, not downloaded.** After each file is sent, XO asks the drive for it and compares its name, size, checksum (Google's MD5; on OneDrive the QuickXorHash, or SHA-256 or SHA-1 where that is what it gives) and folder. The content is not downloaded again. A file that does not read back as sent is reported for a person and not filed again by XO.
- [G2g] **Once per document and folder.** A document this plan filed into the same folder of the same drive (the same name and content) is not filed again, and an attempt whose answer was lost finds the file there instead of sending it twice. A different document with the same name is filed beside the first (Google keeps both names; OneDrive renames the new one, `name 1.pdf`).
- [G2g] **Limits.** At most 2,000 documents a run and 25 MB a document, filed one at a time. Two runs making the same new folder at the same moment can make two folders of that name (Google Drive allows it).
- [G2g] **Tested against fakes.** Google Drive, OneDrive and the chat systems were faked on this machine, following their documented APIs; nothing was filed into a real drive or posted to a real channel.
- [G2g] **Chat messages read back where the system can find them.** A message posted through a declared integration is read back by the id its post answered with, when the integration has a checked operation that finds a message (Slack: `channels:history`, or `groups:history` for a private channel; Teams: `ChannelMessage.Read.All`, which an administrator consents to); its text is compared once markup is undone. A system's own changes to a message (Slack's link formatting, say) can make it read back as different, and it then goes to a person. Without such an operation the answer's receipt is checked, as before. The sign-in to a declared integration is still a refresh token pasted once (C13).

## Branches at the same time (G2d)

- [G2d] **Within one run, up to four steps at once.** A goal's plan runs reads that do not read each other's columns at the same time, then the branches after them (a draft, an alert, filing, a report), and after the one approval each change and the send. A host may hold every run to fewer (`XO_STEP_CONCURRENCY`, 1 to 16; 1 on a small host). Procedures written as steps in order still run in that order.
- [G2d] **Dependencies are read from columns.** A read waits for the reads whose columns it reads (as an input, a computed fact, the condition it runs under, or an answer it is checked against), and for every earlier read when it takes the whole row. Reads change nothing, so their columns are all that connects them; a system whose answer to one read changes because of another read it was asked at the same time would be wrong to call that a read.
- [G2d] **Measured with scripted models.** Two judgments on a slow scripted model run at once and take within 10% of the longer one; on a real model, the provider's own limits on calls at once decide how much of it holds.
- [G2d] **One process per run.** Steps of one run keep their record one change at a time within the process that drives the run (its lease, ADR 0097); two processes never drive the same run at once.

## The same expertise on every model (L7)

- [L7] **Measured with scripted models.** Same decisions, word-for-word the same expertise, scores within 3 points and refusing a model an XO is not made for are tested end to end with models that answer by script (`apps/api/test/l7-portability.test.ts`). The register's gate is an XO's tests run on two hosted providers and one local model, from the Library's "On each of your models", within the limit (E1).
- [L7] **Two models at a time.** A run is offered on the workspace's main and fallback models; a third is compared once the workspace selects it, and models measured before stay in the comparison.
- [L7] **Compared on the tasks both answered.** Two models are compared on the XO's tests both answered with the XO; a task one model's call failed on is left out of that pair. Tests a publisher wrote can be easy or narrow (X3), and agreeing on them says nothing about other cases.
- [L7] **Decisions do not depend on a model.** XO runs an XO's decisions itself, whatever its family declarations say; those declarations decide only what a model is given. An XO is refused on a model only when a part it marks required would not be given to it; one that marks its knowledge optional is used on any model, with what it may be given.

## A model drafts, a person confirms (X9)

- [X9] **Measured with a scripted model.** The confirmation flow is tested end to end with a model that answers by rule; the register's gate is a real XO's judgment, drafted on a real model and confirmed by its professional on real cases.
- [X9] **One confirmation per step and run.** A person confirms all of a step's drafts together, or none; an answer they cannot settle yet is changed to "not sure", which stays unanswered and is never acted on.
- [X9] **As many rows as a judgment runs on.** Drafting covers the 200 rows one run judges; rows past them are not judged, and say so.
- [X9] **Written as files, not in Studio.** An XO whose capability is drafted by a model is declared `human_in_the_loop` in its manifest (a starter folder or `xo create`); the Studio editor writes decisions only (X1).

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

## Writing back to a business's own database (C11)

- [C11] **What it writes.** One row-level statement per change: one INSERT, UPDATE or DELETE a manager declared (an UPDATE or
  DELETE with WHERE; no DDL, session, lock, file or sequence words, no second statement, no INSERT … SELECT, no write inside a
  WITH), each fulfilling one of XO's records contracts. A change touching more rows than declared (one by default, at most 1,000)
  is rolled back and refused. XO does not move money by writing to a database. XO's checks of the SQL are a second line: the real
  boundary is a database user that may change only the tables XO should, which only the business can create.
- [C11] **Preview.** Before an approval XO runs each row's change and rolls it back, so the approval says what each would do and
  leaves out a row the database would refuse or that would change nothing. A dry run runs the database's triggers and advances
  sequences; a trigger with an effect outside the database (a `NOTIFY` is discarded on rollback; an extension that calls out is not)
  is the business's to know. A row that changes between the preview and the approved run is written as the database then has it.
- [C11] **Reversal.** What a run added is removed again when a person cancels it (the records contract's undo, by the id the
  database returned), and read back gone. An UPDATE is changeable, not undone by XO: XO does not keep a row's earlier values. A
  delete cannot be taken back.
- [C11] **Engines.** PostgreSQL (one connection per call, with statement and lock timeouts; its host checked as any egress, a
  private address refused unless the operator allows private networks) and SQLite files in the operator's `XO_DATABASE_DIR` (on a
  worker thread, so the server never waits for the file; a statement past its time is stopped by ending the worker). MySQL, SQL
  Server and Oracle are not supported. Tested against SQLite in the API suite and against PostgreSQL 16 when
  `XO_TEST_POSTGRES_WRITE_URL` is set; not yet run against a business's production database.

## Changes as they happen (C14)

- [C14] **What tells XO.** Google Drive (`changes.watch`) for Drive connections, and Microsoft Graph subscriptions for Outlook and
  Microsoft 365 mail folders (new messages) and OneDrive or SharePoint drives (the drive's root). Gmail tells of new mail only
  through Google Cloud Pub/Sub, which XO does not use: a Gmail mailbox, an IMAP or POP3 mailbox, a calendar and a local or agent
  folder sync on their interval (an agent folder is watched by the agent itself). Channels need a public https address
  (`XO_PUBLIC_BASE_URL`) the provider can reach; behind a firewall or on loopback there are none.
- [C14] **What a notification does.** It only says "look now": XO syncs the connection a moment later through the broker, as any
  sync. Google tells of changes anywhere in the person's Drive, not only in the connected folder, so a busy Drive syncs the folder
  more often (at most once every few seconds a burst, a sync never running twice at once on an instance). A notification received
  by another instance, or before a restart, is synced by the scheduler at its next tick. A notification is believed only with the
  channel's secret; XO keeps its hash.
- [C14] **Lifetimes.** A Google channel lives six days and is replaced a day before it ends; a Graph subscription lives about three
  days and is renewed in place a day before. Graph's lifecycle notices are acted on (renew, open again, sync what was missed). A
  channel that cannot be opened (no permission, the address cannot be proved) is tried again every 15 minutes while the
  connection syncs on its interval, and the connection says why. Tested against fakes that answer as Google and Graph document;
  not yet against Google or Microsoft themselves, which need a public address this workspace does not have.

## Incremental compilation and attestations (X21)

- [X21] **What is kept.** Each unit's readings (knowledge, steps, rules) are kept by what the unit says and where it sits (its
  section path and pages), relative to its own id and its document's, with the compiler build's fingerprint; and the text recovered
  from a scanned page is kept by what the page draws (its content, everything its resources reach, its annotations, size and
  rotation). Merging, the graph, every pass, policy, validation and the review queue run again over the whole document every time,
  as EXPERIENCE_COMPILER §8.2 asks, so the result is exactly what a compilation from scratch makes (the tests compare the two, and
  the artifact digest is the same). A page whose drawing reaches more than 20,000 objects, an image file, or a page XO could not
  digest is kept by the whole file as before. A PDF form's document-wide appearance settings are not part of a page's digest.
- [X21] **What is not.** A compilation that uses a model (`aiCore`) keeps nothing unless the caller names the model
  (`incremental.modelIdentity`); the API compiles without a model, and the CLI (`xo compile`) does not use the cache. A change to a
  section re-reads every unit of that section whose text changed and any unit split by an inserted paragraph; an inserted page
  re-reads the units of the pages after it (their page numbers move).
- [X21] **The cache.** It lives in each workspace (`compile-cache`, sealed like the sources), bounded by `XO_COMPILE_CACHE_MB`
  (default 512; 0 = off), the entries used longest ago going first. Deleting a source removes what only it used; an entry the index
  does not know (another instance's write lost to a concurrent index update) is removed by the next sweep, at most every 10
  minutes. It is not part of an organisation's export.
- [X21] **Attestations.** Every compilation from X21 on carries an in-toto statement in a DSSE envelope, signed with the
  instance's Ed25519 key (`XO_APPROVAL_SIGNING_KEY`, also used for approval decisions and deletion certificates; DSSE's encoding
  names the payload type, so the signatures cannot be confused). It names the artifact (by digest), the graph executions run
  against (by hash), each source (by SHA-256), the configuration digest, the compiler build and how much was read anew.
  `GET …/compilations/:id/attestation` checks it against the instance's keyring and against what is stored now; earlier
  compilations have none. It attests what this instance did; it does not prove the compiler's code is the published one (the build
  fingerprint names the code, and a published list of fingerprints is not kept yet).

## Hosted XO registries between instances (X4)

- [X4] **One catalogue per organisation.** An instance with `XO_REGISTRY_HOSTING=on` serves each organisation's catalogue at
  `/registry/v1/catalogues/<organisation>`; there is no search across organisations or instances. Mirroring and federation are X20,
  independent re-running of scores X6, licences and payments X5, below.
- [X4] **Tokens are bearer secrets.** A read or publish token is shown once and kept only as its hash; anyone holding it can use
  it until it is revoked. A token is not tied to the instance using it.
- [X4] **What is checked, and where.** The catalogue checks what is published as a local publish is. The workspace bringing an XO
  in checks it again — every hash, the Merkle root against the id listed, the instance trust policy, its own signature
  requirement — and checks author and reviewer signatures only under its own keys, at install (X12). It does not trust the
  catalogue's view of who signed.
- [X4] **Pull, not push.** A workspace sees newer versions when it looks (`…/updates`); nothing tells it. The XOs an XO needs are
  brought in from the same catalogue only.
- [X4] **Search there is plainer.** A catalogue ranks by relevance alone (X19) with signature presence as its only trust signal;
  fit with a model is judged by the workspace that installs it.

## The partner channel (M10)

- [M10] **The agreement is the terms XO enforces, not a legal contract.** The signed agreement records the parties, the
  catalogue's commission, the partner's namespace and the term, signed by both servers' keys. XO enforces exactly those: who
  publishes and prices what, and the commission at each sale. Anything else between the parties (liability, exclusivity,
  territories, tax) is outside it and needs a contract of its own.
- [M10] **A partner is one server's key.** The firm signs from one XO server; a firm with several servers accepts on one, and its
  partner token is used from that server's connection. A rotated server key leaves the agreement signed by the old key (which
  stays verifiable in that server's keyring).
- [M10] **Ending stops new business only.** Ending an agreement stops the partner's token, publishing and new sales of its XOs;
  licences already sold stay in force, and its XOs stay in the catalogue (unsold). There is no hand-over of a partner's XOs to the
  catalogue.
- [M10] **Commission is per agreement, at the time of the order.** A changed commission needs a new agreement (end the old one); an
  order keeps the commission of the agreement in force when it was made.

## High availability (O2)

- [O2] **Active and standby, not several active instances.** Only the active serves; a standby waits. Throughput does not grow
  with instances. Several active instances need the data folder's single-writer files (journals, audit chains) in a database first.
- [O2] **The standby needs the shared storage and the coordination database.** Losing either is a restore (docs/operations/SLO.md)
  or the database's own replication, not a failover.
- [O2] **A long pause can overlap a take-over.** An active frozen for longer than a third of its lease can write briefly after a
  standby took over. Run journals refuse those writes; other files do not. Keep the lease well above any expected pause.
- [O2] **Generated runs driven by a client** through the API are resumed by that client once their run lease lapses (60 seconds).
  Constructed workflows are picked up by the new active at once.
- [O2] **Measured on one machine.** The failover test runs two real processes and a real PostgreSQL on one host. A drill on separate
  machines with shared storage (NFS, EFS) has not been recorded yet.

## Case studies and the return (M8)

- [M8] **No case study is published yet.** The first needs a real pilot with logged hours and a customer who agrees to it. Until a
  file is committed to `website/case-studies/`, the site has no case study pages.
- [M8] **The return counts time and mistakes only.** It does not value days to close, days sales outstanding or the unexplained
  balance in money. Those appear as results, not in the return.
- [M8] **Assumptions are not stored.** XO's price, a mistake's cost and a one-off cost are given each time the return is worked out.
  The downloaded case study records the values used.
- [M8] **One currency.** A running cost recorded in another currency than the ledger's leaves the return unworked rather than
  converted.

## The public comparison page (M9)

- [M9] **Two of four columns until someone runs the model.** `compare.html` shows XO and the automation tool from the committed
  deterministic report. The model and the general agent say "Not measured" until a live run of `npm run bench:vs-model` (with a
  provider key) is committed as `evaluation/reports/reconcile-vs-model.json`; the page then takes every column from that run.
- [M9] **The page inherits the benchmark's limits.** One kind of work, generated data, baselines built for the benchmark (see
  [E5]). The page says so under the table; it does not compare XO with any named product.

## Generality: a second and a third vertical (E6)

- [E6] **Synthetic sets only.** V2 (invoice reconciliation) and V3 (an order release desk) are measured on sets written for the
  purpose, with labels by construction or by the manual's author. Both suites read a real set kept outside the repository
  (`--set …=<dir>`), and none has been given one yet.
- [E6] **The compiler does not yet generalise to a new desk's prose.** On the order release manual, 2 of its 10 decision sentences
  become rules. The tree sends every case it cannot decide to a person (no wrong decision), so agreement is 26% against row 13's 85%.
  XO's other ways to capture a desk's rules (the expert interview, K11; rules written in the XO editor, X1) are not this measure.
- [E6] **V2's person is simulated.** XO's questions are answered from the set's own column labels; a real person may answer
  differently.

## XO next to a general agent and an automation tool (E5)

- [E5] **One domain, generated data.** The comparison is the reconciliation benchmark (ADR 0086, 0106): invented insurers, three
  months, one layout change. It says nothing yet about other kinds of work or real documents.
- [E5] **The baselines are constructions.** The general agent is a model with this project's general tools (list files, read
  rows, arithmetic); the automation tool is a flow built the way a careful person would build one in a no-code tool. Neither is
  a named product, and a product with other tools (a code interpreter, say) may do better or worse.
- [E5] **The live arms need a key.** The model and agent arms are measured only when someone runs `npm run bench:vs-model` with a
  provider key; the committed report holds the arms that need no model.

## Weight adapters for local models (X13)

- [X13] **The checks see structure, not intent.** An adapter is refused when it could run code (pickle), is malformed, is not a
  LoRA adapter or holds non-finite values. A backdoor trained into the weights (a phrase that changes its answers) is ordinary
  numbers to these checks. Run the XO's test suite on the model with and without it (Library → On your model), and give it cases
  of your own (X6), before relying on it.
- [X13] **Ollama is the only loader.** Adapters are applied by a local Ollama server; another local server (llama.cpp, vLLM) is
  told it does not load adapters here, and the XO is used without its adapter (or not at all, where the adapter is required).
- [X13] **One adapter, one exact base model.** An adapter is applied only to the model it names (with `latest` as the default
  tag). A quantised variant of the same model under another name does not get it.
- [X13] **Adapted models stay on the server.** The model made from a base model and an adapter is reused, and is not removed when
  the XO is uninstalled; remove it on the Ollama server (`ollama rm xo-…`). It is made again when next needed.
- [X13] **Uploads are at most 64 MiB each.** An adapter is added to a draft in one request; together an XO's adapters are at most
  480 MiB (the archive limit).

## Trust across the ecosystem (L6)

- [L6] **The first read is trusted on first use.** A workspace pins the instance keys a catalogue's trust list names the first time
  it relies on it, over a connection it chose (HTTPS, with that catalogue's token). Someone who could serve a forged list at that
  moment would be pinned. Compare the pinned key ids with the catalogue's owners out of band where that matters.
- [L6] **Revocation reaches a workspace at its next read.** A compromised key stops counting in a relying workspace when it reads
  the list again, at most half the list's interval later while the catalogue is reachable. If the catalogue cannot be reached, the
  list stops counting at the end of its interval (fail closed). Nothing pushes a revocation sooner; read it again from Settings →
  Trust and signing.
- [L6] **No transparency log.** A catalogue's trust lists are signed and numbered, and a relying workspace refuses an older one.
  But no public log of every list a catalogue issued is kept, so a catalogue that showed different lists to different readers would
  be seen only by readers comparing them.
- [L6] **A catalogue vouches for keys, not conduct.** A vouched key says who signed an XO. It says nothing about whether the XO is
  right; that is what reviews, scores (X6) and a workspace's own tests are for.

## The protocol beyond one registry (X20)

- [X20] **Mirrors sync when asked.** A catalogue mirrors a source when an owner or admin syncs it (at most 200 archives a sync);
  nothing syncs on a schedule, and a source does not push. Removing a mirror keeps what it brought in.
- [X20] **Commercial XOs are not mirrored.** A source's paid XO answers 402 without a license, so a mirror reports it as refused;
  its license is bought from the source (X5), and a mirror does not resell it.
- [X20] **Federation is discovery only.** A catalogue's peers are listed in discovery (`/registry/v1/info`); XO does not resolve an
  unfamiliar namespace through them on its own, and replicates no metadata between peers. There is no inter-marketplace trust
  import beyond what every fetch checks (hashes, Merkle root, signatures under the reader's own keys).
- [X20] **Bundles and delta transfer are not built.** A "bundle" is an XO that depends on others (X23); there is no bundle-level
  royalty split (each XO in it is licensed on its own, X5). Archives are fetched whole: no chunked, resumable, delta or streaming
  fetch (XO_PROTOCOL §9.3–9.4), and no CDN or peer-to-peer fetch.
- [X20] **Conformance per role, as XO implements them.** The suites cover the Registry (black-box over HTTP), Distribution client,
  Loader and Benchmark Engine roles. There is no Compiler or Runtime attestation suite, and no Extended or Enterprise class claim
  (§4.1): the instance publishes its own suite results, per role, at `/registry/v1/conformance`. The registry suite's immutability
  check needs a publish token and leaves a probe package in the catalogue it checks.

## Licences, royalties and payouts (X5)

- [X5] **No blockchain; the instance is the party you trust.** Payment goes through a payment provider (Razorpay, or test payments
  for trials), settlement is a hash-chained double-entry ledger kept with the catalogue, and a licence is a DSSE envelope signed
  with the instance's governed key. The chain shows an edited, removed or reordered entry; it does not stop the instance's operator
  from rewriting the whole ledger, and nothing outside the instance anchors it.
- [X5] **Payouts are recorded, not sent.** XO works out what each contributor is owed, to the paisa, and records a payout made by
  bank transfer with its reference; it does not move money to contributors (no Razorpay Route or payout API is called). A refund
  reverses the sale in the ledger; the money is refunded in the provider's dashboard (or arrives as Razorpay's refund webhook).
- [X5] **Licences gate fetching, not running.** A commercial XO's archive is served only with a paid licence's key, from no more
  workspaces than its seats. Revoking or refunding stops new fetches and updates; an XO already installed on the buyer's instance
  keeps working there, and what the licence allows (redistribution, derivative works, training on outputs, jurisdictions) is stated
  in the signed licence, not enforced by the buyer's instance.
- [X5] **One currency per price; no tax.** Each XO has one price in one currency; no conversion, no GST or VAT, and no invoice for
  the buyer (plan invoices are O5's). The platform fee (`XO_REGISTRY_PLATFORM_BPS`) is the same for every sale on the instance.
- [X5] **Buyer identity is the reading token.** An order records the registry token it was made with and the licensee name the
  buyer gives; the licence names that licensee as stated. A public catalogue's orders carry no token.

## Independent verification of scores (X6)

- [X6] **Certification comes only from a challenge.** A score the publisher publishes is self-reported, whoever's key signed it; a
  score is certified only when one of the catalogue's verified runners measured it in a challenge. There is no way to commission a
  certified score without one.
- [X6] **The tolerance rule is fixed.** A challenge is upheld when the claim and the re-run on its own tasks differ by more than the
  catalogue's tolerance in either direction, or when the XO scores more than that below its claim on the challenger's set; the
  revision is the lower of the two re-measured scores. There is no arbitration track (XO_PROTOCOL §19.7) beyond the owners ending a
  challenge whose set is invalid, and no appeal flow: a new challenge is the appeal.
- [X6] **No bonds or payouts.** SPECIFICATION §3.4's stakes and slashing are not built (ADR 0096, no blockchain). The consequence
  of a false claim or a bad-faith challenge is the public record, not money.
- [X6] **Independence is the catalogue's judgement.** A runner is verified because the owners registered its key; XO checks only
  that it is not the key that signed the disputed score. Two runners run by the same organisation are not detected.
- [X6] **One catalogue, one model at a time.** Scores, challenges and records are per catalogue; a challenge is re-run on the
  claim's host model, which must be one of the runner workspace's selected models. The challenger's set is asked up to
  `XO_SUITE_MAX_TASKS` tasks (chosen evenly across its categories), like any suite run.

## Searching XOs by what they can do (X19)

- [X19] **Words, not embeddings.** Search ranks by BM25F over what each XO is built from (capabilities, domain, scope, tags,
  decisions, knowledge, test categories, workflows), with words reduced to a simple English stem. It finds "acquisitions" from
  "acquisition", not "takeover" from "acquisition": there are no synonyms and no embedding model (SPECIFICATION §9 describes
  embeddings; none is bundled until one measurably does better). Words in other languages match only as written.
- [X19] **One workspace.** It searches the workspace's own registry; the hosted registry (X4) is not searched. An XO whose archive
  was not kept is found by its manifest only.
- [X19] **Trust and fit are this workspace's.** Trust counts only what this workspace can check (its keys, its model runs,
  publisher runs); fit is measured against the primary model selected in Settings, and is not measured when none is.

## Dependencies between XOs (X23)

- [X23] **One version of each.** A workspace has one active version of each XO, so the resolver chooses one version of every XO an
  install needs, such that every range holds at once, including the ranges the XOs already installed state. Two XOs that need
  incompatible versions of a third cannot both be installed; the second is refused, naming the ranges. There are no side-by-side
  copies per dependent.
- [X23] **Where versions come from.** The API resolves against the workspace's own registry (packages with a kept archive); the
  CLI (`xo install`) against what is already in its `--store`. The hosted registry of X4 is not a source yet.
- [X23] **Bounded search.** The search tries the newest versions first and goes back when a choice rules out every version of
  another; it gives up, saying so, after 20,000 choices. It does not learn from conflicts, so an unusually entangled graph can be
  refused although a solution exists; `relock` after narrowing a range is the way out.
- [X23] **Locks.** A lock is written for each XO installed with its version, next to its files, and kept when it is uninstalled.
  Following a lock takes exactly its versions, checked by content hash; a lock that no longer installs (a version gone, a changed
  package, a new need) is refused, never silently re-resolved. Removing an XO that another one requires needs `force=true`.

## Inbound webhooks (C5)

- [G9] `POST /hooks/:hookId` verifies Stripe, Slack, GitHub, Shopify, Razorpay, Svix and XO's own signatures over the exact bytes, refuses a delivery older than 5 minutes where the scheme carries a time, and accepts each event id once for 7 days (`apps/api/test/inbound-hooks.test.ts`). Each scheme is tested against signatures computed as the provider documents them, not against the providers themselves. A delivery starts a workflow XO built from a goal; it does not yet pass the delivery's fields into the run as inputs.
