/**
 * ADR 0164 — the English of notes: what stands over a part of them, what says that something was agreed, that somebody does it, that it is open, or that it was
 * only talked about.
 */
/** What the lines below a heading are. */
export type Part = 'task' | 'decision' | 'open' | 'people' | 'done' | 'talk';
const HEADS: readonly (readonly [Part, RegExp])[] = [
  [
    'people',
    /^(?:attendees?|participants?|present|in attendance|who was there|people|attending|here|with|team|apologies|absent|invitees?)$/i,
  ],
  [
    'done',
    /^(?:done|completed?|finished|closed(?: items| actions)?|(?:done|completed) (?:since|from) last (?:time|week|meeting)|what (?:got|was) done|yesterday|last week|wins|achievements?|accomplishments?)$/i,
  ],
  [
    'decision',
    /^(?:(?:key |main |final |our )?decisions?(?: (?:made|taken|log|reached|and agreements))?|(?:what )?(?:we(?:'ve)? )?(?:decided|agreed)(?: on)?|what (?:we|was|has been) (?:decided|agreed)|priorities|rules|agreements?|agreed(?: points)?|resolutions?|resolved|approved|outcomes?|conclusions?)$/i,
  ],
  [
    'open',
    /^(?:open(?: (?:questions?|issues?|points?|items?|topics?))?|deferred|(?:unresolved|outstanding|remaining|unanswered)(?: (?:questions?|issues?|points?|items?|topics?|matters?))?|questions?(?: (?:to answer|raised|still open|for next time))?|parking lot|parked(?: items)?|to be (?:decided|discussed|clarified|confirmed)|tb[dca]|still (?:open|to decide|unclear)|not (?:yet )?(?:decided|clear|agreed|settled)(?: yet)?|undecided|unclear|to (?:clarify|decide|discuss)|blockers?|blockers? and questions|for (?:the )?next (?:time|meeting)|carry(?:ed)? over)$/i,
  ],
  [
    'task',
    /^(?:(?:key |main |next |new |agreed |follow[- ]?up |my |our |team )?(?:actions?(?: (?:items?|points?|steps?|list|plan|log))?|to[- ]?dos?(?: list)?|tasks?(?: list)?|next steps?|follow[- ]?ups?|assignments?|homework|deliverables?|commitments?|who does what|what (?:happens )?next|responsibilit(?:y|ies)|owners|who|todos?|today|this week|plan for (?:the week|today)|duties)(?: (?:and owners?|assigned|by owner|with owners?|by person|for (?:the |next )?(?:week|month|meeting)|before next (?:week|time|meeting)|going forward))?|aps?|ai's|actions? (?:and|&) (?:owners?|next steps?|decisions?))$/i,
  ],
  [
    'talk',
    /^(?:(?:executive |meeting |quick |short |brief |overall |high[- ]level )?(?:summary|overview|recap|tl;?dr|abstract)|(?:key |main |other )?(?:discussion(?: points?| topics?| summary| notes?)?|topics?(?: (?:discussed|covered))?|takeaways?|highlights?|points?(?: discussed)?|themes?|insights?|notes?|minutes?|updates?|agenda|background|context|purpose|objectives?|goals?|details?|transcript|status(?: updates?)?|news|risks?|concerns?|quotes?|feedback|ideas?|suggestions?|proposals?|misc(?:ellaneous)?|other|aob|any other business|round ?table|introductions?|welcome|date|time|location|duration|next meeting|sentiment)(?: .{0,30})?)$/i,
  ],
];
export function partOf(head: string): Part | undefined {
  // "Priorities (agreed)"
  if (/\((?:agreed|decided|final|confirmed)\)/i.test(head)) return 'decision';
  const t = head
    .replace(/[*_#`:：]+/g, ' ')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ')
    .replace(/^\s*(?:\d+[.)]|[-–•])\s*/, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t === '' || t.length > 60) return undefined;
  return HEADS.find(([, re]) => re.test(t))?.[0];
}
/** The same of a line that is plainly a heading by its looks: "Actions from today", "What we did not get to". Two kinds in one say nothing. */
export function partIn(head: string): Part | undefined {
  const own = partOf(head);
  if (own !== undefined) return own;
  const t = head.toLowerCase();
  if (t.split(/\s+/).length > 8 || /\?/.test(t)) return undefined;
  const kinds: Part[] = [];
  if (/\b(?:actions?|to[- ]?dos?|tasks?|next steps?|follow-?ups?(?! (?:from|to|on|of|after)\b)|assignments?|who does what)\b/.test(t))
    kinds.push('task');
  if (
    /\b(?:open|unresolved|deferred|pending|undecided|unanswered|postponed|not (?:yet )?(?:decided|clear|get to|settled|agreed))\b|\bquestions?\b/.test(
      t,
    )
  )
    kinds.push('open');
  else if (/\b(?:decisions?|decided|agreed|agreements?|outcomes?|resolutions?|conclusions?|results)\b/.test(t)) kinds.push('decision');
  if (/\b(?:attendees|participants|who was there)\b/.test(t)) kinds.push('people');
  return kinds.length === 1 ? kinds[0] : undefined;
}
/** "Decision: …", "AP Ben: …", "Open - …", "TODO …" before a line. */
export const LABELS: readonly (readonly [Part, RegExp])[] = [
  [
    'decision',
    /^(?:\[?(?:decisions?|(?:decided|agreed)(?: today| so far| in the meeting)?|agreement|resolved|resolution|approved|outcome|conclusion|result)\]?\s*(?:[:：]|\s[-–—]|\s(?=to\b|that\b|we\b|on\b))|d\s*[:)]|=>\s*decision\s*:?)\s*/i,
  ],
  [
    'open',
    /^(?:\[?(?:open(?: question| point| issue)?|question|unclear|blockers?|unresolved|parked|parking lot|tb[dca]|to (?:be )?(?:discuss(?:ed)?|clarif(?:y|ied)|decided?|confirm(?:ed)?)|q)\]?\s*(?:[:：]|\s[-–—])|\?\?+)\s*/i,
  ],
  [
    'task',
    /^(?:\[?(?:actions?(?: items?| points?)?|to[- ]?do|task|next steps?|follow[- ]?up|ap|ai|a)\]?\s*(?:\d+\s*)?(?:[:：]|\s[-–—])|(?:action|ap|todo|to-do|TODO)\s+(?=\p{Lu}|@)|->|→|=>)\s*/iu,
  ],
  ['done', /^(?:\[?(?:done|completed?|finished)\]?\s*[:：]|\[x\]|☑|✅|✔️?|✓)\s*/iu],
];

/** Something was settled. */
export const DECIDED =
  /\b(?:(?<=[-–—,]\s?)(?:fixed|confirmed|settled|done deal)\b|(?:fixed|confirmed|settled)\s*!+|off the table|(?:it (?:was|is|has been) |was |were |been |have |has |is |all |we(?:'ve| have)? |team |board |everyone |everybody )*(?:decided|agreed|resolved|approved|settled)\b(?! (?:to disagree))|(?:we(?:'re| are)?|let's|will|to) (?:go|going) (?:with|ahead with|for)\b|(?:it's|that's|is) (?:a go|final|settled|confirmed)|(?<=^|[,:]\s|\b(?:so|that|then|and|but|now|instead)\s)we(?:'ll| will)(?! (?:see|need|have to|talk|discuss|think|look|try to|ask|know))|\bwe (?:do not|don't|said|commit to)\b|\b(?:board|committee|team|group|council|members?|management) (?:approves?|accepts?|agrees?|decides?|rejects?)\b|\bchosen\b|^no (?!worr|problem|idea|news|doubt|way|thanks|one\b)(?:more )?\p{L}+\b(?!.*\?)|^not \p{L}+ing\b|we(?: are going to|'re going to| won't| will not| are not going to|'re not going to| no longer| keep| stick| stay)\b|from now on|going forward|no longer|the (?:plan|decision|date|price|venue|name|winner|choice) is\b|^(?:go|stick|stay) with\b|we(?:'re| are) (?:not )?(?!looking|thinking|talking|discussing|waiting|hoping|considering|trying|working|planning|wondering|being)\p{L}+ing\b|we (?:go|take|do|use|hold|stop|start|keep|move|switch|open|close|sell|buy|drop|change|meet|ship|order|run|only)\b|\byes\b\s*!*|(?:everyone|everybody|all|board|team|both) (?:accepted|approved|agreed)|^if\b.*\bwe (?!can|could|might|may|should|would|need)\p{Ll}[\p{L}-]+|(?:final )?decision (?:is|was)|vote[ds]? (?:for|to|in favou?r|against)|signed off|green light|(?:is|are|was|were) (?:cancelled|canceled|postponed|moved to|pushed to|chosen|selected|accepted|rejected|confirmed)|(?:chose|picked|selected|went with|opted for|ruled out)\b)/iu;
/** "Decided against a second till": settled, and nothing anybody has to do. */
export const AGAINST =
  /\b(?:decided (?:against|not to)|agreed not to|ruled out|rejected|dropped the idea|no to\b|won't|will not|not going to)\b/i;
/** Nobody knows yet. */
export const OPEN =
  /\?\s*$|\?{2,}|^[^.!?]{2,40}\?\s|^(?:whether|how we|what happens)\b|\b(?:couldn't|could not|didn't|did not|haven't|have not|can't|cannot) (?:be )?(?:agreed?|decided?|settled?|answer(?:ed)?|clarif(?:y|ied)|find a date|resolved?)\b|\bwill be decided\b|\bsleep on it\b|\bto follow\s*[.!]?$|\bnot (?:yet )?final\b|\bdecide (?:whether|if|then)\b|\bnothing (?:is |was )?(?:fixed|decided|agreed|settled)\b|\bwill be (?:raised|discussed|decided|revisited|reviewed|looked at) (?:again|next|later|at|in)\b|\bthe question of\b|\bno ?(?:one|body) yet\b|\b(?:'d| would) think about it\b|\bstill (?:have|has) to (?:choose|decide|agree|confirm|pick)\b|\bstill (?:have no|has no|need|needs|no|looking for)\b|\bnobody (?:has|knows|wants|volunteered)\b|\bwe(?:'ll| will| need to| have to| must| should)? think about (?:it|that|this)\b|\b(?:still (?:open|unclear|unsure|undecided|to (?:be )?(?:decided?|agreed?|confirm(?:ed)?|discuss(?:ed)?|clarif(?:y|ied)))|(?:is|are|remains?|remain|stays?|left|was left|were left) (?:still )?(?:open|unclear|unresolved|undecided|pending|to be (?:decided|confirmed|seen))|not (?:yet )?(?:decided|clear|agreed|sure|resolved|settled)|no decision|undecided|unclear (?:if|whether|who|what|how|when|where)|to be (?:decided|confirmed|discussed|clarified)|tb[dc]\b|need(?:s)? (?:to (?:be )?)?(?:decid(?:e|ed)|(?:a )?decision)|(?:have|has|need) to (?:decide|figure out|think about)|open question|we don't know|nobody knows|(?:who|what|when|where|how|whether) .{3,60} (?:is|are) (?:open|unclear))\b/i;
/** Said as a thing that will be so, without a word that it was agreed. */
export const CHANGE =
  /\b(?:instead of|rather than|any ?more|any longer|from (?:now|today|tomorrow|next|january|february|march|april|may|june|july|august|september|october|november|december|\d)|as of|max(?:imum|\.)?|at (?:least|most)|(?:is|are) (?:not |only )?(?:allowed|possible|free|shared|answered|open|closed)|may (?:not )?\p{L}+|per (?:person|week|month|day)|provided|(?:can|may) (?:also |only )?(?:ask|take|use|bring|choose|work|leave|come|stay|keep)|will (?:not )?be (?!nice|good|great|fun|there|able)\p{L}+|\p{L}+(?:s|es) (?:at \d{1,2}(?::\d\d)?|to \p{L}+|from \p{L}+)(?: now)?|goes? (?:up|down|to|from|into|out)|remains?|should be (?:in|on|at|around)|happens?|(?:is|are) (?:split|paid|due(?! to))|takes? place|opens?|rises? (?:to|by)|stays?|stay the same|moves? to|changes? to|becomes?|is (?:cut|raised|dropped)|starts? (?:on|at|from|with|this|next)|ends? (?:on|at)|waits?|gets the)\b|,\s+not\s+\p{L}|\bmust (?:not )?(?:stay|be|remain)\b/iu;
/** "Date: 30 January", "Venue: the boathouse". */
export const FACT =
  /^budget\s+(?:around|about|approx\.?|max\.?|of|up to|~|\d)|^(?:the\s+)?(?:budget|deadline|date|price|fee|rent|venue|location|start|opening)\b.{0,40}\b(?:is|are|will be)\s+\S|^(?:(?:new |final |next )?(?:date|day|time|venue|place|location|price|budget|cost|fee|theme|colou?r|name|size|start|end|deadline|opening|winner|quantity|amount|rule))\s*:\s+\S/i;
/** Somebody told the others something. */
export const TOLD_US =
  /\b(?:reviewed|discussed|talked|looked|explained|reported|said|thinks?|sees?|feels?|felt|mentioned|noted|presented|raised|told|complained|showed|asked|met|thanks?|thank you)\b/i;
/** Something is not there: whether that is a question or a job, a person says. */
export const LACKS =
  /\b(?:is|are|still) (?:still )?(?:missing|needed)\b|\bwe need (?:one|a|an|more|some|another|two|three|\d+)\b|\bthere is no\b|\bnot back yet\b/i;
/** Talked about, wished for or proposed: nobody said yes. */
export const MAYBE =
  /\b(?:maybe|perhaps|possibly|might|could|may want to|would be (?:nice|good|great|cool|helpful|better)|it'd be|idea|ideally|one day|some ?day|at some point|eventually|if (?:the|we|there|time|possible|budget|he|she|they|it|i|you)\b|would (?:love|like) to|wants? to|hop(?:e|es|ing) to|thinking (?:of|about)|think(?:s)? about|consider(?:s|ed|ing)?|suggest(?:s|ed|ion)?|propos(?:e|es|ed|al)|wonder(?:s|ed|ing)?|floated|brought up|raised the idea|nice to have|in theory|hypothetical(?:ly)?|worth (?:looking|trying|a try)|some(?:one|body) (?:should|could)|talked about|discussed|asked (?:if|whether|about)|what if)\b/i;
/** It was put away again. */
export const DROPPED =
  /\b(?:we said no|(?:but|and) (?:we |they |it )?(?:decided against|said no|rejected|dropped|agreed not|won't|not now|not for now)|(?:was|were|got|is|are) (?:dropped|rejected|turned down|voted down)|no longer needed|not needed (?:any ?more|after all)|cancel(?:led|ed) that|never ?mind|scrap(?:ped)?)\b/i;
/** Something has happened already. */
export const HAPPENED =
  /\b(?:(?:has|have|had|'s|'ve) (?:already |now |just |finally )?(?!to\b)(?:\p{L}+ed|sent|done|made|bought|paid|found|written|built|got|put|set|met|spoken|begun|taken|given|brought|chosen|signed|gone|come|seen|heard|told|left|kept|sold|won|lost|read|run|cut|hired)\b|(?:is|are|was|were) (?:now |already |all |finally )?(?:done|finished|completed?|ordered|paid|sent|signed|booked|bought|delivered|in|live|ready|fixed|sorted|submitted|published|installed|printed|hired|painted|repaired)\b|already\b)/iu;
export const DONE_MARK = /(?:^|\s)(?:\(?(?:done|completed?|finished)\)?|✅|✔️?|✓|☑)\s*[.!]?\s*$/iu;

/** Words that are a thing as often as something to do: "budget max 45k", "rent would be …". */
export const BOTH =
  /^(?:budget|rent|cost|water|file|host|stock|price|process|report|plan|test|design|order|supply|store|work|post|model|cover|mark|paint|stop|start|back|benefit|block|build|change|copy|count|cut|deal|demo|draft|drive|drop|extend|feed|figure|film|label|lead|list|look|map|measure|move|need|offer|park|pay|phone|present|print|purchase|raise|record|release|request|research|return|review|ring|run|sample|schedule|screen|search|set|share|shop|show|sign|sort|source|stage|support|switch|talk|track|train|transfer|transport|turn|update|visit|walk|wash)$/i;
/** What people do, for words that begin a line or stand behind a name. */
export const VERB =
  /^(?:re-?)?(?:accept|add|adjust|enter|reply|swap|water|rotate|advertise|agree|aim|align|allocate|analy[sz]e|announce|answer|apply|approach|approve|arrange|ask|assemble|assess|assign|attend|audit|back|bake|begin|bill|block|book|borrow|brief|bring|budget|build|buy|calculate|call|cancel|capture|carry|chair|change|chase|check|choose|circulate|clarify|clean|clear|close|collect|come|communicate|compare|compile|complete|conduct|confirm|connect|consolidate|consult|contact|cook|coordinate|copy|correct|cost|count|cover|create|cut|deal|decide|decorate|define|delete|deliver|demo|design|develop|discuss|distribute|do|document|download|draft|draw|drive|drop|edit|email|e-mail|enrol|ensure|escalate|estimate|evaluate|examine|expand|explain|explore|extend|feed|fetch|figure|file|fill|film|finali[sz]e|find|finish|fix|follow|forward|gather|get|give|go|greet|hand|handle|hang|have|help|hire|hold|host|identify|implement|import|improve|include|inform|inspect|install|interview|introduce|investigate|invite|invoice|issue|keep|label|launch|lead|learn|let|liaise|list|locate|look|make|manage|map|mark|measure|meet|mention|merge|message|migrate|model|monitor|mount|move|negotiate|notify|obtain|offer|open|order|organi[sz]e|outline|own|pack|paint|participate|pay|perform|phone|pick|ping|plan|plant|post|prepare|present|price|print|prioriti[sz]e|process|produce|promote|propose|provide|publish|pull|purchase|push|put|raise|reach|read|rebook|recommend|record|recruit|reduce|refund|register|release|remind|remove|renew|rent|repair|replace|reply|report|request|research|reserve|resend|resolve|respond|restock|return|review|revise|rewrite|ring|roll|run|save|scan|schedule|screen|search|secure|see|select|sell|send|separate|serve|set|settle|ship|freeze|skip|double|halve|split|rename|cap|limit|ban|allow|charge|lower|print|proofread|rehearse|repeat|replant|rearrange|redo|redesign|rework|retrain|reuse|recycle|reprint|reorder|rent out|sew|sing|play|practise|practice|iron|knit|peel|chop|assemble|weigh|set up|share|shop|show|sign|sort|source|speak|specify|start|stock|stop|store|submit|suggest|summari[sz]e|supply|support|swap|switch|take|talk|teach|tell|test|think|tidy|track|train|transfer|translate|transport|try|turn|update|upgrade|upload|verify|visit|wait|walk|wash|water|work|wrap|write)$/i;
/** Words with a capital that are nobody. */
/** Not doing, only being, thinking or telling. */
export const STATE =
  /^(?:be|have|think|know|want|like|love|hope|feel|agree|suggest|propose|mention|say|report|explain|note|believe|worry|recommend|see|mean|seem|need|find|prefer|stay|remain|look|come|exist|belong|own|cost|last|depend|expect|fear|wish|understand|doubt|remember|forget|hear|get|use|thank|open|happen|become|differ|deserve|matter|look forward|wonder|appear|sound|contain|include|end|begin|abstain|oppose|disagree|complain|regret|point out|emphasi[sz]e|highlight|stress|argue|claim|warn|announce|admit)$/i;
export const NOBODY =
  /^(?:sure|fine|great|good|perfect|well|right|maybe|perhaps|hmm+|oh|ah|yeah|yep|sorry|hi|hello|whether|if|both|unless|though|although|however|therefore|instead|otherwise|the|a|an|we|i|you|he|she|it|they|this|that|these|those|there|here|our|my|your|their|his|her|its|who|what|when|where|why|how|which|and|or|but|so|if|then|also|as|at|by|for|from|in|into|of|on|to|up|with|all|any|each|every|everything|nothing|something|some|no|not|yes|ok|okay|new|next|last|first|second|final|more|most|other|only|same|still|once|after|before|until|since|while|because|let|lets|please|thanks|note|notes|noted|action|actions|decision|decisions|agreed|decided|open|question|questions|todo|done|today|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|week|month|quarter|year|q[1-4]|budget|price|prices|sales|costs?|revenue|customers?|clients?|suppliers?|project|plan|plans|team meeting|meeting|minutes|agenda|summary|status|update|updates|launch|website|site|app|report|reports|invoice|invoices|contract|contracts|order|orders|delivery|deliveries|deadline|date|venue|event|events|staff|people|someone|somebody|anyone|anybody|nobody|works?|things?|items?|topics?|issues?|risks?|menu|shop|store|office|kitchen|stock|email|emails|training|marketing plan|social|holiday|holidays|christmas|easter|feedback|results?|numbers?|targets?|goals?|tickets?|bookings?|quotes?|offers?|phase|step|stage|part|item|point|version|draft|design|tests?|testing|repairs?|orders|parking|insurance|rent|lease|tax|vat|payments?|payroll|hiring|recruitment|onboarding)$/i;
/** Groups and roles that can do something. */
export const ROLE =
  /^(?:everyone|everybody|all|all of us|we all|the team|team|both|(?:all|every|each) (?:the )?(?:employees?|staff|members?|parents?|players?|volunteers?|managers?|teachers?|students?|participants?|colleagues?|teams?)|marketing|sales|finance|legal|hr|it|ops|operations|payroll|accounting|accounts|logistics|reception|dispatch|security|procurement|purchasing|communications|comms|facilities|engineering|design|product|support|admin|the office|management|the board|board|committee|(?:the )?(?:landlord|accountant|lawyer|solicitor|architect|builder|plumber|electrician|agency|printer|caterer|supplier|contractor|treasurer|secretary|chair|director|manager|owner|head|coach|captain|teacher|intern|trainee|assistant|cleaner|chef|volunteers?|parents|students|members|kitchen|warehouse|front desk|reception|client|customer)|(?:the |all )?\p{L}+ (?:team|group|committee|department|manager|lead|director|managers|leads|heads|reps|staff|members|drivers|teachers|parents)|managers|drivers|teachers|coaches|trainers)$/iu;
export const GROUP =
  /^(?:everyone|everybody|all|all of us|we all|the team|team|both|(?:all|every|each) (?:the )?(?:employees?|staff|members?|parents?|players?|volunteers?|managers?|teachers?|students?|participants?|colleagues?|teams?))$/i;

/** Words about time that are no day. */
export const SOON =
  /\b(?:asap|as soon as possible|(?<!as )soon(?! as)|urgent(?:ly)?|immediately|right away|shortly|in due course|when (?:possible|he can|she can|they can|there is time)|later|ongoing|regularly|every (?:day|week|month|\p{L}+day)|(?:before|by|for|until|at) (?:the |our )?next (?:meeting|time|call|session|catch[- ]?up|one)|before (?:the )?(?:launch|opening|event|move|holidays|christmas|easter|summer|weekend)|this (?:year|quarter)|next (?:year|quarter)|by (?:q[1-4]|the end of (?:the )?(?:year|quarter))|q[1-4])\b/iu;
