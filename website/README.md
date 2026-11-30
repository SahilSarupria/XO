# XO public site (P-6)

Static pages, no scripts, no web fonts, no third-party requests.

    npm run site                       # builds website/dist
    XO_SITE_APP_URL=https://app.example.com npm run site

- **Words:** `content.ts`. Every statement about what XO does is a claim with the register rows behind it
  (`evaluation/capabilities.json`). The build stops on a claim backed by a row below "tested".
  `packages/evaluation/test/website.test.ts` also refuses any paragraph that is neither a claim nor marked as copy.
- **Pricing:** comes from `apps/api/config/plans.json` (P-3). The prices there are placeholders until launch.
- **Samples:** "Open the … sample" goes to `<app>/signup?plan=free&sample=<id>`. After sign-up, the app creates the sample
  workspace with `POST /organizations/{orgId}/sample-workspaces { "sample": "<id>" }`. The sample documents are in
  `apps/api/config/samples/`, and every one says it is made up.
- **Legal pages:** placeholders. Counsel writes them (wave T).
- **Budgets:** `lighthouserc.json` (the `Website` workflow). At the last local run, every page scored 0.97 or more on
  performance and 1.0 on accessibility, best practices and SEO, at under 15 kB a page.
