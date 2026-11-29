# Reconciliation pilot: how to test XO on real payment data

Goal: find out, with real exports and honest labels, whether XO (or the reference engine) can reconcile payments without ever
settling a payment against the wrong receivable. **The number that matters is false matches. It must be 0.**

## 1. Files (CSV, UTF-8, header row)

| file         | columns                                                          | one row per                                                           |
| ------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| `ledger.csv` | `id,reference,payer,expectedAmount,dueDate` (dates `yyyy-mm-dd`) | receivable the broker expects to be paid                              |
| `bank.csv`   | `id,date,amount,narration`                                       | credit that arrived (narration = the free text on the statement line) |
| `labels.csv` | `creditId,ledgerId,action`                                       | truth for each credit                                                 |

`action` is one of: `match`, `duplicate`, `unmatched`, `wrong_payer`, `late`, `short_pay`, `short_pay_major`, `over_pay`.
The rules behind them are the payments desk manual (`xo recon-compile` prints how well the compiler understands it); change the
thresholds in `matcher-config.json` (`tolerancePct`, `majorShortPct`, `lateDays`) to match the desk's real ones.

## 2. Procedure

1. **Pick one month** of real exports. Build `ledger.csv` and `bank.csv` from them.
2. **Label before looking at any engine output.** A person who has NOT seen what the engine does fills `labels.csv`
   (ideally two people for a sample of 50 and agree on disagreements). This is the oracle.
3. **Anonymise** before any model sees it: `xo recon-anonymize --in real --out anon --salt <secret>`.
   It pseudonymises payers and references (also inside narrations), masks long digit runs and e-mails, keeps amounts and dates,
   and **refuses to write** if the anonymised data changes the engine's decisions. It cannot remove a person's name typed into free
   text: read `anon/bank.csv` before sending it anywhere. Keep the real files private.
4. **Baseline**: `xo recon-eval --data anon` scores the reference engine. Record false matches, missed matches, action accuracy.
5. **Try the tooling first** with `xo recon-synth --out demo` (synthetic data with truth).
6. Run the existing Aastha engine over the same files, convert its output to the same decision shape, and score it the same way.

## 3. Gates

| gate                                         | pass                                                            |
| -------------------------------------------- | --------------------------------------------------------------- |
| false matches                                | **0** on the labelled month                                     |
| every decision names its evidence            | yes (the reference engine does; check the XO output too)        |
| truth match credits settled without a person | report it; target decided with the desk                         |
| exceptions classified correctly              | ≥ 95% action accuracy, with the confusion table read by a human |
| hours saved per month                        | measured against the staff's current time, not estimated        |

Then shadow-run for a month next to the manual process, with human approval on every revert.

## 4. What this does NOT show

- Willingness to pay (see `DEMAND_VALIDATION.md`).
- That XO generated the logic: compare with `xo recon-compile --mode model-assisted`, which checks whether the compiler can build the
  desk rules from the manual itself.
- Behaviour on formats the month did not contain. Add the odd statements (bundled payments, part payments over two credits) before trusting it.

## 5. Through the product (G-8, shadow mode)

The same month can run through XO itself, with the decision logic read from the desk manual rather than written by hand:

1. **Upload or connect the exports.** Upload `ledger.csv` and `bank.csv` (and, for scoring, `labels.csv`) as workspace sources, or let a connected folder sync them.
2. **Read the manual into rules.** Upload the desk manual and call `POST /workspaces/{id}/rule-readings { sourceId }`. This needs model steps on (`modelSteps.mode` `local`, or `hosted_tokenised` with tokenisation).
3. **Decide the open sentences.** A person decides each open sentence with `POST .../decisions`. The tree may settle nothing while any sentence is open.
4. **Run the month.** Call `POST /workspaces/{id}/matching-runs` with:
   - `readingId`;
   - `expected { sourceId, columns: { id, reference, party, amount, dueDate } }`;
   - `received { sourceId, columns: { id, date, amount, text } }`;
   - `inputs`, which maps each tree input to one of the matcher's facts: `reference_found`, `counterpart_named`, `repeats_settled`, `days_after_due`, `amount_difference_pct`;
   - optionally `labels { sourceId, columns: { receivedId, expectedId, outcome } }` and `aliases`.

What the run does:

- It settles nothing: it is a shadow run.
- It records each decision with its evidence, and lists every row it did not settle as an exception for a person.
- With labels, it reports false matches (must be 0) and missed matches.

On the synthetic month (`apps/api/test/matching-runs.test.ts`), with a careful-reader stand-in for the model and a person closing the "no rule here" sentences, there were 0 false matches and 0 missed matches across 216 credits, and every decision had its evidence. This is not yet measured on a real month (wave T).

Not built yet:

- sending exceptions to the Inbox;
- drafting revert e-mails with payload approval.
