# ADR 0158: Kept with the reason, and looked at again

Date: 2026-12-28. Status: accepted (engineering).

## Context

What a business chose stands somewhere; why it did is in somebody's head or in a chat that is gone. Then it is argued again, or renewed because nobody
remembers what was wrong with it. A chat with an assistant ends with its advice, and does not know what was done.

## Decisions

1. **A person decides**, with one tap and a few words why; the things it is strongest in are offered as words to tap. Where another came first, that is
   said, since then the reason is worth the most.
2. **It is kept as it was seen that day** (`apps/api/src/choices`): the options, what counted, what each cost, who decided, and why.
3. **"Why did we choose BrightClean?" is answered** in any chat here, and to any assistant through XO's address (`why_we_chose`, ADR 0123), with the
   reason in the words it was given in.
4. **Looked at again on a day one names.** Then it stands on Home and asks how it went; the answer is kept beside it. "Ask it again" opens the
   same question with what counted then and nothing decided.
5. **An assistant may hand options over** (`weigh_options`). They wait on Home with who handed them over, and are decided by a person here.
6. **One finished piece of work** is a decision that was made and kept (ADR 0135, half an hour as the time it stands for). Looking, weighing and asking
   cost nothing, so nobody is charged for not knowing yet.

## What it does not do

XO does not say whether a decision was good, counts nobody's hits, and does not decide what nobody decided when a day passes.

## Evidence

`apps/api/test/choices.test.ts` (asked for from another conversation; the day comes; an assistant hands over and is told what was decided),
`apps/studio/test/ui/choice.test.tsx`. No business has looked at one of its decisions again in XO yet.
