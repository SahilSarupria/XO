# ADR 0146: What is missing is asked for from the people who have it

Date: 2026-12-27. Status: accepted (engineering).

## Context

Much of the work around a list is getting what is not on it: sizes, certificates, readings, whether somebody comes. In a survey of 355 firms in
ten industries (Progress Software, August 2026) teams spent nearly 20 hours a week collecting documents and signatures and going after them.
An assistant can write the email or make a page with a form. It does not know who was asked, who has answered, and what the list held already,
and what a shared page saves is one store that everybody on it can see. Tools that do know are made for one trade.

## Decisions

1. **It is said once, in the chat**: "Get everyone's shirt size and a photo of their licence by Friday". It is read by its words, without a
   model: what is wanted, of whom, by when, how often to remind. What was not used is said. A sentence that asks nobody for anything is left to
   the rest of XO.
2. **It begins with the list.** Each thing is held against the columns the list has, takes its kind, its choices and its way of writing from
   there, and each person is asked only for what they lack. A paper whose last day is over, or within thirty days of it, is lacking too.
3. **Nobody is asked before a person has seen it**: who lacks what, the things as tiles that can be changed, their page as they will see it,
   and the letter. One tap makes the letters ready; each batch waits for its own yes, as every email here does. Or XO only makes the links.
4. **Some things are never asked for through a link**: passwords, bank and card details, numbers and copies of identity papers. Whoever got
   hold of the link or the answers could pay, sign in or pass for somebody with them. XO names what it left out and says why.
5. **Letters and reminders are a whole job** (ADR 0142, 0143), so approval, limits, the emergency stop and the count hold unchanged. Who is done
   is told by the answers and by no column. A reminder names only what is still missing, goes only to who still owes it, and comes on the day
   somebody asked for before it comes on the line's own. Tests of reminders to people who had begun a questionnaire found no more answers and
   more breaking off (SOM Institute, Gothenburg, 2026), so XO asks for less and reminds seldom: three times at most.
6. **Whoever is asked once more comes back.** Somebody who had given everything, and whose answer a person sends back, is on the line again
   from the next day, for that alone, with the reason.

## What it does not do

Letters go only where the list itself has a column with addresses; the others get their link from a person. One list at a time. "Ask each new
one as they come" and "again when it runs out" are not built. English only.

## Evidence

`packages/gather/test/gather.test.ts` (among others 2,000 made-up askings: everybody in one place, nobody asked for what they gave),
`packages/whole-job/test/whole-job.test.ts`, `apps/api/test/gather.test.ts`, `apps/studio/test/ui/gather.test.tsx`. Three sets of requests
written for businesses the reader had not seen, each tried once: 42 of 96 read fully right, 33 in part (every part is on the card, to be
changed), 3 wrong without a word, 18 not taken. The third set came after the first two had been repaired and did no better (10 of 24): how
people say things varies more than rules follow. Of 915 other sentences from the project's tests, 4 were taken that should not be.
