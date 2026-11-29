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
