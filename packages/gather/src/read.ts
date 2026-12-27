/**
 * ADR 0146 — "get everyone's shirt size and a photo of their licence by Friday": what is asked, of whom, by when. Read by its words and held
 * against the lists that are here. A request that asks nobody for anything is none of these, and is left to the rest of XO.
 */
import { columnFacts, type ColumnFact, type Dataset, type PlanWorkspace } from '@xo/understanding';
import { PERSON, readWant, stemsOf, type Cond, type Want } from '@xo/ways';
import { asksOf, columnFor, kindOf, nameOf, thingsIn } from './asks.js';
import { byWhen, remindIn } from './days.js';
import { GATHER_LIMITS, type Ask } from './kinds.js';
import { EMAIL, FORMS, MONEY, OURS, PHONE } from './lexicon/words.js';
import { turned, upper } from './turn.js';

export interface ReadGather {
  readonly mode: 'list' | 'open';
  readonly name: string;
  readonly asks: readonly Ask[];
  /** Wanted, and never asked for through a link. */
  readonly refused: readonly string[];
  /** The list the people are on. */
  readonly about?: string;
  /** Lists it could be, where the words do not say. */
  readonly lists?: readonly string[];
  readonly where: readonly Cond[];
  /** "Our ten biggest": only so many of them. */
  readonly top?: Want['top'];
  readonly until?: string;
  /** They are reminded every so many days. */
  readonly again?: number;
  readonly purpose?: string;
  /** They look at what the list holds, and say whether it is right. */
  readonly check?: true;
  /** Said, and used for nothing. */
  readonly doubts: readonly string[];
}
export interface ReadGatherOptions {
  readonly today: string;
  readonly timezone?: string;
  readonly about?: string;
}

const squeeze = (s: string): string => s.replace(/\s+/g, ' ').trim();
const POLITE =
  /^(?:(?:hi|hey|hello|ok|okay|so|and|now|xo|please|pls|kindly|just|also|then|quickly|(?:can|could|would|will)\s+(?:you|we|xo|i)|i(?:'d|\s+would)\s+like\s+(?:you\s+)?to|i\s+(?:want|need)\s+(?:you\s+)?to|we\s+(?:want|need)\s+(?:you\s+)?to|help\s+me(?:\s+to)?|let'?s|i\s+have\s+to|we\s+have\s+to|i\s+must|time\s+to)[\s,]+)+/i;
const GIVE =
  '(?:send(?:ing)?(?:\\s+(?:in|over|back|through|across))?|give|tell|upload|share|provide|submit|return|fill\\s+(?:in|out)|complete|confirm|update|check|review|verify|bring|hand\\s+(?:in|over)|e-?mail|text|let|supply|enter|add|pass\\s+on|state|choose|pick|select|sign(?:\\s+and\\s+(?:send|return)(?:\\s+back)?)?|write(?:\\s+down)?|reply\\s+with|answer|say|put\\s+(?:in|down)|note|report|list|show|register|name|specify|rate)';
const TO_US = '(?:\\s+(?:me|us|xo|our\\s+office|the\\s+office)(?:\\s+(?:know|have))?)?(?:\\s+(?:back|over|in|through|quickly|please))*';
const GET =
  '(?:get(?:\\s+hold\\s+of)?|collect|gather|obtain|request|chase(?:\\s+(?:up|down))?|round\\s+up|pull\\s+(?:together|in)|ask\\s+for|hunt\\s+down|track\\s+down|find\\s+out|find|need|want|require|bring\\s+in|harvest|compile|fetch|call\\s+in|ask)';
const GENERIC =
  /^(?:(?:all\s+of\s+|each\s+(?:one\s+)?of\s+|every\s+one\s+of\s+)?(?:them|these|those)|every(?:one|body)|all|people|any(?:one|body)|whoever|each(?:\s+one|\s+person)?|the\s+(?:rest|others|people)|every\s+(?:single\s+)?(?:one|person))$/i;
const PLEASE = /[\s,]+(?:please|pls|thanks|thank\s+you|cheers)(?=[\s,.!]*$|\s*[.!]\s)/gi;
const WH = /\b(?:whether|if|what|when|how|why|which|where|who(?=\s+(?:they|their|is|will|can|to)\b))\b/i;
/** Who has not given it: what is missing says so by itself. */
const NOT_YET =
  /\s+(?:(?:who|that|which)\s+)?(?:(?:has|have|had|did|does|do|is|are)(?:n['’]?t|\s+not)|still\s+(?:has|have|need)(?:n['’]?t|\s+to)?|never)\s*(?:yet\s+)?(?:given|sent|told|returned|filled|answered|replied|provided|submitted|uploaded|responded|done|handed|signed|got|have|missing|give|send|return|completed)\b(?:\s+(?:it|them|one|theirs|us|me|that|this|in|back|so|any|to))*(?:\s+yet)?\s*$/i;
const IMPLIED =
  /\s+(?:who|that|which|whose)\s+(?:(?:is|are)\s+)?(?:still\s+)?(?:miss(?:ing|es)?|lacks?|lacking|owes?\s+(?:it|one|us))(?:\s+(?:it|one|them|any|this|that|us))*\s*$|\s+(?:(?:who|that|which)\s+)?(?:still\s+)?(?:has|have|had|got)\s+(?:none|nothing)(?:\s+yet)?\s*$|\s+without\s+(?:one|any|it)\s*$/i;
/** "… can you get them", "… get it from them": the sentence before it says what. */
const FETCH =
  /[\s,;.?!]+(?:and\s+|so\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:please\s+)?(?:get|ask|collect|chase|fetch|find)\s+(?:it|them|those|that|these)\b(?:\s+(?:from|for|off|out)\s+(?:it|them|me|us))?[\s?.!]*$/i;
const SOME = /^(?:half|most|some|many|several|which|a\s+few|a\s+lot|lots)\s+(?:of\s+)?/i;

interface Split {
  readonly who: string;
  readonly what: string;
  readonly check?: true;
  /** Nobody is named: the list is whoever it would be asked of. */
  readonly any?: true;
  /** What was said could be a look at what the list holds already: where the list has it at all, or has it for all of them. */
  readonly look?: 'all' | 'full';
  /** Every column with gaps. */
  readonly gaps?: true;
  /** What it is for. */
  readonly purpose?: string;
  /** Plainly a request to ask somebody: whom may be asked about. */
  readonly asks?: true;
  /** A form of this kind, and nobody said what is on it. */
  readonly form?: string;
}

/** Details of somebody that they alone can say are right. */
const THEIRS = new RegExp(
  `${PHONE.source}|${EMAIL.source}|\\b(?:address(?:es)?|details|info(?:rmation)?|contacts?|names?|sizes?|birthdays?|records?|preferences?|profiles?)\\b`,
  'i',
);
const DETERMINED = /^(?:their|his|her|its|any|an?|the|proof|photos?|cop(?:y|ies)|both|two|three|new|up-to-date|current)\b/i;
/** Every way to cut "WHO <between> WHAT" at one of these words, the likeliest first. */
function cuts(s: string, between: RegExp): { readonly a: string; readonly b: string }[] {
  const out: { a: string; b: string }[] = [];
  for (const m of s.matchAll(new RegExp(between.source, 'gi'))) {
    const a = s.slice(0, m.index).trim();
    const b = s.slice(m.index + m[0].length).trim();
    if (a !== '' && b !== '') out.push({ a, b });
  }
  return out;
}

function splitsOf(t: string): Split[] {
  const out: Split[] = [];
  const re = (s: string, f = 'iu') => new RegExp(s, f);
  const put = (x: Split) => {
    let who = squeeze(x.who).replace(/\s+(?:an?|the)\s+(?:\p{L}+\s+)?(?:links?|forms?|pages?|questionnaires?|surveys?)$/iu, '');
    let what = squeeze(x.what);
    // "from all drivers with their expiry dates"
    const and = /^(.+?)\s+(?:with|including|and)\s+((?:their|its)\s+.+)$/i.exec(who);
    if (and !== null) {
      who = and[1]!;
      what = `${what}, ${and[2]!}`;
    }
    out.push({ ...x, who, what });
  };
  const given = (who: string, rest: string, plainly: { readonly asks?: true } = {}) => {
    // "to send us their …", "to confirm that they can come", "to let us know whether …"
    const m = re(`^(${GIVE})${TO_US}\\s+(.+)$`).exec(rest);
    if (m === null || /^sign\s+(?:up|in|off|on)\b/i.test(rest)) return;
    const verb = m[1]!.toLowerCase();
    let what = m[2]!.replace(/^(?:know|about|of|for|with|that|on|in)\s+(?=\S)/i, (x) => (/^that/i.test(x) ? 'whether ' : ''));
    if (verb === 'rate') what = `how they would rate ${what}`;
    if (/^sign/.test(verb) && !/^(?:in|up|off)\b/i.test(what)) what = `signed ${what.replace(/^(?:the|their|an?|our)\s+/i, '')}`;
    // "let them in", "tell us the truth": nothing that is collected
    put({
      who,
      what,
      ...plainly,
      ...(/^(?:confirm|check|review|verify|update)$/.test(verb) && !WH.test(what) && !/^whether/.test(what)
        ? { check: true as const }
        : {}),
    });
  };
  // ask WHO …
  let m = re(
    '^(?:ask|e-?mail|message|write\\s+to|contact|get\\s+in\\s+touch\\s+with|text|remind|tell|nudge|chase|survey|poll)\\s+(?!for\\b)(.+)$',
  ).exec(t);
  if (m !== null) {
    const rest = m[1]!;
    const asks = /^(?:ask|survey|poll|chase|nudge)\b/i.test(t);
    const plainly = /^(?:ask|survey|poll)\b/i.test(t) || /\bask(?:ing)?\b/i.test(rest) ? { asks: true as const } : {};
    for (const c of cuts(rest, /\s+(?:(?:and|to)\s+ask\s+(?:them\s+)?for|asking\s+(?:them\s+)?for|for)\s+/))
      if (asks || /asking|ask\s/i.test(rest)) put({ who: c.a, what: c.b, ...plainly });
    for (const c of cuts(
      rest,
      /\s+(?:(?:and|to)\s+ask\s+(?:them\s+)?to|asking\s+(?:them\s+)?to|(?:if|whether)\s+(?:they|he|she)\s+(?:can|could|would|will)|to(?:\s+please)?)\s+/,
    ))
      given(c.a, c.b, plainly);
    if (asks || /\bask(?:ing)?\b/i.test(rest)) {
      const w = re(`^(.+?)\\s+(?:(?:and|to)\\s+ask\\s+(?:them\\s+)?|asking\\s+(?:them\\s+)?)?(${WH.source}\\s+.+)$`).exec(rest);
      if (w !== null) put({ who: w[1]!, what: w[2]!, ...plainly });
    }
  }
  // have everyone fill in …, get the team to tell us …
  m = re('^(?:have|let|make|get)\\s+(.+?)\\s+(?:to\\s+)?(?=' + GIVE + '\\b)(.+)$').exec(t);
  if (m !== null && !/^(?:me|us)\b/i.test(m[1]!)) given(m[1]!, m[2]!);
  // everyone, tell us …
  m = re(
    '^((?:every(?:one|body)?|all|each|the|our)\\b(?:\\s+(?!to\\b)[^\\s,]+){0,5}?),?\\s+(?:please\\s+)?(?=(?:tell|give|send|let|upload|share|fill|confirm|choose|pick)\\b)(.+)$',
  ).exec(t);
  if (m !== null) given(m[1]!, m[2]!, { asks: true });
  // send all parents a survey about the lunches
  m =
    /^(?:send|give|e-?mail)\s+(.+?)\s+(?:an?|the|our)\s+(?:\p{L}+\s+)?(?:surveys?|questionnaires?|feedback\s+forms?)(?:\s+(?:about|on|for)\s+(.+))?$/iu.exec(
      t,
    );
  if (m !== null) put({ who: m[1]!, what: '', form: 'feedback', asks: true, ...(m[2] !== undefined ? { purpose: m[2] } : {}) });
  // check with them that their day is still right
  m =
    /^(?:check|confirm|verify)\s+with\s+(.+?)\s+(?:that|whether|if)\s+(?:their|the)\s+(.+?)\s+(?:is|are)\s+(?:all\s+)?(?:still\s+)?(?:right|correct|up\s+to\s+date|current|valid|ok(?:ay)?|fine|the\s+same|accurate)\b.*$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[1]!, what: `their ${m[2]!}`, check: true, asks: true });
  // everyone needs to send us …
  m = re('^(.+?)\\s+(?:needs?|has|have|should|must|ought)\\s+(?:to\\s+)?(?:please\\s+)?(?=' + GIVE + '\\b)(.+)$').exec(t);
  if (m !== null && !/^(?:i|we|you|xo)$/i.test(m[1]!)) given(m[1]!.replace(/^(?:i|we)\s+(?:need|want)\s+/i, ''), m[2]!);
  // I need everyone to send me …
  m = re('^(?:(?:i|we)\\s+(?:still\\s+|also\\s+)?)?(?:need|want|would\\s+like)\\s+(.+?)\\s+to\\s+(?=' + GIVE + '\\b)(.+)$').exec(t);
  if (m !== null) given(m[1]!, m[2]!);
  // send everyone a form for …, a link to give us …
  m = re(
    '^(?:send|give|e-?mail|text)\\s+(.+?)\\s+(?:an?|the)\\s+(?:\\p{L}+\\s+)?(?:forms?|links?|pages?|questionnaires?|surveys?|poll)\\s+(?:(?:where|so)\\s+(?:that\\s+)?they\\s+can\\s+|to\\s+|for\\s+|that\\s+|asking\\s+(?:them\\s+)?(?:for\\s+)?|with\\s+)(.+)$',
  ).exec(t);
  if (m !== null) {
    const rest = m[2]!.replace(/^(?:collect|get|gather|ask(?:s|ing)?(?:\s+for)?|giving\s+us|fill(?:ing)?\s+in)\s+/i, '');
    if (re(`^${GIVE}\\b`).test(rest)) given(m[1]!, rest, { asks: true });
    else put({ who: m[1]!, what: rest });
  }
  // invite them to a party and ask if they are coming
  m =
    /^(?:invite|tell|remind|e-?mail|message|write\s+to|inform|thank)\s+(.+?)\s+(?:to|about|that|for)\s+(.+?)\s+and\s+ask\s+(?:them\s+)?(?:for\s+)?(.+)$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[1]!, what: m[3]!, ...(/^(?:the|our|an?|this|next|my)\s/i.test(m[2]!) ? { purpose: m[2]! } : {}) });
  // we have no address for some donors
  m =
    /^(?:we|i)\s+(?:(?:do\s+not|don['’]?t)\s+have|have\s+no|have\s+not\s+got|haven['’]?t\s+got|lack|are\s+missing)\s+(.+?)\s+(?:for|of|from)\s+(?:(?:some|half|most|many|several|a\s+(?:few|lot))\s+(?:of\s+)?)?([^,;]+)(?:[,;].*)?$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[2]!, what: m[1]!.replace(/^(?:any|the|an?)\s+/i, 'their ') });
  m = /^(?:update|refresh|check|confirm|verify)\s+(.+?)(?:['’]s|s['’])\s+(.+)$/i.exec(t);
  if (m !== null && !/\s(?:is|are)\s/i.test(m[2]!) && THEIRS.test(m[2]!)) put({ who: m[1]!, what: `their ${m[2]!}`, check: true });
  // check that everyone's address is still right
  m =
    /^(?:check|confirm|verify|make\s+sure|find\s+out)\s+(?:that\s+|whether\s+|if\s+|with\s+)?(.+?)(?:['’]s|s['’])\s+(.+?)\s+(?:is|are)\s+(?:all\s+)?(?:still\s+)?(?:right|correct|up\s+to\s+date|current|valid|ok(?:ay)?|the\s+same|accurate)\b.*$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[1]!, what: `their ${m[2]!}`, check: true });
  m = /^(?:check|confirm|update|refresh)\s+(?:the\s+)?(.+?)\s+(?:with|of)\s+(.+)$/i.exec(t);
  if (m !== null && THEIRS.test(m[1]!) && /^[^,]{1,60}$/.test(m[1]!)) put({ who: m[2]!, what: m[1]!, check: true });
  // fill in the gaps in the members list, find the missing phone numbers
  m =
    /^(?:fill(?:\s+in)?|complete|close)\s+(?:the\s+|all\s+(?:the\s+)?|any\s+)?(?:gaps?|blanks?|holes?|empty\s+(?:cells?|fields?|columns?)|missing\s+(?:details?|info(?:rmation)?|data|fields?|values?|bits))\s+(?:in|on|of|for|from)\s+(.+)$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[1]!, what: '', gaps: true });
  m =
    /^(?:get|find(?:\s+out)?|collect|chase|track\s+down|fill\s+in|complete|gather|ask\s+for|request)\s+(?:the\s+|all\s+(?:the\s+)?|any\s+|our\s+)?(?:missing|absent)\s+(.+?)(?:\s+(?:of|for|from|in|on)\s+(.+))?$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[2] ?? 'everyone', what: m[1]!, ...(m[2] === undefined ? { any: true as const } : {}) });
  // we're missing X from WHO; WHO still owes us X
  m = /^(?:i\s+am|i'?m|we\s+are|we'?re)\s+(?:still\s+)?(?:missing|waiting\s+(?:for|on))\s+(.+?)\s+(?:from|of|for)\s+(.+)$/i.exec(t);
  if (m !== null) put({ who: m[2]!.replace(SOME, ''), what: m[1]! });
  // do all of them still have the same number?
  m = /^do(?:es)?\s+(.+?)\s+still\s+have\s+the\s+same\s+(.+)$/i.exec(t);
  if (m !== null) put({ who: m[1]!, what: `their ${m[2]!}`, check: true, asks: true });
  // ask them to swap to Sunday, yes or no
  m = /^ask\s+(.+?)\s+to\s+(?!(?:send|give|tell)\b)(.+?),?\s+\(?yes\s+or\s+no\)?$/i.exec(t);
  if (m !== null) put({ who: m[1]!, what: `whether they can ${m[2]!}`, asks: true });
  m =
    /^(.+?)\s+(?:still\s+)?(?:owes?|(?:has|have)(?:n['’]?t|\s+not)(?:\s+yet)?\s+(?:given|sent|told|returned|handed|provided))\s+(?:us|me)\s+(.+?)(?:\s+yet)?$/i.exec(
      t,
    );
  if (m !== null) put({ who: m[1]!.replace(SOME, ''), what: m[2]! });
  // find out who can help on Sunday, whether the members want …
  m =
    /^(?:find\s+out|ask|i\s+(?:need|want)\s+to\s+know|we\s+(?:need|want)\s+to\s+know|know)\s+(?:from\s+(.+?)\s+)?((?:who|whether|if|what|when|how|which|where)\s+.+)$/i.exec(
      t,
    );
  if (m !== null) {
    const q = m[2]!;
    const who =
      /^(?:who|which)\s+(?:of\s+)?(?:(?:the|our|my|all)\s+)?(.*?)\s*\b((?:is|are|can|could|will|would|wants?|needs?|has|have|likes?|plans?|intends?|still)\b.+)$/i.exec(
        q,
      );
    if (who !== null)
      put({
        who: m[1] ?? (who[1] !== '' ? who[1]! : 'everyone'),
        what: `whether they ${who[2]!
          .replace(/^is\b/i, 'are')
          .replace(/^(want|need|like|plan|intend)s\b/i, '$1')
          .replace(/^has\b/i, 'have')}`,
        ...(m[1] === undefined && who[1] === '' ? { any: true as const } : {}),
      });
    else {
      // "whether the members want fish": they are who is asked
      const of =
        /^(whether|if|what|when|how(?:\s+many(?:\s+\p{L}+)?)?|which(?:\s+\p{L}+)?|where|what(?:\s+\p{L}+)?)\s+((?:the|our|my|all|every|each)\s+[\p{L}\s]+?|every(?:one|body))\s+((?:are|is|can|could|will|would|wants?|needs?|has|have|likes?|prefers?|wears?|plans?|do|does|thinks?|thought|still)\b.+)$/iu.exec(
          q,
        );
      if (of !== null)
        put({
          who: of[2]!,
          what: `${of[1]!} they ${of[3]!
            .replace(/^is\b/i, 'are')
            .replace(/^has\b/i, 'have')
            .replace(/^(want|need|like|prefer|wear|plan|think)s\b/i, '$1')}`,
        });
      else put({ who: m[1] ?? 'everyone', what: q, ...(m[1] === undefined ? { any: true as const } : { asks: true as const }) });
    }
  }
  // GET … from WHO, WHO's …
  m = re(
    `^(?:(?:i|we)\\s+(?:still\\s+|also\\s+)?(?=need|want|require))?(${GET})\\s+(?!(?:me|us|rid|ready|back|access|started|going|in\\s+touch)\\b)(.+)$`,
  ).exec(t);
  if (m !== null) {
    const verb = m[1]!.toLowerCase();
    const rest = m[2]!;
    for (const c of cuts(rest, /\s+(?:from|off|out\s+of)\s+/).reverse()) put({ who: c.b, what: c.a });
    const weak = /^(?:get|find|need|want|fetch|compile)$/.test(verb);
    const p = /^(.+?)(?:['’]s|s['’])\s+(?!(?:not|been|ok|okay|all)\b)(.+)$/i.exec(rest);
    if (p !== null && !/\s(?:from|of)\s/i.test(p[1]!))
      put({ who: `${p[1]!}${/s['’]\s/i.test(rest.slice(p[1]!.length, p[1]!.length + 3)) ? 's' : ''}`, what: `their ${p[2]!}` });
    for (const c of cuts(rest, /\s+(?:of|for)\s+(?=(?:all|every|each|the|our|my|everyone|everybody|whoever)\b)/).reverse())
      put({
        who: c.b,
        what: c.a,
        ...(weak && !NOT_YET.test(c.b) && !IMPLIED.test(c.b)
          ? { look: rest.slice(c.a.length).trim().startsWith('of') ? ('all' as const) : ('full' as const) }
          : {}),
      });
  }
  return out;
}

const OPEN_FORM =
  /^(?:(?:make|create|set\s+up|build|start|open|put\s+together|give\s+(?:me|us)|i\s+(?:need|want)|we\s+(?:need|want)|need|want|prepare|design|generate|get\s+(?:me|us))\s+(?:me\s+|us\s+)?(?:up\s+)?(?:(?:an?|the|one|some)\s+)?|(?:an?|one)\s+)(?:(?:simple|quick|short|online|small|nice|new|public|little)\s+)*(.*?)\b(sign-?\s?ups?(?:\s+(?:form|sheet|page|link|list))?|registration(?:\s+(?:form|page|link|sheet))?|rsvps?(?:\s+(?:form|page|link))?|surveys?|polls?|questionnaires?|(?:booking|order|contact|feedback|application|enquiry|inquiry|entry|request|intake|consent|volunteer|waiting\s+list)\s+(?:form|page|link|sheet)|(?:web\s*)?forms?|links?(?=\s+(?:where|for|so|that|to|anyone|people)\b)|pages?(?=\s+(?:where|so\s+(?:that\s+)?people|anyone|people|to\s+(?:collect|sign))\b))\b(.*)$/i;
const LET_PEOPLE =
  /^(?:let|allow)\s+(people|anyone|anybody|visitors|customers|guests|the\s+public|everyone|everybody)\s+(?:to\s+)?(sign\s+up|register|rsvp|book|apply|order|enter|leave\s+(?:us\s+)?(?:feedback|a\s+review)|give\s+(?:us\s+)?feedback|tell\s+us|send\s+us|put\s+(?:their|down)\s+names?(?:\s+down)?)\b(.*)$/i;

/** One link that anybody may open: a sign-up, a survey, a form. */
function openForm(t: string): { readonly kind: string; readonly rest: string; readonly pre: string } | undefined {
  const l = LET_PEOPLE.exec(t);
  if (l !== null)
    return {
      kind: /feedback|review/i.test(l[2]!) ? 'feedback' : /tell|send/i.test(l[2]!) ? 'form' : 'sign-up',
      rest: /^(?:tell|send)/i.test(l[2]!) ? ` with ${l[3]!.trim()}` : l[3]!,
      pre: '',
    };
  const m = OPEN_FORM.exec(t);
  if (m === null) return undefined;
  // "a link where people can sign up for the raffle": what they do there says what it is
  const does =
    /^\s*(?:(?:where|so|that|for)\s+(?:that\s+)?)?(?:people|they|anyone|anybody|customers|visitors|guests|everyone)?\s*(?:can\s+|could\s+|to\s+)*(sign\s+up|register|rsvp|book|apply|order|leave\s+(?:us\s+)?(?:feedback|a\s+review)|give\s+(?:us\s+)?feedback|put\s+(?:down\s+)?(?:their\s+)?names?(?:\s+down)?)\b(.*)$/i.exec(
      m[3]!,
    );
  if (does !== null)
    return {
      kind: /feedback|review/i.test(does[1]!) ? 'feedback' : /sign|regist|rsvp|book|name/i.test(does[1]!) ? 'sign-up' : 'form',
      rest: does[2]!,
      pre: m[1]!.trim(),
    };
  return { kind: m[2]!, rest: m[3]!, pre: m[1]!.trim() };
}
const TOPIC =
  /^\s*(?:for|to|about|at|on)\s+(?!(?:collect|get|gather|ask|find|fill|give|tell|sign)\b)(.+?)(?=\s*(?:[:,;-]\s|\bwith\b|\basking\b|\bthat\s+(?:asks|collects|gets)\b|\bwhere\b|\bto\s+(?:collect|get|gather|ask|find|give|fill)\b|\bincluding\b|$))/i;
const FIELDS =
  /(?:\s*:|(?:^|\s|[,;-])\s*(?:with(?:\s+(?:fields?|questions?|columns?)\s+(?:for|about))?|asking(?:\s+(?:for|about|them))*|that\s+(?:asks|collects|gets|takes)(?:\s+(?:for|about))?|(?:where|so)\s+(?:that\s+)?(?:they|people|anyone|customers|guests)\s+(?:can\s+)?(?:give|leave|enter|put|say|tell\s+us|fill\s+in|choose|pick|write)(?:\s+(?:us|in|down))?|(?:\p{L}+\s+)?(?:can\s+)?(?:use\s+)?(?:to\s+)?(?:tell|give|let)\s+us(?:\s+(?:about|know))?|to\s+(?:collect|get|gather|ask(?:\s+for)?|find\s+out|give\s+us|fill\s+in)|including|[-–]))\s+(.+)$/iu;

const PURPOSE = /\s+(?:for|before|ahead\s+of|in\s+time\s+for)\s+((?:the|our|this|next|my|a)\s+(?:(?!\sand\s)[^,;])+)$/i;
const BECAUSE = /[\s,]+(?:so\s+(?:that\s+)?(?:we|i|they)\b|because\b|as\s+(?:we|i)\b|since\s+(?:we|i)\b|in\s+order\s+to\b).*$/i;
const INTO =
  /(?:[\s,;]+(?:and|then)\s+(?:then\s+|also\s+)?|\s*[,;]\s*)(?:put|add|save|store|write|enter|fill|update|record)\b[^,;]*\b(?:list|sheet|table|spreadsheet|file|columns?|rows?|it\s+in|them\s+in|there|xo)\b[^,;]*$/i;
const TELL = /[\s,;]*(?:\b(?:and|then)\s+)*\b(?:let\s+me\s+know|tell\s+me|inform\s+me|show\s+me|give\s+me\s+a\s+list)\b[^;]*$/i;
const LATER = /[\s,;]+(?:and\s+)?then\s+(.+)$/i;

const mailOf = (d: Dataset): boolean => columnFacts(d).some((f) => f.email >= 0.5);
const labelStems = (d: Dataset): string[] => stemsOf(d.label).filter((w) => w.length > 2);

interface Who {
  readonly about?: string;
  readonly lists?: readonly string[];
  readonly where: readonly Cond[];
  readonly top?: Want['top'];
  readonly left: readonly string[];
  readonly score: number;
  /** A list, or some of its rows, was named. */
  readonly known: boolean;
}
/** Which people are meant: a list by its name, a value in it, or everybody of the one list that fits what is asked. */
function whoIn(said: string, what: string, ws: PlanWorkspace, o: ReadGatherOptions): Who {
  const who = squeeze(
    said
      .replace(NOT_YET, '')
      .replace(IMPLIED, '')
      .replace(/^(?:all\s+(?:of\s+)?|each\s+of\s+|every\s+one\s+of\s+)(?=(?:the|our|my|these|those)\b)/i, ''),
  );
  const datasets = o.about === undefined ? ws.datasets : ws.datasets.filter((d) => d.id === o.about);
  const here: PlanWorkspace = { ...ws, datasets };
  if (datasets.length === 0) return { where: [], left: [], score: 0, known: GENERIC.test(who) };
  if (GENERIC.test(who) || who === '' || (o.about !== undefined && GENERIC.test(who))) {
    const words = thingsIn(what);
    const ranked = datasets
      .map((d) => {
        const facts = columnFacts(d);
        const hits = words.filter((w) => columnFor(w.replace(/^(?:their|his|her|the|an?|any|its)\s+/i, ''), facts) !== undefined).length;
        // a list of singers whose rows are singers is one of people
        const named = labelStems(d).some((w) => facts.some((f) => f.email < 0.5 && f.distinct >= 0.5 && stemsOf(f.header).join(' ') === w))
          ? 1
          : 0;
        return {
          d,
          n:
            hits * 3 +
            (mailOf(d) ? 2 : 0) +
            named +
            (labelStems(d).some((w) => PERSON.has(w)) ? 1 : 0) +
            (facts.some((f) => /\b(?:name|person|contact|first)\b/i.test(f.header)) ? 1 : 0),
        };
      })
      .sort((a, b) => b.n - a.n);
    const top = ranked[0]!;
    // nobody said which: with several lists of people that fit about as well, it is asked
    const near = ranked.filter((r) => r.n >= top.n - 1 && mailOf(r.d) === mailOf(top.d));
    return { about: top.d.id, ...(near.length > 1 ? { lists: near.map((r) => r.d.id) } : {}), where: [], left: [], score: 1, known: true };
  }
  const r = readWant(`email ${who.replace(/^(?:every|each)\s+(?=\p{L})/iu, 'every ')}`, here, o.timezone ?? 'UTC', o.today);
  const d = datasets.find((x) => x.id === r.want?.about);
  if (r.want === undefined || d === undefined)
    return {
      ...(datasets.length === 1 ? { about: datasets[0]!.id } : { lists: datasets.slice(0, 6).map((x) => x.id) }),
      where: [],
      left: [who],
      score: 0,
      known: false,
    };
  const label = stemsOf(who).some((w) => labelStems(d).includes(w));
  // "the guests" of a list of bookings: a column of it is called that
  const heads = columnFacts(d).map((f) =>
    stemsOf(f.header).filter((w) => w.length > 1 && !(f.email >= 0.5 && /^(?:e|e-?mail|mail|address)$/.test(w))),
  );
  const calls = stemsOf(who).some((w) => w.length > 2 && heads.some((h) => h.length <= 2 && h.includes(w)));
  const score =
    (label ? 3 : 0) + (calls && !label ? 1 : 0) + (r.want.where.length > 0 ? 2 : 0) + (r.sure === true ? 1 : 0) - r.unused.length;
  return {
    about: d.id,
    ...(r.about !== undefined && r.about.length > 1 ? { lists: r.about.map((x) => x.id) } : {}),
    where: r.want.where,
    ...(r.want.top !== undefined ? { top: r.want.top } : {}),
    left: r.unused,
    score: Math.max(score, 0.5),
    known: label || r.want.where.length > 0 || calls,
  };
}

/** A request to get something from people, or nothing where it is none. */
export function readGather(text: string, ws: PlanWorkspace, o: ReadGatherOptions): ReadGather | undefined {
  let t = squeeze(text.normalize('NFKC').replace(/[“”]/g, '"')).replace(/[.!\s]+$/, '');
  if (t.length > 800 || t.length < 8) return undefined;
  if (t.replace(FETCH, '').length >= 8) t = t.replace(FETCH, '');
  // a question about what is here is no request to ask anybody
  if (/\?\s*$/.test(t) && !/^(?:can|could|would|will)\s+(?:you|we|xo|every(?:one|body)|all|each)\b/i.test(t)) return undefined;
  t = t.replace(/\?\s*$/, '').replace(POLITE, '');
  t = t.replace(PLEASE, '').replace(/^(?:can|could|would|will)\s+(?=(?:every(?:one|body)?|all|each|the|our|my)\b)/i, '');
  // "hoodie sizes from class 3b, S to XL"
  const sized = /[\s,(]+(?:from\s+)?(XXS|XS|S|M)\s*(?:to|-|–|up\s+to|through)\s*(L|XL|XXL|3XL|2XL)\)?(?=$|[\s,.;])/.exec(t);
  if (sized !== null) t = t.replace(sized[0], ' ').trim();
  const doubts: string[] = [];
  // more than one sentence: the first that asks for something, and what the others say of days and reminders
  const sentences = t.split(/(?<=[^\s.]{3})[.!]\s+(?=\p{Lu})/u);
  if (sentences.length > 1) {
    const k = sentences.findIndex((s) => splitsOf(s.replace(POLITE, '')).length > 0 || openForm(s.replace(POLITE, '')) !== undefined);
    if (k < 0) return undefined;
    const more = sentences.filter((_s, i) => i !== k).join('. ');
    t = sentences[k]!.replace(POLITE, '');
    const w = byWhen(t, o.today) === undefined ? byWhen(more, o.today) : undefined;
    const r = remindIn(more);
    if (w !== undefined) t = `${t} ${w.said.trim()}`;
    if (r !== undefined) t = `${t}${/^[\s,]/.test(r.said) ? '' : ', '}${r.said}`;
    const rest = squeeze((w !== undefined ? more.replace(w.said, ' ') : more).replace(r?.said ?? '\u0000', ' ')).replace(
      /^[\s.,;]+|[\s.,;]+$/g,
      '',
    );
    if (/\p{L}{3}/u.test(rest.replace(/\b(?:i|we|need|want|it|this|that|them|is|are)\b/gi, ''))) doubts.push(rest);
  }
  const remind = remindIn(t);
  if (remind !== undefined) t = t.replace(remind.said, '');
  t = t.replace(TELL, '').replace(INTO, '').replace(BECAUSE, '');
  const later = LATER.exec(t);
  if (later !== null) {
    doubts.push(later[1]!);
    t = t.replace(LATER, '');
  }
  const by = byWhen(t, o.today);
  if (by !== undefined) t = squeeze(t.replace(by.said, ' '));
  t = t.replace(/[\s,;.]+$/, '');
  const base = {
    ...(by !== undefined && by.day >= o.today ? { until: by.day } : {}),
    ...(remind?.days !== undefined ? { again: remind.days } : {}),
  };

  const form = openForm(t);
  if (form !== undefined) {
    const f = FIELDS.exec(form.rest);
    const topicOf = TOPIC.exec(f === null ? form.rest : form.rest.slice(0, f.index + 1));
    const purpose = squeeze(topicOf?.[1] ?? form.pre.replace(/\b(?:sign-?up|customer|public)\b/gi, '')).replace(/[\s,:;-]+$/, '');
    const fields = f === null ? [] : thingsIn(f[1]!);
    const read = asksOf(fields, undefined);
    let asks = [...read.asks];
    const kind = FORMS.find(([re]) => re.test(`${form.pre} ${form.kind}`))?.[1] ?? [];
    if (asks.length === 0) {
      // "rate it from 1 to 5", "out of ten": the marks they said, in place of our words for it
      const marks = /\b(?:(?:from\s+)?(?:1|one)\s*(?:to|-|–)\s*|out\s+of\s+)(5|five|10|ten)\b/i.exec(t)?.[1];
      const to = marks === undefined ? 0 : /^(?:10|ten)$/i.test(marks) ? 10 : 5;
      asks = kind.map((x, i) => ({
        ...x,
        id: `a${i + 1}`,
        ...(to > 0 && x.kind === 'choice' ? { choices: Array.from({ length: to }, (_x, k) => String(k + 1)) } : {}),
      }));
    }
    // "a form" for nobody knows what: XO has nothing to put on it
    if (asks.length === 0) return undefined;
    // a sign-up without a name is a list of nobody
    if (
      !asks.some((a) => /\bnames?\b/i.test(a.title)) &&
      !/\b(?:survey|poll|feedback|questionnaire)\b/i.test(form.kind) &&
      !/\banonym/i.test(t)
    )
      asks = [{ id: 'a0', title: 'Name', question: 'Your name', kind: 'text' as const }, ...asks]
        .slice(0, GATHER_LIMITS.asks)
        .map((a, i) => ({ ...a, id: `a${i + 1}` }));
    return {
      mode: 'open',
      name: (purpose !== '' ? upper(purpose.replace(/^(?:the|our|my|an?)\s+/i, '')) : upper(form.kind)).slice(0, 80),
      asks,
      refused: read.refused,
      where: [],
      ...base,
      ...(purpose !== '' ? { purpose } : {}),
      doubts,
    };
  }

  const d0 = (w: Who) => {
    const d = ws.datasets.find((y) => y.id === w.about);
    return d === undefined ? undefined : columnFacts(d);
  };
  const tried = splitsOf(t)
    .map((s, i) => {
      const purpose = PURPOSE.exec(s.what);
      const things = thingsIn(
        purpose !== null && !WH.test(s.what) && s.what.replace(PURPOSE, '').trim() !== '' ? s.what.replace(PURPOSE, '') : s.what,
      );
      const of = PURPOSE.exec(s.who);
      const plainWho = of !== null ? s.who.replace(PURPOSE, '') : s.who;
      const who = whoIn(plainWho, s.what, ws, o);
      const good = things.filter((x) => DETERMINED.test(x) || turned(x) !== undefined).length;
      // "to come at eight", "to call me": something to do, and nothing to give
      const points =
        who.score * 2 +
        (things.length === 0 ? 0 : (good / things.length) * 2) -
        i * 0.1 -
        (/\b(?:for|from|to|of|and)\s*$/i.test(plainWho) ? 5 : 0) -
        (/\s(?:for\s+(?:their|an?|any)|to\s+(?!be\b)\p{L}+)\b/iu.test(plainWho) ? 3 : 0) -
        // "the certificate from everyone" names nobody: whoever comes after "from" does
        (/\s(?:from|off)\s+(?:all|every|each|the|our|my|every(?:one|body)|any(?:one|body))\b/i.test(plainWho) ? 5 : 0) -
        (/^(?:me|us|it)$/i.test(plainWho) ? 9 : 0);
      // something that is given: theirs, a file, a number, a day, a column of the list; "the trip" is none of these
      const strong = things.some(
        (x) =>
          turned(x) !== undefined ||
          /\([^)]*\)$|\bsizes?$/i.test(x) ||
          /\b(?:their|his|her|any(?:thing)?|proof|photos?|pictures?|cop(?:y|ies))\b/i.test(x) ||
          (kindOf(x) !== 'text' && !MONEY.test(x)) ||
          (d0(who) !== undefined && columnFor(x, d0(who)!) !== undefined),
      );
      return { s, things, strong, who, purpose: (s.purpose ?? purpose?.[1] ?? of?.[1])?.trim(), points };
    })
    .filter((x) => x.s.gaps === true || x.s.form !== undefined || x.things.length > 0)
    .filter((x) => x.things.length === 0 || !x.things.every((y) => MONEY.test(y)))
    .filter((x) => !/,/.test(x.s.who) && x.s.who.length <= 120)
    // who is meant is known, or it is said in as many words that somebody is to be asked
    .filter((x) =>
      x.who.known
        ? x.strong || x.s.asks === true || x.s.gaps === true
        : x.s.asks === true && (x.strong || x.s.form !== undefined) && /^(?:the|our|my|all|every|each|these|those)\s+\p{Ll}/u.test(x.s.who),
    )
    .sort((a, b) => b.points - a.points);
  const x = tried[0];
  if (x === undefined || x.points < 0) return undefined;
  const d = ws.datasets.find((y) => y.id === x.who.about);
  if (x.s.gaps === true) {
    if (d === undefined) return undefined;
    const asks = gapsOf(d).map((f, i) => asksOf([f.header], d).asks.map((a) => ({ ...a, id: `a${i + 1}` }))[0]!);
    if (asks.length === 0) return undefined;
    return {
      mode: 'list',
      name: nameOf(asks),
      asks: asks.slice(0, GATHER_LIMITS.asks),
      refused: [],
      about: d.id,
      ...listsOf(x.who),
      where: x.who.where,
      ...base,
      doubts: [...doubts, ...x.who.left],
    };
  }
  const read0 = asksOf(x.things, d, { check: x.s.check === true });
  const SIZE = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  const at = (s: string) => SIZE.indexOf(s.replace('2XL', 'XXL'));
  const read =
    x.s.form !== undefined
      ? { asks: (FORMS.find(([re]) => re.test(x.s.form!))?.[1] ?? []).map((f, i): Ask => ({ ...f, id: `a${i + 1}` })), refused: [] }
      : sized === null
        ? read0
        : {
            ...read0,
            asks: read0.asks.map((a) =>
              a.kind === 'choice' && /\bsizes?\b/i.test(a.title) ? { ...a, choices: SIZE.slice(at(sized[1]!), at(sized[2]!) + 1) } : a,
            ),
          };
  if (read.asks.length === 0 && read.refused.length === 0) return undefined;
  // "get the phone numbers of all members": the list has them, and that is a look at it
  if (x.s.look !== undefined) {
    const facts = d === undefined ? [] : columnFacts(d);
    const whole = (a: Ask) =>
      a.column !== undefined && (x.s.look === 'all' || (facts.find((f) => f.header === a.column)?.filled ?? 1) >= 0.9);
    if (d === undefined || read.asks.every(whole)) return undefined;
  }
  return {
    mode: 'list',
    name: nameOf(read.asks),
    asks: read.asks,
    refused: read.refused,
    ...(d !== undefined ? { about: d.id } : {}),
    ...listsOf(x.who),
    where: x.who.where,
    ...(x.who.top !== undefined ? { top: x.who.top } : {}),
    ...base,
    ...(x.purpose !== undefined && x.purpose !== '' ? { purpose: x.purpose } : {}),
    ...(x.s.check === true ? { check: true as const } : {}),
    doubts: [...doubts, ...x.who.left],
  };
}
const listsOf = (w: Who): { readonly lists?: readonly string[] } => (w.lists !== undefined && w.lists.length > 1 ? { lists: w.lists } : {});
const EMPTY = /^\s*(?:-|—|n\/a|none|\?|tbc|tba|unknown|missing)?\s*$/i;
export const isGap = (v: string | undefined): boolean => v === undefined || EMPTY.test(v);
/** Columns filled in for some and not for others, and those that nobody has filled in yet, but for what the office notes down itself. */
export function gapsOf(d: Dataset): ColumnFact[] {
  return columnFacts(d).filter((f) => {
    const v = d.values[f.key] ?? [];
    const open = v.filter((x) => isGap(x.value)).length;
    return open > 0 && (v.length - open >= Math.max(1, v.length * 0.2) || (open === v.length && !OURS.test(f.header)));
  });
}
