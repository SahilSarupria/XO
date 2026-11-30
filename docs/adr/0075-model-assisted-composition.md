# ADR 0075: model-assisted composition, pinned as the deterministic truth

- Status: accepted (Phase 2.1; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The owner wants a customer to say, in chat, "create a brokerage reconciliation workflow", and get it attached to their
environment as an extension. The owner asked for model-assisted composition, with the best composition becoming the deterministic
hard truth. Studio and the platform stay generic: insurance lives in a pack.

## Decision

1. **A blueprint is data** (`@xo/blueprints`). It holds:
   - the document schemas;
   - how to tell each kind of document (words in the name, subject, sender or text);
   - the ledger's policy, intake rules and follow-up.

   Packs ship proven blueprints as patterns (`config/blueprint-packs/*.json`).

2. **Candidates** come from the patterns that fit the goal, from a variant of each, and from a model when the workspace allows one.
   The model sees the patterns and the workspace's document names and headers, never values. Hosted, those are tokenised.
3. **Fixed checks.** Every schema is valid, routed and fed. Every intake rule names fields of the right types. Templates use only
   placeholders XO fills.
4. **Shadow scoring on a labelled month.** Each candidate runs on the customer's own documents, the way the extension will run:
   route, read, record, match. The result is compared with the customer's labels. One false match makes a candidate ineligible.
5. **A person approves.** The approved candidate is pinned by the digest of its content and installed:
   - its schemas;
   - a ledger;
   - an extension record.

   An installed extension never drifts: changing it means composing and approving again. Approving without a labelled month needs
   an explicit `acceptUnscored`, which is recorded.

6. **Learning.** A scored, approved design is saved as the workspace's proven pattern, offered first next time.
7. **Running.** The extension processes each new source in five steps:
   1. route it;
   2. read it;
   3. record it;
   4. match;
   5. open cases and bring in replies.

   An email nothing fits is tried as a reply. A document nothing fits is listed, never guessed.

## Consequences

- With model steps off, composition still works from the packs. The model only adapts.
- The scheduler runs every installed extension after a sync brings new documents. Studio sets one up from a goal under
  Workflows, or from the Ask box: a request for new ongoing work ("create a brokerage reconciliation workflow") is recognised by its
  words or chosen by the model, and opens the composer in the conversation with the goal filled in.
