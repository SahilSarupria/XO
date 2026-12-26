# ADR 0121: What the team knows, a line at a time

Date: 2026-12-26. Status: accepted (engineering).

## Context

An assistant that has worked with somebody for a year knows how they work: that quotes are valid for thirty days, that two people sign
every contract. That knowledge sits in one person's account with one maker. A colleague's assistant does not have it, and nobody has it
after a change of assistant. This, more than the quality of any model, is what makes leaving one expensive. It belongs to the business.

## Decisions

1. **One line for each thing worth remembering**, each with who wrote or accepted it, where it came from and when. The whole team reads the
   same lines, and so does XO: they are a source of its answers, beside approved knowledge and before unreviewed documents.
2. **XO writes no line itself.** A person writes it, brings it (ADR 0122), or accepts what an assistant suggested (ADR 0123). A suggestion
   is used by nobody until then.
3. **A line that says otherwise is not put beside one in silence.** The same sentence with another number, day or month is shown with the one
   already here, and the person chooses: the new one, ours, or both. Two sentences that differ in any other word are two things, and
   nothing is claimed about them.
4. **How work is done here is kept whole**: a name, when to use it, and the instructions. A new version keeps the ones before it. This is the
   form Claude calls a skill, so it comes from there and goes back there unchanged.
5. **No password or key is kept**, whoever offers it, because everybody here and their assistants read these lines. Among many lines only
   that one is left out, and it is named.
6. **It leaves as easily as it came**: one text any assistant reads, and in the take-out file (ADR 0108) also one instruction file for each
   way of doing something.

## What it does not do

Notice that a line has become untrue: the day it was last said is shown, and a person says it still holds. See that two lines in different
words contradict each other. Keep a line for some people only: whoever may read the workspace reads all of them.

Evidence: `apps/api/test/team-memory-lines.test.ts`, `apps/api/test/your-assistant.test.ts`, `apps/studio/test/ui/bring-assistants.test.tsx`.
