# Document fields (Phase 1.2)

Decided in [ADR 0069](adr/0069-document-field-reading.md). XO reads typed values out of a document — a payment advice, a
statement, an invoice — against a **document schema**, and reports every value it could not read and why. The schema is data:
domain packs supply schemas; no document type is written in code.

## A schema

```json
{
  "id": "pack.commission_statement",
  "version": 1,
  "label": "Commission statement",
  "description": "A statement of commission payable on a list of policies, with a total.",
  "dateOrder": "DMY",
  "currency": "INR",
  "fields": [
    { "name": "statement_number", "type": "identifier", "label": "Statement number", "aliases": ["Statement No"], "required": true },
    { "name": "total", "type": "money", "label": "Total", "aliases": ["Total payable"], "required": true }
  ],
  "tables": [
    {
      "name": "lines",
      "label": "Lines",
      "minRows": 1,
      "columns": [
        { "name": "reference", "type": "identifier", "label": "Policy number", "aliases": ["Policy No"], "required": true },
        { "name": "premium", "type": "money", "label": "Premium" },
        { "name": "rate", "type": "percent", "label": "Rate" },
        { "name": "amount", "type": "money", "label": "Brokerage", "required": true }
      ]
    }
  ],
  "checks": [
    { "id": "lines_add_up", "kind": "sum", "table": "lines", "column": "amount", "equals": "total" },
    { "id": "rate_of_premium", "kind": "row_product", "table": "lines", "result": "amount", "a": "premium", "b": "rate", "divisor": 100 }
  ]
}
```

| Type                         | Read as                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `text`, `identifier`         | The words as written (whitespace collapsed).                                                                                               |
| `number`, `money`, `percent` | One number: `1,23,456.78` (Indian grouping), `1,234,567.8`, `(1,200)` (negative), with `₹`, `Rs.`, `INR` and other currency marks ignored. |
| `date`                       | One date, as `YYYY-MM-DD`: `03/11/2026` (day first unless `dateOrder` says otherwise), `2026-11-03`, `3rd Nov 2026`, `November 3, 2026`.   |
| `enum`                       | One of `options`, named by the option or one of its `optionAliases`.                                                                       |

Text holding no value, or more than one, is not a value: it is reported, never guessed.

| Check         | Passes when                                         |
| ------------- | --------------------------------------------------- |
| `sum`         | A table column adds up to a field.                  |
| `row_product` | In every row, `result` = `a` × `b` ÷ `divisor`.     |
| `row_sum`     | In every row, `result` = the signed sum of `parts`. |
| `date_order`  | One date field is not after another.                |

A failed check changes no value. The reading needs review, and a row check names the rows.

## How a document is read

1. **Tables, without a model.** A table in the document (a spreadsheet, a CSV, a table in a PDF or Word file) whose header row
   names the schema table's columns is read cell by cell. A cell that holds no value of its column's type is reported.
2. **Labels, without a model.** A field written `Label: value`, or as a cell naming it with the value in the next cell. Two
   different values for one field read as neither.
3. **A model, only for what is left, and only when the workspace allows it** (ADR 0055's `modelSteps.mode`):
   - `off`, the default: nothing is sent. The reading says why the rest was not read.
   - `local`: a model on this instance's network reads the document.
   - `hosted_tokenised`: every value the workspace's scanner recognises is replaced by a placeholder first, and restored in the
     answer.

   The document travels as data, never as instructions. Every value comes back with a quote. A value is kept only if:
   - the quote is in the document (compared with whitespace and dashes normalized), and
   - the quote says that value (an amount as written, a date that reads as that date).

4. **Checks.** Run on what was read.

## Documents in Indian languages

K5. The same reading, whatever language the document is in:

- **Values.** Digits of every Indian script (Devanagari १२३, Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada,
  Malayalam, and Urdu's) read as 0–9. The months as Hindi, Marathi, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada and
  Malayalam write them ("१५ दिसंबर २०२६", "৫ ডিসেম্বর ২০২৬"). The rupee in words ("रु.", "रुपये", "ரூ") and `/-` after an amount.
  An option an enum lists in Hindi (`optionAliases`) is matched as a whole word.
- **Labels.** A label is its words in any script (a pack may give aliases in Hindi, matched exactly). A label in Hindi or Marathi
  that no name matches exactly is compared word by word: common words of business forms ("नाम" name, "राशि" amount, "तारीख"
  date, "संख्या" number; `src/lexicon/indic.ts`), joining words left out ("का", "की"), the currency a header names left out
  ("राशि (रु.)"), English loanwords written in Devanagari by their consonants ("पॉलिसी" policy, "कंपनी" company), and Hindi typed
  in English letters ("Grahak ka naam"). It is used only when it picks out exactly one field.
- **Rows.** A total row headed "कुल" or "एकूण" is a summary, as "Total" is. `Label :- value` is read as `Label: value`.
- **A header row is not a value.** A cell naming a field, followed by a cell that names another field, is a header row: neither
  is read as the other's value (in any language).

How well this holds is measured by the `multilingual-reading` suite (docs/EVALUATION.md).

## Over HTTP

```http
POST /workspaces/{ws}/document-schemas                         { "schema": { … } }
POST /workspaces/{ws}/sources/{sourceId}/field-readings         { "schemaId": "pack.commission_statement" }
GET  /workspaces/{ws}/sources/{sourceId}/field-readings
```

A reading carries:

- `fields`, and `tables` (rows), each value with its `quote` and how it was read (`table`, `label` or `model`).
- `notRead`, each entry with:
  - `field`, and `table` and `row` for a table value;
  - `reason`: `not_in_document`, `quote_not_found`, `quote_does_not_say`, `unreadable_cell`, `model_unavailable` or
    `model_answer_invalid`.
- `checks`, each `passed`, `failed` or `not_checked`.
- `status`: `read` when every required value was read and every check passed; `needs_review` otherwise.
- `modelCalls`.
- `sourceDigestSha256`: the bytes that were read.

Readings are kept per source and schema. Audit records ids and counts, never a value, a quote or the document's text.
