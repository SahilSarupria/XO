/** ADR 0168 — the words lists of steps are written with. */

/** What a line says that is no step: how often, for whom, what for. */
export const META: readonly (readonly ['when' | 'who' | 'needs' | 'note' | 'name' | 'skip', RegExp])[] = [
  [
    'when',
    /^(?:frequency|when|how often|schedule|timing|interval|to be (?:completed|done)(?: by)?|due|deadline|time|complete by|done by|repeat(?:s|ed)?)$/i,
  ],
  [
    'who',
    /^(?:who|responsible(?: person)?|owner|role|done by whom|assigned to|carried out by|staff|person in charge|performed by|completed by|for whom)$/i,
  ],
  [
    'needs',
    /^(?:you(?:'ll| will)? need|what you need|materials?(?: needed)?|tools?(?: needed)?|equipment|supplies|ingredients|required|requirements|prerequisites|before you start|bring)$/i,
  ],
  [
    'note',
    /^(?:notes?|tips?|pro tips?|important|warning|caution|attention|remember|please note|safety|hint|reminder|nb|n\.b\.|careful|good to know)$/i,
  ],
  ['name', /^(?:title|name|checklist|routine|sop|sop title|procedure name|standard operating procedure|process|procedure title)$/i],
  [
    'skip',
    /^(?:purpose|scope|goal|objective|aim|why|overview|introduction|location|place|site|where|department|version|revision(?: history)?|date|effective date|document (?:no|number|id)|sop (?:no|number|id)|approved by|prepared by|author|written by|reviewed by|last (?:reviewed|updated)|review date|references?|related documents?|definitions?|summary|background|outcome|expected result|duration|estimated time|time needed)$/i,
  ],
];
/** A heading that only says that steps follow. */
export const STEPS_HEAD =
  /^(?:the\s+)?(?:steps?(?:\s+by\s+step)?|procedures?|instructions?|tasks?|checklist|what to do|how(?:\s+to)?|method|process|actions?|items?|to[- ]?do(?:s| list)?|main steps|step[- ]by[- ]step(?: guide| instructions)?|the checklist|daily tasks)$/i;
/** What an assistant ends with, and what is said around the list. */
export const CLOSER =
  /^(?:(?:do you )?(?:want|would you like|need) (?:me to|a version|this as|it as)|would you like|(?:shall|should|can) i (?:turn|make|add|draft|put|send|create|write|adapt)|let me know|feel free to|happy to|i can also|i hope this|hope this helps|this (?:process|checklist|routine|procedure|list|sop) (?:should|can|will|is|helps)|by following|following (?:this|these)|here(?:'s| is| are)\b|sure[,!]|of course|certainly|below is|good luck|thank you|thanks|please (?:follow|complete|make sure (?:that )?(?:everyone|everybody|all))|print this|see you|(?:kind |best )?regards)\b/i;
export const PHOTO = /\b(?:photo(?:s|graphs?)?|pictures?|pics?|photograph(?:ed)?|screenshots?|snapshots?|selfie|scan of)\b/i;
/** A photo only where something is wrong, or as well. */
export const PHOTO_IF =
  /\b(?:if|when(?!\s+(?:you(?:'re| are)?|we(?:'re| are)?|it is|everything is|all is)?\s*(?:done|finished|ready|clean))|in case|of (?:any|every|each|all) (?:\p{L}+\s+)?(?:defect|damage|fault|problem|new|issue)|of anything|where)\b/iu;

export const UNITS: readonly (readonly [string, RegExp])[] = [
  ['°C', /°\s?C\b|degrees?\s*c(?:elsius)?\b|celsius\b|deg\s?c\b/i],
  ['°F', /°\s?F\b|degrees?\s*f(?:ahrenheit)?\b|fahrenheit\b/i],
  ['°', /°|\bdegrees?\b|\bdeg\b/i],
  ['%', /%|\bper\s?cent\b|\bpercent\b/i],
  ['mg/l', /\bmg\s?\/\s?l\b/i],
  ['m/s', /\bm\s?\/\s?s\b/i],
  ['km/h', /\bkm\s?\/\s?h\b|\bkph\b/i],
  ['mph', /\bmph\b/i],
  ['ppm', /\bppm\b/i],
  ['bar', /\bbars?\b/i],
  ['psi', /\bpsi\b/i],
  ['kPa', /\bkpa\b/i],
  ['dB', /\bdb\b|\bdecibels?\b/i],
  ['lux', /\blux\b/i],
  ['V', /\bvolts?\b|(?<=\d\s?)V\b/],
  ['A', /\bamps?\b|\bamperes?\b/i],
  ['kWh', /\bkwh\b/i],
  ['GB', /\bgb\b|\bgigabytes?\b/i],
  ['TB', /\btb\b|\bterabytes?\b/i],
  ['MB', /\bmb\b/i],
  ['kg', /\bkgs?\b|\bkilos?\b|\bkilograms?\b/i],
  ['g', /\bgrams?\b|(?<=\d\s?)g\b/],
  ['lb', /\blbs?\b|\bpounds of\b/i],
  ['ml', /\bml\b|\bmillilit(?:re|er)s?\b/i],
  ['l', /\blit(?:re|er)s?\b|(?<=\d\s?)l\b/i],
  ['mm', /\bmm\b|\bmillimet(?:re|er)s?\b/i],
  ['cm', /\bcm\b|\bcentimet(?:re|er)s?\b/i],
  ['km', /\bkms?\b|\bkilomet(?:re|er)s?\b/i],
  ['m', /\bmet(?:re|er)s?\b(?!\s+reading)|(?<=\d\s?)m\b/],
  ['€', /€|\beuros?\b|\beur\b/i],
  ['£', /£|\bgbp\b|\bpounds?\b/i],
  ['$', /\$|\bdollars?\b|\busd\b/i],
  ['₹', /₹|\brupees?\b|\binr\b|\brs\.?(?=\s?\d)/i],
];
/** Things that have a value to be read, and the unit they come in where nobody says it. */
export const MEASURED: readonly (readonly [RegExp, string | undefined])[] = [
  [/\btemp(?:erature|\.)?s?\b/i, '°C'],
  [/\bhumidity\b/i, '%'],
  [/\bp\.?h\.?(?:[- ]?(?:value|level))?\b(?!one)/i, undefined],
  [/\b(?:chlorine|ammonia|nitrates?|nitrites?|salinity|alkalinity|hardness)\b/i, undefined],
  [/\bpressures?\b/i, undefined],
  [/\bbattery(?: level| charge)?\b/i, '%'],
  [/\bwind(?: ?speed)?\b/i, undefined],
  [/\b(?:kms?|kilomet(?:re|er)s)\b(?!\s+away)/i, 'km'],
  [/\b(?:mileage|odometer|km reading|kilomet(?:re|er)s driven)\b/i, undefined],
  [/\b(?:engine|operating|running|working) hours\b/i, undefined],
  [/\b(?:meter|gauge|counter|electricity|gas|water) (?:meter )?readings?\b|\bmeter readings?\b/i, undefined],
  [/\b(?:weight|height|depth|width|thickness|voltage|volume level|speed)\b/i, undefined],
  [/\b(?:water|oil|fuel|coolant|noise|light|sugar|oxygen) levels?\b/i, undefined],
  [/\b(?:blood pressure|heart rate|pulse|blood sugar)\b/i, undefined],
];
/** A figure beside one of these is how cold or warm it is. */
export const COLD =
  /\b(?:fridges?|freezers?|refrigerators?|cold rooms?|cool(?:er| box| room)s?|ovens?|incubators?|greenhouse|sauna|boiler)\b/i;
/** "Number of tickets", "amount", "total": what is written down is a figure. */
export const FIGURE =
  /\b(?:number of|how many|how much|amounts?|totals?|sum|quantity|qty|count|figure|takings|sales|revenue|balance|difference|score|value of|costs? of|price of|stock level|size of|hours worked|headcount)\b/i;
/** Somebody has to write a value down, look it up or work it out. */
export const NOTE_DOWN =
  /\b(?:write|writing|written|note|noting|noted|jot|put|enter|log|record|fill in|document|register|list)\b(?:\s+(?:it|them|this|that|the result))?(?:\s+down)?\b/i;
export const MEASURE =
  /^(?:re-?)?(?:measure|weigh|count|read(?: off)?|record|log|tally|take the (?:temperature|weight|reading)|determine)\b/i;
/** Words, where a value is asked for that is no figure. */
export const IN_WORDS =
  /\b(?:names?(?!\s+(?:tags?|badges?|plates?|cards?|signs?|of\b))|signatures?|signed(?: off)? by(?=\s*(?:$|[:_]))|(?:vehicle|order|table|room|phone|serial|reference|batch|lot|invoice|customer|plate|case) (?:number|no\.?)|initials|comments?|remarks?|reasons?|describe|description|explain|anything|observations?|feedback|notes for|open tasks|details|who\b|licen[cs]e plate|address|incidents?|complaints?)\b/i;
/** A yes that is bad news. */
export const BAD_YES =
  /\b(?:any|anything|damaged?|damages|leaks?|leaking|broken|missing|pests?|mould|mold|rust|cracks?|cracked|problems?|issues?|faults?|defects?|complaints?|incidents?|lame|sick|ill|injur\p{L}*|scratch\p{L}*|smell|noises?|error|errors|alarm|warning|spill\p{L}*|loose|worn|expired|empty|blocked|late|dirty|wet)\b/iu;
/** A choice that is worth a look. */
export const BAD_CHOICE =
  /\b(?:bad|poor|broken|damaged|expired|missing|dirty|not ok|no|fail(?:ed)?|low|empty|chaotic|tense|red|worn|leaking|overdue|unsafe|less|faulty|defect\p{L}*)\b/iu;
/** What people do, for a line that begins with it. */
export const DO =
  /^(?:please\s+|then\s+|now\s+|always\s+|also\s+)?(?:re-?)?(?:add|adjust|air|answer|apply|arrange|ask|assemble|attach|back|bake|book|bring|brush|build|call|carry|change|charge|check|choose|clean|clear|close|collect|come|compare|complete|confirm|connect|cool|copy|count|cover|create|cut|deliver|descale|disconnect|dispose|do|document|double[- ]check|drain|draw|drive|dry|dust|empty|enter|ensure|examine|explain|fasten|feed|fetch|file|fill|find|finish|fit|fix|flush|fold|follow|forward|freeze|gather|get|give|go|agree|appoint|assign|issue|plan|pin|prune|pick up|greet|grind|hand|hang|have|heat|hold|hoover|inform|inspect|install|introduce|invite|iron|keep|label|lay|leave|let|lift|list|load|lock|log|look|lubricate|make|mark|match|measure|meet|mix|mop|mount|move|note|notify|offer|oil|open|order|pack|park|pay|perform|photograph|pick|place|plug|polish|post|pour|prepare|press|print|provide|pull|pump|push|put|reach|read|rebook|receive|record|refill|register|release|remind|remove|replace|report|request|reset|restart|restock|restore|return|review|ring|rinse|roll|rotate|run|save|say|scan|schedule|scrub|secure|see|select|send|separate|serve|set|shake|share|show|shred|shut|sign|soak|sort|spray|stack|start|stir|stock|stop|store|strip|sweep|swap|switch|sync|take|tell|test|throw|tidy|tie|tighten|top|train|transfer|treat|turn|unload|unlock|unpack|unplug|update|upload|use|vacuum|ventilate|verify|visit|wait|walk|warm|wash|watch|water|wear|weigh|wipe|wrap|write)\b/i;
/** Asked for as a list of steps that people go through. */
export const CALLED =
  /\b(?:check-?lists?|sop|standard operating procedures?|procedures?|routines?|step[- ]by[- ]step|instructions|how to|how we|tick (?:it )?off|ticked off|to tick|to-?do list|inspection|rounds|maintenance|opening|closing|hand-?over|set-?up|clean-?up|onboarding|offboarding|onboard|log|pre-\p{L}+|every(?: single)? (?:day|morning|evening|night|week|month|shift|time|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend|year|quarter|hour|\d+ \p{L}+)|daily|weekly|monthly|each (?:day|morning|evening|night|week|month|shift|time)|same (?:things?|steps?) (?:every|each))\b/iu;
/** Something else is wanted of the words below. */
export const ELSE =
  /^\W*(?:(?:please|can you|could you|would you|help me(?: to)?|i need you to|i want you to|i'd like you to|now)[,:]?\s+)*(?:reply|answer|respond|translate|summari[sz]e|proofread|correct|shorten|rephrase|rewrite|improve|explain|compare|calculate|work out|analy[sz]e|review|(?:write|draft|compose|create|make|prepare|send)\s+(?:me\s+|us\s+)?(?:an?\s+|the\s+|our\s+|some\s+)?(?:\p{L}+\s+){0,3}?(?:e-?mail|letter|message|post|advert|ad|article|text|reply|report|essay|speech|story|poem|presentation|slides?|spreadsheet|table|chart|graph|diagram|logo|plan|time\s?line|road\s?map|budget|menu|invoice|quote|contract|agenda|rota|schedule|survey|questionnaire|form|calculator|recipe|quiz|list of (?!steps|things to do|checks|tasks)))\b/iu;
/** A list is asked for, by the words people use for one. */
export const WANT =
  /^\W*(?:(?:please|can you|could you|would you|hi|hey|ok|xo)[,:]?\s+)*((?:i|we)(?:'d| would)?\s+(?:need|want|like|have)\s+(?:to\s+(?:have|make|create|set up|write|build)\s+)?|(?:make|create|build|write|draft|set up|start|prepare|give|design|generate|put together|develop|help me (?:to )?(?:make|create|write|build|with))\s+(?:me\s+|us\s+)?)?(?:an?|the|our|my|some)?\s*(?:(?:\p{L}|-)+\s+){0,4}?(?:check-?lists?|sops?|standard operating procedures?|routines?|step[- ]by[- ]step (?:guide|instructions?|list)|work instructions?|how-?to(?: guide)?|to-?do list|list of (?:steps|checks|things to (?:do|check)))\b(?!\s*(?:app|software|tool)\b)/iu;
