# ADR 0159: Each says for themselves what counts

Date: 2026-12-28. Status: accepted (engineering).

## Context

Where several have a say, the first to speak sets the direction, and a meeting ends with what was said loudest. An assistant talks to one person and
takes that person's view for everybody's.

## Decisions

1. **A page of their own** (`apps/api/src/choices/page.ts`): the options in an order of its own for each, since what stands first is taken more often; what counts for them (a tap each), which they
   would take, and why in a few words. No account.
2. **It never shows what anybody else said**, how many have answered, or which one is ahead. That is known to whoever asked.
3. **Their word stands on the tower they would take**, and what they see differently is one line: "You see the price differently. That is worth a word."
   Where what one says counts leads to another option than the one they would take, that is said too.
4. **Nothing is added up.** Views change no weight and decide nothing; a person reads them and decides.
5. **Letters are read first** and go after a yes (ADR 0147); where there is no address, each gets their link.
6. **When it is decided** the same page says what was taken, and why, in the words that were kept.

## What it does not do

No vote, no majority, no score for how much two agree. Everybody in the workspace can read what each of them said; the page says that only that business sees it.

## Evidence

`apps/api/test/choices.test.ts` (their page, the same without the others' words; what comes in; a letter that waits for a yes), walked in Chrome from the
letter to the answer. No real team has used it.
