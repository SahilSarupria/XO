# Workflows (the Workflow entity)

A **Workflow** (`wfl_…`) is one piece of work a person asked XO to do: "send each client their certificate", "ship a
release". It is durable, has versions, and remembers the conversation it was asked in. It is not an XO (nothing is
installed when you create one) and not a conversation (deleting the conversation keeps the workflow). Decisions: ADR 0032.

## The lifecycle a client shows

| Lifecycle                            | Meaning                                                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `draft`                              | The current version has not been checked (no READY certificate yet).                                                                              |
| `ready`                              | The current version has a READY or READY_WITH_CONDITIONS certificate. Every start checks it again.                                                |
| `awaiting_approval`                  | A run is waiting for a person's decision.                                                                                                         |
| `running`                            | A run is in progress, including one waiting on a timer.                                                                                           |
| `paused`                             | New starts are held: the workflow, or the whole workspace, is paused.                                                                             |
| `needs_attention`                    | The latest run escalated to a person (for example, a connector outcome XO could not confirm).                                                     |
| `completed` / `failed` / `cancelled` | How the latest run of the current version ended. A run that was undone (compensated) counts as `cancelled` after a cancel and `failed` otherwise. |
| `partially_completed`                | The latest run was a batch in which some items completed and the others failed (UW-7).                                                            |
| `archived`                           | Put away. Hidden from lists and cannot start; history and runs are kept.                                                                          |

The lifecycle is worked out from the stored facts every time it is read. No second copy of it is stored.

## The API

All paths are under `/workspaces/{workspaceId}`. The API document (`GET /openapi.json`) has the details.

| Call                                                         | What it does                                                                                                                                                                 | Permission                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `POST /workflow-entities`                                    | Create from `{ compilationId, goal }` or `{ definitionId }`. Add `conversationId` and `messageId` to link it to your conversation; without a goal, that message is the goal. | author                             |
| `GET /workflow-entities`                                     | Compact summaries, newest first. Supports `limit`, `cursor`, `lifecycle`, `archived=true` and `conversationId`.                                                              | read                               |
| `GET /workflow-entities/changes?cursor=&wait=`               | What changed since the cursor. Use `wait` (up to 25 s) to long-poll.                                                                                                         | read                               |
| `GET /workflow-entities/{id}`                                | Lifecycle, versions, runs, pending approvals and history.                                                                                                                    | read                               |
| `PATCH /workflow-entities/{id}`                              | Rename (`expectedRevision` optional).                                                                                                                                        | author                             |
| `POST …/{id}/versions`                                       | Add a version (for example after recompiling). Anything you leave out stays as it is.                                                                                        | author                             |
| `POST …/{id}/pause`, `resume`, `archive`, `restore`          | Change the flags.                                                                                                                                                            | author                             |
| `POST …/{id}/readiness`                                      | Issue a readiness certificate for the current version.                                                                                                                       | author                             |
| `POST …/{id}/runs`                                           | Start the current version. XO presents the latest certificate for it.                                                                                                        | author                             |
| `GET …/{id}/runs`, `GET …/{id}/runs/{runId}`                 | Runs of every version, and one run with its verified decisions.                                                                                                              | read                               |
| `POST …/{id}/runs/{runId}/approvals/{approvalId}`            | Approve or reject a waiting step.                                                                                                                                            | review, and a recent sign-in       |
| `POST …/{id}/runs/{runId}/cancel`                            | Cancel a run, a batch or one item of a batch (`docs/EFFECTS.md`).                                                                                                            | author                             |
| `POST …/{id}/runs/{runId}/effects/{step}/reconciliation`     | Record what happened to a call whose outcome is unknown. Never re-sends.                                                                                                     | review, and a recent sign-in       |
| `GET /intelligence/conversations/{conversationId}/workflows` | The workflows started from one of your conversations.                                                                                                                        | read, and you own the conversation |

**Starting a run.** An `Idempotency-Key` makes a retried start the same run. The same key with a different input is refused (422
`XO_IDEMPOTENCY_KEY_REUSED`) and starts nothing. A start is recorded in the audit trail before anything about the run is written; when it
cannot be recorded, the start is refused (503 `XO_AUDIT_UNAVAILABLE`) and nothing is sent. Both apply to every start of a generated workflow
(the Workflow entity, the definition route, a schedule, a webhook and a standing approval).

**Every run in a workspace (S1-0).** `GET /workspaces/{ws}/runs` lists every top-level run on the workflow runtime, across Workflow
entities and runs started on a generated definition directly, newest first and paged (`limit` 1–200, `cursor`). Each run names its
definition, the compilation and compiled workflow the definition came from, its workflow and version when it has one, a display name, the
engine's state, open approvals, when it started and who started it. Item runs of a batch are not listed; their batch is. Studio's Activity
and a workflow's "Right now" read it. It needs `read`, and is not audited (it reads only what each workflow's runs list already returns).

A typical thin client does the following:

1. Fetch a page with `GET /workflow-entities`. Keep its `changesCursor`.
2. Loop on `GET /workflow-entities/changes?cursor=…&wait=25`. When a change names a workflow, re-read that workflow.

## Batch preview and approval (UW-8, ADR 0046)

Before a run that can send or change things, prepare a preview (`POST …/generated-workflows/{id}/previews` with the input and
certificate). It shows exactly what each item would do, with each call's arguments and the account it would send as, and sends
nothing. Items that would stop for a person, or that cannot be shown exactly, come first. Someone with the review role (and, in
production, not the person who prepared it) approves the preview by its `root`. Start with `batchApprovalId`: the start is refused
if anything changed since the approval, and each call must equal what was approved. The approver names the steps a person does that the
approval also decides (`presignSteps`; the preview lists them as `stepsToApprove`); every other such step waits for a person in each item
(ADR 0051). The approval is used once; starting again with it returns the same run. In production (`XO_RUN_APPROVAL=required`) a
run with effects cannot start without one.

A schedule may name the confirmed list or pairing its items come from (`schedule: { everyMinutes, certificateId, items: { connectionId,
proposalId } }`; it replaces the `forEach` input). In production, a slot of a workflow that can send or change things prepares the batch
preview as the person who set the schedule and sends nothing; it waits in the Inbox, and the slot records `preview prepared (pvw_…)`. One
slot gives one preview, however many instances fire it. In development a slot with an item source builds its items and starts.

## Standing approvals (UW-16b, ADR 0051)

A standing approval is a signed policy: one person proposes, someone else approves, and from then on runs that stay inside its bounds start
without a per-batch approval. Each run still gets its own preview and its own batch approval (minted from the policy, signed as the
approver), so every batch check (start, each call, argument for argument) still runs.

- **Propose** (`POST …/standing-approvals`, author role, a person): the workflow, the certificate, where its items come from (a confirmed
  source, or an exact input), `limits` (items per run, items and runs per day, week or month in UTC, excluded rows), the triggers
  (`manual`, `schedule`), who it starts as, and up to 90 days of life. It prepares a sample preview of today's items. Every argument a
  write or irreversible step takes from an item is pinned to the values in the sample unless named in `mayVary`; an irreversible step
  keeps at least one pinned. The view shows counts of pinned values, never the values, and a `policyDigest`.
- **Approve** (`…/approve`, review role, recent interactive sign-in, a person; an API key or service is refused): by the digest shown.
  Not the proposer and not the person it starts as. When separation is off and nobody else may review, a self-approval is allowed and is
  shown as `selfApproved` everywhere. The sample must be under 24 hours old.
- **Use**: `POST …/standing-approvals/{id}/runs` (the named person; `Idempotency-Key` makes a retry one run), or a schedule that names
  `standingApprovalId`. Inside the bounds the run starts (201). Outside them (more items, a value or input the sample did not contain, a
  changed binding, a period limit, a revoked or expired approval) the start **falls back**: 202 `{ fallback, reasons, previewId }` and an
  ordinary batch preview waits in the Inbox, showing why. Nothing is sent. A schedule slot records `fell back to a batch approval (…)`.
- **Revoke** (`…/revoke`; a reviewer, the proposer or the approver; no recent sign-in is needed): no run starts under it, and a run already
  started under it makes no further call (read again before each call). `xo instance standing-approvals revoke` does the same with the API
  stopped. An unused batch approval can be revoked too (`…/previews/{id}/approval/revoke`).
- A start that names an approval step the policy did not name still waits for a person at that step.
- **In Studio** (UW-16c): on a workflow's page, after "Check before starting" is READY, "Let this run without asking each time" asks for one
  (pick the confirmed source, the limits, when it may run, how long). It starts with every value fixed to the sample; after the proposal,
  tick the values that may change and ask again (the platform keeps at least one value of a step that cannot be undone fixed). The
  proposal appears in the Inbox for someone else, with the bounds in words, the sample (read-only) and Approve / Ask for changes. A batch
  that came from a run outside the bounds says why ("This run needs your approval because: …"). Settings → Standing approvals lists them
  with use this period, expiry and who approved (and "self-approved"), and revokes with a reason and a confirmation. An approved batch
  that has not started can be revoked from the Inbox.

## The control inbox (UW-12b, ADR 0047)

`GET /workspaces/{id}/control/inbox` (read role) lists everything on the workflow runtime that waits for a person: batch previews
waiting for an approval, approved batches not yet started, approval steps of runs, and calls whose outcome is unknown. Each entry
names the definition, run and step that the acting routes above take; those routes check role, recent sign-in and separation again.
Studio shows these in its Inbox beside the other decisions: a batch with its counts, sending account and items (exceptions first),
approved by the root on screen and then started; a waiting step; a call to reconcile; and cancel, after a confirmation. A Studio start
that needs a batch approval prepares the preview instead and says that it waits in the Inbox.

### Control surface additions (UW-12b, ADR 0052)

- The inbox carries an `etag` (also the `ETag` header). `GET …/control/inbox/changes?etag=…&wait=0..25` returns `{ etag, changed }`
  as soon as the inbox differs from the tag (checked once a second) or the wait ends. The inbox is cached per definition: the batch
  listing by the identity of its folders, each run by the identity of its folder; the cache is rewritten by temp-and-rename and an
  unreadable one is ignored and rebuilt. A read always equals a full walk.
- `GET …/runs/{runId}/evidence?item=n` (read): where the item came from (row, match, document), the approval (batch or standing, who,
  which steps it decided), each step and call with its outcome, whether the run's manifest is intact, and the number of observations.
- `GET …/runs/{runId}/outputs` (read): deliveries, documents and results with their type, access (workspace members) and retention
  (until the workspace is deleted).
- `POST …/runs/{runId}/approvals/{approvalId}/delegate` `{ to, reason, revision? }` (review, recent sign-in): `to` must be able to
  review; only they may then decide the step (403 `delegated`); an admin takes it back by delegating to themselves. The inbox shows
  `assignedTo` and `assignedToYou`.
- `POST …/previews/{previewId}/request-changes` `{ comment }` (review): the preview can no longer be approved (`changes_requested`);
  the preparer sees the comment in the preview and the Inbox.
- The evidence, outputs and delegate routes exist under `/workflow-entities/{id}/runs/{runId}/…` too.

### In Studio (UW-12b, ADR 0052)

- **Inbox**: live (it waits on `…/inbox/changes` and reloads on a change; it stops when the Inbox closes). A step shows who it was handed
  to; only that person can decide it. "Hand to someone else" needs a reviewer and a reason (reviewers are named by display name, never by
  email address). "Request changes" on a batch needs a comment; the batch then says so and cannot be approved. "Why XO is asking"
  opens the evidence in words: the source row, the document and how it was matched, who approved, who decided each step, what was done
  and whether the workflow is the one that was certified. Recipients and cell values are not in it.
- **Pre-start check → runs**: "Show results" lists what a run produced (who can open it, how long it is kept), the evidence, and what XO
  noticed; a person can record a correction (a field, a value and a reason) and propose chosen observations as knowledge.
- **Starting**: when more than one confirmed list could give the items, Studio asks which and prepares nothing until a list is chosen.
  "Preview what it would do" prepares a preview of today's items; it never approves, starts or sends anything.
- **What XO knows** (sidebar): known records, disagreements, packs, a search, changes waiting for review (what each would change and
  how many certified workflows it touches; approving or rejecting needs a reason; a stale change cannot be approved), and the history
  with "Go back to this", which proposes a rollback for someone else to approve.
- **Settings → Operations**: emergency stops (see `docs/runbooks/emergency-stop.md`).

## Learning from a run (UW-11b)

`GET …/runs/{runId}/observations` (read) lists what a finished or running batch taught, derived from its own record: outcomes a person
reconciled, steps a person rejected, tasks marked not done, escalations, rows the confirmed source left out or matched loosely, and
corrections. Summaries are plain words built from codes and hold no cell values. `POST …/corrections` (author) records what a field of
an item should have been (field name, a string, number or boolean, and a reason). `POST …/learning-proposals` (author) turns chosen
observations into a proposed knowledge change set of origin `run-outcome`; the knowledge head moves only when a reviewer other than the
proposer approves it. A correction does not change the source file or the run.

G-4 (ADR 0057): once an owner installs XO's own pack (`POST …/knowledge/packs { "builtin": "xo.run-learning" }`), an approved
correction is used the next time the exact same record is read: the preview shows the corrected value and lists it under
`itemsSource.learnedCorrections` with the claim id, before anyone approves. It passes the executable-use gate like any knowledge;
a proposed correction, or one approved before the pack was installed, changes nothing.

### Decision runs from reviewed rules (G-5b)

A process whose document has a finished rule reading (G-3b, no sentence open) is also a candidate of kind `decisions`: decide each record of a table it touches by those rules. For each fact the rules read, the candidate suggests a column, when exactly one column's words are all in the fact's name (at least two words, or all of the fact's). Composing it (`POST …/compose`, optional body `{ columns: { <fact>: <header> | null } }` to choose others) runs a **decision run** in shadow: every record gets the rules' decision, the rules that decided it, or why it was escalated (a fact no column gives, or a value of the wrong kind). Nothing is done with the decisions. `GET /workspaces/{ws}/decision-runs/{id}` reads one back; audited as `decision-run.completed` (ids and counts). When no column gives any fact the rules read (their facts come from comparing two tables), the candidate is not composable and names the reading for a matching run (G-8).

## Insights from repeated corrections (G-7)

`GET /workspaces/{ws}/generated-workflows/{id}/insights` lists what the corrections across this workflow's runs suggest: "when a field reads this, it should read that", with the number of corrections, runs, records and people behind it. An insight is independent when it is seen on at least 2 different records in at least 2 different runs and no correction of the same reading disagrees. Only an independent insight can be proposed (`POST …/insights/{insightId}/propose`; otherwise 412 `not_independent`). Once a reviewer approves it and XO's `xo-run` pack is installed, the next preview rewrites every field that reads exactly that value, lists it under `itemsSource.learnedRewrites`, and never overrides an exact-record correction. If a person corrects a value an insight rewrote, that insight stops applying at once (ADR 0058).

## Understanding the business (G-5)

`GET /workspaces/{ws}/business-map` (read) builds a process map from what the workspace holds, on each read:

- **Processes**: one per compiled procedure or manual, with its steps (understood or not, effect class), the roles the document states for them, and its evidence (source, section, page).
- **What it touches**: the connected data sources that share the customer's own words with it (the shared words are listed; XO's own label words do not count). A source no process shares words with is listed under `unplaced`.
- **How often**: rows per day from an ISO-dated column of a touched table, else the size of one batch (a confirmed source first), else "not stated".
- **Candidates**, ranked: composable first, then person actions (understood steps × items, per day or per batch; a relative measure), then risk (effect classes, steps not understood, unconfirmed sources), each with its reasons.
- **`notScanned`**: what was not looked at (mailboxes, calendars, chat).

`POST …/business-map/candidates/{candidateId}/compose` (author) composes a candidate through the one compose path, with the goal shown in the candidate (its understood steps, and the item noun of the source it touches). A candidate with no understood step is refused (412) with its blockers. Readiness and a preview a person approves still come before any effect. Audited as `business-map.composed` (ids and counts).

## Privacy

Conversations are private to the person who started them. Anyone who can read the workspace can read its workflows,
because approvers must be able to see what they approve. Only the conversation's owner sees which conversation and
message a workflow came from; everyone else sees `{ "store": "cnv", "linked": true }`.

## Storage

Workflows live in the instance data directory, under `<data>/<workspace>/workflow-entities/`:

- **One immutable snapshot per revision.** Writes are compare-and-swap, and safe across API processes.
- **`changes.log`.** The change feed: append-only, with byte-offset cursors.

Backup, restore and erasure cover workflows with the rest of the data directory (`docs/INSTANCE.md`). Runs stay in the
engine's journal (`generated-runs/`). Each run records which workflow and version it belongs to before its first entry.

## Limits

- **Definitions.** Only generated, certified Workflow IR definitions can be a version today. Authored Studio graphs are not yet
  versions. The composed-workflow runner is retired wherever certificates are required (ADR 0035). It remains only for uncertified
  starts in development workspaces, and it is removed once the Studio execution screens move to the Workflow entity (the rest of UW-12b, W5).
- **Pausing.** Pausing a workflow holds new starts only. To stop a run that is already in progress, cancel it (UW-7, ADR 0033).
- **Sizes.** A workspace can hold up to 2,000 workflows, and each workflow up to 100 versions.
- **Change feed.** The feed is not compacted yet.

## The event that started a run (G9)

A run started by an application's event (`POST /apps/v1/events`) or an inbound webhook (`POST /hooks/{hookId}`) carries that
event's fields: the body flattened to `name.with.dots` (up to 4 levels deep), scalars only, at most 100 fields, values at most
1,000 characters; arrays are left out. A message's subject and body read them as `{event.<field>}` (formats and fallbacks
work as for columns: `{event.data.object.amount:money}`), and the run's record (`GET …/runs/{runId}`) shows them under
`event`. A run started by a person or a schedule has no event: a message that needs an event field is then held with the
reason, never sent with a gap. An event queued behind a run that still waits (RT10) keeps its fields until its own run starts.

## Waiting before sending (G2e)

A goal that says "wait 3 working days, then send" (or "after two days") gives a plan that, once a person approves, waits
before it sends: calendar days, or working days (Monday to Friday), ending at 09:00 in the workspace's time zone on that day.
The moment is worked out when the approval is given and journaled (`plan_wait`), and the run waits on a timer until it
(`wait` with `untilInput`, feature `wait_until`), so a restart keeps the same moment. `GET …/runs/{runId}` shows
`waitingUntil`. The run carries on at the first sweep of waiting runs after that moment (every 5 minutes). A plan waits at most
7 calendar days, or 5 working days; a longer wait is refused at design time with the reason. Public holidays are not yet
skipped (only weekends).

## A dry run before approval (G4)

`POST /workspaces/{id}/workflow-designs/{designId}/dry-run` runs a design in the runtime's preview against the workspace as it is
now: approvals count as given and waits as passed; reads, the model's judgments and drafts are made; every call that would send or
change anything is recorded with its arguments and not made. The answer holds every row (up to 5,000, with the total), every email
exactly as drafted, every change prepared for each row, each call it would place, and `cannotPreview`: in words, exactly what it
could not show (a step needing a model it could not reach, a wait for an outside event, rows an outside read failed for). The
dry run's journal is kept with the design as the record of what was shown.

## Scans and long documents (G2h)

When XO looks for each row's own files by what they say, a scanned PDF or a photo (no text layer) is read by the instance's page
reading, the same tiers a compilation uses (local OCR unless `XO_OCR=off`; a vision model only where the operator allowed it), and
what it read is kept for the workspace by the file's content, so each scan is read once. A step where the workspace's model reads a
row's documents reads the first 60,000 characters of its first three files (12,000 before); a long document goes to the model in
parts of 12,000 characters, each small enough to be masked as one record, and a call carries at most 60,000 characters of documents
and eight rows. A row whose documents run past that is named in the design's points to check.

## Releasing a kind of goal (G2j)

Every design says which kinds of goal it is, read from what its plan does (finding and listing, writing to each record, sending each
record its files, finding who is missing what, a model's judgment, telling your own people, filing, changing another system,
following up, or a workflow composed from procedures), and whether each kind is released in this instance (`trace.release`). A kind is
released only by its own blind set: at least 30 real goals of that kind, labelled by someone who had not seen XO's plans, passing the
agreed rate (`goal-kinds/<kind>` in `evaluation/thresholds.json`, 90% until the owner agrees another). The evaluation harness writes
the release record from such a set (`npm run eval -- --release-goals --set goal-kinds=<dir>`), into `apps/api/goal-releases.json`,
which ships with the build; an operator may point `XO_GOAL_RELEASES` at another. A record that claims a release without the set to
show for it is not honoured. `XO_GOAL_RELEASE_GATE` decides what a design of a kind not yet released does: `warn` (the default) lets
it be approved and says so on the design, `enforce` refuses its approval (412, audited `workflow_design.release_refused`), `off` does
not check. `GET /instance/goal-releases` lists every kind with what it rests on.

## Changing a design (G6)

A design built from a goal is changed without building it again. `POST /workspaces/{id}/workflow-designs/{designId}/edits` takes
the change in words (`{ "instruction": "skip the Pune branch and send on Mondays at 9" }`) or field by field from the editor
(`{ "changes": [...] }`, see `GET .../editor`). XO reads the words itself first, using the rows to tell which column a value such as
"Pune" belongs to (a value two columns hold is asked about, never guessed): leave rows out or keep only some, change a limit ("over
50,000 instead"), order and keep the first N, when it runs, keep as drafts or send, attach files, the subject, a wait before sending
and a reminder to those who do not reply. A request XO does not fully read goes to the workspace's model, which sees the steps, the
email, the column names with what each holds and the request (no cell value); its proposal is checked like any change, and a value
it names must be one a row has. A request is applied whole or not at all.

The change is a new design beside the old one, worked out again (today's rows, the emails it would draft, its cost, its digest), with
`edit`: what each part of the request was read as, each change (a step added, removed or changed; sending, files, subject, wording;
the schedule, the wait, the reminder) and today's rows before and after, naming up to five rows left out or added. It needs approval
like any design. Approving a change of a workflow in use replaces that workflow: the old one records `replacedBy` and starts no more
runs (runs it started finish, a retry included), its pause, sending connection, documents already seen and waiting events move to
the new one, and webhooks and application events that named it start the new one. Approving is refused when that workflow was
replaced by another change since, or while an emergency stop holds it. Each design is approved once (the approval is claimed
exclusively), so two people approving at the same moment cannot install it twice.

## The outcome against the goal (G13)

A finished run of a plan built from a goal says how far it got towards the goal, not only which steps ran: the run view's
`outcome` gives one sentence ("3 of 5 members had their email; 1 bounced; 1 no address."), the measure behind it (emails, changes,
rows sent to a destination, or a report), the rows that fell short grouped by why (bounced, refused, in doubt, no address, held for a
missing field, failed in the other system, left for a person), and what to do next: retry what failed with no effect, correct the
rows in the source and run again (only those get an email; nothing is sent twice), check the other side for what is in doubt, or
put a goal that was fully met on a schedule. An email that bounced is not counted as reached in later runs, and it is not sent again
to the same address.

## What a design will cost and save (G5)

Every design built from a goal carries `trace.estimate`, read from today's rows before anyone approves it: per run, the rows, the
emails, the calls to other systems (look-ups, changes, rows sent on), the model's calls and tokens (eight rows to a judgment call,
each row's values and documents as the judgment would send them) and their cost when `XO_MODEL_PRICES_FILE` prices the workspace's
model, and people's minutes: saved (stated per item: 3 an email, 2 a change, 1 a look-up, 1 to 5 a judgment) and spent reviewing
(a minute a run and ten seconds an item). A design on a schedule says the same per month. After a run, its `outcome.estimate` sets
the estimate beside what the run measured (model use from the run's own record) and says whether it was within 30%.

## Waiting for replies (RT11)

"Email each client a request for their form, and if they have not replied in 3 working days, remind them" sends, then waits
until a moment fixed when the emails went (working days skip Saturday, Sunday and the workspace's holidays, set with
`PUT /workspaces/{id}/settings { "holidays": ["2027-01-26", …] }`), across restarts. When the wait ends XO looks in the workspace's
mailbox messages for a reply to each email (In-Reply-To or References naming it), drafts a reminder in the same thread for each
person who has not replied (an email that bounced gets none), and a person approves the reminders before they go. A reminder is
never sent twice, and a later run does not remind about emails an earlier run sent.
