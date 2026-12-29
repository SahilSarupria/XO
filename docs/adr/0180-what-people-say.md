# ADR 0180: What people say, read into groups that stay

Date: 2026-12-29. Status: accepted (engineering).

## Context

Reviews, answers of a survey, emails and notes of calls are taken to an assistant with "what do they complain about?". It answers well for a handful. For more, the
same words come out sorted in another way each time: a seller of software for such words measured eight models of 2026 and found that even the steadiest changed more
than half of its themes between two runs over the same 100 comments (arXiv 2610.08036, October 2026). So nobody can say whether something got better. XO did nothing with
such a pile: 0 of 12 everyday wishes about 42 comments gave anything of use.

## Decisions

1. **A comment is taken apart into the things said** (`packages/voices/src/read.ts`): "lovely cakes but we waited 40 minutes" praises one thing and complains about
   another. Each is praise, a complaint, a wish, a question or only said, by its words; stars decide only where the words do not.
2. **Groups come from the pile itself** (what several speak of) and from what people speak of anywhere: waiting, the price, whoever served them
   (`src/lexicon/usual.ts`, data, for no trade in particular). A person's name is never a group.
3. **The groups are kept as a book** and used the next time. Read again, a pile comes out the same; what comes later never moves anybody who has a group.
4. **Counting is a program's work.** One person who complains three times about one thing is one of them. Every number opens to the words behind it, uncut.
5. **What must not wait stands first**: somebody hurt, wronged, or about to leave, found by words (`src/lexicon/tone.ts`), until a person says it was read.
6. **What was not sorted is shown as such**, as a crowd of its own. The workspace's model may say for those where they belong, by number, from the groups there are or
   a new one that at least two share (`apps/api/src/voices/model.ts`). It adds no word, and moves nothing the program or a person sorted.
7. **A pile comes as it is**: a sheet, a document, lines pasted into the chat with or without stars, days and names, or a list of the workspace somebody wrote into.
   Without a word it is taken for one only where there is no doubt.

## What it does not do

No score for anybody named in a comment, no comment written or changed by XO, nothing posted anywhere, and no guess at why people feel as they do.

## Evidence

`packages/voices/test/reading.test.ts`: fifteen piles of 25 to 44 comments, all written by the one who built it, with what each says. Fourteen were read once before
anything was changed for them. Of the 360 things that at least two people of a pile speak of, 161 stood together and were meant right on that first try, 33 were taken for
another tone, 63 stood with others, and 103 were left unsorted. Now it is 278 of 404 in all fifteen, with 77 wrong and 49 unsorted. What the next unknown pile does is
closer to the first figure than to the last, and small piles are the hardest. 3,000 things said were read again next to a second pile: none moved. 5,000 comments take
about one second. Of 4,059 texts kept with the other readers one looks like a pile without a word, and its own reader comes first.
