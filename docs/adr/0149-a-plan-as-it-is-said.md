# ADR 0149: A plan as it is said

Date: 2026-12-28. Status: accepted (engineering).

## Context

Tools for rotas and seating begin with a set-up: people, roles, shift types, rules. People begin with a sentence. The sentence has most of it,
and the lists of the workspace have the rest: who there is, when they can, how much each may do, who belongs together.

## Decisions

1. **Said once, in the chat.** `read.ts` reads what kind of plan it is, for whom, when, how many, and the rules; what was not said comes from
   the lists (a column that says when somebody can, one for the most they do) or is taken for granted, and that is said on the card.
2. **Nothing said is passed over in silence.** Each word is taken out as it is used; numbers and words that were used for nothing stand on the
   card as "Not used", a name on no list as not on the list, a first name two people have as said twice.
3. **Rules that would make sense of the list are offered as tiles**, and none is put in alone (`offers.ts`).
4. **Only a request for a plan is taken for one** (`kind.ts`): "the rota is wrong", "make a table", "rotate the keys" are none.
5. **Where the words leave it open, the workspace's model may say the request again**, in the sentences XO reads. The program reads those, holds
   them against the lists and works the plan out. The model sees headings and what sorting columns say, no row, and nobody's name but those in
   the request; what it brings that nobody said is not taken. The card says that it helped. Without a model, everything else works the same.

## What it does not do

English only. One plan for one request. "Every other week", "the third Sunday of the month", "never alone" and different events in one
sentence are not read, and are said back.

## Evidence

Six sets of requests (194) for businesses and clubs the reader had not seen, each tried once before anything was repaired: 57 read fully
right, 47 in part with the rest said back, 20 wrong without a word, 70 left alone. The last sets came after the first ones had been repaired
and did little better: about 3 in 10 fully right, 1 in 20 wrong without a word. All of them are kept with what they are read as now
(`packages/placing/test/requests.json`), ten of them still left alone. Of 25,836 other sentences from the project's tests and evaluation, 16
were taken, all of them real requests for a rota. No live model was tried: the test uses one made for it.
