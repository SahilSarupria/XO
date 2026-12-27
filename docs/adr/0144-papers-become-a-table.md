# ADR 0144: Papers become a table, every value with its place

Date: 2026-12-27. Status: accepted (engineering).

## Context

Bills, receipts, forms, certificates and scans are typed into spreadsheets everywhere. A general assistant reads them well, a few at a time,
and gives back figures with nothing beside them that says where they stand or which of them to doubt. Twelve ordinary requests with papers
attached gave no table in XO before this, and three files were the most one message could carry.

## Decisions

1. **PDFs, scans and photos dropped into the chat become a table**, up to 40 at once: a row for each paper, or for each line on them. Columns
   are said in ordinary words, or XO suggests them from what the papers say. Papers of another kind go into a table of their own beside it.
2. **They are read on this machine, without a model.** The words come with their places from the file itself, or from the picture by the OCR
   engine that is here (read twice, evened out, ruled lines taken away: `packages/compiler/src/extraction`). `packages/papers` (no I/O) puts
   them into lines and cells, finds what stands beside, under or before a value, and holds that against what was asked. Papers of one sender
   are read together, so that the word that means a column on most of them means it on all.
3. **Every value keeps its place**: page and box. A tap opens the paper with that place lit.
4. **What XO is not sure of is asked, and nothing is filled in that no paper says.** Another place could be meant, the scan is not clear, a day
   can be two days, the sum does not add up: each is a small cut-out of the paper with a yes, the other reading, typing, or pointing. An empty
   value is said to be empty, in the table and in the file.
5. **Sums are used as proof.** Before tax and tax make the total; how many times the price of one makes the amount. A lost point or a currency
   sign read as a figure is put right only where the sum proves it, and is then still asked about.
6. **A paper that is there twice is counted once**, and shown. The same number on papers that say different things of everything else does not
   make them one.
7. **Where the words leave something open, the workspace's model may be asked**, under the rules it already has (model steps, protection,
   residency, daily limit). It must quote the paper, the quote must stand there, and the value stays one to look at. Nothing is asked twice.
8. **The table is taken as Excel, or kept as a list** of the workspace, which pictures, watches, ways and whole jobs read like any other.
9. A table is its person's own. Each paper in a table that was taken or kept counts as a finished piece of work (ADR 0135).

## What it does not do

No bookkeeping or tax entries, no approval of a bill, no value guessed, no paper sent to an outside service unasked, no change to the papers.

Evidence: `packages/papers/test/papers.test.ts`, `apps/api/test/papers.test.ts`, `apps/studio/test/ui/papers.test.tsx`.
