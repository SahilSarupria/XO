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
- **Comparison (M9):** `compare.html` is built from the committed benchmark report. It uses
  `evaluation/reports/reconcile-vs-model.json` when the model and agent arms have been run and the file committed
  (`npm run bench:vs-model -w @xo/api` with a provider key). Otherwise it uses `evaluation/reports/reconcile-baselines.json`,
  which has only the arms that need no model and which `apps/api/test/agent-baseline.test.ts` keeps current. Each column
  comes from the same report. An arm that has not run shows "Not measured". The build stops if the sentence about the
  changed layout disagrees with the numbers beside it.
- **Case studies (M8):** one page per file in `case-studies/`. Each file is a case study exactly as Studio downloads it
  ("Download as data" under the Pilot tab's Case study and return). Name the file `<slug>.json` (lower case, digits, dashes). The
  build refuses a file without the customer's recorded consent, without two measures against the baseline including logged hours, or
  whose return does not add up from its inputs. Once one exists, the navigation links to `case-studies/index.html`.
- **Legal pages:** placeholders. Counsel writes them (wave T).
- **Budgets:** `lighthouserc.json` (the `Website` workflow). At the last local run, every page scored 0.97 or more on
  performance and 1.0 on accessibility, best practices and SEO, at under 15 kB a page.
