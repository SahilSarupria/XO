/** UW-3: the default document-kind cue pack: data an operator or a vertical replaces or extends; the engine holds no kind. */
import type { DocumentKindCues } from '../kind-proposals.js';

export const DEFAULT_DOCUMENT_KIND_CUES: readonly DocumentKindCues[] = [
  {
    kind: 'certificate',
    label: 'Certificate',
    cues: [
      { pattern: '\\bcertificate\\b', weight: 3, in: 'title' },
      { pattern: '\\bcertificate\\b', weight: 2, in: 'filename' },
      { pattern: '\\bthis is to certify\\b|\\bhereby certif(y|ies)\\b', weight: 3 },
      { pattern: '\\b(valid (until|till|from)|date of issue|issued (on|by)|expiry date|certificate (no|number))\\b', weight: 1 },
    ],
  },
  {
    kind: 'invoice',
    label: 'Invoice or bill',
    cues: [
      { pattern: '\\b(tax )?invoice\\b|\\bbill of supply\\b', weight: 3, in: 'title' },
      { pattern: '\\binvoice\\b', weight: 2, in: 'filename' },
      { pattern: '\\b(invoice (no|number|date)|amount due|due date|gstin|subtotal|total payable)\\b', weight: 1 },
    ],
  },
  {
    kind: 'policy',
    label: 'Policy, terms or procedure',
    cues: [
      { pattern: '\\b(policy|terms and conditions|standard operating procedure|sop|guidelines?)\\b', weight: 3, in: 'title' },
      { pattern: '\\b(policy|terms|sop|procedure)\\b', weight: 1, in: 'filename' },
      { pattern: '\\b(must|shall|is required to|are required to|may not|is not permitted)\\b', weight: 0.5, in: 'body' },
    ],
  },
  {
    kind: 'contract',
    label: 'Contract or agreement',
    cues: [
      { pattern: '\\b(agreement|contract|memorandum of understanding)\\b', weight: 3, in: 'title' },
      { pattern: '\\b(agreement|contract)\\b', weight: 1, in: 'filename' },
      { pattern: '\\b(the parties|hereinafter|witnesseth|in witness whereof|effective date)\\b', weight: 1 },
    ],
  },
  {
    kind: 'statement',
    label: 'Statement of account',
    cues: [
      { pattern: '\\bstatement( of account)?\\b', weight: 3, in: 'title' },
      { pattern: '\\b(opening balance|closing balance|account (no|number)|transaction date)\\b', weight: 1 },
    ],
  },
  {
    kind: 'register',
    label: 'Register or list of records',
    cues: [
      { pattern: '\\b(register|list|roster|master|directory)\\b', weight: 2, in: 'title' },
      { pattern: '\\b(register|list|master|clients?|customers?|employees?)\\b', weight: 1, in: 'filename' },
      { pattern: '^(name|client|customer|employee|member|id|code|email|phone)\\b', weight: 1, in: 'columns' },
    ],
  },
  {
    kind: 'correspondence',
    label: 'Email or letter',
    cues: [
      { pattern: '.+', weight: 3, in: 'email' },
      { pattern: '\\b(dear (sir|madam|mr|ms)|yours (sincerely|faithfully)|kind regards)\\b', weight: 1 },
    ],
  },
  {
    kind: 'form',
    label: 'Form or application',
    cues: [
      { pattern: '\\b(application|form|claim form|request form)\\b', weight: 3, in: 'title' },
      { pattern: '\\b(signature of|applicant|please fill|tick (one|the appropriate))\\b', weight: 1 },
    ],
  },
];
