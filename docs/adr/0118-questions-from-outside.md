# ADR 0118: Questions from outside

Date: 2026-12-26. Status: accepted (engineering).

## Context

Much of the work between two businesses is one asking the other something its records already say: has our payment arrived, what is still
open, is this account really yours. A person answers, one mail at a time. More and more, the one asking is an assistant such as Claude,
used by somebody at the other company. An assistant can write the question; only the business can answer it. The more assistants there
are, the more they need somebody who answers for the business and says only what it allows.

## Decisions

1. **One private address for each company**, made by whoever manages the workspace. Only a digest of its secret is kept. A new address ends
   the old one, and it ends by itself after a year. Whoever holds it can ask; the page says so.
2. **A person and an assistant ask the same questions at the same address.** For a person it is a plain page: no script, no account, no
   cookie, and what is typed is posted, never put in the address. For an assistant it is the Model Context Protocol over HTTP, one message
   a request, with no session.
3. **Only what is switched on is answered**, kind by kind for each company: answers for everybody, what is open, whether money came, whether
   an account is ours, what was sent, the rate agreed, what we said we would do. Leaving a question for a person is always possible.
4. **Answers come from the records, in fixed words.** No model reads a question or writes an answer, so nothing written in a question can
   change what is said or done.
5. **An answer is about that company only.** A reference of another company reads as one nobody has. A line written off inside is left to a
   person, because whether it is still wanted is not for a page to say.
6. **Nothing asked changes a record or agrees to anything.**
7. **"Is this account yours" says yes, no, or that it cannot tell.** An IBAN and a plain number can be the same account, so where ours is
   written the other way it does not say no.
8. **What a person answers is read where it was asked.** The person can add a day by which something will be done (ADR 0119), and can give
   the same answer to everybody who asks, in their own words.
9. **How often each was asked is counted; what was typed is not kept**, except a question left for a person. A link answers up to 30
   questions a minute and 500 a day.

## What it does not do

Prove who asks: a link can be passed on, and a name is what somebody typed. Tell the other company that an answer is there: they look
again. Bargain, take an order or a promise. Work for an assistant that cannot reach this address over the internet.

Evidence: `packages/desk/test`, `apps/api/test/asked-from-outside.test.ts` (with the protocol's own client),
`apps/studio/test/ui/questions-quiet.test.tsx`.
