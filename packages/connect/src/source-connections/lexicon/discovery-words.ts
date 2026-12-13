/** The words discovery reads lists and document collections by (data, kept apart from the engine: K13). */

export const NAME_HEADER = /\b(?:name|client|customer|insured|member|employee|contact|person|party|holder|policyholder|student|patient)\b/;

export const NOT_NAME_HEADER = /\b(?:e-?mail|phone|mobile|id|no|number|code|date|amount|address|city|status|type)\b/;

/** Lists named by what their headers, sheet or file say. */
export const LIST_KINDS: readonly (readonly [RegExp, string, string])[] = [
  [/\b(?:client|customer|policyholder|insured)s?\b/, 'a client list', 'client'],
  [/\b(?:employee|staff|worker|team)s?\b/, 'a staff list', 'person on staff'],
  [/\b(?:vendor|supplier)s?\b/, 'a supplier list', 'supplier'],
  [/\b(?:member)s?\b/, 'a member list', 'member'],
  [/\b(?:student)s?\b/, 'a student list', 'student'],
  [/\b(?:patient)s?\b/, 'a patient list', 'patient'],
];

/** Document collections named by the word most of their file names share. */
export const DOCUMENT_KINDS: readonly (readonly [string, string])[] = [
  ['certificate', 'certificates'],
  ['cert', 'certificates'],
  ['invoice', 'invoices'],
  ['receipt', 'receipts'],
  ['policy', 'policies'],
  ['statement', 'statements'],
  ['contract', 'contracts'],
  ['agreement', 'agreements'],
  ['payslip', 'payslips'],
  ['quote', 'quotes'],
  ['quotation', 'quotes'],
  ['report', 'reports'],
  ['letter', 'letters'],
  ['form', 'forms'],
  ['renewal', 'renewal notices'],
];
