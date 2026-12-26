# ADR 0130: Any app with a connector address is a source

Date: 2026-12-26. Status: accepted (engineering).

## Context

What makes an assistant hard to leave is less the assistant than what has been plugged into it. The makers of business apps now publish one
address for assistants, in one public protocol. An address given to one assistant works for any other program that speaks the protocol, and
nobody needs to build a connector for each app.

## Decisions

1. **The address is all a person needs.** It can be pasted into the chat or the page for apps. XO finds out for itself whether the app is open,
   wants a key, or wants a sign-in, and a person who manages the workspace signs in once, at the app, never in XO.
2. **XO only looks things up.** A tool the app says changes something is never called. One the app says nothing of is called only after a person
   has said that it only reads. The app is asked again before every look-up, so a tool that changes its description is stopped.
3. **What is looked up becomes a document of the workspace**, a table or a text, kept up to date like a file in a connected folder. Questions,
   workflows, goals, ledgers and pictures use it as they use any other, and nothing that uses it knows which app it came from.
4. **No model chooses what is asked.** A person picks the look-up and fills in its fields once; "the last 30 days" moves with the day.
5. **Part of a list is not taken for the whole.** Where the app gives fewer than it has and no way on, the look-up is refused, unless a person
   says that a part is what they want.
6. **Keys, sign-ins and the address are sealed**, and are given back to nobody. The log names the app and how many rows came.
7. **A sign-in is followed only where it belongs to that address** and only for the person who began it.

## What it does not do

Change anything in an app. Take a sign-in out of an assistant. Work without `XO_CREDENTIALS_KEY`, or for apps that want a sign-in without
`XO_PUBLIC_BASE_URL`. Read what the person who signed in could not read; everybody in the workspace reads what they looked up.

Evidence: `packages/look-ups/test/look-ups.test.ts`, `apps/api/test/plugged-in-apps.test.ts` (against an app made for the test, with the
protocol's own server and its own sign-in), `apps/studio/test/ui/ask-and-see.test.tsx`.
