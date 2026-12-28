/** ADR 0157 — how people say what matters to them, and the words they use for a respect without naming it. */
export const MOST =
  /\b(?:(?:matters?|counts?|important|care(?: about)?)(?:\s+\S+){0,4}?\s+(?:the most|most|a lot|above all|more than anything|hugely|very much)|most important(?:ly)?|(?:very|really|super|extremely|hugely|so) important|(?:top|main|first|highest|biggest) (?:priority|concern|thing)|(?:is|are) (?:key|crucial|essential|critical|vital|everything|paramount|the main thing|what matters)|(?:really|mainly|mostly|above all|especially) (?:matters?|counts?|care about|want|need)|above all|first and foremost|(?:is|are) a priority|the most important)\b/i;
export const NONE =
  /\b(?:(?:does|do|did)\s*(?:n't|not) (?:really |actually )?(?:matter|count|care)|(?:is|are) (?:not |n't )(?:really )?(?:important|relevant|an issue|a factor|a concern|a problem)|(?:is|are) (?:no|not a) (?:problem|issue|concern)|(?:isn't|aren't) (?:really )?(?:important|relevant|an issue|a factor|a concern)|irrelevant|unimportant|(?:ignore|forget|leave out|drop|skip|never mind|disregard)\b|no matter|(?:i|we)(?:'m| am| are|'re)? ?(?:do not|don't) (?:mind|care)|whatever the)\b/i;
export const LITTLE =
  /\b(?:(?:not (?:so|that|very|as|too|terribly|particularly)|less|a (?:little|bit)|slightly|only (?:a little|a bit|somewhat)|somewhat|not all that|isn't (?:so|that|very|as)|aren't (?:so|that|very|as)) (?:important|relevant)|(?:hardly|barely) (?:matters?|counts?)|(?:matters?|counts?|care) (?:very |only )?(?:less|little|a little|a bit|slightly|somewhat|only a little|only a bit)|(?:is|are) (?:secondary|less of an issue)|comes? second|(?:isn't|is not|aren't|are not) everything|(?:good|nice|welcome|preferable|great),? but (?:it(?:'s| is) )?not (?:a must|needed|necessary|essential|crucial)|nice to have|would be (?:nice|good|a plus|a bonus)|(?:is|are) a (?:bonus|plus|nice extra)|(?:doesn't|does not|don't|do not) (?:matter|count) (?:much|so much|that much|a lot|too much)|if possible|ideally)\b/i;
export const COUNTS =
  /\b(?:matters?|counts?|(?:is|are) (?:also |quite |fairly |pretty |rather )?important|(?:i|we) (?:also )?care about|(?:i|we) (?:also )?(?:want|prefer|like|look for|value)|preferably|should be|as (?:cheap|close|fast|quick|big|large|light|soon|early) as possible)\b/i;
export const MUST =
  /\b(?:must(?: have| be| hold| seat| come with)?|(?:has|have|needs?|got) to(?: have| be| hold| seat| fit)?|(?:we|i|it|they) (?:really |absolutely |definitely )?needs?|is a must|are a must|is required|(?:is|are) non[- ]negotiable|deal ?breaker|no use without|not without|without .{2,30} (?:it|that) (?:is|'s) (?:no use|useless|out)|only (?:with|those with|the ones with|if)|at least|minimum(?: of)?|at most|no more than|not more than|maximum(?: of)?|max\.?|up to|under|below|less than|within|(?:our |the |my )?budget)\b/i;
/** Words that mean a respect: the price is meant by "cheap", the way there by "close". */
export const MEANT: readonly (readonly [RegExp, string])[] = [
  [/\b(?:price|prices|cost|costs|costing|money|budget|cheap\w*|expensive|afford\w*|spend|dear|value for money)\b/i, 'cost'],
  [/\b(?:distance|close(?:r|st)?|near(?:er|est|by)?|far|walk\w*|location|get there|central)\b/i, 'far'],
  [/\b(?:start(?:s|ing)?|begin|soon(?:er|est)?|early|earlier|earliest|available from|move in)\b/i, 'start'],
  [/\b(?:fast(?:er|est)?|quick\w*|delivery(?: time)?|lead time|speedy|turnaround)\b/i, 'lead'],
  [/\b(?:commitment|tied in|tie[- ]in|lock[- ]?in|contract(?: length)?|flexib\w+|minimum term|long contract)\b/i, 'term'],
  [/\b(?:notice(?: period)?|cancel\w*|get out)\b/i, 'notice'],
  [/\b(?:seats?|capacity|room for|space|big(?:ger|gest)?|large\w*)\b/i, 'seats'],
  [/\b(?:size|area|space|big(?:ger|gest)?|large\w*|spacious)\b/i, 'size'],
  [/\b(?:light(?:er|est|weight)?|weight|heavy|carry)\b/i, 'weight'],
  [/\b(?:battery(?: life)?)\b/i, 'battery'],
  [/\b(?:memory|ram)\b/i, 'memory'],
  [/\b(?:storage|disk)\b/i, 'storage'],
  [/\b(?:guarantee|warranty)\b/i, 'warranty'],
  [/\b(?:rating|ratings|reviews?|stars|reputation)\b/i, 'rating'],
  [/\b(?:quality|well made)\b/i, 'good'],
  [/\b(?:support|help(?:line| ?desk)?)\b/i, 'support'],
  [/\b(?:deposit|up ?front)\b/i, 'deposit'],
  [/\b(?:insurance|insured|liability|cover)\b/i, 'cover'],
  [/\b(?:parking|park)\b/i, 'parking'],
  [/\b(?:materials?|supplies)\b/i, 'materials'],
  [/\b(?:holidays?|leave|days off)\b/i, 'holiday'],
  [/\b(?:pay|salary|wage)\b/i, 'salary'],
  [/\b(?:noise|noisy|quiet\w*|loud\w*)\b/i, 'noise'],
  [/\b(?:risk|hassle|effort)\b/i, 'risk'],
  [/\b(?:experience|experienced)\b/i, 'trained'],
  [/\b(?:speed)\b/i, 'speed'],
  [/\b(?:range|mileage)\b/i, 'range'],
];
/** Options that are people: XO lays them side by side and puts them in no order. */
export const PEOPLE =
  /\b(?:applicants?|candidates?|cvs?|r[ée]sum[ée]s?|interviewees?|job seekers?|nominees?|(?:who|whom) (?:should|shall|do|to|would) (?:we |i |you )?(?:hire|employ|promote|fire|dismiss|lay off|recruit|appoint|interview|let go|make redundant)|(?:hire|promote|fire|dismiss|recruit|appoint|let go|employ)(?:ing)? (?:one of|which|between|\p{Lu}\p{Ll}+ or)|tenants? (?:applications?|to pick)|which (?:employee|student|pupil|patient|tenant|person|teacher|nurse|colleague|staff member))\b/iu;

/** Something else that sounds like choosing: figures over time, two lists to hold against each other, the best way to do something. */
export const OTHER =
  /\b(?:best\s+way\s+(?:to|of)|which\s+(?:customers?|clients?|members?|orders?|people|rows?|days?|months?|weeks?|products?\s+(?:sold|sell|sells))\b(?!.*\b(?:should|choose|pick|between)\b)|last\s+(?:month|week|year)|this\s+(?:month|week|year)\s+(?:with|to|and|vs)|sales|takings|revenue|trend|by\s+(?:month|week|area|region)|what\s+changed|differences?\s+between\s+(?:the\s+)?(?:two\s+)?(?:files|lists|versions)|two\s+(?:files|lists|versions|sheets)|reconcil\w+|match(?:es|ing)?\s+\S+\s+\S+\s+(?:vs|with|against)|(?:ledger|statement|manifest|invoice|receipt)s?\b|expected\s+(?:vs|and)|actual\s+(?:vs|and))\b/i;
