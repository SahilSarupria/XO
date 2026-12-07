# ADR 0083 — Senders without a reference, explained differences, and query letters

Status: accepted (first pilot, run 1 findings)

## Context

The first pilot run used one register (one sender's policies) and thirteen statements from thirteen senders, four of them scans.
There is no all-sender register, and there will not be one. The run reconciled nothing, for reasons that were ours, not the data's:

- totals and subtotals rows, and one record with no identifier, made a whole document "needs review", so neither side was used;
- statements name no sender inside them (they are the sender's own), so the required party column was "mapped" to whatever column
  shared the word "name" or matched by value shape ("Office Name", "Previous …");
- a rate column beat the amount it is a rate of; numbers stored as `1.23456789E8` were read literally;
- the same statement saved as .xlsx and .xlsb was counted twice; scans got a message about formats.

The owner asked for three things beyond fixing that: place and show senders that have no reference; explain each difference
exactly; and, where an amount is due or differs, have XO prepare a formal letter to the sender.

## Decisions

1. **Rows, not documents, are held.** A row with none of the table's identifying columns and at most one cell of words (or one
   whose identifier says "Total") is a summary: left out and counted, by document row. A real record missing a required value is
   held on its own. A reading that needs review only for held rows is used without them (`rowsUsable`); the held rows and the
   left-out totals are listed with the document's row numbers. Accepting a reading still accepts it whole.
2. **The sender fills the party.** The columns that say whose a row is (a ledger rule's party column, a reconciliation side's
   party) are proposed only on clear evidence (an alias, or close words), never by shape or a generic shared word. Otherwise the
   document's sender fills them, by its file name: the period, the words most sibling files share, and the words that only say what
   a document is (generic ones, plus the pack's vocabulary) are taken away (`issuerOf`). Every value filled that way says so
   (`via: 'document'`, quoting the file name), and a document that has the column is never filled.
3. **Mapping rules, generic.** Headers that share only generic words (name, amount, total, code, date…) are not alike; a header
   that qualifies the name ("Previous …", "Parent …") says something else; a rate or percentage is never money; a total beats its
   parts; a column filled in few rows is a weaker fit. Spreadsheet numbers are written out without an exponent.
4. **Senders without a reference are placed, not failed.** Each such document is shown under its sender with its record count and
   total. Coverage stays honest: those records are not reconciled, and the request names the senders whose reference would let XO
   reconcile them. Documents with exactly the same records are counted once and said.
5. **Every difference is explained by arithmetic only** (`explainDifference`): a rounding (≤ one unit); a simple share (half,
   three quarters, double…); a factor the pack names (a tax added or taken out), alone or two together; or the same ratio as another
   amount both sides carry (the pack's `compare`), meaning the two start from a different base. Anything else is "unexplained", with
   the ratio and, where another amount differs too, each side's rate on it. What most of a sender's differences share is said once
   (`patternOf`): one question settles a difference of definition better than a line per record.
6. **Query letters through the governed case log.** A reconciliation's differences become a `query` case per sender
   (`openQueryCases`), kept in step with the latest reconciliation: changed lines replace the old ones, and a sender with none left is
   resolved. Its formal letter (`draftLetter`) is drafted at once for a sender with an address: each record with both figures and why
   it differs, the pattern, what is asked (the shortfall paid or explained; higher records confirmed). It is sent only through the
   existing governed path: a person approves it, sending is switched on, recipients are the sender's contacts, and just before it goes
   it is checked against the case's lines (`letterStillTrue`); a letter drafted before the records changed is set aside and drafted
   again. Records only on the statement, and roundings, are not put to the sender. Query cases never take overdue items, which keep
   their own chasers.

7. **Roles the structure cannot tell apart.** A register and a sender's per-record statement are both one row per record with an
   identifier, a name, a base and an amount; by structure alone they score within a few points. When the two best roles are both
   complete and within 0.1, the one the pack's name evidence points to (file name, subject, document-kind cues) comes first, says
   why, and is never "strong"; a person confirms. Each proposal carries what its role means, and Studio says which role the others
   are checked against. With neutral file names the register stays a question: that is the honest answer.
8. **Disputed records.** The goal names disputed records beside matched, unmatched, under and over. A person can dispute a record
   that differs, with why; a party's reply to its letter that the case log classifies as a dispute marks that letter's records
   disputed, quoting the reply. A dispute changes no amount: the record stays a difference, marked with who and why, by sender and
   in the counts, until the documents agree. A person's dispute stands over a reply's; only a person clears theirs.

9. **Reading what a person reads (matched against a reconciliation by hand).** The April files were reconciled by hand, independently
   of XO, and XO was made to produce the same outcome through its normal flow (connect the folders, set the workflow up from the
   goal, run it, accept its own first proposals). What that took, all generic:
   - a grouped report ("repeat item labels off") carries a record's identifier down to the rows that continue it;
   - one table split over sheets with the same header is read as one; a spreadsheet's tables are its sheets only;
   - an amount column that is, row by row, the total of columns that fit the field is the field's total, whatever its own name;
   - a key that repeats is told apart by a declared detail column (`reconcile.*.detail`) where that separates every row;
   - a record the reference shows nothing due on is never put to the party in a letter;
   - the coverage headline counts documents that wait only for a reference as read, not as needing a person.

## Consequences

- The real April files now reconcile the one sender with a register, explain each of its differences, draft its letter (once its
  address is set), place the other eleven senders with their totals, name the scans as scans, and count the twice-saved statement once.
- Nothing here knows a sender, a document type or a currency: the pack supplies vocabulary, factors and the amounts to compare.
- A sender whose register uses another name than its file is matched through the records they share.
- Scans still need reading (OCR) before they can be used; that is a separate decision.
