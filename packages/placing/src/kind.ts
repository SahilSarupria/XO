/** ADR 0149 — whether somebody asks for a plan at all, and for which kind of it: a rota, turns, times, groups, or things shared out. */
import type { PlanKind } from './spec.js';
import { AND, rowRe, TYPED, typedNames } from './typed.js';
import { DAY_RE, NUM_RE } from './when.js';

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const PEOPLE =
  /\b(?:people|persons?|staff|teams?|colleagues?|employees?|members?|volunteers?|crews?|workers?|guests?|invitees?|visitors?|performers?|singers?|musicians?|actors?|guides?|pickers?|consultants?|advisers?|advisors?|engineers?|students?|pupils?|children|kids|players?|participants?|attendees?|drivers?|nurses?|doctors?|carers?|cooks?|chefs?|cleaners?|leaders?|reps?|agents?|assistants?|helpers?|coaches|trainers?|tutors?|instructors?|teachers?|residents?|housemates?|flatmates?|delegates?|applicants?|candidates?|class|squad|roster|contacts?|clients?|customers?|patients?|parents?|families|speakers?|candidates?|applicants?|interns?|new\s+starters?|everyone|everybody|us|we)\b/i;
export const MAKE =
  '(?:make|create|do|plan|build|draw\\s+up|write|set\\s+up|prepare|work\\s+out|sort(?:\\s+out)?|give\\s+(?:me|us)|need|want|generate|organi[sz]e|schedule|fill(?:\\s+in)?|staff|cover|put\\s+together|draft|arrange|come\\s+up\\s+with|do\\s+me|figure\\s+out|propose|suggest|produce|design|start)';
export const ROTA =
  '(?:rotas?|rosters?|shift\\s*(?:plan|schedule|pattern|s)?|shifts|duty\\s+(?:plan|list|rota|roster)|duties|staffing(?:\\s+plan)?|staff\\s+(?:plan|schedule)|work(?:ing)?\\s+(?:plan|schedule)|cover(?:age)?\\s+(?:plan|schedule|rota)|on[\\s-]call\\s+(?:plan|schedule|rota|list)?|line-?\\s?up|timetable)';
export const GROUPS =
  '(?:cabins?|lodges?|dorms?|huts?|pods?|trios?|minibus(?:es)?|vans?|canoes?|kayaks?|taxis?|courts?|groups?|teams?|pairs?|tables?|(?:class)?rooms?|squads?|crews?|batches|classes|sets|breakouts?(?:\\s+(?:rooms?|groups?))?|twos|threes|fours|fives|sixes|sides|houses|carriages|coaches|buses|cars|boats|tents|waves|sections|cohorts|sittings?|trips?|lanes|heats|stations|stalls|tracks|sessions)';
export const MANY_GROUPS = GROUPS.replaceAll('s?', 's');
export const BIG = '(?:even|equal|mixed|random|balanced|fair|small|big|separate|different|equally\\s+sized|same-?sized|roughly\\s+equal)';
/** Words that say a request is about numbers, a file or a picture, and nobody is put anywhere. */
export const NOT_THIS =
  /\b(?:chart|graph|plot|average|total|sum\s+of|how\s+(?:many|much|long|often)|percent(?:age)?|spreadsheet\s+into|columns?|pdf|document|text|paragraphs?|sentences?|words|string|cells?|merge|compare|trend|e-?mails?\s+(?:into|in)|import|export)\b|\b(?:split|break|group|divide|sort)\s+(?:\S+\s+){1,4}by\s+(?:month|week|year|day|status|type|date|region|quarter)\b/i;
const ASKS_ONLY =
  /^\s*(?:show|open|see|view|send|e-?mail|print|where|when\s+(?:is|does|do)|what|how|is|are|did|does|why|find|list|delete|remove|cancel|who\s+(?:worked|was|did|has|had)|which)\b/i;

/** Those who work somewhere, and are counted by the shift. */
const ON = `(?:${NUM_RE}|\\d{1,2})(?:\\s+(?:or\\s+more|to\\s+\\d{1,2}))?\\s+(?:(?:different\\s+|new\\s+)?(?:people|staff|person|of\\s+(?:us|them)|from\\s+\\p{L}+|(?!(?:e-?mails?|posts?|tweets?|calls?|orders?|pages?|items?|customers?|clients?|leads?|patients?|visits?|meals?|hours?|minutes?|times?|days?|weeks?|months?|points?|messages?|tasks?|tickets?|units?|cups?|glasses|litres?|liters?|euros?|pounds?|dollars?|percent|rows?|files?|reports?|photos?|articles?|products?|videos?|steps?|miles?|reps?|sets?)\\b)\\p{L}{3,}s?)\\s+)?`;
const PIECE = '(?:days?|shifts?|nights?|evenings?|mornings?|afternoons?|sessions?|services?)';
const CREWED = new RegExp(
  `\\b${ON}(?:per|a|an|each|every|on\\s+(?:each|every)|for\\s+(?:each|every)|in\\s+(?:each|every))\\s+${PIECE}\\b|\\b${ON}(?:each|every)(?:\\s+(?:time|one|of\\s+them))?(?=\\s*(?:[,.;]|$))|\\b${ON}(?:at\\s+a\\s+time|at\\s+all\\s+times)\\b`,
  'iu',
);
/** Work that is done by somebody each time it comes round. */
const DUTY =
  /^\W*(?:who|which\s+(?:(?:one|two|three|\d)\s+)?(?:people|persons?|person|one|of\s+us|members?|colleagues?))\s+(?:should\s+|will\s+|can\s+)?(?:brings?|does|do|takes?|cleans?|opens?|closes?|leads?|runs?|hosts?|cooks?|makes?|sets?\s+up|tid(?:y|ies)|waters?|feeds?|drives?|chairs?|empt(?:y|ies)|locks?|buys?\s+the|gets?\s+the)\b|^\W*who\s+\p{L}+\s+(?:\p{L}+\s+)?which\s+(?:week|day|month|evening|night|time)\b/iu;
const WHEN = new RegExp(
  `\\b(?:next|this|coming)\\s+(?:${DAY_RE}|week|weekend|month|fortnight)\\b|\\bfor\\s+(?:the\\s+)?(?:next\\s+)?(?:${NUM_RE}|\\d{1,2})\\s+(?:weeks|days|months)\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|to|and|until)\\s*(?:${DAY_RE}\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\\b${DAY_RE}\\s*(?:-|–|to)\\s*${DAY_RE}\\b|\\b(?:january|february|march|april|june|july|august|september|october|november|december)\\b|\\btomorrow\\b`,
  'i',
);
/** A table to read is not one to sit at, and what machines rotate goes round without anybody. */
const A_TABLE =
  /\b(?:an?|the|this|that|it|as|into|one)\s+table\b(?!\s+(?:plan|of\s+\d))|\btables?\s+(?:of|with|from|showing|for)\s+(?!\d|an?\b|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|twelve\b|(?:our|the)\s+guests)|\bin(?:to)?\s+(?:an?\s+)?tables?\b(?!\s+of\s+\d)/i;
const SITS = /\b(?:seat(?:s|ed|ing)?|sits?|sitting|guests?|dinner|lunch|wedding|banquet|party)\b/i;
const MACHINES =
  /\b(?:keys?|tokens?|credentials?|passwords?|certificates?|secrets?|logs?|streams?|servers?|images?|photos?|pictures?|pages?|files?|backups?|spellings?|colou?rs?|rows?|columns?|data)\b/i;
const GOES_ROUND =
  /\b(?:each|every|daily|weekly|monthly|weeks?|days?|months?|between|among|amongst|in\s+turn|turns|who|quarter|year|meetings?)\b/i;
/** What kind of plan it is, by how it is asked for. */
export function kindIn(text: string): PlanKind | undefined {
  const k = kindSaid(text);
  if (k === 'turns' && (MACHINES.test(text) || !(GOES_ROUND.test(text) || PEOPLE.test(text) || typedNames(text) !== undefined)))
    return undefined;
  if (k === 'groups' && A_TABLE.test(text) && !SITS.test(text) && !/\b(?:groups|teams|pairs|crews|squads)\b/i.test(text)) return undefined;
  if (k === 'slots' && /\b(?:logged?|expires?|limits?|resets?|ended|missed|ran|runs?)\b/i.test(text)) return undefined;
  // "Asha and Dev can't do the same shift", "nobody more than four shifts": said of a plan, and asks for none
  if (
    k === 'shifts' &&
    /^\W*(?:\p{Lu}\p{L}+(?:\s*(?:,|and|&)+\s*\p{Lu}\p{L}+)*\s+(?:can(?:'t|’t|not)?|won['’]?t|will|is|isn['’]?t|are|said|says|has|had|was|needs?|wants?|would|does(?:n['’]?t)?|do(?:n['’]?t)?|did(?:n['’]?t)?|should(?:n['’]?t)?|prefers?)|[Nn]o(?:[\s-]?one|body))\b/u.test(
      text,
    ) &&
    !new RegExp(
      `\\b(?:${ROTA.replace('|shifts|', '|').replace('shift\\s*(?:plan|schedule|pattern|s)?', 'shift\\s*(?:plan|schedule|pattern)')})\\b|:`,
      'i',
    ).test(text) &&
    !WHEN.test(text) &&
    !/^\W*(?:We|I|You|They|He|She|It|There|What|Who|Which|When|Where|Please|Let)\b/.test(text)
  )
    return undefined;
  // "the rota is wrong" and "lists the rota" speak of one there is
  if (
    k === 'shifts' &&
    new RegExp(
      `\\b(?:the|that|this|our|my|a)\\s+(?:\\p{L}+\\s+)?(?:rota|roster|schedule|timetable)\\s+(?:is|was|has|had|are|were|looks?|isn't|doesn't|does|did|says?|shows?|needs?|but|went|came)\\b|^\\W*(?:lists?|sees?|prints?|shares?|a\\s+\\p{L}+\\s+sees)\\s+(?:the|a)\\b`,
      'iu',
    ).test(text)
  )
    return undefined;
  return k;
}
function kindSaid(text: string): PlanKind | undefined {
  const t = text
    .normalize('NFKC')
    .replace(/[’]/g, "'")
    .replace(/\bwho's\b/gi, 'who is')
    // "about the same average mark" is said of the groups, and asks for no average
    .replace(/\b(same|equal|even|similar)\s+(?:average|mean|total|sum\s+of(?:\s+the)?)\b/gi, '$1');
  // "me, Lena and Omar share the night feeds this week"
  if (
    new RegExp(
      `^\\W*${rowRe(TYPED)}\\s+(?:(?:will|can|should|all)\\s+)*(?:share|split|take|do|cover|look\\s+after)\\s+(?:the|our|this|all|doing)\\b`,
      'u',
    ).test(t) &&
    (GOES_ROUND.test(t) || WHEN.test(t))
  )
    return 'turns';
  // "one player per week for the next eight weeks"
  if (
    new RegExp(
      `(?<!\\b(?:than|most|least|to|max|maximum|of)\\s)\\b(?:one|an?|two|1|2)\\s+(?:(?:different|new)\\s+)?(?:people|person|of\\s+us|of\\s+them|\\p{L}{3,}s?)\\s+(?:per|a|each|every)\\s+(?:week|month)\\b(?=.*\\b(?:weeks|months|until|quarter|year)\\b)`,
      'iu',
    ).test(t) &&
    !NOT_THIS.test(t) &&
    !ASKS_ONLY.test(t.replace(/^\s*(?:who|which)\b/i, '')) &&
    !/\b(?:per|a|each|every)\s+day\b/i.test(t)
  )
    return 'turns';
  if (
    DUTY.test(t) &&
    /\b(?:each|every)\s+\p{L}+|\bwhich\s+(?:week|day|month|evening|night|time)\b|\b(?:daily|weekly|monthly)\b|\b(?:go|goes|going)\s+(?:a)?round\b/iu.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'turns';
  if (
    /\b(?:one|an?)\s+(?:whole\s+)?(?:week|day|month|weekend)\s+each\b|^\W*(?:\p{L}+\s+){1,3}turns\b(?=\s*(?:$|[,.;:]|(?:for|among|between|on|at|next|this|with)\b))|\b(?:go|goes|going)\s+(?:a)?round\s+(?:the\s+)?(?:team|group|table|office|class|house|everyone)\b|\bin\s+turns?\b(?=\s*(?:[,.;]|$))|\btak(?:e|es|ing)\s+(?:it\s+in\s+)?turns\b|\btake\s+it\s+in\s+turns?\b|\bin\s+turns?\b.*\b(?:each|every|week|day|month)\b|\brotat(?:e|es|ing|ion)\b(?!\s*(?:the\s+)?(?:image|photo|picture|key|page|log)s?)|\balternat(?:e|es|ing)\b|\bwhose\s+turn\b|\b(?:a\s+)?(?:different|new|another)\s+(?:person|one|member|colleague|pair|team|\p{L}+)\s+(?:each|every|per)\s+(?:single\s+)?(?:week|day|month|time|meeting|friday|monday|tuesday|wednesday|thursday|saturday|sunday|morning|evening)\b/iu.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'turns';
  if (
    (/\b(?:give|book|offer|allow|get)\s+(?:every(?:one|body)|each|all|them|the|our|my)\b/i.test(t) ||
      /\b(?:slots?|appointments?|interviews?|one[\s-](?:to|on)[\s-]ones?|1[:\s-]?1s?|time\s?slots?|sessions?|calls?|meetings?|check-?ins?|viewings?|auditions?|reviews?|visits?|times?|presentations?|talks?|pitches|demos?|performances?|lessons?|consultations?|orals?|speeches|chats?|toasts?|songs?|exams?|tests?|tastings?|fittings?|tours?|breaks?)\b/i.test(
        t,
      )) &&
    new RegExp(
      `\\b(?:${NUM_RE}|half(?:\\s+an)?|quarter\\s+of\\s+an)[\\s-]*(?:min(?:ute)?s?|hours?|h)\\b|\\bhourly\\b|\\bback\\s+to\\s+back\\b|\\bone\\s+after\\s+(?:the\\s+other|another)\\b`,
      'i',
    ).test(t) &&
    /\b(?:each|every(?:one|body)?|all|per|for\s+the|give|book|schedule|plan|arrange|offer|fit|line\s+up|set\s+up|make|put|order|want|need|slots?)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:to|-|and)\s+\d{1,2}|\b\d{1,2}:\d{2}\b/i.test(
      t,
    ) &&
    !/\b(?:shift|rota|roster)\b/i.test(t) &&
    !ASKS_ONLY.test(t)
  )
    return 'slots';
  // "send two helpers to each of these places: Library, Church"
  if (
    new RegExp(
      `\\b(?:send|put|assign|place|post)\\s+(?:${NUM_RE}|\\d{1,2})\\s+\\p{L}+\\s+(?:to|at|on|in)\\s+(?:each|every)\\b[^:]*:\\s*\\p{L}`,
      'iu',
    ).test(t) &&
    !NOT_THIS.test(t)
  )
    return 'groups';
  if (ASKS_ONLY.test(t) && !/^\s*who\s+(?:should|will|can|could|works?|is\s+on|covers?|does)\b/i.test(t)) return undefined;
  // "assign students to the topics, five per topic"
  if (
    new RegExp(
      `\\b(?:assign|allocate|distribute|put|spread|send|place)\\s+(?:the\\s+|our\\s+|all\\s+(?:the\\s+)?)?\\p{L}+(?:\\s+\\p{L}+)?\\s+(?:to|on|in|into|over|across)\\s+(?:the|our|these)\\s+\\p{L}+s\\b`,
      'iu',
    ).test(t) &&
    new RegExp(`\\b(?:${NUM_RE}|\\d{1,3})\\s+(?:\\p{L}+\\s+)?(?:per|for\\s+each|to\\s+(?:a|each)|in\\s+each|on\\s+each)\\b`, 'iu').test(
      t,
    ) &&
    !NOT_THIS.test(t) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t)
  )
    return 'share';
  // "assign the waiting cases to the consultants by skill": which lists these are is seen when it is read
  if (
    /\b(?:assign|allocate|distribute|hand\s+out|give\s+out|share\s+out|deal\s+out)\s+(?:the\s+|our\s+|all\s+(?:the\s+)?|these\s+)?\p{L}+(?:\s+\p{L}+){0,2}\s+to\s+(?:the|our)\s+(?:\p{L}+\s+)?(?:\p{L}+s|team|crew|staff|squad)\b/iu.test(
      t,
    ) &&
    !NOT_THIS.test(t) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t)
  )
    return 'share';
  if (
    /\b(?:spread|distribute|allocate|assign|divide|share)\s+(?:out\s+|up\s+)?(?:the|all|our|these)\b/i.test(t) &&
    !/\b(?:share)\b[^.;]*\bwith\b/i.test(t) &&
    /\b(?:nobody|no\s?one|everyone|everybody|each|every\s+\p{L}+|evenly|equally|fairly|between\s+us)\b/iu.test(t) &&
    !/\b(?:into|in|over|across)\s+(?:\d|\p{L}+\s+(?:groups|teams|months|weeks|days))/iu.test(t) &&
    !NOT_THIS.test(t) &&
    !new RegExp(`\\b(?:${ROTA}|${GROUPS}|costs?|bill|money|rent|word|news|butter)\\b`, 'i').test(t)
  )
    return 'share';
  // "each seller calls four prospects tomorrow, hand them out"
  if (
    new RegExp(
      `\\b(?:each|every)\\s+\\p{L}+\\s+(?:should\\s+|will\\s+|must\\s+)?\\p{L}+\\s+(?:about\\s+|up\\s+to\\s+|at\\s+most\\s+)?(?:${NUM_RE}|\\d{1,3})\\s+\\p{L}+s\\b`,
      'iu',
    ).test(t) &&
    /\b(?:hand|share|deal|split|give|divide|assign)\s+(?:them|these|it|everything)\b/i.test(t) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  // "give the big ones to Laila and the rest to everyone else"
  if (
    new RegExp(
      `\\b(?:[Gg]ive|[Ss]end|[Hh]and|[Aa]ssign)\\b[^.;]{2,80}\\bto\\s+${TYPED}\\s*,?\\s*(?:and\\s+)?(?:the\\s+)?(?:rest|others|remaining|everything\\s+else)\\b`,
      'u',
    ).test(t) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  // "assign five leads to each rep", "give each leader six kids"
  if (
    (new RegExp(
      `\\b(?:assign|allocate|give|hand|get)\\s+(?:out\\s+)?(?:about\\s+|up\\s+to\\s+)?(?:${NUM_RE}|\\d{1,3})\\s+[^.;,]{2,40}?\\s+to\\s+(?:each|every)\\b`,
      'i',
    ).test(t) ||
      new RegExp(
        `\\b(?:assign|allocate|give|hand|get)\\s+(?:each|every)\\s+\\p{L}+\\s+(?:about\\s+|up\\s+to\\s+)?(?:${NUM_RE}|\\d{1,3})\\s+\\p{L}{3,}`,
        'iu',
      ).test(t)) &&
    !NOT_THIS.test(t) &&
    !/\b(?:minutes?|hours?|days?|weeks?|times?|shifts?|points?|percent)\b/i.test(t)
  )
    return 'share';
  // "teams of three", "cabins of six for the kids": said by how many are in one, whatever stands before it
  if (
    new RegExp(`\\b${MANY_GROUPS}\\s+of\\s+(?:about\\s+|up\\s+to\\s+|at\\s+most\\s+)?(?:${NUM_RE}|\\d{1,3})\\b`, 'i').test(t) &&
    !NOT_THIS.test(t) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t) &&
    !/\b(?:between|among|amongst)\b/i.test(t)
  )
    return 'groups';
  if (
    new RegExp(`\\b(?:rows|lines)\\s+of\\s+(?:${NUM_RE}|\\d{1,2})\\b`, 'i').test(t) &&
    /\b(?:children|kids|people|guests|pupils|students|players|everyone|everybody)\b/i.test(t) &&
    !NOT_THIS.test(t)
  )
    return 'groups';
  if (
    /\binto\s+(?:(?:an?|the)\s+)?\p{L}+\s+(team|group|crew|squad)(?:\s*(?:,|and|&)+\s*(?:(?:an?|the)\s+)?\p{L}+\s+\1)+/iu.test(t) &&
    !NOT_THIS.test(t)
  )
    return 'groups';
  // "who takes which repair?"
  if (
    /^\W*who\s+(?:should\s+|will\s+|can\s+)?(?:takes?|gets?|does|do|handles?)\s+which\s+(?!week|day|month|shift|evening|night)\p{L}+/iu.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  // "three-person teams", "random pairs for …", "project teams: …"
  if (
    new RegExp(
      `\\b(?:${NUM_RE}|\\d{1,2})[\\s-]*(?:person|people|man|player|student)[\\s-]+(?:groups|teams|crews|squads|pairs)\\b|^\\W*(?:${BIG}\\s+)*(?:\\p{L}+\\s+){0,2}?(?:pairs|teams|groups|crews)\\s*(?::|\\b(?:for|of|from|please)\\b)`,
      'iu',
    ).test(t) &&
    !NOT_THIS.test(t) &&
    !ASKS_ONLY.test(t) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t)
  )
    return 'groups';
  // "into nine random groups", "three study groups with …"
  if (
    new RegExp(
      `(?:\\b(?:in|into)|^\\W*|[,:])\\s*(?:(?:the|our|about|roughly)\\s+)*(?:${NUM_RE}|\\d{1,2})\\s+(?:${BIG}\\s+)*(?:\\p{L}+\\s+)?(?:groups|teams|pairs|crews|squads|cabins|sittings|trips|rooms|classrooms|tables)\\b`,
      'iu',
    ).test(t) &&
    (SITS.test(t) ||
      PEOPLE.test(t.replace(/\b(?:teams?|crews?|squads?)\b/gi, ' ')) ||
      typedNames(t) !== undefined ||
      /(?:^|[,:])\W*(?:\d|\p{L}+\s+(?:\p{L}+\s+)?groups)/iu.test(t)) &&
    !NOT_THIS.test(t) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t) &&
    !/\b(?:between|among|amongst)\b/i.test(t)
  )
    return 'groups';
  if (
    new RegExp(
      `\\b(?:make|form|create|draw|build|pick|sort\\s+out|need|want|get)\\s+(?:me\\s+|us\\s+|up\\s+|some\\s+|new\\s+|random\\s+|mixed\\s+|fair\\s+|(?:${NUM_RE}|\\d{1,2})\\s+(?:\\p{L}+\\s+){0,2}?)*(?:pairs|teams|groups|crews|squads|trios)\\b`,
      'iu',
    ).test(t) &&
    !NOT_THIS.test(t.replace(/\b(?:groups|teams)\s+by\b/gi, 'groups')) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t) &&
    !/\b(?:between|among|amongst)\b/i.test(t)
  )
    return 'groups';
  if (
    /\b(?:pair|match)\b[^.;]{2,60}\b(?:from|in|of)\b[^.;]{2,40}\bwith\s+(?:a|an|one|somebody|someone|people)\s+(?:from|of|in)\b/iu.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'groups';
  if (
    /\b(?:pair|match)\b[^.;]{2,60}\bwith\s+(?:a|an|one|somebody|someone|people)\s+(?:\p{L}+\s+)?(?:from|of|in)\s+(?:another|a\s+different|the\s+other|other)\b/iu.test(
      t,
    )
  )
    return 'groups';
  if (
    /\b(?:assign|allocate|give|hand|match|pair)\s+(?:out\s+)?(?:each|every|all\s+(?:the|our)?)\s+[^.;]{2,60}?\b(?:to|with)\s+(?:a|an|one|somebody|someone|the|our)\b/i.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  if (
    new RegExp(
      `\\b(?:split|divide|put|sort|arrange|break|organi[sz]e|group|make|form|create|mix|place|assign|allocate|spread|distribute|build|draw|get|give|need|want|pick)\\b[^.;]{0,90}?\\b(?:into|in|to|up|across|over|at|on|of|from|the|by|me|us)?\\s*(?:(?:the|our|their|of|by|in)\\s+)*(?:${NUM_RE}|\\d+)?\\s*(?:${BIG}\\s+)*${GROUPS}\\b(?:\\s+of\\s+(?:${NUM_RE}|\\d+))?`,
      'i',
    ).test(t) &&
    (new RegExp(
      `\\b(?:into|in|up\\s+into|across|over|at|to)\\s+(?:(?:the|our|their|about|around|roughly)\\s+)*(?:(?:${NUM_RE}|\\d+)\\s+)?(?:${BIG}\\s+)*(?:\\p{L}+\\s+(?:and\\s+|,\\s*)?){0,3}?${MANY_GROUPS}\\b`,
      'iu',
    ).test(t) ||
      new RegExp(`\\b(?!an?\\b)(?:(?:${NUM_RE}|\\d+)\\s+(?:${BIG}\\s+)*${GROUPS}|${GROUPS}\\s+of\\s+(?:${NUM_RE}|\\d+))\\b`, 'i').test(
        t,
      )) &&
    !NOT_THIS.test(t) &&
    !new RegExp(`\\b(?:${ROTA})\\b`, 'i').test(t) &&
    !/\b(?:between|among|amongst)\b/i.test(t)
  )
    return 'groups';
  if (
    /\b(?:seat|sit)\s+(?:the|our|my|all|every(?:one|body)?|them|people|guests|\d{1,3}|\p{L}+(?:teen|ty|ve|elve)\s+people)\b|\bseating(?:\s+(?:plan|chart|arrangement))?\b|(?:^\W*(?:\p{L}+\s+)?|\b(?:make|do|draw(?:\s+up)?|create|plan|need|want|prepare|sort(?:\s+out)?|work\s+out)\s+(?:me\s+|us\s+)?(?:the\s+|an?\s+|our\s+)?(?:\p{L}+\s+)?)table\s+plan\b|\bwho\s+(?:should\s+)?sits?\s+(?:where|with)\b|\bpair\s+up\b|\bpair\s+(?:up\s+)?(?:people|everyone|each|them|students|new|(?:the|our)\s+(?:new\s+)?\p{L}+s)\b/iu.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'groups';
  // "give Ana the north ones, share the others out equally"
  if (
    new RegExp(`\\b(?:[Gg]ive|[Aa]ssign|[Hh]and)\\s+${TYPED}\\s+(?:all\\s+)?(?:the|every|all)\\b`, 'u').test(t) &&
    /\b(?:share|split|divide|spread|hand)\s+(?:out\s+)?(?:the\s+)?(?:others?|rest|remaining|remainder)\b/i.test(t) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  // "between me, Jo and Pat, twice a day": more than once a day is a rota
  if (
    /\b(?:between|among|amongst)\b/i.test(t) &&
    /\b(?:twice|two\s+times|three\s+times|2\s*x|3\s*x)\s+(?:a|per|each|every)\s+day\b/i.test(t) &&
    !NOT_THIS.test(t)
  )
    return 'shifts';
  if (
    new RegExp(
      `\\b(?:[Aa]ssign|[Aa]llocate|[Dd]istribute|[Hh]and|[Gg]ive|[Ss]plit|[Ss]hare|[Dd]ivide)\\b[^.;]{2,120}?\\bto\\s+${TYPED}${AND}`,
      'u',
    ).test(t) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  if (
    /\b(?:share|divide|split|distribute|allocate|assign|hand|deal|give|parcel|dish|spread)\b[^.;]{2,120}?\b(?:between|among|amongst|across|over)\s+/i.test(
      t,
    ) &&
    !NOT_THIS.test(t)
  )
    return 'share';
  if (
    new RegExp(
      `\\b${MAKE}\\b[^.;]{0,80}\\b${ROTA}\\b|^\\W*(?!(?:is|are|was|the)\\b)(?:[\\p{L}-]+['’]?s?\\s+){0,5}(?:rota|roster|shift\\s+plan)\\b`,
      'iu',
    ).test(t) ||
    /\bwho\s+(?:should\s+|will\s+|can\s+|could\s+)?(?:works?|is\s+(?:on|in|at|doing|working|covering)(?:\s+(?:call|duty|shift|(?:the\s+)?\p{L}+))?|covers?|does|opens?|closes?|comes\s+in)\s+(?:what|when|which\s+(?:days?|shifts?|one|task|job)|next\s+(?:week|month|weekend|\p{L}+day)|on\s+(?:which|what|(?:next\s+)?\p{L}+day|duty|call|shift|(?:the\s+)?\d)|(?:each|every)\s+(?:days?|shifts?|weeks?|weekend|morning|evening|night|\p{L}+day)|this\s+(?:week|weekend|month|morning|afternoon|evening|\p{L}+day)|over\s+(?:christmas|easter|new\s+year|the\s+(?:weekend|holidays?)))\b/iu.test(
      t,
    ) ||
    /^\W*shifts?\s+(?:for|on|at|next|from)\b/i.test(t) ||
    // "I need three on Saturday and two on Sunday"
    new RegExp(`\\b(?:i|we)\\s+need\\s+(?:${NUM_RE}|\\d{1,2})\\s+(?:people\\s+|of\\s+(?:them|you)\\s+)?on\\s+${DAY_RE}\\b`, 'i').test(t) ||
    new RegExp(
      `\\b(?:each|every)\\s+(?:day|morning|evening|night)\\b[^.;]*\\b(?:${NUM_RE}|\\d)\\s+(?:person|people|of\\s+us)\\s+\\p{L}+s?\\s*(?:,|and)`,
      'iu',
    ).test(t) ||
    /\bgive\s+(?:the|our|my|every(?:one|body)|them|all)\b[^.;]{0,30}\b(?:their|a|some|new)\s+(?:shifts?|days|hours|duties)\b/i.test(t) ||
    /\b(?:plan|organi[sz]e|arrange|sort\s+out|need|want|make|create|find|get)\s+(?:\p{L}+\s+){0,3}cover(?:age)?\b/iu.test(t) ||
    new RegExp(
      `^\\W*(?:\\p{L}+\\s+){0,2}cover(?:age)?(?!\\s+(?:under|letter|page|note))\\s+(?:for\\s+|on\\s+|in\\s+|from\\s+)?(?:the\\s+)?(?:next|this|coming|\\d|${DAY_RE}\\b|january|february|march|april|may|june|july|august|september|october|november|december|nights?|weekends?)`,
      'iu',
    ).test(t) ||
    (/\bschedule\s+(?:for|of)\s+(?:the|our|my)\s+\p{L}+/iu.test(t) &&
      /\b(?:people|staff|someone|each|a\s+day|per\s+day|on\s+duty)\b/i.test(t)) ||
    (/\bplan\b/i.test(t) &&
      new RegExp(`\\b(?:${NUM_RE}|\\d+)\\s+(?:people\\s+)?(?:on|in|at)\\s+the\\s+\\p{L}+\\s+(?:every|each)\\s+day\\b`, 'iu').test(t)) ||
    (/\bwho\s+(?:works?|covers?)\b/i.test(t) && /\bneed\b/i.test(t)) ||
    // "three people per evening" and a time it is for: somebody has to be there, whatever it is called
    (CREWED.test(t) &&
      WHEN.test(t) &&
      !/^\W*(?:\p{L}+\s+)?(?:call|e-?mail|post|send|write|contact|visit|invite|text|ring|message|remind)\b/iu.test(t) &&
      !ASKS_ONLY.test(t.replace(/^\s*who\s+(?:is|does)\b/i, ''))) ||
    (/\b(?:week|month|day)(?:'s)?\s+(?:work\s+)?schedule\b|^\W*schedule\s*:/i.test(t) &&
      /\b(?:can't|cannot|off|works?|people|staff|shifts?)\b/i.test(t)) ||
    new RegExp(
      `\\b(?:schedule|staff|cover|roster|plan)\\s+(?:the\\s+|our\\s+|all\\s+)?(?:\\p{L}+\\s+){0,3}(?:for|on|over|from|next|this|each|every)\\b[^;]*\\b(?<!\\d)(?:${NUM_RE}|\\d{1,2})\\s+(?:people|on|per|each|a\\s+day|staff|at\\s+a\\s+time|of\\s+them|in\\s+the|every|by\\s+(?:day|night))\\b`,
      'iu',
    ).test(t) ||
    (new RegExp(
      `\\b(?:${NUM_RE}|\\d+)\\s+(?:\\p{L}+\\s+)?(?:on|per|for|in|a|each|every)\\s+(?:(?:each|every|the|a)\\s+)?(?:shift|day)\\b[^;]*\\b(?:week|month|weekend|days|${DAY_RE})\\b`,
      'iu',
    ).test(t) &&
      new RegExp(`^\\W*(?:\\p{L}+\\W+){0,4}?${MAKE}\\b`, 'iu').test(t))
  )
    return NOT_THIS.test(t) ? undefined : 'shifts';
  return undefined;
}

/** Words of a plan stand in it, though no way of asking for one was known: worth asking a model what it means, where there is one. */
export const mayPlan = (text: string): boolean =>
  text.length <= 800 &&
  /\b(?:rotas?|rosters?|shifts?|seats?|seating|sits?|tables|teams|groups|pairs?|turns?|slots?|cover|duty|duties|on[\s-]call|assign|allocate|share|split|divide|spread|sort|swap|partners?|buddy|buddies|timetable|schedule|manned|staffed|plan|volunteers?|helpers?|drives?|drivers?|who\s+(?:takes?|does|works?|cooks?|drives?|goes|sits?|gets?|leads?|opens?))\b/i.test(
    text,
  ) &&
  /\b(?:make|plan|do|need|want|put|give|find|who|each|every(?:one|body)?|between|for|please|assign|allocate|share|split|divide|spread|sort)\b/i.test(
    text,
  ) &&
  !NOT_THIS.test(text) &&
  !(ASKS_ONLY.test(text) && !/^\s*who\b/i.test(text));
