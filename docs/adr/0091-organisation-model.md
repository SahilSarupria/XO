# ADR 0091 — The organisation model: what XO understands about a business, kept, corrected and used

- Status: accepted (owner delegation, 12 Dec 2026: "figure out the best possible way for XO to understand any business keeping it
  domain agnostic, and implement it")
- Builds on: ADR 0012 and 0050 (governed knowledge), ADR 0079 (understanding from structure, remembered layouts), ADR 0084 (decide
  once: rule, knowledge, model, person), ADR 0089 and 0090 (goal planning)
- Workstream: the understanding workstream; the frozen master and runtime roadmaps are unchanged.

## Context

XO is meant to understand a business and build the work its goals need. The knowledge base could hold that understanding
(claims, evidence, change sets, packs), but nothing put an understanding of the business into it. Each goal was planned from
scratch:

- the planner re-read every file;
- it named each list after its file (`Book1.xlsx` became "Sheet1");
- it chose the list whose file name or headers shared the goal's words.

"Send each client their certificate" worked only if a file or a header said "client" and the files said "certificate". What a
person confirmed was kept only as a column layout tied to a pack's schema (ADR 0079). The business map read only compiled
procedures. Nothing XO learned about what a business's things _are_ survived from one goal to the next.

## Decisions

1. **One domain-agnostic meta-model.** Every organisation, in any trade, has the same few parts, and `@xo/understanding`
   (`organisation.ts`) derives each of them from the structure of the workspace's lists and files:
   - **Things it keeps** (entity types). There is one for each list layout. Each has:
     - its key (a column that is filled and different on every row);
     - the column that names a row, and its contact columns;
     - whether its rows are the organisation's own people or outside parties, told by the members' email domain;
     - how often rows are added.
   - **Columns in universal roles:** identifier, name, email, phone, url, money, quantity, percent, date, status, category, flag,
     reference, text. A date column says how many rows are past, due in the next 30 days, or later. A status or category column
     lists its states.
   - **How things relate.** A column of one list that holds another list's keys is a reference (many-to-one), or the two lists are
     one-to-one.
   - **Kinds of documents and whose they are.** Files are clustered by top folder, when folders are kinds and not one folder per
     record, and by the words their names share. Each kind is then matched to the list whose records its files name, with
     coverage measured (records with a file, files placed).
   - **Vocabulary:** every word that names something in the model, with where the word came from.
   - **Questions:** what the structure cannot settle, ranked by how much each answer would settle.

   No word in this code names a trade. The domain-term guard covers it, and the tests use domains no pack describes.

2. **Provenance on everything, in ADR 0084's tiers.** Each name, alias and owner says where it came from. Later in this list is
   stronger:
   - `derived` from structure;
   - `guessed` by the workspace's model;
   - `learned` from a workflow a person approved;
   - `confirmed` by a person.

   A weaker source never overrides a stronger one. When two elements tie at the strongest level, resolving a word names neither.

3. **What the organisation says is governed knowledge.** It is kept in a new XO pack, `xo.organisation` (namespace `xo-org`), with
   four predicates:
   - `entity-type`: what a layout's rows are, and the words used for them;
   - `document-kind`: what a kind of document is called, and whose it is, or that it is shared;
   - `relationship`: confirmed or rejected;
   - `term`: a word, and what it means.

   As with remembered layouts:
   - the person answering is the review, so the change set is proposed and approved in the same act;
   - a new answer about the same thing supersedes the old one;
   - forgetting retires the claim in a new change set, so the history stays;
   - it is used only through the executable-use gate.

   A statement is about structure (a layout, matched again by similarity ≥ 0.8; a kind of document's signature), not about one
   version of a file. It is therefore a person's statement with no source evidence, so replacing a monthly export does not unmake
   it.

4. **Approving a workflow teaches its words.** A plan's design records what the goal's words named (`trace.understood`): the word
   for the records it reads ("each client") and for the files it attaches ("their certificate"). Approving the design records the
   words XO did not already know from a person or an earlier workflow as `term` claims, with the approver as authority. The next
   goal that uses them is understood with no model call. This is how understanding compounds in each organisation, and it never
   leaves the workspace.

5. **The model only guesses names, from headers.**
   - For lists whose file and sheet names say nothing, the workspace's model may say what one row is, and give other common words
     for it, from each column's header and role only. It never sees a value.
   - It goes through the same governed access as chat (ADR 0087). It is asked once per layout, and an answer of "cannot tell" is
     remembered too.
   - The answer is kept as a guess, not as knowledge (`learning/organisation-guesses.json`). It ranks below anything a person said
     and becomes a question to confirm.
   - Planning asks for guesses when a model is reachable. A person can ask from Studio.

6. **Goals are read through the model.**
   - **Choosing the list.** The goal reader gives the list named by the organisation's words ("each X", any goal word) a strong
     preference: 10 for a confirmed, learned or guessed word, 6 for a derived one. Header and file-name words still count.
   - **Attaching files.** "Their Y" names a kind of document that belongs to the chosen list's records. That kind's own columns
     and folder or name words scope the file match. When the goal names no kind and the list has exactly one, that kind is used.
   - **The model's brief.** The planning brief gains an `organisation` record: names, other words, keys, roles, relationships and
     kinds of documents with their owners. It never holds a value, a state name, a file name or an address.
   - **Evidence.** Each design's evidence says how the words were understood: "“client” is what your organisation calls Clients, as
     a person confirmed", or "XO read “client” as … ; using this workflow teaches XO the word".

7. **Where people see and correct it.**
   - **API:**
     - `GET /workspaces/:ws/organisation` (read) returns the model, `said` (the model in sentences) and the statements.
     - `POST …/organisation/answers`, `DELETE …/organisation/statements/:claimId` and `POST …/organisation/guesses` need the
       author role. Every change is audited (`organisation.answered`, `organisation.forgotten`, `organisation.learned`) with ids
       and counts only.
   - **Studio:** _What XO knows_ opens with "How XO sees your business". It shows the lists and documents XO understands and the
     questions it could not settle, each answerable in place. It also shows what was told to XO, with Forget.

8. **Kept fresh, cheaply.** The model is derived again only when the workspace's sources, its statements, its guesses, its members
   or the day change. It is cached per workspace in memory, keyed by a digest of those inputs. The derivation is deterministic,
   and the model carries a digest of its content.

## Why this, and not a bigger catalogue of steps

What XO can do (its steps, ADR 0090) and what XO understands are separate axes. A larger step catalogue does not help when XO
cannot tell which list a goal is about. Understanding stated in the organisation's own terms, kept as governed knowledge and
improved by each answer and each approved workflow, does help: it is what a general-purpose model does not keep between
conversations. The same goal now builds different workflows in differently organised businesses, because their models differ
(tests: the climbing gym, the flat-maintenance firm, the home-repair contractor and the dance school).

## Not yet

- **Sources.** The model reads lists and files only: no mail, calendar, chat or other system yet. _Amended 17 Dec 2026 (K16):_ the
  business map (G-5) now reads the model: each process names the lists and kinds of documents its words name, and where a role a step
  states is among the organisation's own people; `GET /organisation` shows the processes in those terms.
- **Meaning.** Roles and kinds of documents come from structure, not meaning. A column of codes is told from a column of
  quantities only by its values. A kind of document is told only by its folder and name words, not by what its files say.
  _Amended 19 Dec 2026 (K1):_ a column's role now comes from its values and its header together. The values decide what they can
  (addresses, dates, phone numbers, percentages, a yes or no); the header, in words every business uses ("ID", "Qty", "Notes",
  "Due date", "Paid?"), settles what values cannot (whole numbers that are codes or quantities, repeating words that are categories
  or free text, words that name each row); a code's leading zeros mark it as one. When the two disagree the values win and the
  column's `basis` says so; `headerSays` records what the header alone said. Files whose names and folders say nothing ("scan_…",
  "IMG_…", a folder called "Documents", only their type) are read for what they say, without recognising an image (a text layer, or a
  scan OCR already read for something else): documents on one form (sharing its labels and headings, whatever is filled in) become
  a kind of their own (`toldBy: content`), named by the heading they carry and no other kind does. Up to the latest 1,000 such
  files are read. What was said about a kind still applies when content takes it over (the kind that took most of its files), and
  when its form drifts a little (the form's words are recorded beside the statement, in the `xo-org-forms` pack). Kinds told by
  content ask whose they are no more often than their files were asked about before: the largest first, the next once one is
  answered. Measured by the `organisation-reading` suite, now and as before K1; the acceptance is a blind set of 30 real workbooks
  (`--set organisation-reading=<folder>`).
- **Questions not answerable in Studio yet:** "no key" and "same things" are shown as text only.
- **Capabilities.** What XO can act through (connections, destinations) is not part of the model yet. A capability registry for
  outside systems is the natural next workstream, and it would attach here.
- **Validation.** Data is synthetic only, and the model's naming is tested with a scripted provider only. The certificate pilot
  remains the blind test.
