/** ADR 0181 — how people ask about what others said. */
const FOLK =
  '(?:people|customers?|clients?|guests?|visitors?|users?|members?|staff|employees|the team|my team|our team|they|everyone|everybody|patients?|parents?|students?|learners?|tenants?|residents?|attendees?|participants?|volunteers?|readers?|buyers?|shoppers?|colleagues|drivers|teachers|subscribers|reviewers?|respondents?)';
/** What a pile of words is called. */
export const PILE =
  '(?:feed ?back|comments?|reviews?|answers?|responses?|replies|survey(?:s| results| answers| responses)?|questionnaires?|testimonials?|messages?|complaints?|remarks?|opinions?|suggestions?|ratings?|tickets?|enquiries|inquiries|notes|what (?:our |the )?\\p{L}+ (?:said|wrote|say|write|told us))';
export const WANTS: readonly RegExp[] = [
  new RegExp(
    `\\bwhat\\b.{0,30}\\b(?:do|does|did|are|were|have)\\b.{0,24}\\b${FOLK}\\b.{0,30}\\b(?:say(?:ing)?|said|think(?:ing)?|complain\\w*|like[ds]?|dislike[ds]?|love[ds]?|hate[ds]?|want(?:ed)?|wish|ask(?:ed|ing)?|mention\\w*|unhappy|happy|telling|told|writ\\w+|wrote|miss|praise[ds]?|enjoy\\w*)\\b`,
    'iu',
  ),
  /\b(?:what|which|who|how many|anyone|anybody)\b.{0,40}\b(?:complain(?:s|ts?|ed|ing)?|praise[ds]?|unhappy|happy|satisfied)\b(?:.{0,20}\b(?:about|with|most|of)\b|\s*\??\s*$)/iu,
  new RegExp(
    `\\b(?:themes?|topics?|patterns?|trends?|main points?|key points?|issues?|pain points?|sentiments?|mood)\\b.{0,40}\\b(?:in|from|of|among|across|behind)\\b.{0,30}\\b${PILE}`,
    'iu',
  ),
  new RegExp(
    `\\b(?:sum(?: it| them)? up|summari[sz]e|summary|analy[sz]e|analysis|(?:group|sort|cluster)(?= (?:the|these|this|those|our|my|all|by))|categori[sz]e|classify|tag|go through|read(?: through)?|evaluate|look (?:at|through)|make sense of|boil down|work through)\\b.{0,40}\\b${PILE}`,
    'iu',
  ),
  /\bwhat (?:are|were) (?:the )?(?:main|most common|biggest|top|recurring|key) (?:themes?|topics?|complaints?|issues?|problems?|points?|wishes|requests|patterns?|pain points?)\b/i,
  /\bhow many\b.{0,30}\b(?:mention(?:s|ed)?|speak of|talk about|complain(?:ed)?|(?:say|said)(?! (?:yes|no|they|that they)\b)|wrote|write|bring up|brought up|praise[ds]?|are (?:un)?happy)\b/i,
  /\b(?:anything|something|any(?:one|body)?)\b.{0,20}\b(?:hurt|injured|wants? to (?:leave|cancel))\b/i,
  // "anything urgent today?" asks for what is to be done, and "anything urgent in there?" for what they wrote
  /\b(?:anything|something|any(?:one|body)?)\b.{0,20}\b(?:urgent|serious|alarming|worrying|dangerous)\b.{0,12}\b(?:in|among|between) (?:there|these|those|them|it|the \p{L}+)\b/iu,
  new RegExp(
    `\\b(?:are|is|were) (?:our |the |my |your )?${FOLK} (?:really |still |mostly )?(?:un|dis)?(?:happy|satisfied|pleased|content)\\b`,
    'iu',
  ),
  new RegExp(
    `\\bdo(?:es)? (?:our |the |my )?${FOLK} (?:really |still |actually )?(?:like|love|hate|enjoy|recommend|trust) (?:us|it|our|the|my)\\b`,
    'iu',
  ),
  /\b(?:group|sort|cluster|split) (?:these|them|this|it|the \p{L}+) by (?:topic|theme|subject|what (?:it is|they are|they're) about)\b/iu,
  /\b(?:any|no|many|more|fewer|less) (?:\p{L}+ )?(?:complaints?|praise|feedback|comments?|reviews?|compliments?)\b.{0,10}\b(?:about|on|of|for)\b/iu,
  /\bwhat (?:do|did|does) (?:the|these|those) (?:\p{L}+ )?(?:say|tell us|tell me|mean)\b/iu,
  /\b(?:worst|harshest|angriest|best|nicest|kindest|most (?:critical|positive)) (?:reviews?|comments?|feedback|answers from|messages? from)\b/i,
  new RegExp(`\\b(?:is|are) (?:the |our )?(?:${PILE}|mood|satisfaction)\\b.{0,30}\\b(?:better|worse|improving|changed)\\b`, 'iu'),
];
export const COMPLAINS =
  /\b(?:complain\w*|unhappy|dislike[ds]?|hate[ds]?|don['’]?t like|did(?:n['’]?t| not) like|annoy\w*|wrong|bad(?:ly)?|negative|problems?|issues?|pain points?|worst|worr(?:y|ied|ies)|bother\w*|troubl\w*|upset|angry|concern(?:s|ed)|criticis\w+|go(?:es|ing)? wrong|bothers?)\b/i;
export const PRAISES = /\b(?:like[ds]?|love[ds]?|praise[ds]?|happy|good|best|positive|enjoy\w*|well|compliments?|great)\b/i;
export const WISHES =
  /\b(?:want(?:s|ed)?|wish(?:es|ed)?|ask(?:s|ed)? for|requests?|requested|suggest(?:s|ed|ions?)?|would (?:\w+ )?(?:like|love)|like to (?:see|have|get)|need|miss(?:ing)?|ideas?)\b/i;
export const QUESTIONS = /\bquestions?\b/i;
export const GRAVE =
  /\b(?:urgent|serious|alarming|worrying|worry|danger\w*|hurt|injur\w*|safety|stolen|theft|steal\w*|robbed|killed|accidents?|dangerous|red flags?|critical|at once|immediately|right away|read first|legal|threat\w*)\b/i;
export const GOING =
  /\b(?:want(?:s|ed)? to (?:leave|cancel|quit)|leaving|cancell?(?:ing|ed)?|switch(?:ing)?|lose|losing|at risk|won['’]?t come back|not coming back)\b/i;
export const CHANGE =
  /\b(?:better|worse|improv(?:e|ed|ing)|chang(?:e|ed|ing)|trend\w*|over time|month (?:by|on|over) month|since|than (?:last|before)|compared|more than|fewer|less|still|progress|went (?:up|down)|gone (?:up|down)|new(?:est)?|what(?:'s| is) new)\b/i;
export const FIRST =
  /\b(?:first|priorit\w*|most important|matters? most|focus|start with|tackle|fix|improve|should (?:we |i |be )?(?:do|changed?|fix(?:ed)?|improved?|be different|different)|biggest)\b/i;
export const MARKS = /\b(?:stars?|ratings?|scores?|marks?|nps|out of (?:5|five|10|ten)|average|on average)\b/i;
/** Whether they are content, all in all. */
export const MOOD =
  /\b(?:are|is|were)\b.{0,40}\b(?:un|dis)?(?:happy|satisfied|pleased|content)\s*\??$|\bdo(?:es)?\b.{0,30}\b(?:like|love|enjoy|trust|recommend) (?:us|it|it here)\b|\b(?:mood|sentiment|satisfaction)\b/i;
export const WHO = /\bwho\b/i;
/** "Who had to wait?" asks for those it happened to. */
export const HAD_TO = /\b(?:had to|has to|have to|was made to|were made to|suffer(?:ed|s)?)\b/i;
/** The one that is worst, or best, to be read. */
export const EXTREME =
  /\b(worst|harshest|angriest|most critical|best|nicest|kindest|most positive) (?:ones?|reviews?|comments?|answers?|feedback|messages?|things? (?:people|they|anyone) (?:say|said|wrote))\b/i;
/** A part of the people, which nothing in a pile tells apart unless a column does. */
export const PART =
  /\b(?:parents?|mothers?|mums?|moms?|fathers?|dads?|children|kids|women|men|pensioners?|older people|young people|beginners?|regulars?|famil(?:y|ies)|tourists?|newcomers?|locals?|couples?|businesses|first[- ]timers?)\b/i;
/** Asked for all of it in a few words. */
export const SUM =
  /\b(?:sum(?:mar\w*)?|overview|gist|short|brief\w*|analy\w*|mood|sentiment|themes?|topics?|patterns?|trends?|group|sort|cluster|categor\w*|classif\w*|read|look|go through|tag|make sense|boil|takeaways?|insights?|findings|learn\w*|know|picture|general|impression)\b/i;
/** Words of a question that say nothing of what it is about. */
export const EMPTY = new Set(
  'what do does did people customer client guest visitor user member staff employee they their our we us you i me my the a an of in on about with to for from at is are was were be been has have had and or say says said saying think thinks thought most main common top all any many much how which who when where why these those this that them it its show tell list give find mention mentions mentioned speak speaks talk talks bring brought up complain complains complained complaint complaints complaining like likes liked love loves loved want wants wanted wish wishes hate hates dislike unhappy happy praise praises praised feedback comment comments review reviews answer answers response responses survey message messages month week year last first now still get gets getting got better worse new more less fewer than since before after point points theme themes topic topics thing things something anything everyone everybody someone anybody wrote write writes written there really just only not no by as so if can could should would will ever star stars rating ratings score scores change changed fix fixed problem problems issue issues word words exactly per cent percent number share often actually regarding concerning us everything overall please one ones feel feels felt feeling too one two three four five ten nice anyone anybody mentioned nobody none positive negative ones side sides words bits stuff goes go low lowest high highest'.split(
    ' ',
  ),
);
