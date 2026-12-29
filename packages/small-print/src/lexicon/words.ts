import type { Topic } from '../model.js';

/** Words papers are written in. Trades have theirs too; none is needed to read a paper, and none decides anything alone. */

/** What the one who gets something is called in agreements, and the one who gives it. Only a guess, shown as one. */
export const RECEIVES =
  /^(?:customer|client|buyer|purchaser|tenant|lessee|licensee|subscriber|member|user|end user|employee|worker|borrower|hirer|participant|guest|applicant|insured|policy ?holder|student|parent|volunteer|franchisee|renter|occupier|account holder|attendee|exhibitor|patient|resident|contractor|freelancer|consultant|(?:permit|licen[cs]e|account|card|ticket) holder|holder|grantee|you)$/i;
export const GIVES =
  /^(?:supplier|seller|vendor|provider|service provider|landlord|lessor|licensor|company|employer|lender|bank|insurer|agency|school|organi[sz]er|host|venue|owner|franchisor|club|studio|college|university|agent|council|trust|charity|manager|operator|principal|we|us)$/i;
export const PARTY_WORD =
  'customer|client|buyer|purchaser|tenant|lessee|licensee|subscriber|member|user|employee|worker|borrower|hirer|participant|guest|applicant|insured|policyholder|student|parent|volunteer|franchisee|renter|occupier|attendee|exhibitor|resident|contractor|subcontractor|freelancer|consultant|supplier|seller|vendor|provider|landlord|lessor|licensor|company|employer|lender|bank|insurer|agency|school|organi[sz]er|host|venue|owner|franchisor|club|studio|college|agent|council|charity|manager|operator|principal|partner|(?:permit|licen[cs]e|account|card|ticket|policy) holder|holder|grantee|party [a-d1-4]';

/** What is said out of politeness, and asks for nothing. */
export const POLITE_ONLY =
  /^(?:(?:if|should) you (?:have|need) (?:any|further|more|some)? ?(?:further |more |other )?(?:questions?|queries|concerns?|information|help|assistance)|(?:please )?(?:do not|don'?t|feel free) (?:hesitate )?to (?:contact|call|get in touch|reach out|ask)|(?:please )?feel free|thank you|thanks|we (?:look forward|hope|trust|thank|are (?:pleased|delighted|happy|sorry|writing)|would like to (?:thank|remind|inform)|appreciate|apologi[sz]e|value)|i (?:look forward|hope|trust|am writing)|please find (?:attached|enclosed)|please see (?:attached|below|over)|(?:yours|kind|best|with|warm)\b.{0,20}(?:sincerely|faithfully|regards|wishes|truly)|looking forward)\b/i;
export const CONTACT = /\b(?:call|phone|ring|contact|write to|e-?mail|speak to|get in touch with|reach)\b/i;

/** Verbs a letter asks with, at the head of a sentence or a line. */
export const ASKING =
  /^(?:ring|stop|start|try|go|wait|run|flush|boil|shut|watch|wash|charge|plug|scan|tick|post|mail|send|bring|return|complete|fill(?: in| out)?|sign|pay|call|phone|contact|tell|let|make|ensure|provide|submit|register|keep|check|confirm|book|reply|respond|update|upload|download|visit|attend|arrive|wear|leave|remove|collect|order|renew|apply|report|inform|notify|give|get|take|put|clear|clean|read|review|choose|select|show|allow|arrange|prepare|print|write|email|e-mail|enter|use|note down|hand|drop|pick|log|switch|turn|move|store|label|cancel|transfer|settle|schedule|stay|follow|avoid|limit|join|ask|answer|add|attach|include|quote|state|declare|disclose|supply|deliver|dispatch|install|replace|repair|test|inspect|train|appoint|insure|indemnify|maintain|pack|unpack|lock|park|refrain|observe|respect|comply|obtain|acquire|purchase|buy|name|list|record|be)\b/i;
/** "must be returned": what somebody does then. */
export const DONE_TO: Readonly<Record<string, string>> = {
  returned: 'Return', paid: 'Pay', submitted: 'Hand in', signed: 'Sign', sent: 'Send', completed: 'Complete', provided: 'Provide', made: 'Make',
  booked: 'Book', reported: 'Report', cancelled: 'Cancel', canceled: 'Cancel', collected: 'Collect', renewed: 'Renew', supplied: 'Supply', delivered: 'Deliver',
  cleaned: 'Clean', kept: 'Keep', given: 'Give', filled: 'Fill in', settled: 'Settle', insured: 'Insure', stored: 'Store', removed: 'Remove', emptied: 'Empty',
  approved: 'Get approved:', received: 'Get to them:', notified: 'Tell', shown: 'Show', worn: 'Wear', taken: 'Take', serviced: 'Have serviced:', repaired: 'Repair',
  replaced: 'Replace', registered: 'Register', confirmed: 'Confirm', uploaded: 'Upload', updated: 'Update', covered: 'Cover', maintained: 'Maintain', left: 'Leave',
  accompanied: 'Accompany', labelled: 'Label', cleared: 'Clear', agreed: 'Agree on', recorded: 'Record', tested: 'Test', checked: 'Check', destroyed: 'Destroy', deleted: 'Delete',
  carried: 'Carry', borne: 'Pay', arranged: 'Arrange', used: 'Use', stamped: 'Have stamped:', translated: 'Have translated:', addressed: 'Address', presented: 'Present', worked: 'Work', displayed: 'Display',
}; // prettier-ignore

/** How much, how soon: left open by the paper. */
export const VAGUE =
  /\b(?:(?:a )?reasonable (?:\p{L}+ )?(?:costs?|fees?|charges?|time|period|notice|efforts?|endeavours|expenses?|amount|rate)|reasonable(?= (?:time|period|notice|charge|fee|cost))|from time to time|at (?:its|their|our|the [A-Z]\p{L}+'s) (?:sole |absolute |own )?discretion|as (?:and when )?(?:appropriate|necessary|required)|where (?:appropriate|necessary|applicable)|in due course|as soon as (?:possible|(?:reasonably )?practicable)|promptly|without (?:undue )?delay|to be (?:agreed|confirmed|decided|advised|determined)|t\.?b\.?[acd]\.?|subject to (?:change|availability)|(?:other|additional|further|extra) (?:charges|costs|fees) (?:may|might|can) apply|(?:may|can) (?:vary|change)|if (?:deemed )?necessary|a small (?:fee|charge)|market rates?|prevailing rates?|sufficient|adequate)\b/iu;

/** Parts of a paper that may stand somewhere else. */
export const ANNEX =
  /\b(?:(?:Schedule|Appendix|Annex(?:e|ure)?|Exhibit|Attachment|Enclosure|Addendum)(?:\s+(?:\d{1,2}|[A-H]|[IVX]{1,4}))?\b|(?:standard|general|full)\s+terms(?:\s+(?:and|&)\s+conditions)?|terms\s+(?:and|&)\s+conditions|price list|rate card|house rules|privacy (?:policy|notice)|code of conduct|handbook|brochure|specification)/gi;

export const COST_WORD =
  /\b(?:price|rent|fees?|costs?|charges?|charged|deposit|rate|salary|wages?|pay(?:s|able|ment|ments)?|paid|premium|interest|penalt(?:y|ies)|fine|commission|discount|refund|instal?ments?|due|amount|sum|total|balance|bond|excess|tax|vat|invoiced?|billed|owe[ds]?|grant|allowance)\b/i;
/** The price itself changes. */
export const CHANGES =
  /\b(?:(?:rais|increas|chang|adjust|review|var(?:y|ie)|amend|revis|alter|reduc|updat)\w*\b.{0,60}\b(?:price|prices|rent|fees?|charges?|rates?|premium|costs?|terms|tariff|subscription|salar(?:y|ies)|wages?)|(?:price|prices|rent|fees?|charges?|rates?|premium|subscription|tariff|salar(?:y|ies)|wages?)\b.{0,50}\b(?:rais|increas|chang|adjust|review|var(?:y|ie)|go(?:es)? up|rise|rises|will be|goes up|amend)\w*|\bpayments?\b.{0,20}\b(?:ris|increas|go(?:es)? up)\w*)\b/i;
export const LATE =
  /\b(?:late|overdue|past due|default|breach(?:es)?|fails?|failure|penalt(?:y|ies)|interest (?:of|at|on)|interest will|late fee|suspend(?:ed)?|withhold|forfeit|terminate(?:d)? (?:at once|immediately|without notice)|does not (?:pay|put)|do(?:es)? not (?:hear|receive|pay|reply|respond|arrive|attend)|don'?t|later|neither .{2,40} nor|(?:do|does|did) nothing|not (?:paid|received|returned|been paid)|otherwise|or else|unpaid|non-?payment|no-?show)\b/i;
export const ENDS = /\b(?:end(?:s|ed|ing)?|expir(?:e|es|ed|y|ation|ing)|mov(?:e|ing) out|terminat(?:e|es|ed|ion|ing)|cancel(?:s|led|lation|ling)?|stop(?:s|ped)?|leave|withdraw(?:s|al)?|break clause|close(?:s|d)?|resign(?:s|ation)?|non-?renewal)\b/i; // prettier-ignore
export const AGREEMENT =
  'agreement|contract|lease|tenancy|licen[cs]e|subscription|membership|policy|term|engagement|employment|appointment|hire|rental|plan|arrangement|cover|insurance|permit|booking|placement|internship|traineeship|apprenticeship|guarantee|service|services|loan|partnership|deed';

/** Heads of papers that are agreements between two. */
export const CONTRACT_HEAD =
  /\b(?:agreement|contract|lease|tenancy|licen[cs]e|memorandum of understanding|terms (?:and|&) conditions|terms of (?:service|use|business|hire|sale)|engagement letter|statement of work|deed|conditions of (?:hire|sale|entry|carriage))\b/i;
export const TERMS_HEAD = /\b(?:terms|conditions|rules|policy|regulations)\b/i;

/** Said one way when somebody asks, written another way in a paper. */
export const TURNS_OF_SPEECH: readonly (readonly [RegExp, string])[] = [
  [/\bput(?:s|ting)?\b(.{0,24}?)\bup\b/gi, 'raise $1'],
  [/\b(?:go(?:es)?|went) up\b/gi, 'raise'],
  [/\b(?:bring|give|hand|send|take|get|have)\b(.{0,24}?)\b(?:back)\b/gi, 'return $1'],
  [/\b(?:be|come|comes|is) back\b/gi, 'return'],
  [/\b(?:look(?:s|ing)? after|take(?:s)? care of)\b/gi, 'maintain'],
  [/\bget(?:ting)? out(?: of)?\b/gi, 'cancel'],
  [/\bmov(?:e|es|ed|ing) out(?: of)?\b/gi, 'moveout'],
  [/\bvacat(?:e|es|ed|ing)\b/gi, 'moveout'],
  [/\b(annual|paid|unpaid|statutory) leave\b/gi, '$1 vacation'],
  [/\bmov(?:e|es|ed|ing) in(?:to)?\b/gi, 'occupy'],
  [/\bfalls? (?:ill|sick)\b/gi, 'ill'],
  [/\bpass(?:es|ing)? (?:it |this )?on\b/gi, 'transfer'],
  [/\bturn(?:s|ing)? up\b/gi, 'attend'],
  [/\bbreak(?:s|ing)? down\b/gi, 'fault'],
  [/\b(?:let|tell) (?:us|them|me) know\b/gi, 'inform'],
];
/** Words that come to the same in a paper, each line one meaning. */
export const ALIKE: readonly string[] = [
  'raise increase rise higher review',
  'maintain care insure service clean keep repair',
  'repair fix mend maintain',
  'return hand back given bring',
  'own owner ownership rights property belong title',
  'cancel cancellation terminate end quit leave stop withdraw notice moveout',
  'stay remain moveout',
  'use unused used',
  'job position post role employment',
  'feed meal food eat lunch catering drink',
  'open close opening shut hours',
  'thing goods item belongings stuff possessions',
  'fight challenge object appeal contest tribunal dispute',
  'transfer sublet assign subcontract share resell lend',
  'fine penalty charge fee',
  'late overdue unpaid delay after default',
  'lost lose loss missing',
  'pay payment payable paid unpaid due owe charge cost',
  'price cost fee rent charge rate',
  'cheap discount reduced less',
  'give send provide submit supply deliver bring get take order',
  'machine equipment device appliance',
  'insurance insure insured cover policy',
  'people person guest visitor attendee',
  'fault faulty broken break defect damage',
  'holiday vacation',
  'secret confidential confidentiality disclose',
  'sick ill illness absence',
  'pet animal dog cat',
  'child children kid minor',
  'call phone ring telephone',
  'car vehicle van',
  'photo picture image photograph',
  'change alter alteration modify amend adapt',
  'rent hire lease',
  'complaint dispute disagreement problem',
  'salary wage pay earn',
  'start begin commence',
  'finish complete completion final',
  'noise music loud',
  'decorate paint alteration',
  'forbidden prohibit',
  'answer reply respond tell inform confirm write hear',
  'warranty guarantee',
  'internet broadband wifi fibre',
  'collector collection',
  'copy copies document proof certificate evidence',
];

/** Lines of a letter's head: "Our ref: …". */
export const META =
  /^(?:from|to|cc|bcc|date|date of (?:issue|letter)|issued|subject|re|sent|attachments?|(?:our |your |policy |notice |account |customer |invoice |order |case |booking |company |member(?:ship)? )?(?:ref(?:erence)?|number|no|id)\.?|vehicle|phone|tel|e-?mail|address|page)\s*:/i;
/** "or we charge £70": what follows if it is not done. */
export const OR_WE_CHARGE =
  /[,;]?\s+(or)\s+(?=(?:we|the \p{L}+)\s+(?:will\s+|shall\s+)?(?:charge|add|keep|deduct|bill|invoice|suspend)s?\b)/iu;
export const BILLED_EXTRA = /\b(?:is|are|will be)\s+(?:charged|invoiced|billed)\s+(?:separately|extra|in addition|at cost|on top)\b/i;
export const BE_CHARGED = /^be (?:charged|billed|invoiced|liable|responsible)/i;
export const BE_BILLED_FOR = /^be\s+(?:charged|billed|invoiced)\s*(?:for\s+)?/i;
export const BILLS = /^(?:charg|bill|invoic)/i;
export const IS_DUE = /\b(?:is|are|remains?|still)\s+(?:still\s+|then\s+|also\s+)?(?:payable|due|charged|invoiced|billed)\b/i;
export const DUE_WORDS = /\b(?:payable|due|charged|invoiced|billed)\b/gi;
/** What one side of an agreement does, said without "shall". */
export const DOES = /^(?:pay|lend|deliver|provid|suppl|charg|giv|keep|insur|offer|includ|send|collect|cover|return|guarante|maintain|clean|repair|bear|hold|own|rent|hir|grant|licens|sell|bu|mak|tak|retain|accept|reserv|waiv|organi[sz]|arrang|invoic|bill|operat|run|look|do|review|refund|reimburs|assign|transfer|warrant|own|correct|train|host|help|support|answer|respond|updat|stor|process|share|us|visit|check|test|act|need)/i; // prettier-ignore
/** "Before the event", and not before one of these. */
export const NOT_THE_EVENT = /\b(?:invoice|order|delivery|signature|cancel\w*)\b/i;
/** A day counted from the paper itself. */
export const THIS_PAPER = /\b(?:date|day|receipt|sending) of (?:this|the|our) (?:letter|notice|e-?mail|offer|message|document|statement|invoice above)|^(?:the date )?(?:above|today)$|^this (?:letter|notice|e-?mail|offer|message)\b|^(?:receiving|receipt of|getting) this\b|\bthe date (?:shown |given |stated )?(?:above|at the top)|date of this (?:document|agreement|contract)$/; // prettier-ignore

/** What a question about a paper is about, the first that fits. */
export const TOPIC_WORDS: readonly (readonly [Topic, RegExp])[] = [
  [
    'change',
    /\b(?:raise|rais(?:ing|ed)|increase|put up|go up|change)\b.{0,40}\b(?:prices?|rent|fees?|rates?|costs?|charges?|premium|terms)\b|\b(?:prices?|rent|fees?|rates?|premium)\b.{0,40}\b(?:go(?:es)? up|rise[sn]?|raised?|increased?|change[sd]?)\b/i,
  ],
  [
    'out',
    /\b(?:get out|cancel(?:l?ed|l?ing|lation)?|terminate|termination|give notice|notice period|how much notice|what notice|break (?:it|the)|quit|leave (?:it|the|this)|walk away|resign|stop (?:it|the|this)|end (?:it|this|the \p{L}+)(?: early)?|non-?renew|not renew|that (?:we|i) (?:stop|leave|end|quit))\b/iu,
  ],
  [
    'ends',
    /\b(?:how long\b.{0,40}\b(?:tied|locked|bound|committed)|(?:when|until when|how long|what day|which day|does|will)\b.{0,50}\b(?:ends?|over|expires?|run(?:s)? out|lasts?|run(?: for)?|go on for|finish|renew(?:s|al|ed)?|up)\b)|\b(?:end date|expiry|renewal date)\b/i,
  ],
  [
    'late',
    /\b(?:late|miss(?:ed)? (?:a |the )?(?:payment|deadline)|what (?:happens|if)|penalt|interest|otherwise|default|don['’]?t (?:pay|do|reply|answer|send)|do not (?:pay|reply|send)|consequence)\b/i,
  ],
  ['cost', /\b(?:how much|cost|price|pay(?:ing)?|rent|fees?|charges?|salary|deposit|premium|expensive|money)\b/i],
];
