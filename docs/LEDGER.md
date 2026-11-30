# Ledgers (Phase 1.3)

Decided in [ADR 0070](adr/0070-standing-ledger.md). A ledger keeps track of what is expected and what was received, across
months. It shows every item's status and the reason for it, and gives a person the cases the rules cannot settle. It is generic.
A pack names the parties, the deductions and the documents. Nothing here is about one industry.

## What is in a ledger

- **Expected items.** An amount a party owes, by its reference. It has a due date, and the base and rate it was worked out from
  when the document says. Its id is the party and the reference, so one obligation read from two documents is one item, and both
  documents are cited.
- **Receipts.** An amount that arrived on a date. It has the payment's own reference when given, the references it quotes, and
  its lines when the document breaks the amount down. Two copies of one payment, with the same payment reference and amount,
  count once.
- **Matches.** Which receipts pay which items, and how much. A match is made by a named rule or by a person.
- **Marks.** A person's statement that an item is disputed, written off or reversed, or that a receipt is reversed or not ours.

All of these are events in an append-only log. The state is derived from the log for any day (`?asOf=`). Every number traces
back to the documents and decisions behind it.

## Policy

```json
{
  "currency": "INR",
  "tolerance": 1,
  "deductions": [{ "id": "tds", "label": "TDS", "rate": 0.1 }],
  "dueSoonDays": 3,
  "ageing": [30, 60, 90]
}
```

## Statuses

| Expected item                         | When                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| `paid`                                | Received within the tolerance of the amount.                                   |
| `part_paid`                           | Some received, and no named deduction or rate explains the rest.               |
| `overpaid`                            | More received than expected.                                                   |
| `short_by_deduction`                  | Received the amount less a deduction the policy names, for example TDS at 10%. |
| `rate_difference`                     | The receipt's own line pays a different rate on the same base.                 |
| `unpaid_not_due`                      | Nothing received, not yet due. `dueSoon` is true within `dueSoonDays`.         |
| `overdue`                             | Nothing received, past due. Gives the days overdue and the ageing bucket.      |
| `disputed`, `written_off`, `reversed` | A person marked it.                                                            |

Receipts are `matched`, `part_allocated`, `unmatched`, `duplicate`, `reversed` or `not_ours`.

## Matching never guesses

The rules match only on a reference the receipt quotes, and only when it names exactly one open item:

| Rule                 | Matches when                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `line_reference`     | Each line of the receipt names one open item. The lines add up to the receipt, or to it before a named deduction. |
| `single_reference`   | The receipt quotes one open item. It pays all of it or part of it.                                                |
| `references_sum`     | The receipt quotes several open items, and their outstanding amounts add up to it.                                |
| `references_sum_net` | The same, once a named deduction is taken off.                                                                    |

When two open items share a reference, the receipt's party may tell them apart. If it cannot, the receipt is an exception.

Everything else is an exception for a person:

| Exception             | Means                                                                      |
| --------------------- | -------------------------------------------------------------------------- |
| `unknown_reference`   | The receipt quotes a reference that no open item has.                      |
| `ambiguous_reference` | The receipt quotes a reference that several open items share.              |
| `lines_do_not_add_up` | The lines do not add up to the receipt.                                    |
| `cannot_allocate`     | The receipt quotes several items, and the amounts do not settle the split. |
| `no_reference`        | The receipt quotes nothing.                                                |
| `over_allocation`     | Matching would pay an item more than is outstanding.                       |
| `evidence_changed`    | An item's document changed after it was matched.                           |

A receipt that quotes nothing is never matched by amount alone. If exactly one combination of up to three of the payer's open
items adds up to it, that combination is suggested. A person accepts it with one decision.

## Feeding a ledger

Intake rules say, in a document schema's own names ([DOCUMENT_FIELDS.md](DOCUMENT_FIELDS.md)), which read values make which
items:

```json
{
  "pack.debit_note_register": {
    "as": "expected",
    "table": "notes",
    "reference": { "column": "policy_number" },
    "amount": { "column": "brokerage" },
    "party": { "column": "insurer" },
    "dueFrom": { "column": "issued" },
    "dueAfterDays": 30
  },
  "pack.payment_advice": {
    "as": "received",
    "amount": { "field": "total" },
    "date": { "field": "paid_on" },
    "party": { "field": "payer" },
    "paymentReference": { "field": "utr" },
    "lines": { "table": "lines", "reference": "policy_number", "amount": "amount" },
    "searchText": true
  }
}
```

Each request:

- `POST …/sources/{id}/field-readings` reads a source.
- `POST …/ledgers/{id}/intake` records the reading as items.
- `POST …/ledgers/{id}/match` applies the rules' matches.
- `POST …/ledgers/{id}/decisions` records a person's match, undo or mark.

Workflows chain these on each new document.

Only values that were read are used. A row missing a value its rule needs is skipped and listed, never filled in.

Audit records ids and counts only. It never records a reference, a party or an amount.
