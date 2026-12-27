/** Everyday words for what people ask others for. Told by its last word mostly: a "licence" is a file, a "licence number" is not. */
import type { AnswerKind } from '../kinds.js';

/** Never asked for through a link: whoever gets hold of it could pay, sign in or pass for somebody with it. */
export const SECRET =
  /\b(?:pass\s?words?|pass\s?codes?|pins?(?:\s+(?:codes?|numbers?))?|security\s+(?:codes?|questions?|answers?)|cvv|cvc|(?:credit|debit|bank|payment)\s+cards?(?:\s+\p{L}+)?|card\s+(?:numbers?|details)|bank\s+(?:accounts?|details?|statements?)(?:\s+\p{L}+)?|banking\s+details|account\s+(?:numbers?|details)|iban|swift|bic|sort\s+codes?|routing\s+numbers?|ifsc(?:\s+codes?)?|upi(?:\s+\p{L}+)?|national\s+(?:insurance|id|identity)(?:\s+\p{L}+)?|ni\s+numbers?|social\s+security(?:\s+\p{L}+)?|ssn|aadhaa?r(?:\s+\p{L}+)?|pan\s+(?:cards?|numbers?)|tax\s+(?:id|ids|file\s+numbers?|identification\s+numbers?)|tin\s+numbers?|passports?(?:\s+\p{L}+)?|id(?:entity)?\s+(?:cards?|numbers?|documents?|papers?)|proofs?\s+of\s+identity|government\s+ids?|photo\s+ids?|login(?:s|\s+details)?|sign-?in\s+details)\b/iu;

export const FILE =
  /(?:\b(?:photos?|pictures?|scans?|cop(?:y|ies)|images?|screenshots?|snapshots?|headshots?|selfies?|certificates?|certifications?|licen[cs]es?|documents?|paperwork|forms?|cvs?|resumes?|résumés?|logos?|receipts?|invoices?|quotes?|quotations?|estimates?|contracts?|agreements?|pdfs?|files?|uploads?|drawings?|floor\s?plans?|permits?|slips?|timesheets?|portfolios?|brochures?|datasheets?|transcripts?|artwork|posters?|flyers?|leaflets?|slides?|presentations?|menus?|price\s+lists?|reports?|waivers?|letters?|proofs?|insurance|dbs|dbs\s+checks?|background\s+checks?|diplomas?|cards?)$)|^(?:signed|scanned)\b|^(?:photos?|pictures?|scans?|cop(?:y|ies)|proofs?|evidence|images?|screenshots?)\s+of\b/i;
export const DAY =
  /\b(?:dates?|birthdays?|dob|born|birth|deadline|expir(?:y|es|ed|ation)|run(?:s|ning)?\s+out|valid\s+(?:until|till|to|from)|due\s+(?:day|by)|arrival\s+day|departure\s+day|start\s+day|last\s+day|first\s+day|anniversary|(?!to)\p{L}{3,}\s+day$)/iu;
export const ENDS =
  /\b(?:expir\w*|end(?:s|ing)?(?:\s+dates?)?|run(?:s|ning)?\s+out|valid\s+(?:until|till|to)|renewal|renew(?:s|ed)?\s+by|until|due\s+for)\b/i;
export const BORN = /\b(?:birth\w*|born|dob|date\s+of\s+birth)\b/i;
export const TIME =
  /\b(?:what\s+time|(?:arrival|start(?:ing)?|finish(?:ing)?|pick-?up|drop-?off|delivery|opening|closing|collection|end)\s+times?|time\s+of\s+(?:arrival|day))\b/i;
/** How long something takes, and no time of the day. */
export const HOW_LONG =
  /\b(?:estimated|expected|best|record|race|lap|run(?:ning)?|personal|average|total|lead|response|travel)\s+(?:\p{L}+\s+)?times?\b/iu;
export const NUMBER =
  /\b(?:how\s+(?:many|much|old|tall|far|long|heavy)|number\s+of|count|quantit(?:y|ies)|qty|head\s?counts?|mileage|odometer|meter\s+readings?|readings?|weights?|heights?|hours|amounts?|prices?|costs?|budgets?|ages?|scores?|totals?|kilomet(?:re|er)s|miles|kms?|kgs?|guests|seats|percentages?|revenue|turnover|salary|shoe\s+sizes?|temperatures?|capacity)\b/i;
export const PHONE =
  /\b(?:(?:tele)?phones?|mobiles?|cells?|whats\s?app|contact|landline|emergency|work|home)\s+(?:numbers?|nos?\.?)\b|^(?:(?:tele)?phones?|mobiles?|cells?|numbers?)$/i;
export const EMAIL = /\be-?mails?(?:\s+address(?:es)?)?\b/i;
export const LONG =
  /\b(?:feedback|comments?|address(?:es)?|descriptions?|notes?|experiences?|suggestions?|ideas?|bios?|biograph(?:y|ies)|stor(?:y|ies)|opinions?|reasons?|details|thoughts|questions?|concerns?|testimonials?|reviews?|explanations?|instructions?|history|background|availability|opening\s+(?:hours|times)|requirements?|wishes)\b/i;
export const YES_NO = /\b(?:rsvps?|attendance|consent|permission|confirmation|approval)\b/i;
/** Sizes of clothes, where the list says nothing of its own. */
export const CLOTHES =
  /\b(?:(?:t-?|polo\s+|sweat|work\s?)?shirts?|tops?|jackets?|hood(?:y|ies?)|jerseys?|uniforms?|tees?|kits?|vests?|gowns?|aprons?|coats?|fleeces?)\s+sizes?\b/i;
export const SIZES: readonly string[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

/** Words for one thing: what is asked for finds the column that holds it under another name. */
export const SAME: readonly (readonly string[])[] = [
  [
    'phone',
    'telephone',
    'tel',
    'mobile',
    'cell',
    'cellphone',
    'phone number',
    'mobile number',
    'contact number',
    'telephone number',
    'number',
  ],
  ['email', 'e-mail', 'mail', 'email address', 'e-mail address'],
  ['address', 'postal address', 'home address', 'street', 'street address'],
  ['birthday', 'date of birth', 'dob', 'birth date', 'birthdate', 'born'],
  ['expiry date', 'expiry', 'expires', 'end date', 'valid until', 'expiration date', 'runs out', 'expires on', 'ends'],
  ['dietary requirements', 'diet', 'dietary needs', 'dietary', 'food requirements', 'allergies', 'food allergies'],
  ['emergency contact', 'next of kin', 'in case of emergency', 'ice contact'],
  ['mileage', 'odometer', 'odometer reading', 'miles', 'km', 'kilometres'],
  ['postcode', 'zip', 'zip code', 'postal code', 'pincode', 'pin code'],
];
/** Pairs that are one thing, whatever "and" says. */
export const TOGETHER =
  /\b(?:terms\s+and\s+conditions|first\s+and\s+last\s+names?|first\s+and\s+last|names?\s+and\s+surnames?|dates?\s+and\s+times?|day\s+and\s+time|pros\s+and\s+cons|health\s+and\s+safety|food\s+and\s+drinks?|likes\s+and\s+dislikes|make\s+and\s+model|(?:first|given)\s+name\s+and\s+(?:last|family)\s+name|bed\s+and\s+breakfast|before\s+and\s+after|front\s+and\s+back|colou?r\s+and\s+size)\b/i;

/** What a form of a certain kind asks where nobody said what. */
export const FORMS: readonly (readonly [
  RegExp,
  readonly {
    readonly title: string;
    readonly question: string;
    readonly kind: AnswerKind;
    readonly choices?: readonly string[];
    readonly none?: true;
  }[],
])[] = [
  [
    /\b(?:feedback|review|satisfaction)\b/i,
    [
      { title: 'How it was', question: 'How was it?', kind: 'choice', choices: ['Very good', 'Good', 'All right', 'Not good'] },
      { title: 'What could be better', question: 'What could be better?', kind: 'long', none: true },
    ],
  ],
  [
    /\b(?:sign-?\s?ups?|registration|register|rsvp|booking|attend\w*)\b/i,
    [
      { title: 'Name', question: 'Your name', kind: 'text' },
      { title: 'Email', question: 'Your email address', kind: 'email' },
      { title: 'How many people', question: 'How many people are coming?', kind: 'number' },
    ],
  ],
  [
    /\b(?:contact|enquir(?:y|ies)|inquir(?:y|ies))\b/i,
    [
      { title: 'Name', question: 'Your name', kind: 'text' },
      { title: 'Email', question: 'Your email address', kind: 'email' },
      { title: 'Message', question: 'What can we do for you?', kind: 'long' },
    ],
  ],
];

/** What is paid and not given: chasing it is another kind of work. */
export const MONEY =
  /\b(?:payments?|money|fees?|rent|dues|donations?|deposits?|cash|balances?|debts?|arrears|subscriptions?|instal?lments?|contributions?)$/i;
/** Papers that run out: the day they do is worth asking for with them. */
export const RUNS_OUT =
  /\b(?:certificates?|certifications?|licen[cs]es?|permits?|insurance|dbs|dbs\s+checks?|background\s+checks?|registrations?|accreditations?|visas?|memberships?|warrant(?:y|ies))\b/i;
/** Headings under which the office writes for itself: that they are empty is no gap. */
export const OURS =
  /\b(?:notes?|comments?|remarks?|status|paid|done|checked|approved|action|follow-?\s?up|total|internal|ok|received|sent)\b/i;
