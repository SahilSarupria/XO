# ADR 0085 — Skill packages: what one organisation's XO learned, installable by another

Status: accepted (owner delegation, 8 Dec 2026)

## Context

The owner's question was what an XO package gives that a model or another product cannot. A model knows nothing about a
broker's twelve insurer statement layouts until it has been shown them, and it is shown them again on every call. A product
ships the layouts its vendor wrote. XO learns them from the people who do the work (ADR 0084): each layout a person confirms is
answered for good. That knowledge belongs to the organisation (vision 28: organisation learning must not silently become a
platform rule), but the _structure_ of it (which header holds which column for a kind of document) is reusable expertise, the
original meaning of an Experience Object.

## Decisions

1. **A skill package (`xo-skill/1`, `@xo/skill-package`)** carries a workflow's design (its blueprint, without the record of its
   own runs) and the knowledge people compiled while it ran: confirmed layouts with how each held up (decisions made, confirmed,
   corrected), the relationship between the datasets, and the accepted tolerance. A layout a person corrected is left out.
2. **Structure only, checked.** No value from a document, no file name, no person, no workspace id. `checkStructureOnly` refuses a
   package that is not ids, counts, headers and labels; every header word it carries must be listed in `discloses.headers`, so
   the person exporting it reads exactly what leaves. Export is an explicit act of the manage role, audited with counts.
3. **Signed and verified.** The content's canonical JSON is hashed and signed with Ed25519 by the publishing instance
   (`XO_PACKAGE_SIGNING_KEY`; a generated owner-only key in development). A package changed after signing is refused; so is a
   forged key id. What is stored is verified again whenever it is read.
4. **Installing is proposed, replayed, then approved.** Proposing verifies the package and replays its layouts against the
   receiving workspace's own documents: how many it recognises, and for each workflow using its design, the past documents it
   agrees or conflicts with and the waiting ones it would place. Nothing is used until a manage-role person approves; a package
   that contradicts a person there needs that contradiction acknowledged. Approval sets the workflow up from the design if none
   uses it, and looks at waiting documents again.
5. **The organisation's own knowledge wins.** A package's layouts are used behind the workspace's own: a layout a person confirmed
   there is never overridden by an installed one. Decisions an installed layout makes are knowledge decisions in the ledger under
   `skill:<install>:<layout>`, so a correction puts it up for review like any knowledge. Retiring a package stops its use at once.
6. **Not a marketplace.** Distribution, licensing, ratings and a registry are later work. This decision makes the package real and
   safe to move; how it moves is not decided here.

## Consequences

- An organisation that installs a package starts where another one finished: documents of known layouts are placed on day one,
  with no question and no model call, and the value report shows it.
- The package format and its checks are generic; nothing in them names a domain.
- Trust in a publisher is a key id shown to the approving person; there is no trust list yet.
