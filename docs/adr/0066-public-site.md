# ADR 0066: the public site claims only what is tested (P-6)

- Status: accepted
- Date: 2026-11-30

## Decision

1. **Static pages, no scripts.** The site is built by `website/build.ts` from `website/content.ts`. It has no scripts, no web
   fonts and no third-party requests, so it needs no cookie banner and is fast on any connection. `npm run site` writes
   `website/dist`. The site is not an npm workspace, so it adds nothing to the lockfile.
2. **Every claim names its evidence.** Each statement about what XO does is a `Claim` with the capability-register rows behind
   it. The build stops when a row is unknown or below "tested". A test also refuses any page paragraph that is neither a claim
   nor marked as plain copy: a label, sample data, a price or a legal placeholder. A claim backed by a "measured" row, such as
   the certificate-sending example, may appear. A row that is only "implemented" or "integrated" may not.
3. **Pricing is the plans configuration.** The pricing page renders `apps/api/config/plans.json` (P-3), and says the prices are
   placeholders until launch. Changing a plan changes the page. Nothing on the page is hard-coded.
4. **Samples are real workspaces of made-up data.** There are three industries: accounts receivable, logistics and
   professional services. Each is a folder under `apps/api/config/samples/`. Every file is named "Sample - …", every document
   says it is made up, and only example.com addresses are used.

   `POST /organizations/{orgId}/sample-workspaces` opens a sample as an ordinary workspace:
   - the workspace carries `sample`, and its sources have origin `sample`;
   - any member may open one, and a stranger gets 404;
   - its documents count against the plan's storage, like any upload.

   A body field cannot make a normal workspace look like a sample. The site links to `<app>/signup?plan=free&sample=<id>`.

5. **Legal pages are placeholders** that say counsel is writing them. Nothing on them is a term.
6. **Budgets:** Lighthouse CI on three pages checks:
   - scores: performance ≥ 0.9; accessibility, best practices and SEO ≥ 0.95;
   - LCP ≤ 2 s and CLS ≤ 0.05;
   - under 50 kB in total;
   - no scripts, fonts or third-party requests.

   A static check in the test suite repeats the size, script, request and heading rules.

## Consequences

The site cannot say more than `docs/STATUS.md` supports: raising a claim means raising the row first. Studio's sign-up has to
carry `sample` through to the new organization (S1).
