# ADR 0123: XO in the assistant a person already uses

Date: 2026-12-26. Status: accepted (engineering).

## Context

People will not give up an assistant they like to use XO, and they should not have to. If the assistant asks XO, then what the business
knows, how it works and what it runs are the same whichever assistant asks, and changing assistants costs one sign-in.

## Decisions

1. **One address for everybody** (`/inside`, Model Context Protocol over HTTP). Whoever adds it to Claude, ChatGPT or a program on their
   computer signs in to XO as themselves (OAuth 2.1: code with PKCE, open registration, refresh credentials that work once).
2. **Off until somebody who manages the workspace switches it on.** Starting work from an assistant is a second switch, also off.
3. **It can do what its person may, at that moment.** The place in the workspace, the instance's policy, the account and the switches are
   looked at in every call. When a person leaves, or their account is switched off, it ends with them.
4. **What only a person decides stays with a person.** There is no tool that approves. What an assistant wants remembered is a suggestion.
   Work it starts waits for the same approvals, and the audit log says which assistant started it.
5. **It gives passages with their source and day, not answers.** The assistant does the talking; no model of ours is used or paid for. Every
   sentence of a document is searched, and what could not be read is named, so "nothing is written down" can be believed.
6. **Only known assistants, by the address they return to**: Claude, ChatGPT, programs on the person's own computer, and those a manager
   added. What an app calls itself proves nothing and is shown as such.
7. **Nothing is stored for an app that only registered, or for a sign-in nobody finished.** What they were told comes back sealed by XO.
   Credentials are kept as digests. One that comes a second time ends the access, because two are holding it.
8. **The instance's promise about data comes first.** Where everything stays on its own machines (`strict_local`) this cannot be switched on.
   Where names are masked for hosted models (`masked_hosted`) the same values are masked here. Passwords and keys are never given out.

## What it does not do

Keep an assistant from being misled by what it reads elsewhere: that is why starting work is off by default and approvals are not offered.
Say what the assistant's maker does with a passage once it has it: that is under the terms the business has with them. Tell the assistant
when something new waits: it asks.

Evidence: `apps/api/test/your-assistant.test.ts` (the protocol's own client doing its own discovery, registration, sign-in and renewal),
`apps/api/test/instance.test.ts`, `apps/studio/test/ui/bring-assistants.test.tsx`.
