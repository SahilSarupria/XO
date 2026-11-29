# Demand validation kit

No benchmark can tell you whether anyone will pay. This can.

## 1. Who to talk to (5 to 10 people)

Operations and finance staff at Aastha and at other brokers or agencies: the people who do reconciliation, chase short payments and
write the revert emails. Not decision makers first: the people with the pain.

## 2. Interview guide (30 minutes; do not pitch)

1. Walk me through the last time a payment did not match. What happened, step by step?
2. How many hours a month does reconciliation take? Who does it? What does a mistake cost (money, a customer, an insurer relationship)?
3. What do you use today (spreadsheets, the insurer portal, an in-house tool, an ERP)? What did you try that did not work?
4. What would make you trust an automatic match? What would make you stop trusting it?
5. Which exceptions waste the most time? Which ones can never be automatic?
6. Who has to approve a revert before it goes out? How long does that take?
7. If this were fixed, what would you do with the time? What would you pay to have it fixed? (Listen for a number or a refusal; do not suggest one.)
8. Who else feels this? Can you introduce me?

Record the answers in the person's words. Score each interview: pain (0-3), money already spent on it (0-3), current workaround cost (0-3), authority to buy (0-3).

## 3. What counts as evidence

| signal                                            | strength                |
| ------------------------------------------------- | ----------------------- |
| praise, "sounds useful"                           | none                    |
| they hand over a real month of exports            | medium                  |
| they give hours and a monthly cost                | medium                  |
| they agree to a shadow-run pilot with named staff | strong                  |
| letter of intent or paid pilot                    | strong                  |
| they refuse to share data or name a price         | informative: record why |

## 4. Pilot letter of intent (template)

> [Company] intends to run a [4-week] shadow pilot of automated payment reconciliation with [Provider], using [one month / N months] of
> its own exports, anonymised as agreed. Success is: zero false matches on the labelled sample, [X]% of true matches settled without
> a person, and a measured [Y] hours saved per month. If those are met, [Company] intends to proceed to [paid pilot / subscription] at
> [price or range to be agreed]. This letter is not a purchase commitment.

## 5. Decision rule

After 8 to 10 interviews: if fewer than 3 describe pain with money or hours attached and none will run a pilot, stop building features
and change the wedge. If 3 or more will share data and one will sign a letter of intent, run the pilot in `RECONCILIATION_PILOT.md`.
