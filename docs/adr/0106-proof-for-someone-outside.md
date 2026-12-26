# ADR 0106: A proof someone outside can check

Date: 2026-12-26. Status: accepted (engineering).

## Context

Models write documents that look right, so a document alone proves less each year. A bank that lends against what customers owe, an
auditor who confirms it and a lawyer who collects it all want the same thing: what is owed, and that the other side has said so. XO holds
that (the documents it read, the answers of ADR 0101, the promises of ADR 0103, the reminders it sent), but only for people with an
account here.

## Decisions

1. **A proof is a file sealed with Ed25519 and a link.** The file never changes. The link, at XO's own address, shows the same file and
   what has happened to each line since: paid, partly paid, disputed, no longer claimed.
2. **Each entry says whose word it is**: theirs, a document's, ours, or something XO sent. What a person here wrote down about the other
   company is our word, also when it is a promise. A line stands by the last thing the other company said about it.
3. **A line is taken whole.** Whoever makes the proof chooses lines, not entries: a dispute, a different figure and a payment go in with
   the rest, and open lines of the same companies that are left out are counted in the file.
4. **It names who it was made for**, and the link says when a line is also in another proof in force, without saying whose. The same
   debt offered to two lenders is a known fraud; XO is in a position to see it within one workspace.
5. **The file is one page that checks its own seal** in the reader's browser, loads nothing, and runs only the script it was made with.
   It also says whether a document the reader holds is byte for byte the one XO read.
6. **A page that checks itself could be a fake**, so it sends the reader to the link, and `/proofs/check` says whether a file was sealed
   here. A file sealed by another key is called that, not genuine.
7. **It is a decision about what leaves**, so it takes the same permission as sending. The link's secret is kept only as a digest; the link
   ends on its day, when replaced, when a person ends it, and when a correction of personal data changes the record.
8. **Goals send you here** when a company has agreed to every open line and is 30 days late, or has let a promise pass.

## What it does not say

That the money is owed, or that a record was true when it was made. A business that runs its own XO could record something false; the
other company's own answers are the part it cannot write. XO gives no legal advice and files nothing.

Evidence: `packages/sealed-files/test`, `apps/api/test/proofs-look-back-takeout.test.ts`, `apps/studio/test/ui/proofs.test.tsx`.
