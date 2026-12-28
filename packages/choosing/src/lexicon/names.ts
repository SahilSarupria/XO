/**
 * ADR 0157 — what offers and comparisons call the same thing, and which way of it is better. A name that is not here is kept as it was written; which way
 * is better is then asked.
 */
export interface Known {
  readonly id: string;
  readonly name: string;
  readonly better: 'less' | 'more' | 'open';
  /** The names people and papers give it. */
  readonly says: RegExp;
  /** A family of things and no names for one: "design" and "comfort" are two respects, and only which way is better is the same for both. */
  readonly each?: true;
}
export const KNOWN: readonly Known[] = [
  {
    id: 'term',
    name: 'Minimum term',
    better: 'less',
    says: /^(?:minimum |min\.? |initial |fixed )?(?:contract|agreement|rental|lease|commitment)(?: (?:length|term|period|duration|time))?$|^(?:minimum|min\.?|initial|fixed) (?:term|period|commitment|contract(?: term)?|stay|length)$|^commitment$|^tie[- ]in$|^contract minimum$|^term$|^lock[- ]in(?: period)?$/,
  },
  {
    id: 'notice',
    name: 'Notice',
    better: 'less',
    says: /^(?:notice(?: period| to (?:end|cancel|leave|quit))?|cancellation(?: (?:notice|period))?|(?:to )?cancel(?:ling)?|termination(?: notice)?)$/,
  },
  {
    id: 'start',
    name: 'Start',
    better: 'less',
    says: /^(?:(?:earliest |possible |can |could |we can |able to )?start(?:s|ing)?(?: (?:date|on|from|day))?|available(?: from| on)?|availability|ready(?: (?:by|on|from))?|move[- ]?in(?: date)?|free from|commencement(?: date)?|first available|earliest(?: date| start)?|begins?)$/,
  },
  {
    id: 'lead',
    name: 'Time needed',
    better: 'less',
    says: /^(?:(?:delivery|lead|turn ?around|waiting|completion|set[- ]?up|installation|implementation|onboarding|build|production|response|repair|processing)(?: |-)?(?:time|times|in|within|takes)|lead ?time|time ?scale|duration of works?|how long(?: it takes)?|delivered in|delivery|turnaround|ready in|weeks? to complete|time to (?:deliver|complete|set up|start))$/,
  },
  {
    id: 'warranty',
    name: 'Guarantee',
    better: 'more',
    says: /^(?:(?:product |parts |full )?(?:warranty|guarantee)(?: period)?|warranties|cover(?:age)? period)$/,
  },
  {
    id: 'seats',
    name: 'Seats',
    better: 'more',
    says: /^(?:(?:max(?:imum)?\.? )?(?:capacity|seats|seating(?: capacity)?|places|guests|people|covers|attendees|occupancy|headcount)(?: \(?(?:seated|people|max|guests)\)?)?|seated|holds|fits|room for|sleeps|how many people|max(?:imum)?\.? (?:people|guests|users|occupancy))$/,
  },
  {
    id: 'far',
    name: 'Distance',
    better: 'less',
    says: /^(?:distance|walk(?:ing)?(?: (?:distance|time))?|drive|driving(?: time)?|travel(?: time)?|commute|how far|far|location distance|miles away|minutes away|proximity|(?:distance|walk|drive|min(?:ute)?s?(?: walk)?) (?:to|from) .+)$/,
  },
  {
    id: 'rating',
    name: 'Rating',
    better: 'more',
    says: /^(?:(?:customer |user |star |average |google |review )?(?:rating|ratings|stars|score|review score|reviews?))$/,
  },
  {
    id: 'cover',
    name: 'Insurance',
    better: 'more',
    says: /^(?:(?:public |professional |employer'?s |business )?(?:liability|indemnity)(?: (?:insurance|cover))?|insurance(?: cover| included)?|insured(?: for)?)$/,
  },
  {
    id: 'deposit',
    name: 'Deposit',
    better: 'less',
    says: /^(?:(?:security |refundable |holding |upfront )?deposit(?: required)?)$/,
  },
  {
    id: 'pay',
    name: 'Time to pay',
    better: 'more',
    says: /^(?:payment terms?|terms of payment|credit terms?|to pay|pay(?:ment)? within|payment due)$/,
  },
  { id: 'weight', name: 'Weight', better: 'less', says: /^weigh(?:t|s)(?: \(.*\))?$/ },
  { id: 'battery', name: 'Battery', better: 'more', says: /^battery(?: life)?$/ },
  { id: 'memory', name: 'Memory', better: 'more', says: /^(?:ram|memory)$/ },
  { id: 'storage', name: 'Storage', better: 'more', says: /^(?:storage|disk|ssd|hard drive|data)(?: (?:space|size|allowance))?$/ },
  {
    id: 'size',
    name: 'Size',
    better: 'more',
    says: /^(?:size|area|floor ?(?:space|area)|square (?:feet|metres|meters|footage)|sq ?(?:ft|m)|space|volume)$/,
  },
  { id: 'speed', name: 'Speed', better: 'more', says: /^(?:speed|download(?: speed)?|upload(?: speed)?|bandwidth|throughput|output)$/ },
  { id: 'range', name: 'Range', better: 'more', says: /^(?:range|mileage allowance|miles included|fuel economy|mpg)$/ },
  { id: 'age', name: 'Age', better: 'less', says: /^(?:age|years? old|mileage so far|miles done|kilometres done)$/ },
  { id: 'amount', name: 'Amount', better: 'more', says: /^(?:(?:grant|funding|prize) (?:amount|size)|how much)$/ },
  {
    id: 'done',
    name: 'Mileage',
    better: 'less',
    says: /^(?:mileage|miles (?:done|so far|on the clock)|on the clock|odometer|kilomet(?:re|er)s done)$/,
  },
  {
    id: 'trained',
    name: 'Experience',
    better: 'more',
    says: /^(?:(?:years? (?:of )?)?experience|years? in business|track record|established|years? trading)$/,
  },
  {
    id: 'holiday',
    name: 'Holidays',
    better: 'more',
    says: /^(?:(?:annual )?(?:leave|holidays?|vacation)(?: (?:days|allowance|entitlement))?|days off|pto)$/,
  },
  {
    id: 'salary',
    name: 'Pay',
    better: 'more',
    says: /^(?:(?:base |basic |gross |annual |starting )?(?:salary|pay(?: asked| wanted| expected)?|wage|wages|income|day rate paid)|compensation|package|bonus)$/,
  },
  {
    id: 'valid',
    name: 'Valid until',
    better: 'open',
    says: /^(?:valid(?:ity)?(?: (?:until|to|for|till|period))?|(?:quote|offer|estimate|price|prices|quotation) (?:valid|good|stands|expires?|holds?|held)(?: (?:until|for|to|till))?|expir(?:y|es)(?: date)?|good (?:until|for)|(?:this )?(?:quote|offer|estimate|quotation) is (?:valid|good) (?:until|for))$/,
  },
  {
    id: 'materials',
    name: 'Materials',
    better: 'more',
    says: /^(?:(?:cleaning |all |raw )?(?:materials?|supplies|consumables|products)(?: (?:included|supplied))?)$/,
  },
  {
    id: 'support',
    name: 'Support',
    better: 'more',
    says: /^(?:(?:customer |phone |technical |after[- ]sales )?(?:support|help ?desk|helpline|service hours)(?: (?:hours|included))?)$/,
  },
  {
    id: 'users',
    name: 'Users',
    better: 'more',
    says: /^(?:users?|seats included|licen[cs]es|logins|accounts|(?:number of )?users? included)$/,
  },
  {
    id: 'parking',
    name: 'Parking',
    better: 'more',
    says: /^(?:(?:free |on[- ]site |car )?parking(?: spaces?| on site| available)?|car park)$/,
  },
  { id: 'noise', name: 'Noise', better: 'less', says: /^(?:noise|loudness)(?: level)?$/ },
  {
    id: 'risk',
    name: 'Risk',
    each: true,
    better: 'less',
    says: /^(?:risks?|risk level|complexity|effort|hassle|disruption|downtime|learning curve|maintenance|upkeep|stress|waste|emissions|co2|carbon(?: footprint)?|power use|energy (?:use|consumption)|running effort)$/,
  },
  { id: 'gain', name: 'What you get', better: 'more', says: /^what you get$/ },
  {
    id: 'good',
    name: 'Quality',
    each: true,
    better: 'more',
    says: /^(?:quality|build quality|look|looks|design|comfort|flexibility|ease of use|usability|reliability|reputation|service|atmosphere|security|growth|potential|scalab\w+|fit|features|performance|durability|training|safety|light|natural light|view)$/,
  },
];
/** Things that are the paper's own business, not the offer's. */
export const PAPERWORK =
  /^(?:(?:quote|quotation|estimate|offer|reference|ref|customer|client|account|order|proposal|document|page|project|job|event)(?: (?:number|no|ref|reference|id|date|name))?|date|dated|issued(?: on)?|to|for|from|attention|attn|prepared (?:for|by)|contact|phone|tel(?:ephone)?|mobile|email|e-?mail|website|web|address|company(?: (?:number|reg\w*|name))?|registered\b.*|(?:vat|gst|tax) (?:no|number|reg\w*|id)|(?:bank (?:account|details|transfer|name)|sort code|iban|bic|account (?:number|name|details))\b.*|signed|signature|name|notes?|thank you\b.*|dear\b.*|hello\b.*|yours\b.*|kind regards|regards|sincerely|page|subject|re|best for|summary|verdict|recommendation|pros|cons|link|url)$/;

// ---- money -------------------------------------------------------------------------------------------------------------------------------------

/** A heading or label that means what is paid. */
export const PRICE =
  /\b(?:price|prices|cost|costs|fee|fees|rent|rental|hire|charge|charges|rate|rates|quote|total|subscription|tariff|installation|delivery|shipping|carriage|set[- ]?up|onboarding|annual|monthly|labou?r|materials|amount|payable|investment|(?:per|a|each|\/) ?(?:month|year|week|day|hour|head|person|guest|unit|user|night))\b/i;
/** Money that is not paid for it: what is insured, held back or earned. */
export const NOT_PAID =
  /\b(?:liability|indemnity|insur\w*|cover(?:ed)? (?:up )?to|deposit|refundable|retainer returned|turnover|revenue|salary|wages?|pay(?:s|ing)? you|budget|worth|value of|saving|savings|save|discount(?:ed)? from|was|instead of|penalty|excess|late payment|cancell\w*|overrun|overtime|additional|extra (?:hours?|visits?|users?|guests?|miles?|people)|per extra|optional|if (?:needed|required|wanted)|on request|out of hours|call[- ]?out|minimum order|free over|orders? over|valid)\b/i;
/** Something extra that may be wanted: read, and left out until somebody takes it in. */
export const EXTRA =
  /\b(?:optional|extra|additional|add[- ]?on|if (?:needed|required|wanted)|on request|out of hours|call[- ]?out|overtime|overrun|upgrade|per extra|exit fee|early exit|cancell\w+ (?:fee|charge)|late (?:fee|charge))\b/i;
export const TOTAL =
  /^(?:(?:grand |overall |net |gross )?total(?: (?:price|cost|due|amount|payable|incl\w*|excl\w*|to pay|quote|for .+))?|sub-?total|sum|amount (?:due|payable)|all[- ]in|(?:your |our )?(?:price|quote) (?:total|in total)|total)\b/i;
export const SUBTOTAL = /^(?:sub-?total|net(?: total| amount)?|total (?:net|before|ex\w*)\b.*)/i;
export const TAX = /\b(?:vat|gst|sales tax|tva|mwst|iva|tax|taxes)\b/i;
export const TAX_OUT =
  /(?:\b(?:ex(?:cl(?:\.|uding|usive(?: of)?|udes?)?)?|plus|not including|not included|before|without|\+|net of|subject to|exclude|excludes|exclusive)\W{0,3}(?:any\s+|of\s+|the\s+)?(?:\d+(?:\.\d+)?\s?%\s+)?(?:vat|gst|sales tax|tva|mwst|iva|tax(?:es)?)\b|\+\s?(?:vat|gst|tax)\b|\b(?:vat|gst|sales tax|tax(?:es)?)\s+(?:is\s+|are\s+|will be\s+)?(?:extra|excluded|not included|on top|added|to be added|additional|payable)\b)/i;
export const TAX_IN =
  /(?:\b(?:inc(?:l(?:\.|uding|usive(?: of)?|udes?)?)?|with|includes?|including)\W{0,3}(?:any\s+|of\s+|all\s+|the\s+)?(?:\d+(?:\.\d+)?\s?%\s+)?(?:vat|gst|sales tax|tva|mwst|iva|tax(?:es)?)\b|\b(?:vat|gst|sales tax|tax(?:es)?)\s+(?:is\s+|are\s+)?(?:already\s+)?(?:incl(?:\.|uded|usive)?|in)\b|\bno (?:vat|gst|tax)\b|\b(?:vat|gst|tax)[- ](?:free|exempt)\b|\bnot (?:vat|gst)[- ]registered\b)/i;

// ---- how often ---------------------------------------------------------------------------------------------------------------------------------

export const PER: readonly (readonly [RegExp, 'head' | 'hour' | 'day' | 'week' | 'month' | 'year' | 'unit' | 'once'])[] = [
  [/\b(?:one[- ]?off|once|one[- ]?time|single payment|up ?front|flat|fixed price|in total|all[- ]in)\b/i, 'once'],
  [
    /(?:\b(?:per|a|an|each|every|for each|p\.?)\s?|\/\s?)(?:head|person|guest|delegate|attendee|cover|adult|participant|pax|employee|user|seat|desk|workplace|licen[cs]e|student|child|member|place)\b|\bp\.?p\.?\b(?!\w)|\bper capita\b/i,
    'head',
  ],
  [/(?:\b(?:per|a|an|each|every)\s?|\/\s?)(?:hour|hr|h)\b|\bhourly\b|\bp\.?h\.?\b(?!\w)/i, 'hour'],
  [/(?:\b(?:per|a|an|each|every)\s?|\/\s?)(?:day|night)\b|\bdaily\b|\bnightly\b|\bp\.?d\.?\b(?!\w)/i, 'day'],
  [/(?:\b(?:per|a|each|every)\s?|\/\s?)(?:week|wk)\b|\bweekly\b|\bp\.?w\.?\b(?!\w)/i, 'week'],
  [/(?:\b(?:per|a|each|every)\s?(?:calendar\s?)?|\/\s?)(?:month|mth|mo)\b|\bmonthly\b|\bp\.?c?\.?m\.?\b(?!\w)|\/mo\b/i, 'month'],
  [/(?:\b(?:per|a|each|every)\s?|\/\s?)(?:year|yr|annum)\b|\b(?:yearly|annual(?:ly)?)\b|\bp\.?a\.?\b(?!\w)/i, 'year'],
  [
    /(?:\b(?:per|a|each|every)\s?|\/\s?)(?:unit|piece|item|box|pack|copy|bottle|kg|kilo|litre|liter|metre|meter|tonne|ton|page|sheet|bag|case|pallet|order|visit|trip|session|mile|km|pc|pcs|word|parcel|kwh|print|photo|slide|cup|plate|m²|m2|sq\.? ?(?:ft|m))\b|^\s*(?:each|ea\.?|apiece)\b/i,
    'unit',
  ],
];

// ---- yes and no ----------------------------------------------------------------------------------------------------------------------------------

export const YES =
  /^(?:y|yes|ja|oui|sí|si|✓|✔|✅|☑|true|included|incl\.?|inc\.?|all included|in the price|free|available|provided|supplied|we (?:bring|supply|provide)|on site|allowed|possible|covered|standard|of course|always)\b|^(?:yes|✓|✔|✅)(?=\s|$|[,;(])/i;
export const NO =
  /^(?:n|no|none|nein|non|✗|✘|✕|❌|☐|false|x|not (?:included|available|provided|possible|allowed|offered|covered|needed)|excluded|extra|at extra cost|supplied by you|you (?:supply|provide|bring)|by you|customer(?:'s own| to provide| supplies)|own|never|without|unavailable|costs extra|charged extra)\b|^(?:✗|✘|✕|❌|x)(?=\s|$|[,;(])/i;
/** A yes here is a drawback. */
export const BAD_YES =
  /\b(?:extra charge|surcharge|tie[- ]?in|lock[- ]?in|required|stairs|noise|noisy|curfew|corkage|minimum spend|penalt\w+|hidden|ads?|watermark|damp|limits?|restrictions?|downtime|needs? repair|exclusions?|drawback|delay)\b/i;
export const MISSING =
  /^(?:|-|–|—|\?+|n\/?a|n\.a\.|tbc|tbd|to be confirmed|unknown|not (?:stated|said|given|known|specified|mentioned|clear|quoted|sure|listed|provided in (?:the )?quote)|unclear|unspecified|ask|none given|no info(?:rmation)?|\.\.\.|…|_+|nothing said|missing|not in the (?:quote|paper))\.?$/i;

/** Words that stand for more or less of something, worst first as an amount: what is low is 1, what is very high is 5. */
export const GRADES: readonly (readonly [RegExp, number])[] = [
  [/^(?:very (?:low|poor|bad|weak|little|quiet)|silent|terrible|awful|minimal|negligible|tiny)$/, 1],
  [/^(?:low|poor|bad|weak|basic|limited|little|small|slow|light|below average|easy|simple|quiet)$/, 2],
  [
    /^(?:medium|moderate|average|fair|ok|okay|fine|mid|middling|decent|some|normal|medium[- ]?(?:high|low)|acceptable|adequate|mixed|reasonable)$/,
    3,
  ],
  [
    /^(?:high|good|strong|large|big|fast|great|heavy|loud|noisy|above average|very decent|solid|hard|difficult|wide|full|friendly|helpful|modern|bright)$/,
    4,
  ],
  [
    /^(?:very (?:high|good|strong|large|fast|friendly|bright|loud|noisy)|excellent|outstanding|superb|best|extensive|highest|top|perfect|exceptional)$/,
    5,
  ],
];

// ---- measures ------------------------------------------------------------------------------------------------------------------------------------

/** A unit, the family it measures in, how much it is there, and the respect it speaks of when nothing else does. */
export const UNITS: readonly {
  readonly says: RegExp;
  readonly unit: string;
  readonly of: string;
  readonly times: number;
  readonly about?: string;
}[] = [
  { says: /^(?:minutes?|mins?|')$/i, unit: 'min', of: 'time', times: 1 },
  { says: /^(?:hours?|hrs?|h)$/i, unit: 'hours', of: 'time', times: 60 },
  { says: /^(?:(?:working |business )?days?)$/i, unit: 'days', of: 'time', times: 1440 },
  { says: /^nights?$/i, unit: 'nights', of: 'nights', times: 1 },
  { says: /^(?:weeks?|wks?|weeks?'|week's)$/i, unit: 'weeks', of: 'time', times: 10080 },
  { says: /^(?:months?|mths?|months?'|month's)$/i, unit: 'months', of: 'time', times: 43830 },
  { says: /^(?:years?|yrs?|years?'|year's)$/i, unit: 'years', of: 'time', times: 525960 },
  { says: /^(?:g|grams?)$/i, unit: 'g', of: 'weight', times: 0.001, about: 'weight' },
  { says: /^(?:kg|kgs|kilos?|kilograms?)$/i, unit: 'kg', of: 'weight', times: 1, about: 'weight' },
  { says: /^(?:tonnes?|t)$/i, unit: 't', of: 'weight', times: 1000, about: 'weight' },
  { says: /^(?:lbs?|pounds?)$/i, unit: 'lb', of: 'weight', times: 0.45359237, about: 'weight' },
  { says: /^(?:m|metres?|meters?)$/i, unit: 'm', of: 'length', times: 1 },
  { says: /^(?:cm)$/i, unit: 'cm', of: 'length', times: 0.01 },
  { says: /^(?:mm)$/i, unit: 'mm', of: 'length', times: 0.001 },
  { says: /^(?:km|kms|kilomet(?:re|er)s?)$/i, unit: 'km', of: 'length', times: 1000, about: 'far' },
  { says: /^(?:miles?|mi)$/i, unit: 'miles', of: 'length', times: 1609.344, about: 'far' },
  { says: /^(?:(?:sq\.?|square)\s?(?:m|metres?|meters?)|m²|m2|sqm)$/i, unit: 'm²', of: 'area', times: 1, about: 'size' },
  { says: /^(?:(?:sq\.?|square)\s?(?:ft|feet|foot)|ft²|ft2|sqft)$/i, unit: 'sq ft', of: 'area', times: 0.09290304, about: 'size' },
  { says: /^(?:mb)$/i, unit: 'MB', of: 'data', times: 0.001 },
  { says: /^(?:gb|gigs?)$/i, unit: 'GB', of: 'data', times: 1 },
  { says: /^(?:tb)$/i, unit: 'TB', of: 'data', times: 1000, about: 'storage' },
  { says: /^(?:mbps|mb\/s|mbit\/s|mbit)$/i, unit: 'Mbps', of: 'speed', times: 1, about: 'speed' },
  { says: /^(?:gbps|gb\/s)$/i, unit: 'Gbps', of: 'speed', times: 1000, about: 'speed' },
  {
    says: /^(?:people|persons?|guests?|seats?|places?|pax|covers?|delegates?|attendees?|heads?)$/i,
    unit: 'people',
    of: 'people',
    times: 1,
    about: 'seats',
  },
  { says: /^(?:users?|licen[cs]es?|logins?|accounts?)$/i, unit: 'users', of: 'users', times: 1, about: 'users' },
  { says: /^(?:stars?)$/i, unit: 'stars', of: 'stars', times: 1, about: 'rating' },
  { says: /^(?:inch(?:es)?|in|"|″)$/i, unit: 'inch', of: 'inch', times: 1 },
  { says: /^(?:kwh)$/i, unit: 'kWh', of: 'energy', times: 1 },
  { says: /^(?:w|watts?|kw)$/i, unit: 'W', of: 'power', times: 1 },
  { says: /^(?:litres?|liters?|l)$/i, unit: 'l', of: 'volume', times: 1 },
  { says: /^(?:bedrooms?|beds?|rooms?|bathrooms?)$/i, unit: '', of: 'rooms', times: 1 },
];

/** Money that comes in: there more of it is better, and none of it is a price. */
/** What comes in, as a respect of its own. */
export const GAIN = 'What you get';
export const GAINED =
  /\b(?:grants?|funding|prizes?|awards?|sponsor\w*|bursar\w*|scholarships?|donat\w*|(?:offers?|bids?) (?:for|on) (?:my|our|the) (?:old )?\p{L}+|sell(?:ing)? (?:my|our|the)|buyers?)\b/iu;
/** Asked for each one: "unit price", "price each". */
export const EACH_ONE = /\b(?:unit|piece) (?:price|cost|rate)\b|\b(?:price|cost) (?:each|per piece|apiece)\b/i;
/** What people say about tax while they choose. */
export const TAX_OFF =
  /\b(?:without|excluding|excl\.?|ex|before|ignore|leave out|net of|minus)\s+(?:the\s+)?(?:vat|gst|tax)|\b(?:claim|get|reclaim|recover)\b.{0,16}\b(?:vat|gst|tax)\b.{0,12}\bback\b|\b(?:claim|get|reclaim|recover)\b.{0,12}\bback\b.{0,16}\b(?:vat|gst|tax)\b|\b(?:vat|gst|tax)[- ]registered\b|\breclaim\b/i;
export const TAX_STAYS = /\bnot (?:vat|gst|tax)[- ]registered|\bcan(?:'t|not)\b/i;
export const TAX_ON =
  /\b(?:with|including|incl\.?|inc\.?|count|add)\s+(?:the\s+)?(?:vat|gst|tax)\b|\bnot (?:vat|gst|tax)[- ]registered|\bcan(?:'t|not) (?:claim|get|reclaim|recover)/i;
export const TAX_AT = [
  /\b(?:vat|gst|tax)\s+(?:is|at|of)\s+(\d{1,2}(?:\.\d+)?)\s?%/i,
  /(\d{1,2}(?:\.\d+)?)\s?%\s+(?:vat|gst|tax)\b/i,
] as const;
/** "incl. 20% VAT" beside a price is no part of what the price is for. */
export const TAX_WORDS = /\(?\b(?:incl?|excl?|including|excluding|inc|ex|plus|\+)\.?\s*(?:\d+\s?%\s*)?(?:vat|gst|tax)\b\)?/gi;
export const TAX_NAMES = /\b(?:vat|gst)\b/gi;
/** "£2,100 incl. flooring": what is in the price. */
export const WITH_IT =
  /\b(?:incl(?:\.|uding|udes)?|inc\.?|with)\s+(?!(?:any\s+|all\s+)?(?:vat|gst|tax|\d))(\p{L}[\p{L} -]{2,40}?)(?:\s+(?:and|for|per|from)\b|$|[,.])/iu;
/** What somebody pays out when something goes wrong, up to an amount. */
export const COVERED = { says: /\b(?:liability|indemnity|insur\w*)\b/i, name: 'Insurance' } as const;
/** How somebody is asked for what they did not say; a respect that is not here is asked for by its name. */
export const ASK_THEM: Readonly<Record<string, string>> = {
  term: 'Is there a minimum term, and how long is it?',
  notice: 'How much notice do you need?',
  start: 'From which day could you start?',
  lead: 'How long would it take?',
  warranty: 'How long is it guaranteed?',
  seats: 'How many people is there room for?',
  far: 'How far is it from us?',
  cover: 'Are you insured, and up to what amount?',
  deposit: 'Do you ask for a deposit, and how much is it?',
  pay: 'How long do we have to pay?',
  materials: 'Are materials in the price?',
  support: 'How do you help when something goes wrong?',
  valid: 'Until when does your offer stand?',
  trained: 'How long have you done this kind of work?',
};
