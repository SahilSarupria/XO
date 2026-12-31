# ADR 0108: The public comparison page (M9)

Date: 2026-12-31. Status: accepted (engineering). Follows ADR 0086 (XO against a model, E1), ADR 0106 (an agent and an automation
tool, E5) and P-6 (the public site claims only what is tested).

## Context

M9 asks for an honest comparison page: XO next to a general chat assistant, an agent and an automation tool, using the numbers
from E1 and E5. A comparison page is where products usually overclaim. The site already refuses any sentence that the capability
register does not back, but a table of numbers is not a sentence, and numbers typed into a page go stale the day the product
changes.

## Decisions

1. **The numbers are data, never typed.** The benchmark script writes `evaluation/reports/reconcile-baselines.json` next to the
   Markdown report. It holds only the arms that need no model (XO, the automation tool), without the latency that varies from run
   to run. `apps/api/test/agent-baseline.test.ts` reruns those arms on seed 31337 and fails if the committed file differs, so a
   product change that moves a number fails CI until the report is regenerated.
2. **One run per page.** When a live run of all four arms has been committed (`evaluation/reports/reconcile-vs-model.json`, which the
   same script writes with a provider key), the page takes every column from it, with the model's name and the run date. Otherwise
   it uses the baselines and the two model columns say "Not measured", with one line saying why. The page never mixes columns from
   different runs or seeds.
3. **Sentences stay claims; the sentence about the numbers is checked against them.** The page's two sentences are claims backed by
   a new register row, `execute.benchmark-baselines` (tested). The sentence about the changed layout ("XO … had the month exactly
   right; the automation tool stopped") is also checked against the report it sits beside, and the build stops if they disagree.
4. **What it is not, on the page.** Under the table: the data is generated, one kind of work; the automation tool and the agent are
   built for the benchmark and are not any named product. No competitor is named anywhere.
5. **Static, like the rest of the site.** No scripts, no third-party requests, within the 30 kB budget. The page is in the site
   navigation and in the Lighthouse run. At 390 px the table scrolls inside its frame and the page does not.

## Consequences

- The page is right on the day it is built and cannot drift from the product without failing a test.
- Until someone with a model key runs and commits the live report, half the table says "Not measured". That is the honest state, and
  the register row stays "Pushed: needs real-data test" until then.
