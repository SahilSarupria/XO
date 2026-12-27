/**
 * ADR 0144 — what people ask of papers, and what papers print beside it. `asks` is held against what somebody said, `prints` against a label
 * (both plainly written: small letters, no marks, "no." and "#" as "number"). The first that fits counts.
 */
import type { Kind } from '../values.js';

export interface Concept {
  readonly id: string;
  readonly title: string;
  readonly kind: Kind | 'any';
  readonly asks: RegExp;
  readonly prints: readonly (readonly [RegExp, number])[];
  /** A label that says something else, whatever words it shares. */
  readonly not?: RegExp;
  /** Words of the request that only name the thing and tell it from nothing else. */
  readonly plain?: RegExp;
}
/** What a paper is called; beside "date" or "number" it says nothing more than "of this paper". */
export const PAPER_WORD =
  /^(?:tax|sales|invoice|bill|receipt|note|delivery|statement|certificate|cert|report|ticket|voucher|slip|form|letter|document|paper|order|quote|quotation|estimate|check|cheque|record|claim|confirmation|booking|reservation)$/;

export const CONCEPTS: readonly Concept[] = [
  {
    id: 'email',
    title: 'Email',
    kind: 'email',
    asks: /\be ?mails?\b(?! (?:them|to))/,
    plain: /^(?:e|mail|email|address|contact)$/,
    prints: [
      [/\be ?mail\b/, 1],
      [/how can we reach|contact/, 0.7],
    ],
  },
  {
    id: 'phone',
    title: 'Phone',
    kind: 'phone',
    asks: /\b(?:tele)?phone|\bmobile|\btel\b|\bcell\b|\bcontact number|\bcall them on\b/,
    plain: /^(?:telephone|phone|mobile|tel|cell|contact|number)$/,
    prints: [
      [/^(?:tele)?phone(?: number)?$|^mobile(?: number)?$|^tel(?: number)?$|^cell(?: phone)?$|^contact number$/, 1],
      [/phone|mobile|\btel\b|how can we reach/, 0.75],
    ],
    not: /\bfax\b|emergency|their|office/,
  },
  {
    id: 'expires',
    title: 'Valid until',
    kind: 'date',
    asks: /\bexpir\w*|\bruns? out\b|\bvalid(?:ity)?\b|\bgood (?:until|till|for)\b|\buntil when\b|\brenew(?:al|s)?\b|\bends?\b(?! of)/,
    plain: /^(?:expir\w*|runs?|out|valid\w*|good|until|till|when|date|day|ends?)$/,
    prints: [
      [/\bexpir(?:y|es|ed|ation)\b|\bruns? out(?: on)?$/, 1],
      [/\bvalid (?:until|till|to|thru|through)\b|\bgood (?:until|till)\b/, 1],
      [/\bstands? until\b|\bopen until\b/, 0.9],
      [/\brenewal\b|\bnext .*\bdue\b|\bdue (?:again|before)\b|\buntil$/, 0.75],
    ],
  },
  {
    id: 'next',
    title: 'Next one',
    kind: 'date',
    asks: /\bnext\b/,
    plain: /^(?:next|one|date|when|due|is|the)$/,
    prints: [
      [/\bnext\b/, 1],
      [/\bback (?:in|on)\b/, 0.6],
    ],
  },
  {
    id: 'due',
    title: 'Due',
    kind: 'date',
    asks: /\bdue\b(?! (?:amount|balance))|\bpay(?:ment)? (?:by|before|date by|deadline)\b|\b(?:has|have|needs?) to be paid\b|\bmust be paid\b|\bwhen (?:do|must|should) (?:we|i) pay\b|\bdeadline\b|\bbefore which\b|\bwhen to pay\b/,
    plain: /^(?:due|date|pay\w*|paid|by|before|when|deadline|which|be|has|have|to|each|one|on|day)$/,
    prints: [
      [/^(?:payment )?due(?: date| by| on)?$/, 1],
      [/\b(?:pay|payable|payment|paid|settle) (?:by|before|due|until|no later than)\b/, 1],
      [/\bdue date\b|\bdeadline\b/, 1],
      [/\bcollect\w* (?:this |it )?(?:on|by)\b/, 0.85],
      [/\bdue\b/, 0.6],
      // a line of its own under the amount: "by 1 January"
      [/^(?:by|before)$/, 0.66],
    ],
    not: /\b(?:amount|balance|total|inspection|service|test|next|back)\b/,
  },
  {
    id: 'tax',
    title: 'Tax',
    kind: 'money',
    asks: /(?<!\b(?:incl|including|inclusive of|inc|with|excl|excluding|before|without|ex) )\b(?:vat|gst|igst|cgst|sgst|sales tax|btw|mwst|tva|iva|tax)\b(?! (?:number|code|id|invoice|point|date))/,
    plain: /^(?:vat|gst|tax|amount|sales|total|of|how|much|on|it|is)$/,
    prints: [
      [/^(?:\d+ ?%? ?)?(?:vat|gst|igst|hst|sales tax|btw|mwst|tva|iva|tax)\b(?!.*(?:number|code|invoice|reg|point|id\b))/, 1],
      [/\b(?:vat|gst|igst|sales tax|tax)\b/, 0.8],
    ],
    not: /\bnumber\b|\bcode\b|\binvoice$|\bplus\b|\bregist|\bno (?:vat|tax)\b|\bexcl|\bbefore\b|\bnet of\b/,
  },
  {
    id: 'net',
    title: 'Before tax',
    kind: 'money',
    asks: /\bnet\b(?! (?:pay|weight))|\bsub ?total\b|\b(?:before|excluding|excl|without|ex) (?:vat|tax|gst)\b/,
    plain: /^(?:net|amount|sub|subtotal|total|before|excluding|excl|without|ex|vat|tax|gst)$/,
    prints: [
      [/^sub ?total\b|^net(?: amount| total| value)?$|\btaxable (?:value|amount)\b|\b(?:before|excluding|excl|ex) (?:vat|tax|gst)\b/, 1],
      [/\bnet\b/, 0.7],
      [/^(?:total )?goods(?: total| value)?$/, 0.7],
    ],
    not: /\bpay\b|\bweight\b/,
  },
  {
    id: 'total',
    title: 'Total',
    kind: 'money',
    asks: /\btotals?\b|\bgrand total\b|^gross$|\bamounts?\b|\bhow much\b|\bbalance\b|\bprices?\b|\bcosts?\b|\bsums?\b|\bwhat (?:we|i|they) (?:have to|must|need to|paid|owe|want|spent|pay)\b|\bto pay\b|\bspent\b|\bcharged?\b|\bfees?\b|(?<!\bwho )\bpaid\b|\bestimate\b|\bvalue\b/,
    plain:
      /^(?:totals?|grand|amounts?|how|much|balance|prices?|costs?|sums?|what|we|i|they|have|has|to|must|need|pay|paid|owe|want|spent|charged?|fees?|due|value|of|it|is|was|estimate|payable|all|overall|final|in|gross|incl|including|inc|with|vat|tax|gst)$/,
    prints: [
      [
        /^(?:grand |invoice |bill |claim |order )?total(?: due| amount| price| cost| to pay| payable| [a-z]{3})?$|\b(?:amount|balance|total) (?:due|payable|to pay|owing|owed)\b|\bto be paid\b|\bneed to pay\b|\btotal (?:due|payable|price|cost|to pay)\b/,
        1,
      ],
      [
        /^(?:price|cost|fee|estimate|amount|sum|price paid|paid|to pay|charge|balance)$|\bprice (?:for|paid|of)\b|\bpay(?:able)? (?:today|now)\b|\bthe sum of\b|\bsum of\b/,
        0.92,
      ],
      [/\btotal\b/, 0.82],
      [/\b(?:fee|price|cost|charge|estimate|amount|balance)\b/, 0.66],
    ],
    not: /^sub ?total|^net\b|\btotal (?:items|qty|quantity|weight|hours|units)\b|\bprevious\b|\bopening\b|\bstanding charge\b|\bchange\b|\bper (?:hour|unit|kwh)\b/,
  },
  {
    id: 'sender',
    title: 'Sender',
    kind: 'any',
    asks: /\b(?:suppliers?|vendors?|sellers?|senders?|merchants?|shops?|stores?|compan(?:y|ies)|firms?|business(?:es)?|issuers?|provider|contractor)\b|\bwho (?:sent|(?:are|is|were|was) (?:these|this|they|those|each(?: one)?) from|it(?:'?s| is| s)? from|is it from|billed|invoiced|quoted|issued|wrote|charged|made)\b|\bwhere\b(?! (?:to|it))|\bfrom whom\b|^from$|\bwho (?:they|these|it|each)(?: one)? (?:are|is|came|comes?) from\b/,
    prints: [[/^(?:from|supplier|vendor|seller|sender|merchant|issued by|sold by|company|issuer|provider|contractor)(?: name)?$/, 1]],
  },
  {
    id: 'addressee',
    title: 'To',
    kind: 'any',
    asks: /\bcustomers?\b|\bclients?\b|\bwho(?:m)? (?:it|this|they|these|each(?: one)?) (?:goes?|went|(?:is|are|was|were) (?:going|sent|made out)) to\b|\bwho (?:is|are|was|were) (?:it|this|these|they|each|each one) (?:for|to|addressed to|meant for)\b|\bwho (?:it'?s?|it is|they are|is it|each (?:one )?is) (?:is )?(?:to|for|addressed to)\b|\brecipients?\b|\baddressee\b|\bbill(?:ed)? to\b|^to$|\bdeliver(?:ed)? to\b/,
    plain:
      /^(?:customers?|clients?|whom?|it|is|its|to|for|recipients?|addressee|name|billed?|goes?|going|went|sent|made|out|was|are|they|these|this)$/,
    prints: [
      [
        /^(?:bill(?:ed)?|invoiced?|ship(?:ped)?|deliver(?:ed)?|sold|addressed|sent) to$|^(?:customer|client|recipient|to|for|prepared for|quote for|attn)(?: name)?$/,
        1,
      ],
      [/^dear$/, 0.9],
      [/\b(?:quote|prepared|estimate|report) for\b/, 0.9],
    ],
  },
  {
    id: 'person',
    title: 'Name',
    kind: 'name',
    asks: /^(?:the |full |first and last |their |persons? )?names?(?: of (?:the )?(?:person|people))?$|^who(?: (?:paid|signed|attended|came|applied|claimed|ordered|bought)(?: it| them| these| this| those| each)?)?$|^(?:the )?(?:person|people|somebody)$|^who it is$/,
    plain:
      /^(?:the|full|their|names?|who|person|people|of|it|is|first|last|and|paid|signed|attended|came|applied|claimed|ordered|bought|them)$/,
    prints: [
      [/^(?:full |your |first and last )?name$|\bwhat is your name\b/, 1],
      [
        /^(?:guest|holder|passenger|employee|pupil|student|patient|member|applicant|participant|delegate|candidate|claimed by|claimant|customer|client|donor|awarded to|presented to)(?: name)?$/,
        0.95,
      ],
      [/\b(?:certify|certifies|confirm) that\b|\bawarded to\b|\bpresented to\b|\breceived (?:with thanks )?from\b/, 0.95],
      [/^dear$/, 0.8],
      [/\bname\b/, 0.6],
    ],
    not: /\b(?:company|business|contact|trade|product|file|account|emergency|landlord|user)\b/,
  },
  {
    id: 'course',
    title: 'Course',
    kind: 'text',
    asks: /\b(?:courses?|training|qualifications?|subject)\b/,
    plain: /^(?:which|what|courses?|training|qualifications?|subject|name|title)$/,
    prints: [
      [/^(?:course|training|qualification|subject|title of course)(?: title| name)?$/, 1],
      [/\b(?:successfully )?(?:completed|passed|attended)\b(?! by)|\bcertificate in\b|\btraining in\b/, 0.95],
    ],
  },
  {
    id: 'number',
    title: 'Number',
    kind: 'code',
    asks: /\b(?:numbers?|no|nr|ref(?:erence)?s?|codes?|ids?)\b(?! of\b)/,
    plain: /^(?:numbers?|no|nr|ref|references?|codes?|ids?|the|its|our|their)$/,
    prints: [[/\b(?:number|nr|ref|reference|code|id)\b/, 0.9]],
    not: /\b(?:vat|gstin|gst|tax|sort|charity|company|registered|iban|bank|phone|tel|page|sheet|table|licence|license|post|zip)\b/,
  },
  {
    id: 'date',
    title: 'Date',
    kind: 'date',
    asks: /\bdates?\b|\bwhen\b|\bday\b|\bissued\b|\bdated\b/,
    plain: /^(?:dates?|when|day|on|the|was|is|of|issued?|dated|it|written|made)$/,
    prints: [
      [/^date$|^dated$|^date of (?:issue|award)$|^date issued$|^(?:issued|issue date)(?: on)?$/, 1],
      [/^date\b|\bdate$/, 0.8],
      [/\bissued\b|\bdated\b|\bmade on\b|\bheld on\b/, 0.7],
      [/\bon$/, 0.45],
    ],
    not: /\b(?:birth|due|expir\w*|valid|start|end|next|before|until|renewal|joined|joining|delivery due|ready)\b/,
  },
];

/** Words that mean the same on papers. Each line is one thing. */
export const SAME: readonly (readonly string[])[] = `
supplier vendor seller
customer client buyer
owner keeper
animal pet
engineer technician fitter tester inspector surveyor mechanic
vet doctor clinician
instructor trainer teacher tutor
pupil student learner child
employee staff worker
passenger traveller
donor giver payer
holder member
vehicle registration reg plate car
mileage odometer miles
property premises site address location
job post position role
salary wage
licence license permit
arrive arrival checkin
leave departure checkout
start begin begins commence commencing
end finish until
result outcome
activity found
recommendation recommended advice
usage used consumption units
weight weigh kg
absent absence missed
average mean
maths mathematics
approved authorised authorized
submitted handed
department dept team
course training qualification
level grade
safe safety
visit visited attended
seen examined
sampled taken
spent paid
present attended
chair chairman chairwoman chairperson
birth born dob
ready collect
gross basic
deposit bond
rent rental
make model
`
  .trim()
  .split('\n')
  .map((l) => l.trim().split(/\s+/));

/** Papers that say in a few words what somebody is, without the word for it. By the first word of the line in SAME. */
export const SAID: Readonly<Record<string, RegExp>> = {
  went: /^(?:out|taken out|sent out|collected|issued)$/,
  came: /^(?:back|in|returned|received|arrived)$/,
  donor: /\breceived (?:with (?:many )?thanks )?from\b/,
  holder: /\b(?:certify|certifies|confirm) that\b|\b(?:awarded|presented|issued) to\b/,
  pupil: /\b(?:certify|certifies) that\b|\bawarded to\b/,
  employee: /\b(?:employ|appoint)\w* (?:of )?$/,
  tenant: /\blets? (?:the property )?to\b/,
  recipient: /^dear$/,
  guest: /\b(?:reserved|booked) for\b/,
};

/** What a pile of papers is called, by what stands on them. */
export const TITLES: readonly (readonly [RegExp, string])[] = [
  [/\bpay ?slip\b|\bpay advice\b/i, 'Payslips'],
  [/\bdelivery note\b|\bpacking (?:list|slip)\b|\bdispatch note\b/i, 'Delivery notes'],
  [/\bcredit note\b/i, 'Credit notes'],
  [/\bpurchase order\b/i, 'Orders'],
  [/\binvoice\b/i, 'Invoices'],
  [/\b(?:quote|quotation|estimate)\b/i, 'Quotes'],
  [/\bcertificate\b/i, 'Certificates'],
  [/\b(?:agreement|contract|lease)\b/i, 'Agreements'],
  [/\b(?:booking|reservation|confirmation)\b/i, 'Bookings'],
  [/\bexpense\b/i, 'Expense claims'],
  [/\bstatement\b/i, 'Statements'],
  [/\bminutes of\b/i, 'Minutes'],
  [/\b(?:application|membership|registration|enrolment) form\b|\bapplication for\b/i, 'Forms'],
  [/\breport\b/i, 'Reports'],
  [/\b(?:receipt|customer copy|contactless|change due)\b/i, 'Receipts'],
  [/\bticket\b/i, 'Tickets'],
  [/\bbill\b/i, 'Bills'],
  [/^dear\b/im, 'Letters'],
  [/\b(?:form|record)\b/i, 'Forms'],
];
/** A heading that says what the paper is, not who made it. */
/** The end of an address and of no company's name: "Castle Terrace". */
export const STREET =
  /\b(?:street|st|road|rd|lane|avenue|ave|terrace|close|row|way|drive|court|square|crescent|gardens|boulevard|blvd|marg|nagar|estate)\.?$/i;
/** What a letter begins with, before the name of whom it is to. */
export const DEAR = /^dear$/;
/** Words for a person a paper is about, where it names one only as whom it writes to. */
export const SOMEBODY =
  /\b(?:names?|members?|holders?|policyholder|customers?|clients?|guests?|patients?|pupils?|students?|tenants?|employees?|passengers?|participants?|owners?|recipients?|hirers?|payees?)\b/;
export const HEADING =
  /^(?:tax |sales |proforma |your |new |official |final )*(?:invoice|receipt|bill|delivery note|quote|quotation|estimate|statement|certificate(?: of [\p{L} ]+)?|[\p{L} ]*(?:certificate|record|report|form|agreement|contract|confirmation|note|slip|minutes|claim|payslip|e-?ticket|ticket|card|copy))(?: (?:number|#).*)?$/iu;
/** What a company's name ends in, which one list has and another leaves out. */
export const ENDING = /(?:ltd|limited|inc|incorporated|llc|llp|plc|gmbh|bv|nv|srl|pvtltd|pvt|corp|co)$/;
export const COMPANY =
  /\b(?:ltd|limited|inc|llc|llp|plc|gmbh|bv|b\.v|nv|sa|s\.a|srl|pvt|corp|co|company|trust|bank|services|laboratories|stores|clinic|hotel|school|garage|association)\b\.?/i;
