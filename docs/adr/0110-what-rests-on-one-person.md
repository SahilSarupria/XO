# ADR 0110: What rests on one person, and handing it over

Date: 2026-12-26. Status: accepted (engineering).

## Context

What a person learns with an assistant stays with that person's account. In a small business that is often where the business's own
knowledge is: one person knows whom to ring at each company. XO sees who settles what, because settling is done in it.

## Decisions

1. **Subjects, not people.** A subject is a company somebody deals with, or a kind of question somebody judges. It counts once it was
   settled by hand three times in a year. XO says whether it is shared, rests on one person, or on nobody still here.
2. **Nothing about how anybody works.** No speed, no score, no count of mistakes, no ranking. What XO did by itself is nobody's.
3. **Names are for who needs them.** Whoever manages the workspace sees them, and a person sees their own. Everyone else reads that it
   rests on one person, and that a colleague wrote the note.
4. **A note for whoever comes next**, shown where the work is: beside the company in Agreed rates, Promises and Both sides. Earlier notes
   are kept. After a year XO asks whether it is still true.
5. **A handover is a list**: subjects that rest on the person, goals they keep, permissions they gave. A person starts their own; whoever
   manages the workspace starts anybody's. A note, a colleague who takes it over, or a reason it is not needed settles an item.
6. **A permission is a person's word and ends with them** (ADR 0105): when whoever gave it is no longer in the workspace, or may no longer
   give it, XO stops sending under it at the next round, and the daily brief says so. Somebody still here can give it again.
7. **The notes are the business's**: they stay when the person leaves, go with it when it leaves XO (ADR 0108), and are searched,
   corrected and erased with everything else about a person.

## What it does not do

Know what people do outside XO, or judge whether a note is good. A shared subject can still have a part only one person knows.

Evidence: `packages/know-how/test`, `apps/api/test/agreed-know-how-results.test.ts`, `apps/api/test/earned-trust.test.ts`,
`apps/studio/test/ui/agreed.test.tsx`.
