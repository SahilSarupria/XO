# ADR 0129: XO by email, at an address of the business's own

Date: 2026-12-26. Status: accepted (engineering).

## Context

Not everybody opens a new application, and everybody has email. Assistants are getting addresses of their own, so writing to one is nothing
new. Whose address it is matters: one that belongs to the maker of an assistant goes with that maker, with every thread in it.

## Decisions

1. **The address is the business's**: one of its own that lands in a mailbox it has connected (`xo@…`, or `office+xo@…`). The threads are in
   that mailbox, whichever model or assistant is used next year. The mailbox's own address is refused unless it is kept for XO alone, because
   colleagues write to each other at it.
2. **Only people of the workspace are answered, each alone, at the address on their account**, whatever address the message asks to be
   answered at. Strangers are not answered at all.
3. **A sender counts only when the provider that received the message checked them.** How that provider marks it is learned once, from a first
   message with a code from the person who sets it up. A message nobody vouched for is not acted on; its supposed writer can say "that was me"
   in XO.
4. **A person can do by email what they may do in XO, and see what they may see there** (the same tools as ADR 0123): ask, hear what needs
   them, start work where that is allowed, suggest a line for the team's memory, hand over a result to compare or a finished document to keep.
5. **Nothing is approved by email.** The answer says where in XO it waits.
6. **What is asked does not become something the business knows.** The message, and what was attached to be compared or kept, is taken out of
   the documents XO answers from.
7. **It answers from the records and names them.** With a model chosen, in sentences that each rest on a document; without one, with the
   passages themselves. Automatic messages are ignored, forty a day are answered for each person, and a stopped or paused XO holds what comes.

## What it does not do

Answer anybody outside the workspace (ADR 0118 is for that). Work on an instance that keeps everything on its own machines. Understand
commands in other languages than English; questions may be in any language the model reads. Answer at once: it looks every two minutes.

Evidence: `apps/api/test/xo-by-mail.test.ts` (against a mail server and a provider made for the test),
`apps/studio/test/ui/finished-moving-mail.test.tsx`.
