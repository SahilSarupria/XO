# ADR 0156: Like for like, and first by what counts

Date: 2026-12-28. Status: accepted (engineering).

## Context

"Which one should we take?" is among the most ordinary things people bring to an assistant, and it answers at once, with a table and a verdict.
Three things are wrong with that answer. The sums are written, not worked out. The order the options were named in sways the choice (PNAS Nexus,
August 2026, nine models). And what counts is the assistant's guess, which it does not show. Of ten such questions put to XO before this round it
helped with none.

## Decisions

1. **Two programs' work, no model's** (`packages/choosing`): what each option really costs for the numbers of whoever chooses
   (`cost.ts`): so much a month, a head, an hour, a piece, a share of what goes through; once and every month together; tax counted in or
   left out for all alike. Each piece can be put out of the sum with a tap.
2. **First by what counts for you** (`look.ts`): each respect counts not at all, a little, counts, or a lot; the best here is full, the worst
   empty, and what lies between is measured. The order the options were named in changes nothing. Where two are so close that nothing tells
   them apart, both are named and neither is put forward.
3. **What has to be is no weight.** "At most £10,000", "parking is a must" puts an option out and says why.
4. **What would change it is worked out, not guessed**: the price at which another would come first, one thing counting more or less, a number of
   people from which it turns. A tap tries it, and one more takes it back.
5. **People are put in no order.** Applicants, tenants, pupils: side by side with what each says, and no first, no crown, no weights.
6. **Two families of words are no names for one thing.** "Design" and "Comfort", "Download speed" and "Upload speed" stand as lines of their own;
   whatever a table says is a line, a price or a name, and nothing is lost to a word that sounds alike.

## What it does not do

No advice on what should count, no stars or reviews fetched from the web, no buying, booking or signing, no advice on investments. A respect said in
words nobody can rank ("sunny side") is shown and not counted.

## Evidence

`packages/choosing/test/look.test.ts`: 800 made-up choices come out the same as in a second program written for the test, and the same whatever
order the options are named in; each thing said to change the answer changes it, and by no more than it takes. `reading.test.ts`: 400 made-up tables
of up to seven columns that sound alike, none lost. In Chrome, on three quotes: £10,080, £9,100 and £9,839 for a year with tax, by hand the same.
