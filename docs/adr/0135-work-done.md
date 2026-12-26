# ADR 0135: What XO did, in finished pieces of work

Date: 2026-12-26. Status: accepted (engineering). Prices are the operator's to set; XO ships none.

## Context

A customer who cannot see what they had for their money compares it with nothing. Counting runs, messages or tokens counts what XO spent and not
what was done, and charging by them charges most for work that went wrong.

## Decisions

1. **A piece of work is finished work**: an email that went and did not come back, a change made in another system, a row handed over, a list
   made, a reminder sent, something somebody asked to be told. It is counted afterwards, from the record each of these leaves.
2. **These count for nothing**: a run, a question, a model call, an approval, and whatever failed, bounced, was undone or is in doubt.
3. **It is shown as a picture**: "What did XO do this month?" gives the pieces by kind, day by day, what did them, and an estimate of the time
   they take by hand at stated minutes. "What is running?" shows everything that is kept going.
4. **It is the unit a plan may charge by** (`work` in the plans file: so many included, so much for each one more, a cap the customer knows
   beforehand). The usage of an organisation gives the pieces, and what they come to where the plan says so.
5. **The count says nothing about a person.** It is by workflow, never by who approved.

## What it does not do

Set a price, make an invoice from it, or say what the work was worth: results a customer accepts are ADR 0111.

Evidence: `apps/api/test/ways.test.ts`, `apps/studio/test/ui/ways.test.tsx`.
