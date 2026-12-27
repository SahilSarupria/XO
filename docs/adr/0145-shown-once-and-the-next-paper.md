# ADR 0145: Shown once, known from then on; the next paper adds its own row

Date: 2026-12-27. Status: accepted (engineering).

## Context

The papers of a business come from the same senders again and again. What somebody puts right in a conversation with an assistant is gone with
the conversation. Here it is worth keeping: it makes the next paper cheaper, and it is worth nothing anywhere else.

## Decisions

1. **What a person settled holds**, however often the papers are read again and whatever columns come or go.
2. **A place is shown by pointing at it.** XO keeps the word that stands beside the value or, where there is none, how far it is from what
   stands above and under it on every paper of that make. Lists on papers are of different lengths, so the page itself says little about where
   to look. Other papers of the make are read there at once, and the next one when it comes.
3. **What is kept says nothing of the papers**: prints of the words that stand on every paper of the make, distances, and the word beside the
   value.
4. **It is taken without a question only where it is plain**: the same word beside it, or what stands above and what stands under it agree.
   Otherwise it is asked about. Something that does not look like what was shown (a line of text for a name, a name for an amount) is not
   taken for it, and nothing there stays empty.
5. **A place shown by somebody who may set work up here holds for everybody**; shown by anybody else, for their own papers.
6. **A table that is kept can go on by itself.** A paper of a make it has, or of the same kind that says plainly what its columns ask, adds its
   own row when it is uploaded or a connected folder brings it. The person is told once. Papers dropped without a word go where papers like
   them already go.
7. The kept list changes with the table, in its place. Ending "add the next ones" ends it at once; forgetting a table leaves the papers and
   the list.
8. The scheduler looks every two minutes, and not at all while the workspace is paused.

An erasure or a correction (S3) reaches these tables. While this was built it was found that such requests found, but did not change, what
ADR 0131 to 0143 keep: words of the business, the board on Home, watches, drafts, work on files, and whole jobs. They do now.

Evidence: `packages/papers/test/papers.test.ts`, `apps/api/test/papers.test.ts`, `apps/api/test/data-principal-requests.test.ts`,
`apps/studio/test/ui/papers.test.tsx`.
