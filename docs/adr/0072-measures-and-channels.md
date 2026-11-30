# ADR 0072: measures from a ledger's own records, and the channel each document came by

- Status: accepted (Phase 1.5; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The pilot's gates measure four things:

- month-end time;
- the share of cases closed with no person;
- mail-to-status latency;
- running cost.

Its improvement suggestions need evidence of where time goes. One suggestion must emerge by itself: statements that Aastha
downloads by hand into a folder. That is only visible if XO knows how each document arrived.

## Decision

1. **Measures are counted, not estimated,** from the ledger's events, its cases, the field readings and the sources' records:
   - documents by channel;
   - matches by rule and by person, and undos;
   - follow-up counts and people's decisions;
   - model calls;
   - arrival-to-ledger minutes (median and p95).
2. **Each document's channel comes from its source record:**
   - a mailbox, a folder on a computer (agent), a folder on the server, a cloud drive, an upload, the web or a sample;
   - an email attachment counts as its email's channel;
   - arrival time is a message's receipt, a file's last change, or an upload's time.
3. **Effort is the one estimate.** It uses per-step minutes the pack or a person states (`effort`), returned with the numbers as
   assumptions.
4. **Arrival dates per channel and connection** are part of the measures. They are the raw material for spotting manual work done
   on a cadence (Phase 2.3).

## Consequences

- The baseline month-end time must be measured with Aastha (the pilot's Prepare phase). The ledger can only measure the XO side.
- A document read from an unknown origin counts as `unknown`, never as a guess.
