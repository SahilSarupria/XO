/**
 * ADR 0172 — what things of a kind usually go through and what is usually known of them, for situations any business, club or household has. Where the words name
 * their own, those are taken; where they do not, these are proposed and say so.
 */
export interface Usual {
  readonly id: string;
  readonly said: RegExp;
  /** The list and one line of it, where the words give no better name. */
  readonly called: string;
  readonly one: string;
  /** "Out > Back." — the ones that end it have a full stop. */
  readonly stages: string;
  /** What is on it from the start. */
  readonly fields: readonly string[];
  /** Offered as well: on it once tapped. */
  readonly ideas: readonly string[];
}
export const USUAL: readonly Usual[] = [
  {
    id: 'lent',
    said: /\b(?:lent|lend(?:ing|s)?|loan(?:s|ed)?|borrow(?:s|ed|er|ers|ing)?|on loan|gave out|hand(?:ed)? out|who has (?:our|my|which|what|the|got)|checked? ?out|things we (?:lend|give) out|rent(?:ed|ing|als?)? out)\b/i,
    called: 'Lent out',
    one: 'loan',
    stages: 'Out > Back.',
    fields: ['text|What', 'person|Who has it', 'due|Back by'],
    ideas: ['contact|Contact', 'number|How many', 'text|State it was in'],
  },
  {
    id: 'people',
    said: /\b(?:applicants?|job applications?|candidates?|hiring|recruit(?:ing|ment)?|job interviews?|vacanc(?:y|ies))\b/i,
    called: 'Applicants',
    one: 'applicant',
    stages: 'Applied > Interview > Offer > Hired. > Not this time.',
    fields: ['person|Name', 'text|Role', 'due|Next step on'],
    ideas: ['contact|Contact', 'text|Where from', 'text|Impression'],
  },
  {
    id: 'search',
    said: /\b(?:job (?:search|hunt)|jobs? (?:i|we) (?:apply|applied|want)|(?:flat|house|apartment|school|university) (?:search|hunt|hunting))\b/i,
    called: 'Applications',
    one: 'application',
    stages: 'To apply > Applied > Interview > Offer. > No.',
    fields: ['text|Where', 'text|What for', 'due|Next step on'],
    ideas: ['contact|Contact', 'text|Link', 'text|Notes'],
  },
  {
    id: 'win',
    said: /\b(?:leads?|prospects?|sales pipeline|pipeline|deals?|enquir(?:y|ies)|inquir(?:y|ies)|sponsors?|donors?|partners?|investors?|crm|potential (?:customers?|clients?|members?|partners?)|wholesale customers|new business|grants?|funding|people (?:we|i) want|(?:customers?|clients?|members?) (?:we|i) (?:want|talk|are talking)|opportunit(?:y|ies))\b/i,
    called: 'Leads',
    one: 'lead',
    stages: 'New > In contact > Offer > Won. > Lost.',
    fields: ['person|Who', 'text|What they want', 'due|Next contact on'],
    ideas: ['contact|Contact', 'money|Worth', 'text|Where from'],
  },
  {
    id: 'orders',
    said: /\b(?:orders?|ordered|deliver(?:y|ies)|parcels?|shipments?|purchases?|things (?:we|i) (?:need to )?(?:buy|order))\b/i,
    called: 'Orders',
    one: 'order',
    stages: 'Ordered > On its way > Arrived.',
    fields: ['text|What', 'person|From whom', 'due|Expected by'],
    ideas: ['number|How many', 'money|Price', 'text|Number'],
  },
  {
    id: 'repairs',
    said: /\b(?:repairs?|broken|faults?|defects?|damag(?:e|es|ed)|maintenance|snags?|out of order)\b/i,
    called: 'Repairs',
    one: 'repair',
    stages: 'New > In work > Ready > Done.',
    fields: ['text|What', 'text|What is wrong', 'due|Ready by'],
    ideas: ['person|Whose or who reported it', 'contact|Contact', 'text|Where', 'choice:Low/Normal/High|Priority'],
  },
  {
    id: 'complaints',
    said: /\b(?:complaints?|complain(?:s|ed)?|feedback|incidents?|accidents?|issues?|problems?|tickets?|bugs?|support requests?|errors?)\b/i,
    called: 'Problems',
    one: 'problem',
    stages: 'New > Looking into it > Solved.',
    fields: ['text|What happened', 'person|Who said so', 'due|Answer by'],
    ideas: ['contact|Contact', 'text|Where', 'choice:Low/Normal/High|Priority', 'text|What we did'],
  },
  {
    id: 'handed-in',
    said: /\b(?:applications?|permits?|submissions?|proposals?|tenders?|bids?|patents?|claims?)\b/i,
    called: 'Applications',
    one: 'application',
    stages: 'To hand in > Handed in > Approved. > Refused.',
    fields: ['text|What', 'person|With whom', 'due|Answer by'],
    ideas: ['money|Amount', 'text|Number', 'text|Notes'],
  },
  {
    id: 'approvals',
    said: /\b(?:holidays?|vacations?|time off|days? off|leave requests?|permissions?|approvals?|approved)\b/i,
    called: 'Approvals',
    one: 'request',
    stages: 'Asked for > Approved. > Declined.',
    fields: ['person|Who asked', 'text|What', 'due|From when'],
    ideas: ['date|Until', 'text|Why', 'contact|Contact'],
  },
  {
    id: 'books',
    said: /\b(?:reading list|books?|novels?)\b/i,
    called: 'Reading list',
    one: 'book',
    stages: 'To read > Reading > Read.',
    fields: ['text|Title', 'person|Author'],
    ideas: ['text|Where from', 'text|Notes', 'due|Back by'],
  },
  {
    id: 'requests',
    said: /\b(?:requests?|wishes|wish ?list|asks? for|suggestions?|things people (?:ask|want))\b/i,
    called: 'Requests',
    one: 'request',
    stages: 'New > In work > Done. > Declined.',
    fields: ['text|What', 'person|Who asked', 'due|Needed by'],
    ideas: ['contact|Contact', 'text|Why', 'choice:Low/Normal/High|Priority'],
  },
  {
    id: 'waiting',
    said: /\b(?:waiting ?lists?|wait ?lists?|queue|people waiting)\b/i,
    called: 'Waiting list',
    one: 'person',
    stages: 'Waiting > Offered > In. > Not any more.',
    fields: ['person|Name', 'text|What for', 'contact|Contact'],
    ideas: ['number|How many people', 'due|Needed by'],
  },
  {
    id: 'renewals',
    said: /\b(?:subscriptions?|contracts?|licen[cs]es?|insurance|insurances|renewals?|warrant(?:y|ies)(?! claims?)|memberships?|certificates?|domains?|things that expire|expir(?:y|es|ing))\b/i,
    called: 'Contracts',
    one: 'contract',
    stages: 'Running > To renew > Ended.',
    fields: ['text|What', 'person|With whom', 'due|Runs until'],
    ideas: ['money|Price', 'text|Number', 'text|Notice'],
  },
  {
    id: 'ideas',
    said: /\b(?:ideas?|content|posts?|articles?|campaigns?|topics?|videos?|episodes?|experiments?|features?|projects?|films?|recipes?|to ?-?dos?|tasks?|jobs|assignments?|errands?|goals?)\b/i,
    called: 'Ideas',
    one: 'idea',
    stages: 'To do > Doing > Done.',
    fields: ['text|What', 'person|Who', 'due|By'],
    ideas: ['choice:Low/Normal/High|Priority', 'text|Notes', 'text|Link'],
  },
  {
    id: 'stock',
    said: /\b(?:stock|inventory|supplies|equipment|assets?|keys?|tools?|devices?|laptops?|furniture|belongings|vehicles?|bikes?|machines?)\b/i,
    called: 'What we have',
    one: 'thing',
    stages: '',
    fields: ['text|What', 'number|How many', 'text|Where'],
    ideas: ['person|Who has it', 'date|Bought on', 'money|Price', 'text|Number', 'due|Next check'],
  },
  {
    id: 'visits',
    said: /\b(?:bookings?|reservations?|appointments?|visits?|visitors?|events?|courses?|classes|sessions?|viewings?|meetings?|trips?)\b/i,
    called: 'Bookings',
    one: 'booking',
    stages: 'Asked for > Confirmed > Over. > Cancelled.',
    fields: ['person|Who', 'text|What', 'due|When'],
    ideas: ['contact|Contact', 'number|How many people', 'text|Wishes'],
  },
  {
    id: 'spent',
    said: /\b(?:expenses?|spending|receipts?|mileage|hours|time spent|costs|donations?|tips|bills?|payments?|money (?:owed|we are owed|people owe))\b/i,
    called: 'Expenses',
    one: 'entry',
    stages: '',
    fields: ['text|What for', 'money|Amount', 'person|Who', 'date|Day'],
    ideas: ['yes_no|Paid back?', 'text|Kind'],
  },
  {
    id: 'contacts',
    said: /\b(?:customers?|clients?|contacts?|suppliers?|members?|volunteers?|patients?|students?|pupils?|tenants?|guests?|freelancers?|speakers?|people|companies|vendors?|contractors?)\b/i,
    called: 'Contacts',
    one: 'contact',
    stages: '',
    fields: ['person|Name', 'contact|Contact', 'text|What we know'],
    ideas: ['due|Next contact on', 'text|Where from', 'date|Last contact'],
  },
];
/** A figure that is noted again and again. */
export const TRAIL: Usual = {
  id: 'trail',
  said: /^/,
  called: 'Figures',
  one: 'entry',
  stages: '',
  fields: ['number|Figure', 'date|Day', 'text|Note'],
  ideas: [],
};
/** For anything else. */
export const PLAIN: Usual = {
  id: 'plain',
  said: /^/,
  called: 'List',
  one: 'line',
  stages: 'New > In work > Done.',
  fields: ['text|What', 'person|Who', 'due|By'],
  ideas: ['text|Notes', 'choice:Low/Normal/High|Priority', 'contact|Contact'],
};
