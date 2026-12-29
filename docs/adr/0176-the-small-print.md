# ADR 0176: The small print, read into what counts

Date: 2026-12-29. Status: accepted (engineering).

## Context

Letters and contracts are written by somebody else and read in a hurry. In a survey of 2025 for a maker of document software, 62% of 274 owners of small businesses had
signed something without fully grasping it. An assistant explains a contract well; what it says is gone with the conversation, and its days are worked out by
guessing the next word. XO read nothing from such a paper: 0 of 12 everyday wishes about one gave something of use.

## Decisions

1. **A paper is read into points** (`packages/small-print/src/read.ts`): what this business has to do, must not and may, what the others do, what it costs, which days
   are named, and what follows if not. By a program, with no model; the same paper gives the same points.
2. **Every point opens at its place** in the paper, which is kept word for word. The wording is the paper's own, turned to "you" and "they".
3. **Who is who is a guess that is shown** (`parties.ts`): from the names over the paper, from "you" and "we", and from the workspace's own name. One tap turns it round.
4. **What nothing was read from is listed**, sentence by sentence. The workspace's model may point at sentences among those, by their number only
   (`apps/api/src/small-print/model.ts`); what it writes itself is thrown away, and the point says that a model pointed there.
5. **It counts as a paper only where it reads like one.** Notes, lists, drafts and instructions go to the readers they are for.
6. **Words papers are written in are data** (`src/lexicon/words.ts`): "tenant", "lessee", "the Installer" say who is who, and none is needed to read a paper.

## What it does not do

No legal advice, no score, no "safe to sign", no word on what is usual or what a law says. It tells what stands there and where.

## Evidence

`packages/small-print/test/reading.test.ts`: 36 papers of many kinds in five sets with 316 facts in them, all written by the one who built the reader, each set read
once before anything was changed for it. Right on that first try: 47 of 74, 47 of 67, 58 of 71, 46 of 69 and 27 of 35. In all 225 were right, 39 were listed as not
read, 46 were read wrong (most often who has to do it, or a duty taken for a price) and 6 were missing without a word. Now 308 are right and 8 are listed. What the
next unknown paper does is closer to the first figure than to the last. Of 3,793 texts kept with the other readers none is taken for a paper. 39 papers dropped or
pasted: with a question all are read; without a word 26 and 25 were at first, and 38 now. 300,000 characters take 0.7 seconds.
