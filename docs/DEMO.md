# Try XO in Studio: the demo

One command starts everything:

- XO's API and Studio.
- PolicyDesk, a small fictional policy application.
- A seeded workspace, "Harbour Brokers (demo)".

Everything in ADR 0093–0095 can then be tried in Studio without writing code.

```sh
npm install          # once
npm run demo         # start (the workspace is seeded on the first run)
npm run demo -- --fresh   # forget the demo's data and seed again
```

When it is up, it prints:

- **Studio** at `http://localhost:5180/?dev=1`. Paste the printed access key into "Access key" at the bottom of the sign-in page.
- **PolicyDesk** at `http://127.0.0.1:4610`. Its page lists the policies and the renewal quotes, and shows what it told XO. Each
  policy has a "Mark reviewed" button, which sends XO a `policy.updated` event. "Ship v2" changes its quote API.

**Demonstration only.** Every person, policy, contract and rule here is fictional. The demo runs with development settings: unsigned
packages, and an application on this computer over plain HTTP. Both are refused in production. Its data lives in `./.xo-dev/demo`.

## What the seed sets up (through XO's own HTTP API)

- **PolicyDesk's 12 policies, as a list.** They are chosen so that every outcome appears: eligible, not eligible, missing
  information, and needs a person.
- **The Insurance Renewal Specialist XO** (`scripts/demo/renewal-specialist.ts`). It is built with the package SDK, published to the
  workspace's registry, then installed. It carries:
  - knowledge;
  - a decision tree (eligible / not eligible / needs a person; a missing fact leaves a policy undecided);
  - a model-run judgment (a renewal note);
  - safety rules (block a lapsed renewal; warn on a large premium);
  - worked examples;
  - provenance;
  - a benchmark set.
- **PolicyDesk attached as an application**, with its three operations checked on its test record.
- **An organisation rule:** landlord renewals go to a person.
- **Supplier contracts and the business's contract guidance**, learned and approved.
- **A kept version** of what the organisation knows.
- **The renewal workflow.** It is approved, subscribed to PolicyDesk's `policy.updated`, and has been run up to its approval.
- **Two more designs:** a weekly count email, and a contract review no installed XO covers.

## The seven checks

1. **A plain workflow does not use the XO.**
   - Go to Workflows → "What should happen?" and enter _"Every Friday, email me the number of policies due for renewal"_, then press
     _Design it_.
   - Under **Does this need an XO?** the design says _A workflow is enough_, with the factors (every step is deterministic, it
     recurs).
2. **The XO is used where judgment is.**
   - Design _"Find policies due for renewal and identify which ones are eligible"_. It says _An installed XO does part of this:
     renewal_specialist 1.0.0_.
   - To see an answer, its basis and the safety outcome, go to Settings → What XO can do → _Try a decision_. Enter 25 days, 1
     claim, documents yes and premium 24800. The answer is "needs a person: a large premium is reviewed by a person".
3. **Creating quotes, governed.**
   - Open Approvals (or Workflows → the renewal workflow's run).
   - The approval lists the four eligible policies with what will be sent for each:
     - **For a person:** Hugo Weber, because his policy has lapsed (the XO says so).
     - **Left out, with why:** Elena Petrova and Luca Rossi (a fact is missing) and Isha Kapoor (the organisation's rule).
   - Approve it. PolicyDesk's page shows the four quotes, which XO read back, and Settings → Activity has the audit.
4. **A goal no XO covers.**
   - Design _"Review each supplier contract and flag those whose indemnity clause is unlimited"_. It says _No installed XO covers
     this_, names the gap (reading what the text of "Indemnity Clause" says), and notes that it was seen in more than one goal.
   - Under Settings → What XO can do → _XOs proposed for what nothing installed covers_, take it step by step:
     1. ask for it;
     2. choose the approved guidance and write three worked examples (`indemnity_clause=… => yes`);
     3. draft, check and review it;
     4. approve and install it (a manager).
   - Nothing is made or installed unless you take each step. Its benchmark is said to be not run unless a model is configured.
5. **An event runs only for its record.**
   - On PolicyDesk's page, press _Mark reviewed_ on HB-1006.
   - PolicyDesk tells XO, and XO starts the renewal workflow for that one policy. Its log on PolicyDesk's page says so. If a run is
     still waiting for a person, the event is not started, and PolicyDesk's log shows why.
6. **Upgrades and pinning.**
   - Run:
     ```sh
     npx tsx scripts/demo/seed.ts --upgrade --workspace <id> --key <key>
     ```
     The id is printed at the first start and kept in `.xo-dev/demo/seeded.json`.
   - This installs the Renewal Specialist 1.1.0, with a claims limit of 1. The approved workflow stays on 1.0.0, and its next run
     stops at the decision step rather than use a version no one approved. A new design uses 1.1.0.
   - Settings → What XO can do shows which workflow is on which version.
   - "Ship v2" on PolicyDesk changes the quote API. XO proposes the upgrade and names the workflows it touches.
7. **Privacy modes.** Start with `XO_RESIDENCY=masked_hosted XO_HOSTED_MODEL_PROVIDERS=gemini GEMINI_API_KEY=… npm run demo`, and
   choose Gemini in Settings → Model.
   - **masked_hosted:** ask _"Check whether customer Anika Rao, account HB-1001, is due for renewal"_. Gemini receives "Check
     whether customer PERSON_…, account ID_…, is due for renewal", and the answer you read has the real values back.
   - **strict_local:** nothing goes out.
   - **open** (development only): the message goes out as written.

   `apps/api/test/privacy-modes.test.ts` proves each mode on the payload the provider actually receives.

`apps/api/test/demo-environment.test.ts` runs checks 1 to 6 against the demo's own PolicyDesk, package and seed.
