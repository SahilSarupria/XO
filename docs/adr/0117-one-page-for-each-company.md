# ADR 0117: One page for each company

Date: 2026-12-26. Status: accepted (engineering).

## Context

What a business has settled with another company is spread over what XO keeps: money owed (ADR 0077), promises (ADR 0103), rates (ADR
0109), answers from their side (ADR 0101), notes (ADR 0110), exceptions (ADR 0115), accounts (ADR 0116). Somebody about to call them needs
all of it at once, and needs the two things that matter first.

## Decisions

1. **Nothing new is stored.** The page is made when it is opened, from what each part already holds. What is corrected there is corrected
   here.
2. **"Before you talk to them" comes first, in a fixed order**: an account against their own word or not confirmed; what they answered and
   nobody read; what they do not accept; promises that did not come; what is overdue; how they keep promises; what is short of the rate
   agreed; what still waits for them; the last exception. No model writes it. A kind with nothing to say is left out.
3. **Then where they are paid, the money, the exceptions with their reasons, and what happened**, latest first.
4. **A company is one company however it is written**: capitals, dots and spaces do not make another one. Different names are different
   companies until a person says otherwise.
5. **No score.** Numbers about promises are counts of what happened, with the reason to open them. Nothing here ranks companies or leaves
   the business.
6. **It opens from wherever a company is named**: goals, promises, agreed rates, Home.

## What it does not do

Join two names of one company by itself. Show who works there beyond the note a colleague left. Bring in what is known elsewhere, such as
a company register.

Evidence: `apps/api/test/exceptions-accounts-companies.test.ts`, `apps/studio/test/ui/exceptions-companies.test.tsx`,
`apps/studio/test/ui/home-companies.test.tsx`.
