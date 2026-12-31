# ADR 0109: A case study and the return, from the pilot's measured numbers (M8)

Date: 2026-12-31. Status: accepted (engineering). Follows ADR 0108 (the comparison page) and E4 (the pilot report against the
team's baseline).

## Context

M8 asks for a case study and an ROI calculator built from the pilot's measured numbers. It is done when one case study with
measured numbers is published. Case studies and ROI calculators are where vendors most often round up: an estimate goes in where a
measure is missing, a generous assumption goes unlabelled, a quote goes out without the customer's agreement. The pilot report
(E4) already measures the outcome against the team's own baseline and refuses to guess. This decision extends that discipline to
what is published.

## Decisions

1. **One source: the pilot report.** `GET /workspaces/{ws}/ledgers/{id}/pilot/case-study` builds the case study from the same report
   as the Pilot tab, for the same period, so the two can never disagree. It carries `sha256:` of the report in canonical JSON. Anyone
   who can see the pilot can recompute it and check the numbers.
2. **Every input says where it comes from.** The return's inputs are _measured_ (hours the team logged with XO, the running cost
   recorded, mistakes in XO's record), _baseline_ (the team's numbers from before XO, the hourly cost if the baseline has one) or
   _assumed_ (XO's price, what a mistake cost, a one-off cost, or an hourly cost given in place of the baseline's). Assumed inputs are
   labelled as such wherever the case study appears: in Studio, in the Markdown and on the site.
3. **Nothing estimated in place of a measure.** The report estimates month-end hours from decisions when the team has not logged
   them. The case study does not use that estimate: hours count only when logged. A return with a missing input (the baseline,
   logged hours, an hourly cost, the running cost, XO's price) is not worked out, and it lists what is missing. A running cost
   recorded in another currency is treated as missing, not converted.
4. **The arithmetic.** Monthly net = (hours before − hours now) × hourly cost + (mistakes before − mistakes now) × cost of a mistake
   (only when given) − running cost − price. Payback = one-off cost ÷ monthly net: 0 with no one-off cost, and none when the net is
   not positive. Annual return = (12 × net − one-off) ÷ (12 × (running cost + price) + one-off). A negative net is shown as negative;
   the calculator does not hide a pilot that did not pay.
5. **Consent before publishing.** A manager, signed in recently, records the customer's consent: named (the name to use) or
   described (words the customer chose), who at the customer agreed, on what day, and an optional quote. Each consent is kept as a
   version; the latest applies; withdrawing it stops publishing immediately. Both actions are audited
   (`ledger.case_study_consent_recorded`, `ledger.case_study_consent_withdrawn`). A case study is _publishable_ only with consent,
   a baseline, logged hours, at least two measures with both a baseline and a measured number, and a return worked out. Otherwise it
   says what stops it, and its Markdown is marked as a draft.
6. **Publishing on the site is a reviewed commit.** Studio downloads the case study "as data" (`xo-case-study/1`). Committed to
   `website/case-studies/<slug>.json`, it becomes `case-studies/<slug>.html`, with an index and a navigation link once one exists. The
   build re-checks what Studio checked (consent, two results with logged hours, a worked-out return, a digest) and recomputes the
   return's arithmetic from its inputs. A file edited by hand to flatter the numbers stops the build. The site stays static: the
   calculator itself lives in Studio, where the inputs are.

## Consequences

- No case study is published yet. Publishing needs a real pilot with logged hours and a customer who agrees, so the register row
  stays "Pushed: needs real-data test" until the first one is committed.
- Studio's Pilot tab gains "Case study and return". The assumptions are kept for the session only, not stored: the case study is
  recomputed from the records each time.
