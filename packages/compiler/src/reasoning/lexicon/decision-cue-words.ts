/**
 * The English words and phrases the compiler reads decisions by: data, kept apart from the engine (K13). A vertical extends
 * the reading by adding words here or in a pack, never by putting them in the engine's code.
 */

export interface CueFamily {
  readonly family: string;
  readonly pattern: RegExp;
}

// All patterns are case-insensitive, anchored on word boundaries, and stateless (no /g flag), so a
// shared instance is safe to reuse across calls.
export const CUE_FAMILIES: readonly CueFamily[] = [
  {
    family: 'obligation',
    pattern:
      /\b(must|shall|is required to|are required to|required to|obliged to|has to|have to|needs? to|needs?|requires?|(?:is|are) referred|will (?:not )?(?:pay|cover|reimburse|refund|provide|indemni[a-z]+))\b/i,
  },
  {
    // "A claim of more than 5000 needs ...", "Hospital stays longer than 3 nights need ...": a comparator against a
    // number is a threshold whatever verb follows, so it is a strong cue on its own.
    family: 'threshold',
    pattern:
      /\b(?:more than|greater than|over|above|exceed(?:s|ing)?|longer than|below|under|less than|fewer than|at least|at most)\s+(?:[$€£₹]\s?)?\d/i,
  },
  {
    family: 'permission',
    pattern:
      /\b(may only|is entitled to|are entitled to|entitled to|is eligible|are eligible|eligible for|is permitted|are permitted|permitted to|authori[sz]ed to)\b/i,
  },
  {
    family: 'prohibition',
    pattern:
      /\b(may not|must not|shall not|cannot|can not|is not permitted|are not permitted|prohibited|forbidden|not allowed|not eligible|ineligible)\b/i,
  },
  {
    family: 'condition',
    pattern:
      /\b(unless|except(?: for| where| when| that)?|provided that|subject to|in the event|only if|on condition that|if and only if|in case of|where the)\b/i,
  },
  {
    family: 'deadline',
    pattern:
      /\b(within \d+|within (?:one|two|three|four|five|six|seven|ten|fourteen|thirty|sixty|ninety)\b|no later than|not later than|prior to|before the|after the|by the end of|waiting period|grace period|cooling[- ]off)\b/i,
  },
  {
    family: 'limit',
    pattern:
      /\b(up to|at most|at least|no more than|no less than|not exceed|exceeds?|maximum|minimum|limit of|limited to|sub-?limit|aggregate|per (?:claim|occurrence|event|policy|year|day)|deductible|excess|co-?pay(?:ment)?|co-?insurance)\b/i,
  },
  {
    family: 'coverage',
    pattern:
      /\b(is covered|are covered|not covered|excluded|exclusions?|insured|indemnif(?:y|ied|ication)|reimburs\w*|payable|liable|liability|benefit(?:s)? (?:is|are|shall)|claims?)\b/i,
  },
  { family: 'quantity', pattern: /(?:[$€£₹]\s?\d|\d\s?%|\d+\s?(?:days?|business days?|working days?|weeks?|months?|years?|hours?)\b)/i },
];

export const TABLE_HEADER_FAMILIES: readonly CueFamily[] = [
  { family: 'limit', pattern: /\b(limit|sub-?limit|excess|deductible|co-?pay(?:ment)?|co-?insurance|maximum|minimum|sum insured|cap)\b/i },
  { family: 'deadline', pattern: /\b(waiting|period|within|days|notice|deadline|grace|time ?frame)\b/i },
];

/** A two-column grid is only trusted when its header row names a decision-bearing term (limit, excess, waiting period, ...). */
export const TWO_COLUMN_HEADER =
  /\b(limit|sub-?limit|excess|deductible|co-?pay(?:ment)?|co-?insurance|maximum|minimum|sum insured|waiting|period|days|deadline|grace)\b/i;

/** Money-bearing subjects whose bare "above N" means an amount ("Claims above 10000"). */
export const AMOUNT_SUBJECTS: ReadonlySet<string> = new Set([
  'claim',
  'loss',
  'payment',
  'settlement',
  'invoice',
  'payout',
  'refund',
  'premium',
]);
