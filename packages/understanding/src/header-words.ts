/**
 * K1 — what a column's header says it is, in the plain words every business uses for its columns ("ID", "Qty", "Due date", "Notes").
 * A header is evidence next to the values, never instead of them: `classify` (organisation.ts) lets a header settle what values alone
 * cannot (a column of whole numbers is codes or quantities; a few repeating words are categories or free text) and records when the
 * two disagree. Only words no trade owns are here; a trade's own names for its columns are matched by their values.
 */

/** A role a header can name. `reference` is never read from a header: it comes from the values another list holds. */
export type HeaderRole =
  'identifier' | 'name' | 'email' | 'phone' | 'url' | 'money' | 'quantity' | 'percent' | 'date' | 'status' | 'category' | 'flag' | 'text';

export interface HeaderReading {
  readonly role: HeaderRole;
  /** The header's word that says so, as written in the header (lower case). */
  readonly word: string;
}

const set = (s: string) => new Set(s.split(' '));

// words that decide wherever they stand in the header ("Phone number", "Email sent", "Web address")
const EMAIL = set('email emails mail emailid');
const PHONE = set('phone phones mobile mob cell cellphone tel telephone whatsapp landline fax');
const URL = set('url urls link links website websites homepage');
const PERCENT = set('percent percentage pct');

// words read from the end of the header back: the last word of an English header is the thing it is ("Customer ID", "Total quantity")
const LOGIN = set('username login handle userid');
const IDENTIFIER = set(
  'id ids no num number numbers code codes ref reference sku serial uid uuid key pin pincode zip zipcode postcode postal barcode',
);
const QUANTITY = set(
  'qty quantity quantities count counts units pieces pcs nos hours hrs hour minutes mins days weeks months years age weight kg kgs grams gms litres liters metres meters km score scores rating ratings points stock seats headcount volume length width height attempts visits',
);
const MONEY = set(
  'amount amounts amt price prices cost costs total totals fee fees balance value paid due revenue salary wage wages charge charges budget spend payment payments income expense expenses outstanding owed net gross tax refund deposit rent rate rates mrp discount',
);
const DATE = set('date dates dated dob birthday deadline expiry expires expiration created updated modified joined since timestamp');
const STATUS = set('status state stage phase progress outcome result');
const CATEGORY = set(
  'type types kind kinds category categories class group groups segment tier grade level department dept team region zone area city town country branch location source channel mode method priority owner assignee assigned sector industry language currency unit plan',
);
const TEXT = set(
  'notes note remarks remark comments comment description desc details detail address message messages feedback reason summary instructions memo observations body subject',
);
const NAME = set('name names fullname firstname lastname surname person');
const FLAG_LEAD = set('is has can should was did needs allow allowed');

const BY_LAST: readonly (readonly [HeaderRole, ReadonlySet<string>])[] = [
  ['identifier', LOGIN],
  ['date', DATE],
  ['name', NAME],
  ['identifier', IDENTIFIER],
  ['quantity', QUANTITY],
  ['money', MONEY],
  ['status', STATUS],
  ['category', CATEGORY],
  ['text', TEXT],
];

/** A header as words: case and punctuation dropped, joined words split ("customerId", "due_date"), "#" read as number, "%" as percent. */
export function headerWords(header: string): string[] {
  return header
    .normalize('NFKC')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/#/g, ' number ')
    .replace(/%/g, ' percent ')
    .toLowerCase()
    .replace(/\be[\s-]+mail/g, 'email')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

/** What the header alone says the column is, or undefined when it says nothing a business shares. */
export function headerSays(header: string): HeaderReading | undefined {
  const words = headerWords(header);
  if (words.length === 0) return undefined;
  const any = (s: ReadonlySet<string>) => words.find((w) => s.has(w));
  const hit = (role: HeaderRole, word: string | undefined): HeaderReading | undefined => (word !== undefined ? { role, word } : undefined);
  // a question is a yes or no ("Paid?", "Is active", "Has signed")
  if (header.trim().endsWith('?') || (words.length >= 2 && FLAG_LEAD.has(words[0]!))) return { role: 'flag', word: words[0]! };
  const strong = hit('email', any(EMAIL)) ?? hit('phone', any(PHONE)) ?? hit('url', any(URL)) ?? hit('percent', any(PERCENT));
  if (strong !== undefined) return strong;
  // "Number of seats", "No. of items", "How many", "Count of visits" are quantities whatever follows
  const joined = ` ${words.join(' ')} `;
  if (/ (?:number|no|num|count|total) of /.test(joined) || / how many /.test(joined)) return { role: 'quantity', word: 'of' };
  // "Created on", "Updated at", "Joined when": a date
  const last = words[words.length - 1]!;
  if (words.length >= 2 && (last === 'on' || last === 'at' || last === 'when')) return { role: 'date', word: last };
  // "Created by", "Approved by": who did it, one of a few people
  if (words.length >= 2 && last === 'by') return { role: 'category', word: last };
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i]!;
    for (const [role, s] of BY_LAST) if (s.has(w)) return { role, word: w };
  }
  return undefined;
}
