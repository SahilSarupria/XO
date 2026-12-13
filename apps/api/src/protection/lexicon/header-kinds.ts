/** Column headers that say a column identifies someone, by kind (data; the words of the lists businesses keep). */
import type { KnownValueKind } from '@xo/ai-core';

export const HEADER_KINDS: readonly (readonly [RegExp, KnownValueKind])[] = [
  [/e-?mail/, 'email'],
  [/\b(?:phone|mobile|cell|whatsapp|tel|telephone|contact (?:no|number))\b/, 'phone'],
  [/\b(?:address|street|locality|flat|house)\b/, 'address'],
  [
    /\b(?:pan|aadhaar|aadhar|uid|gstin|gst|ifsc|account|a\/c|acct|policy|folio|uan|pf|esic|passport|voter|epic|licen[cs]e|registration|reg|customer id|client id|member id|employee id|emp id|emp code|employee code|id)\b/,
    'identifier',
  ],
  [/\b(?:company|firm|organi[sz]ation|vendor|supplier|business|employer|party|insurer|bank|entity)\b/, 'organization'],
  [
    /\b(?:name|client|customer|insured|nominee|beneficiary|holder|contact|person|employee|member|proposer|guardian|father|mother|spouse)\b/,
    'name',
  ],
];
