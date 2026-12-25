# ADR 0100: Judgments that become the business's own, its own exam for any model, and what runs without one

Date: 2026-12-26. Status: accepted (engineering).

## Context

An investor asked why anyone would pay for XO when Claude, which XO can run on, keeps getting better and already does much of what
XO does. For the reading and judging a model does, the honest answer is that a better model makes that part of XO better and also
less special. What a model cannot bring with it is what this business has already decided, and proof of which model does this
business's work well enough. Until now XO threw both away: every run asked the model the same questions again, and changing the model
in Settings was a leap.

## Decisions

1. **What a person stands behind is kept, and decides first.** Every answer a judging step gives is kept with its question (the step's
   task, instruction and labels, and the values it looked at). When a person approves the run, or confirms or corrects one answer, that
   answer is the business's own: the same question is never sent to a model again (`apps/api/src/judgments/own-judge.ts`). A person's
   correction outranks an approval of a whole run, and a later correction replaces an earlier one.
2. **Rules are found in those answers, and a person approves each one.** `@xo/judgments` proposes one-condition rules ("When Type is
   “leak”, Category is “repairs”") learned on the older answers and checked on the newer ones: at least 20 settled answers, at least
   5 covered, at least 3 newer ones it was not learned from, no exception, and at most one chance in a hundred that it is luck. Nothing
   is decided by a rule until a person approves it, and the first correction of one of its answers stops it.
3. **The order is: own answers, approved rules, then the model.** What is left is asked of the workspace's model as before, checked as
   before, and goes to a person when there is no model. A preview or dry run uses all this and keeps nothing.
4. **The settled answers are an exam.** Up to 60 of them, the ones a person had to correct first, are put to any model the instance can
   reach, one not in use included. The score is right answers, answers made up from nothing, and a low bound for how often it would be
   right on more questions like these. A pass is 95% right and none made up, on at least 20 questions.
5. **A workspace can require a pass.** With that on, changing the model in Settings is refused until the new one passes.
6. **One report says what happens if the provider goes away.** For each workflow, from its latest run: it uses no model, its own answers
   decide everything, it can move to a model that passed, or how many of its judgments would wait for a person.
7. **Studio shows it where people work.** Knowledge, AI models: the report, decisions a month by who made them, rules to approve and the
   exam. In a run: each answer, who gave it, and a way to confirm it or put it right.

## Consequences

The share of judgments that need a model falls with use, and it is shown month by month from the decision ledger (ADR 0084). A
workspace's model becomes a choice made on its own evidence. The store holds the values each question looked at, so data requests
search and rewrite it and retention sweeps it with the runs it came from.

Not covered: a judgment an installed XO makes with its own prompt (ADR 0094), which is neither remembered nor on the exam.
Evidence: `packages/judgments/test`, `apps/api/test/own-judgments.test.ts`, `apps/studio/test/ui/lasting-edge.test.tsx`.
