# ADR 0089 — From a business goal to a workflow of XO's own steps

- Status: accepted (owner direction, 9 Dec 2026)
- Amends: ADR 0043 (no new planner), ADR 0080 (what level 3 covers), ADR 0082 (procedures over a ledger only)
- Builds on: ADR 0011 (one engine), ADR 0042 (attachments by hash), ADR 0075 (a model's proposal has no authority), ADR 0076
  (governed sending), ADR 0087 (governed model access)

## Context

XO built workflows of four fixed shapes: comparing two lists, a ledger of what is owed, approval routing, and procedures over a
ledger. Any other goal got "XO cannot build this kind of workflow yet". The owner's direction: XO should understand what a business
needs and assemble the steps that get it done, with the model helping where it can and the result deterministic once approved.

The example that exposed the gap: "send each person their own file" (match a list of people to the files that belong to each,
draft one email each with the file attached, and send after approval). It is not a comparison or a ledger.

## Decisions

1. **A closed catalogue of steps XO runs itself.** A plan is an ordered list of:
   - `records` (the list the work is about, read again at every run, new documents of its layout included);
   - `lookup` (columns brought in from a related list, matched on the column the two share most);
   - `filter` (a condition the goal states: empty, equals, contains, above, below, a date passed, within N days, older than N days);
   - `match_files` (each record's own files);
   - `draft_messages` (one email per address, with `{Column}` placeholders and the record's files attached);
   - `approve` and `send_messages`;
   - `report` (a table kept with every run, as CSV).

   Anything else the goal asks is said as not possible, with what it would take (payments, text messages, calls, print and post,
   signatures, changing another system). Nothing outside the catalogue is invented.

2. **Two readers propose; neither decides.**
   - The goal's own words are always read, with the documents naming the list and the columns: "each X" names the list, a
     condition names the column it speaks of, "their own Y" asks for files, "give me a list" asks for a table, not for emails.
   - The workspace's model, when it is reachable (the same governed access as chat, ADR 0087), proposes a plan from the goal, the
     approved knowledge that shares its words, and the workspace's structure: each list's headers and value shapes, which lists
     share a column, how many files there are of each type, and measured facts such as how many records have a file named by a
     column. It never sees a cell value or a file name. It writes the emails' wording, with placeholders only.

3. **Binding checks every step against the documents, and measures it.** A list, column, condition or placeholder the documents do
   not have is dropped and said ("left out, because your documents do not support it"). A condition must fit its column (amounts
   on numbers, dates on dates). Each plan is executed on today's documents before it is shown: how many records meet the
   conditions, how many have one file, several or none, how many emails would go, and two or three of them exactly as they would
   go. The same plan from both readers is shown once.

4. **Matching records to files.** A file belongs to the record whose value names it most specifically: every word of the value in
   the file's name or folder, or its letters and digits. A file two records fit equally goes to neither. Then, for records still
   without a file, the files left over are read, and a file whose text holds a record's value as a phrase (or an identifier's
   letters and digits) is theirs. The columns tried are the ones that tell records apart; the one that gives most records a file
   is used, the next for records it leaves without one. The goal's word for the files ("their own X") is a preference: files
   named or about X are tried first, and another file is used only when its text says it is one.

5. **Folders.** A person can upload a whole folder; each file keeps the folder it was in, relative to the chosen folder, as
   metadata (`origin.folder`), never a server path. A connected folder's files keep their path the same way.

6. **What a person must check is a warning to acknowledge:** records whose file was found only by its text; records with no file
   or no address (nothing goes to them); records with several files (all attached); files that fit two records (attached to none);
   addresses shared by several records (one email); XO adding the approval the goal did not ask for.

7. **Safety holds whatever the plan says.**
   - A plan that sends has an approval step before the send, added when the goal did not ask; the person approving sees every
     email (recipient, subject, attachments) and what was not drafted, and why.
   - Nothing is sent while sending is off for the workflow; a manager with a recent sign-in switches it on and names the email
     connection; anyone who may run it switches it off, and a batch stops at its next email.
   - Each email goes only to the addresses in its own record, through the governed mail adapter (recipient policy, limits,
     attachments by SHA-256, a Message-ID fixed by the draft).
   - Never twice: an email with the same recipients, wording and files that was sent before, or whose send is in doubt, is not
     drafted again. A send in doubt waits for a person to check the Sent folder.

8. **One engine.** An approved plan is a Workflow IR definition on the canonical runtime (ADR 0082): `gather_records` (read),
   `draft_messages` (write), `approve`, `send_messages` (irreversible, only after "approved"), `write_report` (write). A run with
   nothing to send skips the approval and the send. The plan (lists by layout, conditions, file matching, wording) is data the
   operations read, pinned with the component by one digest. The wording can be changed before approval, which makes a new
   design with its own digest. Model-assisted once, deterministic from then on.

9. **Where it is used.** `POST …/workflow-designs` plans any goal no other constructor takes. A goal about chasing what is owed, or
   that names an installed workflow, is still a procedure over its ledger; a goal of who approves what (with no email to send) is
   still an approval workflow. In Studio, when no design fits a goal (Workflows screen or the Ask box), XO plans it instead and
   shows the plan; once used it runs in place.

10. **Generic.** The planner, its operations and its Studio screen have no domain words; the domain-term guard covers them. Tests
    use domains no pack describes (a music school's term reports, a climbing gym's training plans and renewals).

## Not yet

- Messages are email only. Other channels need connectors.
- Steps in other systems (payments, tickets, records elsewhere) are named as not possible, not built.
- One list per plan, with lookups; plans that combine two lists' records, group records into one email by a column other than
  the address, or run on a schedule are not built yet: a person starts each run.
- Matching by text reads up to the first 60,000 characters of a file; scans are not read (ADR 0069).
- Synthetic data only. Real documents are the blind test.
