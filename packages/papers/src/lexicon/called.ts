/** ADR 0144 — what people call papers and what stands under a list on them: words only, so that the reader itself knows no trade. */

/** What a person calls a pile, inside a pattern: "these bills", "the photos". */
export const PAPERS_CALLED =
  'papers?|files?|photos?|pictures?|scans?|pdfs?|documents?|bills?|receipts?|invoices?|forms?|letters?|certificates?|slips?|tickets?|statements?|quotes?|notes?|reports?|contracts?|pages?|ones';
/** The same, for one of them: "one row for each bill". */
export const PAPER_CALLED = 'paper|bill|receipt|invoice|form|file|document|page|one';
/** A line under a list that adds it up and is no item of it. */
export const UNDER_A_LIST =
  /^(?:sub ?-?total|total|grand total|balance|amount due|amount payable|net|vat|tax|gst|igst|cgst|sgst|discount|shipping|delivery charge|carriage|closing|opening|to pay|change|cash|card|visa|mastercard|contactless|average|sum|taxable|paid|carried forward|brought forward|deposit)\b/i;
/** Words a line begins with that is a heading or a greeting and nobody's name. */
export const BEGINS_NO_NAME =
  /^(?:thank|dear|please|page|bill|invoice|ship|deliver|new|your|our|with (?:kind|best|many|warm)|(?:kind|best|warm) (?:regards|wishes)|yours|sincerely|regards)\b/i;
/** Short forms, written out. */
export const WRITTEN_OUT: readonly (readonly [RegExp, string])[] = [[/\binv\b\.?/g, 'invoice']];
/** What is asked for in money. */
export const IN_MONEY = /\b(?:rent|deposit|salary|wages?|price|cost|fees?|amount|value|budget|premium|gross|pay|excess|discount)\b/;
