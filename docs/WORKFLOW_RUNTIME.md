# Workflow runtime (`@xo/workflow-runtime`, `xo flow`)

A durable, resumable runner for Workflow IR 1.0. Unmeasured: no load, latency, or accuracy numbers exist for it.

## Try it (no network, no API key)

`npm run build && sh examples/workflows/refund-desk/run.sh` validates, reports, runs a deterministic refund workflow, replays the same event
(not re-executed), and shows an undecidable case escalating. The CLI command is `xo flow` (the name `xo workflow` already belongs to the older composer).
`xo flow run` exit codes: 0 completed, 2 escalated or waiting, 3 failed or refused.

## What it implements

Decide (tree, rules, formula, lookup), branch, act, compensate, escalate, extract (structured passthrough; free text only via an injected
`Extractor`), timer waits, retries with backoff and jitter, per-connector circuit breakers and concurrency limits, authority ceilings, a kill switch,
a whole-run wall-clock cap, dry-run, approvals, event waits, `forEach`, per-connector rate limiting and a dead-letter store (sections below). A workflow that
needs a feature the runner was not given (for example `wait_event` without an event inbox) is refused whole at construction.

## Journal

`<runs>/<runId>/journal.jsonl`: append-only, fsynced per entry, each entry hashes the previous one. State is rebuilt by replaying it. A torn last line
from a crash is dropped and repaired; any other break is `JournalCorruptError` and the run is not resumed. This journal is the run ledger; folding it
into the desk `HashChainLedger`, bounded in-memory windows and segment recovery are **not done**.

## Guarantees

- **At-most-once acceptance:** a run id (or dedupe key) creates its directory atomically; a second start returns the existing state with `accepted:false`.
- **Recorded outcome before the next step:** `call_intent` is durable before an external call, `call_outcome` after it and before anything depends on it.
  After a crash, a recorded outcome is reused and never re-called.
- **An intent without an outcome is settled before anything is sent again** (see "Duplicate-call window" below): what happens depends on what the destination
  can guarantee, and an unattested destination is treated as one that cannot dedupe. When a call is re-sent it uses the **same** external idempotency key
  (derived from workflow, step and rendered key). Journal write failures propagate as crashes, not as step failures.
- **Fail closed:** undecidable, missing-fact, ungranted, unresolvable-key, over-ceiling, kill-switched and timed-out cases escalate or refuse; nothing defaults.
- **Compensation:** on `onError: compensate`, completed write steps with a declared `compensatedBy` are undone in reverse completion order; if any
  completed write has none, or an undo fails, the run **escalates and names what could not be undone**. Irreversible steps cannot be undone.
- **An unknown outcome is never failed or compensated** (ADR 0031): when a connector step ends with a call that was sent but has no recorded outcome,
  the run escalates (`EFFECT_UNKNOWN`) whatever its `onError` says, because the call may have taken effect: failing would report nothing happened, and
  compensating would undo the steps before it while leaving this one possibly done.

## NOT guaranteed (read this)

- **Not exactly-once, and never claimed to be.** Exactly-once against an arbitrary external system is impossible: after a crash or timeout the runner cannot know
  whether the destination acted. What is guaranteed is described precisely under "Duplicate-call window"; the residual risk is named there and surfaced by `xo flow reconcile`.
- One driver per run needs the lease: with `lease` set, every write is fenced by the run's lease. `LeaseAuthority` with `crossProcess` (ADR 0031)
  arbitrates it across processes sharing one filesystem with a per-run lock file; without it, two processes driving the same run directory can race.
  Operations of one runner on one run share its lease; it is released by the last of them.
- The journal detects tampering after the fact; it does not stop a user with disk access from deleting a whole run directory.
- Timers need `tick()` to be called; there is no scheduler daemon yet.
- Authority ceilings and the kill switch are checked in the runner only; they are not a substitute for upstream controls.

## Human approval (section D, backend only)

An `approve` step parks its run and builds an `ApprovalRequest`: the case (step inputs), evidence fields the author named, the decision trace
(rules fired by upstream decide steps), the connector operations that depend on the step (the proposed actions), whether edits are allowed, and an
expiry. Delivery: an `ApprovalSink` callback; `directoryApprovalSink(dir)` writes `<approvalId>.json` atomically for a frontend or poller.
Webhook and SMTP delivery for approvals are **not built**, and there is **no HTTP route yet** (the `/v1/approvals` surface is section F). The runner
API a frontend will sit behind is `listApprovals()`, `getApproval(id)` and `decideApproval(runId, signedDecision)`.

A decision is `approve`, `reject` or `edit_and_approve`, signed with the reviewer's Ed25519 key over the canonical decision payload. The runner refuses, and
changes nothing, on: unknown or revoked reviewer, bad signature (including a flipped action), a decision bound to another run/step/approval, a reviewer
with no permitted role, edits that are not allowed or do not match the declared output type, an expired request, or a second decision. Roles are
`publisher, reviewer, installer, auditor`; **auditors are read-only and can never decide**, even if a workflow lists the role. The approval id is
derived from workflow, version, step and run, so a decision cannot be replayed on another run. The accepted decision, reviewer, role and signature
are written to the journal, so audits can re-verify it. **Timeouts escalate (`APPROVAL_TIMEOUT`); no code path approves by default.** A rejection
completes the step with `decision: rejected` (downstream `runIf` decides what happens); extra edit outputs are `null` on rejection.

Limits: the reviewer registry is a static in-process list (a trust-policy file loader comes with section G); key custody, rotation and revocation
distribution are the operator's job; one process per run still applies.

## Determinization controls (section E, partial)

- **Structured-first routing:** an `extract` step with `structuredFirst` and a complete, valid `structured` input makes **zero model calls**
  (tested). Free text goes through the injected extractor once; validated results are memoized on disk by the normalized case (whitespace collapsed),
  so an identical case never re-invokes the model. A damaged or invalid memo entry is a miss. Not measured: hit rates on real traffic.
- **Shadow mode** (`shadow: true`, `xo flow run --shadow`): everything decides, **no connector call is made**, each would-be action is journaled as
  `shadow_action`. `xo flow compare` reads human decisions from a CSV and reports agree / disagree / deferred (the workflow escalated) / missing, with
  agreement among cases it chose to decide. It describes only the cases supplied; it is not an accuracy claim.
- **Authority limits:** per-workflow ceilings (IR `authority`), a kill switch, and persisted daily caps on side effects and on model calls (`UsageCaps`).
  All fail closed: an unreadable counter file escalates (`CAPS_UNAVAILABLE`), an exhausted cap escalates (`DAILY_CAP`). Spend in currency is not tracked,
  only call counts. Caps are per directory and single-process.
- **Promotion loop** (`proposeRules`, `validatePatch`, `signPatchAcceptance`, `applyPatch`): learns from logged human decisions, **never auto-applies**.
  It proposes single-condition rules (equality, `<=`, `>=`) with support at least 5 and zero counterexamples, validates them against **every** logged case,
  and only a trusted publisher's verifying signature over the exact patch lets `applyPatch` return a new workflow version (patch+1, learned rules first,
  full IR validation re-run). The live component is never mutated, and the result still has to be packaged, signed and installed. Limits: one output
  field, no multi-feature interactions, learned rules may only read workflow inputs of the same name, the CLI is `xo flow promote propose|accept|apply` (below),
  and nothing is measured on real data.

`xo flow promote propose <workflows.json> --workflow --runs --approve-step --step --output-field --out <prefix> [--min-support 5]` logs the human decisions from the runs
directory, proposes rules, shadow-validates them against every case and writes `<prefix>.patch.json` and `<prefix>.cases.json` (exit 2 if validation fails; it never applies
anything). `accept --patch --key <publisher.pem> --reviewer <id> --out` signs exactly that patch. `apply <workflows.json> --patch --cases --acceptance --reviewers <reviewers.json>
--out <new.json>` writes the next version **only** when the signature verifies against a trusted, non-revoked `publisher` in the reviewers file; there is no flag that skips this.
Tested against: missing acceptance, a signature by another key, a signer who is not a publisher or is revoked, and an acceptance for a different patch. Agreement with past cases
is not a measure of accuracy on new ones: not yet measured.

## Rate limits, dead letters, event waits, `forEach`, journal segments

- **Rate limits** (`--rate-limit bank=2:5,slack=1`, per connector id: calls/second, optional burst): a token bucket with an injected clock. A call that would wait longer than its own
  step timeout fails `RATE_LIMITED` (transient, retried by the step's policy); otherwise it waits its turn. Limits are **per process**: two processes sharing a destination each
  have their own bucket. Unknown connector names, duplicates and non-positive rates are startup errors.
- **Dead letters** (`<runs>/dead-letters/`, `xo flow dead-letters --runs <dir>`): every step that ends failed or escalated is recorded (code, attempts, disposition, request hash;
  never the arguments) in addition to the escalation/failure, never instead of it. If the store cannot write, the error propagates and the run resumes from its journal; the failure
  is not dropped. The CLI only lists; nothing is replayed from it automatically.
- **Event waits** (`wait` with `for: {kind:'event', name, correlationKey}`; `POST /v1/events` with the `event` scope; `sdk.sendEvent`; `xo flow event`): an event is addressed by name and
  the value of the run's correlation input. Buffered until a run waits (TTL 7 days), deduplicated by the sender's `eventId` (also after consumption), consumed by exactly one run,
  claimed under the run's identity before it is journalled so a crash is recovered by the same run asking again. The payload is untrusted: flat scalars, 16 KiB, and it must
  match the step's declared outputs or the run escalates `EVENT_INVALID`. A timeout escalates (`EVENT_TIMEOUT`) or fails per `onTimeout`. The file inbox relies on atomic rename
  on one host. Not guaranteed: ordering across events, or delivery to a run that never waits.
- **`forEach`**: the parent run is a coordinator; each item is its own run (id derived from parent and index), with its own idempotency keys and approval identities
  (`item.index` is part of both). Concurrency is bounded. The parent completes only when every item completed; if any item escalated it escalates (`ITEMS_NEED_ATTENTION`); an item
  that failed outright fails the parent. A failed item never stops or rolls back the others. Items must be flat objects of scalars.
- **Journal segments**: the active journal seals into `journal.NNNNNN.jsonl` at 4 MiB (`segmentBytes`); the hash chain runs across segments, so a removed, reordered or edited
  segment is a hard error on read. Appending reads only the newest entry; `RunStore.window(runId, n)` reads only the newest `n` entries (it checks each entry's hash and the links
  inside the window, not the link back to genesis; use `read` for full verification). The store caches at most 1024 run tails (LRU) and holds no queue entry for an idle run.
  `read` and replay still load the whole run: the bound is on appends and on `window`, not on a full replay.

## Approvals, packages, linking, single writer

- **Delivery.** `--approval-dir <dir>` writes each new request as a file; `XO_APPROVAL_URL` + `XO_APPROVAL_SECRET` POSTs it signed (`X-XO-Approval-Signature: sha256=<hmac>`, `X-XO-Delivery: <approvalId>` for the receiver to
  dedupe; https only, loopback http allowed; no redirects; 3 attempts with backoff; 4xx other than 408/429 is not retried). Delivery is at-least-once. A failed delivery is journaled
  (`approval_delivery` ok:false) and the approval stays pending and listable; it is never auto-resolved. The body carries the case and its evidence, so point it only at an endpoint you trust with that data.
- **Reviewer trust policy** (`--approvers <reviewers.json>`, also used by `xo flow promote apply`): strict. Unknown fields, bad roles, duplicate ids, empty lists and keys that are not Ed25519 are errors.
  Without it a workflow with an approve step is refused at start.
- **`xo flow approvals list|get|decide`** (`--workflow --runs --approvers`; `decide` also `--approval --reviewer --key --action approve|reject|edit_and_approve [--edits] [--comment]`): the decision is signed with the
  reviewer's own key on the machine running the command and verified by the runner exactly as over HTTP (wrong key, unknown reviewer, replay all refused; nothing changes).
- **Package audit.** `xo install`, `verify`, `publish`, `run` and the flow `--bundle` loader already refused without a trust policy (tested before this branch). New: under an enforcing policy `xo install` refuses
  a root whose resolved dependency was admitted without verification (`PACKAGE_DEPENDENCY_UNTRUSTED`; found by probing: before, a signed root was recorded `trusted` over an unsigned dependency).
  New: `xo list --store <dir>` shows how each package was admitted and exits 1 if any was not admitted as trusted. There is no `xo update` (install the newer version, then `xo uninstall` the old) and no `xo remove` (it is `xo uninstall`);
  `xo uninstall`, `lock`, `diff`, `fingerprint` take no trust decision. `xo list` reports the verdict recorded at install, it does not re-verify.
- **Cross-XO linking.** `xo flow link` links workflows and connectors; `xo flow link-artifacts --kind tree|knowledge|safety` links items by id: identical = overlap, differing = the declared `--order` decides, else blocked (exit 2,
  nothing written; for safety rules the message says not to run the set). Not done: detecting contradictions between DIFFERENT ids (needs semantic comparison), and linking inside the compiler (EIR) rather than between exported items.
- **Single writer.** `run`, `event`, `approvals decide` and `serve` take `<runs>/.xo-writer.lock` (pid, host). A second process on the directory is refused; a dead holder's lock is taken over; a lock from another host is never taken over.
  Advisory, one host only; it is not a distributed lease (the `serve` lease authority still covers multiple runners inside one process). A reused pid can make a stale lock look live: delete the file named in the message.

## Anchoring and embedding

`xo flow run|event` and `xo flow serve` take `--anchor-file <path>` (must be OUTSIDE the runs directory; checked) and/or `XO_ANCHOR_URL` + `XO_ANCHOR_SECRET` (HMAC-signed POST, https or loopback,
secret of at least 16 characters). They use the sinks of the desk ledger (`docs/AUTOMATION_OPERATIONS.md` section 4). An anchor `{runId, seq, hash, at}` is published every 25 journal entries and
on run end, escalation, approval decision, received event, connector outcome and ambiguous effect. A sink that fails or does not answer in 5 s is counted and printed as a warning; it never
stops a run. `xo flow verify-anchors --runs <dir> --anchors <file>` fails (exit 1) if a journal is shorter than an anchored position, has a different hash there, is corrupt, or its run was
removed; no anchors at all is also exit 1 (nothing was verified). **Limits:** entries after the last anchor can be cut back undetected; an anchor is only as trustworthy as its sink (an attacker who
can edit the sink can edit the anchors); anchors are published synchronously, so a slow sink slows the run by up to the timeout per anchored entry.

`xo flow validate|report` accept `--bundle <package.xo|dir>` and then check the package (integrity, trust policy, workflow validity) before reporting; `--bundle` and a loose file together are refused.

Embedding as a library: `examples/host-app-demo/embed-workflow.mjs` defines a workflow as data, wraps your system as a connector, runs it durably with anchors and verifies them, offline
(smoke-tested by `packages/workflow-runtime/test/embed-example.test.ts`).

## Explain and audit export (section G, partial)

`xo flow explain <workflows.json> --workflow <id> --runs <dir> --run <runId> [--json]` rebuilds a run from its hash-verified journal: inputs, the steps that ran or were
skipped, extracted facts, rules fired, the source provenance the compiler recorded on each step, every connector call with request hash, response hash, duration and idempotency key,
approvals with reviewer and role, escalations, and the total model calls (0 on a deterministic path). Call hashes are journaled for new runs; older journals show `-`.
It reads the journal and the workflow document only; **it does not recover which package nodes justified a decision beyond the `provenance` strings the compiler put on steps**.

`xo flow audit-export ... --run-ids a,b --key <pem> --out bundle.json` writes a signed bundle: the journal slices, workflow id/version and the SHA-256 of the workflow component bytes,
the operator's connector grants, an optional manifest and load receipt, a Merkle root over run head hashes, and an Ed25519 signature. `xo flow audit-verify bundle.json --pubkey <pem>`
re-checks the signature, the root and every hash chain with nothing else (exit 3 on any problem). Key management is the operator's job.

The same explanation is served for a run of a workflow built from a goal: `GET /workspaces/{id}/constructed-workflows/{id}/runs/{runId}/steps`
(a batch lists its items, each a run of its own read the same way). Since RT17 it also carries, per step, `method` (how a decide step decided:
`rules`, `formula`, `lookup` or `tree:<id>`, from the declaration), `model` (the model that answered a model step, as the host reported it and
the journal kept it), `failure` (the code a step stopped or was held with), and for one item of a batch, `batch` (its run, place and item).

## Runtime roadmap R1 to R3: accepted (RT17)

The runtime roadmap's first three items are proved through the API, on both paths a customer reaches, by
`apps/api/test/runtime-r1-r3-acceptance.test.ts`:

| Item | What it promises                                              | The capability run (`POST /executions`)                                                                                                                                                                                  | The engine (an approval workflow built from a goal)                                                                                                                                                                                                    |
| ---- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1   | Execution metadata on every step; one strategy decision point | The record keeps `strategy` (the binding's implementation class the decision point chose), the contract and binding ids, the graph and contract digests, the source nodes and the initiator                              | Every step's type is its declaration's, never chosen at run time; each records its attempts, rules fired, how it decided, each call's digests and idempotency key, and who decided an approval, read from the verified journal                         |
| R2   | Inputs refused against their contract                         | An input the contract's schema refuses (a wrong type, a missing field) fails with `XO_RUNTIME_CAPABILITY_INPUT_INVALID` before any strategy runs                                                                         | A request with no amount is given no stand-in: the rules refuse to compare nothing, and the request is held for a person. A run's own inputs are checked against the workflow's declared inputs before it starts (`RunInputError`, the engine's tests) |
| R3   | Confidence and authorisation gating                           | An automated capability below the 0.7 floor is refused (422) and leaves no record; a low-confidence one a person decides is held for them; one needing a permission nobody granted is refused (403) and leaves no record | A request above a band waits for a person; someone without the right to decide (a Viewer) cannot move it, and nothing is recorded for it until someone who may decides                                                                                 |

The engine has no confidence number of its own to gate on: a model's answer is held for a person when it is outside its declared contract,
unsupported by its source, or the model says it is not sure (ADR 0055, ADR 0094), not when a score is low.

## Duplicate-call window (what is guaranteed, what is not)

The journal is a transactional outbox: `call_intent` is durable **before** an external write is sent and `call_outcome` after. The window is an intent with no outcome
(the process died mid-call, or the call timed out). Before a write is sent again the runner **settles** that earlier attempt according to what the destination can
guarantee. That is a property of the _system at the other end_, so the operator states it per operation next to the grant, in the `--policy` file:

    "connectors": { "bank": { "grant": ["pay", "find"], "idempotency": {
      "pay": { "mode": "supports_lookup",
               "lookup": { "operation": "find", "args": { "id": "{arg.order}" }, "foundWhen": { "field": "found", "equals": true } } } } } }

| Attested mode                                | After an unknown outcome the runner…                                                                                                                                                                                                               | Residual risk                                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `supports_key`                               | re-sends under the **same** key; the destination deduplicates                                                                                                                                                                                      | the destination's dedupe window/semantics; a destination that claims this and does not                                                          |
| `supports_lookup`                            | **asks the destination first** (a declared, granted read; `{key}` and `{arg.name}` are substituted, URL-encoded). Found → adopts the answer and does **not** write. Confirmed absent → writes. Lookup fails or cannot be filled in → **escalates** | eventual consistency (a lookup that lags the write); the lookup's result must expose the step's declared outputs or the step fails `BAD_RESULT` |
| `none` (the default for anything unattested) | **never writes again automatically**; escalates `AMBIGUOUS_EFFECT` with the connector, operation, journal time and idempotency key                                                                                                                 | the effect may or may not have happened; a person must look. This is real work, not a guarantee                                                 |

Built in: the file connector's create-only write is `supports_key` (a repeat is a no-op, different content is refused). Every other connector is `none` until the operator attests.
A failure that **proves nothing was sent** (connection refused, DNS failure, TLS certificate rejected before the request is written) is journalled `call_not_sent` and is retried
automatically in every mode; a timeout or a reset mid-exchange is _not_ in that class. Attestations are validated when the host starts: an unknown operation, a lookup that is not a
declared and granted read, or a malformed `foundWhen` refuses to start.

`xo flow reconcile --runs <dir>` reads the journals (it calls nothing) and lists every external write that is `pending` (resume the run), `ambiguous` (a person must check the
destination) or `resolved` by lookup/same-key re-send. Exit code 1 means something needs attention, so it can run from cron.

**What is tested:** for each of the three modes, a crash before and after **every** journal append of a two-write workflow, restarted over the same external system, asserts the
destination never sees a second effect for any item, that `supports_*` runs always complete with every item effected once, and that `none` runs either complete or escalate
`AMBIGUOUS_EFFECT` (and that reconcile flags it). Plus in-process timeouts after the effect, a lookup that confirms absence, a lookup that fails, and attestation validation. This is a
fake destination: it shows the runner's logic, not any real system's behaviour. **Not covered:** two runners driving one run directory (item 9), a destination that lies about its
guarantees, side effects outside connectors (compensation by a person), and the journal being deleted wholesale.

## Running a signed package (`--bundle`)

`xo flow run`, `xo serve` and `xo flow resolve` accept `--bundle <package.xo | directory holding exactly one .xo>` instead of loose files. The workflows and decision trees are then read
from the **verified package**: it unpacks, its structure, component hashes and Merkle root validate, the operator's package-trust policy (the same one `xo install`/`verify` use) accepts it, and
the workflow component is validated against the trees that package ships. **With no trust policy configured this fails closed**; `XO_TRUST_MODE=development` is the only way to run an
unverified package, and every run says `trust: unverified [mode=development]` and prints the development warning. `--bundle` cannot be combined with `<workflows.json>` / `--trees` (it
would be unclear which workflows the signature covers). `xo serve --bundle` also backs `POST /v1/loader/resolve` and `GET /v1/receipts` with the package.

`xo flow resolve --bundle <pkg> --family <name> [--capabilities chat,tool_use] [--json]` prints what that host would get (level, consumed and skipped components with reasons, how the
package's workflows negotiate on a model-free runner). It calls the same `resolveForHost` function as the HTTP endpoint, and a test asserts the two answers are identical.

**Not done from this item:** anchoring the new journal with the existing ledger anchoring, the "embed in your app" example, and `xo flow validate|report --bundle`.
