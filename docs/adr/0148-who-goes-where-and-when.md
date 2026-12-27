# ADR 0148: Who goes where and when, worked out by a program

Date: 2026-12-28. Status: accepted (engineering).

## Context

Rotas, seating, time slots, turns, groups and work handed out are planned in every business and every club, week after week, and people take
them to a general assistant. A model writes a first plan that reads well and does not know where it is wrong. On ConstraintBench (2026) the
best model kept every rule in 65% of 200 planning tasks and the Claude models tried in 49% to 50%; for crews it was almost none. On
SCHEDBench valid nurse rotas fell from 97% (easy) to 1.7% (hard). Its authors say what this ADR does: let the model at most put the problem
into words, and let a program solve it. Before this, ten ordinary requests for a plan gave none in XO.

## Decisions

1. **One engine for all of them.** A plan is people (or things), places and rules: a shift, a seat, a slot, a turn, a group and a
   colleague who is given work are all places. `packages/placing` has no I/O, no word of any trade and no model.
2. **A closed set of rules** (`model.ts`): cannot, only there, always there, together, apart, at least so many of a kind, mixed, the same by a
   column, at most and at least, hours between, not after, days in a row, a weight, and even. Each knows how to say itself.
3. **A search fills the places** (`solve.ts`), the same words giving the same plan, and **a second program checks it** (`check.ts`) that shares
   nothing with the first but the rules. What the board shows is what the second one found.
4. **A place that cannot be filled stays empty and says why**: how many cannot then, are on already, or are kept out by which rule; who is one
   thing away; and, where counting proves it (`bound.ts`), that no plan under these rules fills more. No rule is bent without a person's tap.
5. **What is hard to keep is shown, not hidden.** Where a rule gives way (one of the kitchen on every shift, with two of them), its tile says
   where it does not hold.
6. **A board that is looked at**: days across, times down, two letters for each person; tables with seats around them; slots on a clock; turns
   one after another. A tap on a person lights their places, a tap on a place says who could take it. The rules are tiles, put in and out.
7. A plan is a file of the workspace, with its last versions to go back to; an audit entry carries ids and counts only.

## What it does not do

No advice on what the law says about working hours, rest or notice: a rule is there when a person puts it there. No pay. No score for
anybody. Large plans are searched for a second or two, not proven best; the board only says "no plan fills more" where that is proven.

## Evidence

`packages/placing/test/placing.test.ts`: small plans made up by chance held against every possible plan (1,242 that could be decided in the
long run, 90 in the test): never a broken rule, never a place left empty that could be filled, the bound never wrong; of those with gaps,
39 of 57 were proven by counting. Nine people and a week take under a tenth of a second, 60 people and four weeks about 0.6 seconds, 200
people and two weeks about 0.7. `apps/api/test/placing.test.ts`, `apps/studio/test/ui/placing.test.tsx`.
