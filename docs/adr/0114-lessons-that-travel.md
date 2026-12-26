# ADR 0114: Lessons that travel without the data

Date: 2026-12-26. Status: accepted (engineering).

## Context

Rules learned from people's answers (ADR 0100) stay in the workspace that settled them. A firm settles the same questions at every client,
so the second client starts from nothing although the firm already knows. Pooling clients' data would solve that and is not acceptable.

## Decisions

1. **What travels is the rule and the question, nothing else**: the words the question is asked in, its choices, and the one condition.
   With it goes how many answers it covered where it was learned. No answer, row or document. The person sees every word that would
   leave before sending it.
2. **A person at the client sends it.** One rule at a time, to a firm that is let in.
3. **It stays home if it carries something of the client's**: a name its records or its people hold, anything shaped like a person's name,
   an address, or a number with four digits or more. A doubt keeps it home.
4. **The firm looks at it first.** Someone there puts it in the method or leaves it. The firm is told which client it came from; other
   clients are told only that the firm suggests it.
5. **Every client tries it on its own settled answers before it is used.** Right on all it speaks about: it holds. Wrong on one: it cannot
   be used there. Nothing to try it on: the screen says so, and a person decides.
6. **It stops where it is wrong.** A correction stops it at that client (ADR 0100), and the firm sees at how many clients that happened.
7. **Nothing is pooled across firms.** There is no library of everyone's rules.

## What it does not do

Promise that a rule names nobody: a name XO does not know, written in plain words, can pass. That is why a person reads every word first.
Lessons are matched by the exact words of the question; the same question asked in other words is another question.

Evidence: `packages/practice/test`, `apps/api/test/due-dates-and-practice.test.ts`, `apps/studio/test/ui/due-dates.test.tsx`.
