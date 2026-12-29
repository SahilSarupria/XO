/** ADR 0172 — the words things that are kept track of are spoken of with. */

/** What a thing goes through, whatever it is called where it is used. */
export type State =
  | 'new'
  | 'idea'
  | 'todo'
  | 'doing'
  | 'waiting'
  | 'contact'
  | 'talk'
  | 'offer'
  | 'ordered'
  | 'coming'
  | 'arrived'
  | 'ready'
  | 'out'
  | 'back'
  | 'picked'
  | 'sent'
  | 'paid'
  | 'yes'
  | 'no'
  | 'done'
  | 'gone';
/** How a stage is called: from the name of a stage to what it is. */
export const CALLED: readonly (readonly [State, RegExp])[] = [
  [
    'no',
    /^(?:lost|declined|rejected|refused|not (?:this time|now|any ?more|needed|interested|hired|moving forward)|no|turned down|cancell?ed|withdrawn|dropped|dead|passed(?: on)?|unsuccessful|closed lost|didn'?t work out|abandoned)$/i,
  ],
  [
    'yes',
    /^(?:won|hired|accepted|approved|signed(?: up)?|agreed|confirmed|yes|on board|joined|closed won|booked|sold|deal|committed|customer|member|adopted|placed|got it|granted|awarded)$/i,
  ],
  ['back', /^(?:back|returned|returned back|given back|brought back|handed back|here again|in|available)$/i],
  ['picked', /^(?:collected|picked up|fetched|handed over|given out|handed out)$/i],
  ['paid', /^(?:paid|settled|paid (?:back|off|out)|reimbursed|refunded)$/i],
  ['out', /^(?:out|lent(?: out)?|on loan|borrowed|with them|loaned(?: out)?|checked out|taken|in use|rented(?: out)?)$/i],
  [
    'ready',
    /^(?:ready(?: (?:to|for) (?:collect(?:ion)?|pick ?-?up|go|be (?:picked up|collected)|send|ship))?|to (?:be )?(?:collected|picked up)|awaiting (?:collection|pick ?-?up)|finished,? to (?:collect|pick up))$/i,
  ],
  ['arrived', /^(?:arrived|delivered|received|here|in stock|came)$/i],
  ['coming', /^(?:on (?:its|the|their) way|shipped|in transit|dispatched|out for delivery|posted)$/i],
  ['ordered', /^(?:ordered|on order|requested)$/i],
  ['sent', /^(?:sent|submitted|sent off|sent out|filed|applied(?: for)?)$/i],
  ['offer', /^(?:offer(?:ed)?(?: (?:sent|made|out))?|quoted?(?: sent)?|proposal(?: sent)?|quote|negotiat(?:ion|ing)|terms)$/i],
  [
    'talk',
    /^(?:in talks|talking|interview(?:ed|ing|s)?|meeting(?: (?:set|booked|held))?|call(?: booked)?|visit(?:ed)?|viewing|viewed|seen|trial|trying(?: it)?(?: out)?|tasting|demo|first (?:meeting|call|talk)|met|screening|phone (?:screen|call)|second (?:interview|meeting|round))$/i,
  ],
  ['contact', /^(?:contacted|in contact|asked|reached out|spoken to|called|emailed|written to|invited|approached|answered)$/i],
  ['waiting', /^(?:waiting(?: (?:for|on) .+)?|on hold|blocked|paused|stuck|pending|awaiting .+|parked)$/i],
  [
    'doing',
    /^(?:in progress|doing|in work|working on(?: it)?|started|under way|ongoing|active|being (?:done|repaired|worked on|made)|in the works|in production|writing|drafting|draft|in review|review(?:ing)?|testing|making|on it|open|editing|looking into it|repairing|under repair|at work)$/i,
  ],
  [
    'done',
    /^(?:done|finished|completed?|closed|fixed|solved|resolved|repaired|sorted|over|ended|answered|published|live|posted online|handled|cleared|read|achieved|cancelled and done|expired|used)$/i,
  ],
  [
    'todo',
    /^(?:to do|todo|to-do|not started|backlog|planned|next(?: up)?|up next|to be done|queue|queued|scheduled|to call|to contact|to read|to buy|not yet)$/i,
  ],
  ['idea', /^(?:ideas?|suggested|suggestions?|proposed|maybe|wish(?:es)?|someday)$/i],
  ['gone', /^(?:gone|sold out|thrown away|lost it|disposed(?: of)?|archived?|written off|left)$/i],
  [
    'new',
    /^(?:new|reported|received new|incoming|in(?:box)?|applied|application|applicants?|just in|open new|noted|raised|logged|enquiry|enquired|inquiry|requested new|lead|first contact|came in|asked for|waiting list)$/i,
  ],
];
/** What somebody says when a thing has got there. */
export const SAID: readonly (readonly [State, RegExp])[] = [
  [
    'no',
    /\b(?:said no|says no|(?:is|are|was|were|has|have) (?:been )?(?:declined|rejected|refused|cancell?ed|lost)|declined|rejected|refused|cancell?ed|turned (?:us|it|me|him|her|them) down|turned down|not interested(?: any ?more)?|withdr(?:e|a)wn?|dropped out|fell through|pulled out|backed out|went (?:with|for|to) (?:somebody|someone|another|the other)|does ?n[o']t want|do ?n[o']t want|did ?n[o']t (?:get|want|work out)|won'?t (?:be )?(?:com|need|tak|join)\p{L}*|no longer (?:wants?|needs?|interested)|we lost|(?:can't|cannot|won't) (?:make it|come|do it)|decided (?:against|not to)|no deal|changed (?:his|her|their) mind)\b/iu,
  ],
  [
    'back',
    /\b(?:br(?:ought|ings?) (?:\p{L}+ )?(?:\p{L}+ )?(?:\p{L}+ )?back|g(?:a|i)ven? (?:\p{L}+ )?(?:\p{L}+ )?(?:\p{L}+ )?back|(?:is|are|was|were|came|come|got|'s|'re) back(?! (?:to|with an|on|in (?:touch|contact)))|return(?:ed|s)|handed (?:\p{L}+ )?(?:\p{L}+ )?(?:\p{L}+ )?back|got (?:\p{L}+ )?(?:\p{L}+ )?(?:\p{L}+ )?back|put (?:\p{L}+ )?(?:\p{L}+ )?back|have it back)\b/iu,
  ],
  [
    'picked',
    /\b(?:(?:was|were|been|has|have|got)? ?picked (?:it |them )?up|(?:was|were|been|has|have)? ?collected|fetched|came (?:for|to get|to collect|to pick)|took (?:it|them) home|handed (?:it |them )?over)\b/i,
  ],
  [
    'paid',
    /\b(?:has |have |just )?(?:paid(?! (?:for|by) )|settled (?:the|his|her|their|it)|money (?:is|came) in|transferred the money|been (?:paid|refunded|reimbursed))\b/i,
  ],
  [
    'ready',
    /\b(?:(?:is|are|'s|'re|now|all) (?:\p{L}+ )?ready|ready (?:to|for) (?:be )?(?:collect|pick|go|fetch)\p{L}*|can (?:be|now be) (?:picked up|collected|fetched)|can (?:come and )?(?:pick (?:it|them) up|collect (?:it|them)))\b/iu,
  ],
  [
    'arrived',
    /\b(?:(?:has|have|just|finally)? ?arrived|(?:has|have|just)? ?came (?:in|today|this morning)|(?:was|were|been|got) delivered|(?:is|are) here|we (?:got|received|have) (?:it|them|the)|turned up|received)\b/i,
  ],
  [
    'coming',
    /\b(?:on (?:its|the|their) way|(?:was|were|been|has|have|is|are)? ?(?:shipped|dispatched|posted)|in transit|left the (?:warehouse|house|shop|building)|(?:went|gone|going|goes) (?:out|off)(?= (?:today|yesterday|this|by|to|with|on)\b|\s*[.!]*$)|(?:was|were|have been|has been) handed to the (?:courier|post|carrier))\b/i,
  ],
  ['ordered', /\b(?:(?:is|are|was|were|been|has|have|we|i|just) ?(?:'ve )?ordered|put in the order|placed the order|on order)\b/i],
  [
    'offer',
    /\b(?:sent (?:\p{L}+ )?(?:\p{L}+ )?(?:an? |the |our )?(?:offer|quote|proposal|price|terms|contract)|(?:made|gave) (?:\p{L}+ )?(?:\p{L}+ )?an offer|offered (?:him|her|them|it|\p{Lu}\p{L}+)|got (?:an|the|our) offer|has (?:an|the|our) (?:offer|quote))\b/iu,
  ],
  [
    'talk',
    /\b(?:met(?: with)?|had (?:a|the|our|his|her|their)? ?(?:\p{L}+ )?(?:meeting|call|interview|chat|visit|viewing|tasting|trial)|(?:is|are|was|were|been) interviewed|interviewed|came (?:in )?for (?:a|an|the|his|her|their) (?:\p{L}+ )?(?:interview|meeting|visit|viewing|trial|tasting|chat)|(?:is|are|was|were)? ?invited (?:\p{L}+ )?(?:\p{L}+ )?(?:to|for) (?:a|an|the)|meeting (?:is )?(?:set|booked)|showed (?:him|her|them) (?:round|around))\b/iu,
  ],
  [
    'contact',
    /\b(?:(?:i |we |just |has been |have been )?(?:called|phoned|rang|emailed|e-mailed|wrote to|written to|spoke (?:to|with)|talked (?:to|with)|contacted|messaged|texted|got in touch with|reached out to|left (?:\p{L}+ )?a (?:message|voicemail))|(?:answered|replied|wrote back|got back to (?:us|me)|called back))\b/iu,
  ],
  [
    'waiting',
    /\b(?:waiting (?:for|on)|(?:is|are|on|put on) hold|(?:is|are|got) (?:stuck|blocked|paused|parked)|have to wait|needs? (?:a )?(?:new |spare )?parts?|can'?t (?:go on|continue)|stuck|blocked)\b/i,
  ],
  [
    'yes',
    /\b(?:said yes|says yes|(?:has |have |just )?(?:signed(?: up)?|accepted|agreed|confirmed|joined|approved)|(?:is|are|was|were|been) (?:hired|approved|accepted|booked|confirmed|sold|in|on board|granted)|we (?:won|got) (?:it|them|the)|won|wants (?:it|to go ahead|to join)|on board|goes ahead|starts (?:on|next|in)|got (?:a|the|his|her|their|our) (?:job|place|spot|seat|room|grant|contract|flat|house)|got in)\b|\bis ours\b/iu,
  ],
  [
    'done',
    /\b(?:(?:is|are|was|were|been|has|have|got|all|'s|now|just|i|we)? ?(?:done(?! with (?:his|her|their|the) )|finished|completed|fixed|repaired|solved|resolved|sorted(?: out)?|closed|settled|dealt with|taken care of|handled|mended|published|replaced|cleaned|painted|installed)|works? again|working again|(?:is|are|was|looks) (?:right|fine|ok|okay|good) (?:again|now)|(?:we|i)(?:'re|'m| are| am)? (?:all )?(?:done|finished|through) with|is over|can be closed|close (?:it|this|that)|tick(?:ed)? (?:it )?off)\b/i,
  ],
  [
    'doing',
    /\b(?:(?:is|are|was|were|we|i)(?: \p{L}+)? ?(?:started|begun|working|busy|looking)(?: (?:on|with|into))?|started(?: (?:on|with))?|in progress|(?:is|are) being \p{L}+|(?:is|are|'s|'re) (?:now |already )?on (?:it|to it|the case)|working on|looking into|is on it|has begun|began|taken on|under way|in the workshop|in work)\b/iu,
  ],
  [
    'out',
    /\b(?:lent|loaned|borrow(?:ed|s)?|(?:is|are) (?:now )?with \p{Lu}|gave (?:\p{L}+ )?(?:\p{L}+ )?to \p{Lu}|took (?:the|our|a|an|one|two|three|\d+)|handed (?:the|our|a|an) .{2,40} to|(?:is|are) (?:at|out with|out|on loan)|checked out|has (?:taken|got) (?:the|our))\b/iu,
  ],
  [
    'sent',
    /\b(?:(?:was|were|been|has|have|is|are|we|i|just)? ?(?:sent(?: (?:it|them))?(?: (?:off|out|in))?|submitted|handed in|filed|applied))\b/i,
  ],
  [
    'gone',
    /\b(?:(?:is|are|was|were|been|have|has) (?:gone|thrown (?:away|out)|disposed of|scrapped|written off|broken beyond)|(?:is|are|was|were|been) (?:already )?(?:taken|let|rented)(?! (?:to|by|care|back|over|in|up|away|apart))\b|threw (?:it|them|the .{2,30}) (?:away|out)|used up|got rid of|sold)\b/i,
  ],
];
/** Where a state has no stage of its own, the ones that say as much. */
export const NEAR: Readonly<Partial<Record<State, readonly State[]>>> = {
  picked: ['back', 'done', 'gone', 'yes'],
  back: ['picked', 'done', 'arrived'],
  paid: ['done', 'yes'],
  arrived: ['done', 'back', 'ready', 'yes'],
  yes: ['done', 'paid'],
  no: ['gone', 'done'],
  gone: ['no', 'picked', 'done'],
  done: ['back', 'picked', 'yes', 'paid', 'arrived', 'ready'],
  coming: ['ordered', 'doing', 'sent'],
  ordered: ['doing', 'coming', 'waiting', 'out'],
  talk: ['contact'],
  contact: ['talk'],
  offer: ['talk'],
  doing: ['todo'],
  sent: ['doing', 'waiting', 'offer'],
  out: ['doing'],
  waiting: [],
  ready: [],
};
/** The order these come in, where a table shows only their names. */
export const ORDER: readonly State[] = [
  'idea',
  'new',
  'todo',
  'contact',
  'talk',
  'offer',
  'ordered',
  'coming',
  'out',
  'doing',
  'waiting',
  'sent',
  'ready',
  'arrived',
  'picked',
  'back',
  'yes',
  'paid',
  'done',
  'no',
  'gone',
];
export const ENDS: ReadonlySet<State> = new Set(['no', 'yes', 'back', 'picked', 'paid', 'arrived', 'done', 'gone']);

/** What a thing that is known of each line is, by its name. */
export const DATE_NAME =
  /\b(?:date|day|deadline|due|by|until|till|when|since|start(?:s|ed|ing)?|end(?:s|ed|ing)?|expir(?:y|es|ation)|renew(?:s|al)?|returned? on|return date|birthday|call on|next (?:call|visit|check|contact)|follow[- ]?up|(?:ready|back|needed|wanted|promised|expected) (?:by|on)|delivery|arrival|received|ordered on|sent on|departure|check-?(?:in|out)|applied on|\p{L}+ed on|(?:last|previous|next) (?!names?|steps?|actions?|things?|prices?|comments?|notes?|words?|messages?|readings?|amounts?|values?|address|owners?|persons?|tasks?|topics?)\p{L}+|month|eta)\b|^(?!working|who|based|depends)\p{L}+(?: \p{L}+){0,2} on$/iu;
export const DUE_NAME =
  /\b(?:deadline|due|by|until|till|hear back|expir(?:y|es|ation)|renew(?:s|al)?|return date|follow[- ]?up|call on|next (?!names?|steps?(?! on)|actions?|things?|prices?|comments?|notes?|persons?|tasks?|topics?)\p{L}+|ready (?:by|on)|back (?:by|on)|eta|expected|promised|needed)\b/iu;
export const NUMBER_NAME =
  /\b(?:amount|price|cost|costs|value|budget|total|sum|fee|deposit|quantity|qty|how many|how much|number of|count|hours|minutes|km|miles|size in|weight|age|pages|score|stock|pieces|units|seats|guests|people|rating|salary|worth|spent|estimate|percent(?:age)?|discount|in stock)\b|\bleft$/i;
export const MONEY_NAME = /\b(?:amount|price|costs?|value|budget|fee|deposit|salary|worth|spent|estimate|how much|total)\b/i;
export const CONTACT_NAME =
  /\b(?:e-?mail(?: address)?|phone(?: number)?|telephone|mobile|contact(?: details| info(?:rmation)?)?|number to call|whatsapp|cell)\b/i;
export const PERSON_NAME =
  /^(?:(?:the )?(?:who|whom|by whom|person(?: responsible)?|owner|responsible(?: person)?|assigned to|assignee|in charge|contact person|who .{2,30}|(?!needed|wanted|promised|expected|required|finished|delivered|completed|returned|paid|due)\p{L}+ed by|(?:found|written|made|taken|sent|done|bought|sold|led|given) by|borrower|borrowed by|lent to|given to|taken by|customer(?: name)?|client(?: name)?|guest(?: name)?|member|student|pupil|candidate|applicant|colleague|employee|volunteer|tenant|patient|parent|driver|author|name|supplier|company|sponsor|partner|agent|supervisor|manager|trainer|instructor|coach|doctor|vet|landlord|buyer|seller|caller|editor|artist|player|sender|recipient|receiver|renter|donor|inspector|child|spouse|\p{L}+ manager|(?:donor|customer|client|guest|owner|contact|company|member|patient|student|tenant|buyer|employee|parent|child|person|host|speaker)(?:'s)? name|(?:handed|sent|lent|given|assigned|shown|sold|rented|promised) (?:out )?to|speaker|contractor|vendor|organi[sz]ation|firm|for whom|from whom|host|teacher|team member|staff member))$/iu;
export const YES_NAME =
  /^(?:.{2,40}\?|paid|signed|approved|confirmed|returned|sent|answered|insured|urgent|warranty|in stock|newsletter|consent|(?:has|is|was|needs|wants|got) .{2,30})$/i;
export const STATE_NAME =
  /^(?:the\s+)?(?:(?:current|repair|order|application|overall|its)\s+)?(?:status(?:es)?|stages?|state|progress|phase|step|where it (?:stands|is(?: at)?)|column|situation|how far)$/i;
/** Ticked for the money, which says nothing of how far a thing is. */
/** A figure that is money though its name does not say an amount. */
export const PAID_FIGURE = /paid|donat|invoice|bill|sum/i;
export const PAID_TICK = /\b(?:paid|deposit|invoices?|bills?|refund)\b/i;
export const PRIORITY_NAME =
  /^(?:priority|urgency|importance|severity|how (?:bad|serious|urgent|important|severe)(?: (?:it|this|that) is)?)$/i;
export const DAY_ADDED =
  /^(?:date (?:added|reported|received|created|logged|in|of (?:entry|request|report))|added(?: on)?|created(?: on)?|reported on|received(?: on)?|logged(?: on)?|day)$/i;
