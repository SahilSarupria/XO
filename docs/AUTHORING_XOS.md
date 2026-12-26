# Writing an XO in Studio (X1)

An expert writes an XO (Experience Object) in Studio's Library with no code and no command line: what it is for, the knowledge it
rests on, one decision, safety rules, and worked examples that are also its tests. It is previewed on rows, signed by its author and
a reviewer in their own browsers, published to the workspace registry and installed like any package.

## The parts

| Part         | What the expert writes                                                                                         | In the package                        |
| ------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| About        | Title, name, version, field of work, what it decides, what it is for, what it does not do, where it comes from | manifest metadata                     |
| Knowledge    | Each rule, practice or fact, with its source                                                                   | `knowledge_graph`                     |
| Decision     | The facts it looks at; checks (yes/no) and outcomes; a check may rest on a piece of knowledge                  | `decision_trees` (executable form)    |
| Safety rules | Stop or warn about an answer, when conditions over the outcome and the facts hold                              | `safety_rules`                        |
| Examples     | The facts of a case and the outcome expected (`not decided` when a needed fact is left out); why, optionally   | `benchmark_suite`, `reasoning_traces` |

Conditions are built from choices (a fact, a comparison, a value, joined by "and") and written in the decision trees' safe expression
language; anything more (an "or", a calculation) is written as text. Every check and rule is shown back in words.

A draft is held to the same rules as a shipped starter XO: it is turned into a starter's files and read by the same reader
(`apps/api/src/library/starters.ts`, `starterFromFiles`), so it builds into an ordinary `.xo` package, deterministically. Before it can
be signed or published it must have no problem left: at least one piece of knowledge, its scope and limitations, a decision that
reaches every step and gives an `outcome` at every end, safety rules that read only what the decision takes or answers, and at least
three examples, every one giving its expected outcome, with every outcome shown by one.

## Signing

The server never holds a signer's private key. In Sign and publish, Studio makes an Ed25519 key with the browser's own Web
Cryptography, with a private key that cannot be exported, keeps it in the browser (IndexedDB) and registers its public half in the
workspace (`POST /workspaces/{ws}/signing-keys`, X12). The server gives the bytes to sign (the manifest without signatures); the
browser signs them; the server checks the signature under one of the signer's keys in force and keeps it with the package id it is
over. Any edit drops the signatures. Its author signs as `creator`; a different member with the review permission signs as
`reviewer`. A workspace with `trust.requireAuthorAndReviewer` installs it only with both.

A signer's first key is in force at once; a key added later (for example from a second device) only after the rotation delay
(`XO_SIGNING_KEY_DELAY_HOURS`, default 72).

## API

`/workspaces/{ws}/xo-drafts`: list and create (blank or `from: { starter }`); `/{draftId}`: get, save (guarded by
`expectedRevision`), delete; `/{draftId}/preview`: run on rows (or pasted CSV), saved or as on screen; `/{draftId}/signing`: what to
sign and who has; `/{draftId}/signatures`: sign; `/{draftId}/publish`: publish (refused when the same name and version are already
published with other content). See `docs/developers/API_REFERENCE.md`.
