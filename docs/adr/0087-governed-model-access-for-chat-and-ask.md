# ADR 0087 — Governed model access for chat and Ask

Status: accepted (8 December 2026)

## Context

Chat, the Studio conversation and the Ask box sent ordinary (untyped) requests. Under the default residency, `strict_local`,
no hosted model can receive one, so a workspace whose model is a provider API (Gemini 3.5 Flash Lite is the one we are
testing with) got a 412 from every chat surface. Opening raw requests to hosted models (`XO_RESIDENCY=open`) would send the
workspace's client names, emails, policy numbers and document text as they are. Neither is acceptable for launch.

The egress layer already offers a typed request (ADR 0078 and later): a literal template, records tokenised against the
workspace's protection dictionary, a token vault that restores placeholders, and a leak guard over every hosted request.
Workflows use it. Chat and Ask did not.

## Decision

1. **One governed call** (`apps/api/src/chat/governed.ts`) is the only way chat and Ask reach a model. For each selected model
   (primary, then fallback) it decides the reach:
   - a model on this server gets the records as they are (`plain`);
   - a hosted model gets them only as a **typed request**, and only where residency lets typed requests reach it
     (`masked_hosted` with the provider in `XO_HOSTED_MODEL_PROVIDERS`). Every protected value becomes a placeholder; the
     vault (scope `<purpose>-<workspace>`) restores them in the reply before anyone sees it. A reply with a placeholder the
     vault did not issue, or a mangled one, is discarded and the next model is tried.
   - Otherwise the call is refused with a 412 that names what to change.
2. **Chat records.** A chat turn is the records `conversation` (earlier turns, newest kept within 14 000 characters),
   `reference` (attached installed XOs), `document_1…3` (attached uploaded files, 16 000 characters each) and `message`. The
   system prompt is a module-level literal template; it says chat cannot act and that records are data, not instructions.
3. **Documents in chat.** Both chat surfaces accept `documents`: up to three ids of the workspace's uploaded sources. Their
   text (and tables) is read on the server; the stored message keeps ids and names, never text.
4. **The Studio conversation** (`…/intelligence/conversations/:id/turns`) keeps the orchestrator (search, citations, DECIDE,
   DO, LEARN) whenever a model may receive ordinary requests. A turn that carries documents, or a workspace whose only reachable
   model is a contracted hosted one, is answered through the governed call instead, marked `ungrounded_answer` with a notice
   that says why.
5. **Ask** interprets requests through the governed call (literal `ask/interpret` template and response schema), and answers
   general questions through it when no model may receive ordinary requests. Ask gains a `clarify` kind: one short question
   with two to four choices, for requests that could mean different things.
6. Audit records gain counts only: documents attached, whether the request was typed, how many placeholders.

## Testing with Gemini

```
XO_RESIDENCY=masked_hosted
XO_HOSTED_MODEL_PROVIDERS=gemini
GEMINI_API_KEY=…
```

Then Settings → Models: primary `gemini` / `gemini-3.5-flash-lite`. `strict_local` stays the default and still refuses hosted
models outright.

## Consequences

- Knowledge-grounded answers with citations still need a model that may receive ordinary requests (local, or `open` in
  development). Under `masked_hosted` the conversation answers from the conversation and attached documents only, and says so.
  Extending the orchestrator's own calls to typed requests is follow-up work. **Done (A13, Dec 2026):** with only contracted hosted
  models the whole loop runs through `apps/api/src/chat/typed-conversation.ts`: each orchestrator prompt and response schema is a
  template defined at load, everything else goes as tokenised records, and a call with any other instructions is refused. A
  model that cannot follow the structured steps falls back to the grounded governed answer.
- Values the protection dictionary does not know (a client name that appears in no uploaded file and matches no built-in pack)
  are not masked. The data-protection settings screen is where a workspace adds them.
- The data-protection canary test now accepts either outcome per channel (masked and sent, or refused by the leak guard), and
  still asserts that no canary reaches the provider.
