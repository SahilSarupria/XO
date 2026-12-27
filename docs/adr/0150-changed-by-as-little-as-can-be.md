# ADR 0150: Changed by as little as can be, and everybody told their own part

Date: 2026-12-28. Status: accepted (engineering).

## Context

A plan lives through changes: somebody is ill, two swap, one more is needed on Friday. Asked again, an assistant writes a new plan, and people
who were told their days find them moved. Published notes put a swap by hand at half an hour to an hour, and find that people stay longer where
they know their hours early.

## Decisions

1. **Said of the plan that stands** (`change.ts`): ill, away, back, swap, instead of, from one day to another, one more or fewer, closed, other
   hours, a rule, who could, who is on, what somebody has, is it fair, undo. A day of the week is the one in the plan.
2. **What stands is mended, not made anew.** Whoever is not concerned stays; the card says who moves, and that nobody else does. Each change
   can be taken back.
3. **A person may put somebody where a rule is against it.** It is done, stays whatever else changes, and the tile shows the broken rule.
   "Lock Friday" keeps everybody there.
4. **A word that turns the meaning round is not read over.** Where "off", "not", "both" or a second name is left after reading, nothing is
   changed and XO says that it did not see what to change.
5. **The workspace's model may say such a sentence again**, as one line XO reads, and the card shows that line. It gets the sentence, the days
   and the times of the plan, and nobody's name; whoever was not spoken of is not moved; and nothing that goes out begins with it.
6. **What was said last holds.** A rule that says the opposite of a new one falls or is put out. What was only asked ("what does Hugo have?",
   "who is on late?") is answered on the board, and has nothing to take back beside it. Of two with one first name none is guessed.
7. **Everybody gets their own part** by email, after a yes, as a list job of the one engine, so approval, limits, the emergency stop and the
   count hold unchanged. After a change only those are written to whose part is another one, with what is new and what is gone.

## What it does not do

No entries in anybody's calendar, no text messages, no swap among colleagues without the person who plans. A change by itself moves nobody.

## Evidence

`packages/placing/test/change.test.ts`, `apps/api/test/placing.test.ts`. Five sets of things people say of a plan (157), each tried once: 49
right, 12 wrong, 96 not understood and said so. Two of the wrong ones turned the meaning round ("prefers Saturday off" was read as on), which
led to decision 4; in the last two sets 2 of 60 were wrong. 137 sentences are kept with what they are read as now (`changes.json`), 26 of them
not understood. How people say changes varies more than rules follow, which is why decision 5 is there; no live model was tried.
