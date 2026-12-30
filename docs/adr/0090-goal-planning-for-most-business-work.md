# ADR 0090 — Goal planning for most kinds of business work

- Status: accepted (owner direction, 9 Dec 2026: build for every kind of customer; all four kinds of work; triggers; internal alerts)
- Extends: ADR 0089 (from a goal to a workflow of XO's own steps)
- Builds on: ADR 0011 (one engine), ADR 0076 (governed sending), ADR 0087 (governed model access)

## Context

ADR 0089 planned one shape of work: read a list, find each record's files, email each record, after approval. Customers' goals are
wider: totals and rankings, documents that arrive and must be read and filed, checks that each record has what it needs, judgments
that need a model (sort this, summarise that), rows that belong in another system, work that should happen every Monday or when a
file arrives, and a word to the owner when something turns up. No fixed list covers every business; the aim is a catalogue of
general steps that, combined, covers most of what businesses ask, with an honest "not possible yet" for the rest.

## Decisions

1. **A plan is a pipeline.** Rows flow through steps in order (`BoundPlan` v2, `stages`). ADR 0089's plans (v1) are read as
   pipelines and still run.
   - Sources: `records` (a list) or `documents` (the files themselves, one row per file, optionally only those new since the
     last run; the kind of document is told by its name, folder or what it says near its start).
   - Shaping: `combine`, `lookup`, `filter`, `dedupe`, `compute` (days since or until a date, difference, sum, percentage, count
     of files), `group` (count, sum, min, max, average, list), `sort` (and keep the first N).
   - Files: `match_files` (each row's own files), `check_files` (whether each row has every kind of file it needs; adds
     `Has <kind>` and `Missing`).
   - Judgment: `judge` (classify into named labels, summarise, extract named details, draft a reply), done by the workspace's
     model row by row.
2. **What happens with the rows.**
   - Emails to each row, approved, sent once (ADR 0089).
   - `alert`: one email to people of the workspace with what the run found, every run (a digest) or only when it found rows (an
     alert).
   - `call_destination`: each row sent to a destination a manager named: a webhook (the row as JSON with an event name), or a
     chat channel (a message). Approved first, never sent twice.
   - `file_documents`: each row's documents filed into a folder named from the row (XO's own metadata; the bytes do not move).
   - `report`: a table kept with every run.
3. **When it runs.** `trigger`: on a schedule (every hour, day, week or month, at a time, in the person's time zone) and/or when new
   documents arrive, besides whenever a person runs it.
   - The scheduler checks plans on its tick, under its lease. It starts a slot once. It notices arrivals by the newest document
     since it last looked.
   - It records the start on the plan and in the audit log, and starts nothing while the plan's last run is still waiting or
     running.
   - Its first look only records where things stand, so nothing fires for what was already there.
   - Automatic runs can be paused per workflow.
4. **Judgment through the governed model.** Each row is a record of its own: its values, and the text of its documents when the
   step reads them. It goes through the same governed access as chat (masked for a hosted model; refused where residency refuses).
   - The model fills only the columns named. A classification can only take one of its labels.
   - At design time the model answers the first three rows, so a person sees its answers before using the plan.
   - With no model, the plan still binds, and says the columns would stay empty.
   - A person reads the answers on each run before anything they feed leaves the workspace.
5. **Destinations are named, not addressed.**
   - A manager (recently signed in) adds a destination by name and https address. The address is sealed with a key derived from
     XO_CREDENTIALS_KEY, never shown again, and checked by egress at every call: https, public addresses only, no redirects,
     bounded bodies, a timeout.
   - A workflow names a destination; it can never name a host, a path or a header.
6. **Binding measures as it goes.** Each step is checked against the table the steps before it make. A column's kind (amounts,
   dates, addresses) is judged on the last table that had rows, so a condition that keeps nothing today does not make later steps
   unbindable. Everything a step does is said in plain words, with today's counts.
7. **Readers.**
   - The goal's words are read for each kind of step: "total X per Y", "top 5", "remove duplicates", "combine", "when a new X
     comes in", "read the A, B and C from each", "sort into A, B or C", "summarise", "draft a reply", "check every X has A, B and
     C", "file into folders by X", "tell me", "post to <destination>", "every Monday at 9", "daily", "monthly".
   - The model's template describes the whole catalogue. Its answer schema names every property, so Gemini accepts it.
8. **Safety holds whatever the plan says.** An approval comes before anything leaves the workspace (emails to rows, rows to a
   destination), even when the plan runs on its own. Emails need the workflow's sending switch. Each email, row and alert goes
   once.

## Not yet

- Destinations are webhooks and chat channels. APIs that need their own sign-in, database writes and payments are named as not
  possible, with what they would take. (G2g, 30 Dec 2026: an API that needs its own sign-in is reached as a declared integration,
  ADR 0092, with OAuth per integration, C13; a chat message posted there is read back from the channel by the id it got.)
- Filing moves no bytes: a folder in XO, not in another storage system. (G2g, 30 Dec 2026: superseded for a person's own drive. A
  plan may file each row's documents into folders XO makes in a Google Drive or OneDrive a person connected for filing
  (`files.write`); the documents are prepared with the drafts, filed only after the one approval, each read back, and never filed
  twice. See `docs/KNOWN_LIMITATIONS.md`.)
- Judgment reads up to 12,000 characters of a row's documents (its first three files); scans are not read (ADR 0069).
- One source per plan (a list or the files); combining lists of different layouts is a lookup, not a join of many to many.
- Schedules are checked on the scheduler's tick (30 seconds by default). (G15, superseding the first version of this line) A slot missed while XO was down follows the instance's `XO_SCHEDULE_MISSED_SLOTS`, as hand-written workflows do: `run_latest` runs the most recent missed slot on restart if it ended within 24 hours (recorded as late) and records the slots before it as skipped; `skip` runs none. A slot from before XO first watched the plan never runs. The trigger view shows `missed` and the policy.

Note, 2026-12-30 (C11): database writes are no longer outside goal plans. A business's own database (PostgreSQL, or an SQLite
file in the operator's directory) is a declared integration whose operations are statements a manager declares and checks, each
fulfilling a records contract; every change is tried and rolled back for the approval, done once per row, read back, and undone on
cancel where the contract allows (`apps/api/src/capabilities/database-integrations.ts`, KNOWN_LIMITATIONS [C11]).
