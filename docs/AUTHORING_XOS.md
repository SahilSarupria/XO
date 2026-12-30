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

## The expert interview (K11)

The decision can also be built by interview, in the editor's Interview tab. XO asks two questions (what the decision answers and its
possible answers; what the expert looks at, and for an amount or a count the values that make a difference), then one case at a
time: "what would you decide here?". Each case is the one least like any asked so far, so every combination is reached; among those,
the one where the decision so far rests on the fewest answers. An answer that goes against at least three agreeing answers about
cases like it is asked once more, so a slip is caught and a real exception kept.

From the answers XO builds the simplest decision tree that agrees with every one (at each step the check that tells the outcomes
apart best) and says it in words. To know whether to trust it, the expert answers 50 fresh cases, each fact drawn over its whole
range, without seeing XO's answer; the agreement on those is the measure. Then "Use this decision in the XO" puts the tree into the
draft, with every answer as a worked example and a piece of knowledge saying where it came from. The `expert-interview` suite
measures the same code on simulated experts (docs/EVALUATION.md).

## Its next version, from corrections (X8)

When an installed XO decides a row wrongly, a reviewer opens the run's decisions, chooses **Correct this decision** and picks the
answer it should have given (one of the decision's own answers), with a reason if they like. The override counts against the XO's
quality, and the correction is kept with the facts the XO decided on.

Under **Settings → Capabilities → Expertise installed here**, each XO shows **Corrections and its next version**: where corrections
agree, the check XO proposes at that end of the decision, in words, and the XO's own tests and the corrections scored before and
after. **Open as a draft** makes the next minor version a draft here, with the proposed decision and the corrections as examples; the
new checks rest on a knowledge item that says what the corrections changed. Nothing ships until the draft is signed by its author
and a reviewer, published, installed, and a workflow is moved to it (X10).

## On every model (L7)

An XO says, for each model family (Claude, GPT, Gemini, and `generic` for any other), what a model of that family is given: its
knowledge, guidance and worked examples. Declare `generic` too if the XO should work on a local or open model. Mark a part
`required` when the XO must not be used without it: on a model that part would not be given to, the XO is refused. Its judgments
are not asked of that model, and its tests are not run there, so the bare model never answers in the XO's name. Decisions are made
by XO itself and are the same on every model.

In the Library, **On each of your models** shows, for the workspace's main and fallback models, what the XO gives each one, or
why it cannot be used with it. **Run its tests on** runs its tests on each model. It then says whether their answers are within
3 points of each other, and which tasks they disagree on. When the main model fails, the fallback is asked with the expertise
made for its own family, and the answer names the model that gave it.

## A model drafts, a person confirms (X9)

A capability an XO's model answers (a judgment) can be one a person confirms every time. Declare it in the manifest with
`execution.mode: "human_in_the_loop"` and the facts it takes (`execution.inputSchema`), as for a `model` capability. In a run, the
workspace's model drafts each row's answer with the XO's knowledge (yes, no or not sure, what it says, and what it rests on) and the
run waits: no column says an answer until a person confirms them, so no later step can act on a draft. The person may change any
answer and say why, then confirms them all or does not. A confirmation is decided on exactly what was shown: a change made after
the page was read is refused, and the page reads again.

The run's columns then carry the confirmed answer, what the model drafted (**Judged by**) and who confirmed it, and what they
changed (**Confirmed by**); the run's decisions keep both. A changed draft counts against the XO's quality; one confirmed as
drafted agrees with it; one the model was not sure of is its abstention.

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
