/**
 * ADR 0172 — is something to be kept track of, and what is it about? "Make me a tracker for repairs", "keep an eye on which rooms still have to be painted", "we have
 * 14 laptops and never know who has which one", "customers keep asking how far their order is". Where the words only hint at it, it is offered once nothing else
 * knew what to do with them.
 */
import { PLAIN, TRAIL, USUAL, type Usual } from './lexicon/usual.js';
import type { Found } from './model.js';
import { cap, listOf, low, plural, singular, squash } from './names.js';
import { fieldFrom, PAIN, FOLKS, restOf, SECRET, stagesFrom, trackFrom, usualFor, type Rest } from './read.js';

const POLITE =
  "(?:(?:please|hi|hey|hello|ok(?:ay)?|so|now|xo|also|and)[,!]?\\s+)*(?:(?:can|could|would) (?:you|we|i|xo)(?: please)?(?: help (?:me|us)(?: to)?)?\\s+|(?:i|we)(?:'d| would)(?: really)? like (?:you )?(?:to )?|(?:i|we)(?:'d)? (?:really )?(?:want|need|have|would like) (?:you )?to\\s+|(?:i|we) (?:need|want|could use|would like) (?:something|a way|some way|help|somebody) (?:to|that (?:can|will|helps us)|with which (?:we|i) can)\\s+|help (?:me|us)(?: to)? |let'?s |(?:our|my|the) \\p{L}+ (?:wants?|needs?|would like) to\\s+|(?:i|we) (?:have been|am|are) (?:trying|asked) to\\s+)?(?:(?:have|get)\\s+)?(?:please\\s+)?";
const ADJ =
  '(?:(?:simple|small|little|easy|basic|quick|shared|good|proper|better|clear|nice|new|one|single|central|digital|online|running|team|lightweight|kanban|visual|live|tiny|weekly|daily|short)\\s+(?:and\\s+)?)*';
const STRONG =
  '(?:tracker|trello(?: board)?|notion(?: page| table| database)?|airtable|monday board|tracking (?:sheet|list|table|board|tool|system)|kanban(?: board)?|crm|log ?book|log|register|registry|pipeline|backlog|waiting list|wait ?list|wish ?list|inventory(?: list)?|board|(?:suggestions?|ideas?|feedback|complaints?|questions?) box|(?:complaints?|visitors?|guest|order|log|accident) book|(?:tracking|status|project) (?:sheet|list|table|page)|waitlist|stock list)';
const WEAK = '(?:list|table|overview|place|system|app|tool|sheet|spreadsheet|database|form|page|link|portal|way|something|record)';
const MAKE =
  '(?:make|create|build|set (?:me |us )?up|setup|start(?: up)?|open|give|get|draw up|put together|design|need|want|have|use|do with|is there|looking for|add|could use)(?:\\s+(?:me|us))?(?:\\s+(?:up\\s+)?with)?';
const A = '(?:an?|the|our|my|some(?: kind of)?|one|something like(?: an?)?)';
const FOLLOW =
  '(?:keep(?:ing)? track of|track(?:ing)?|(?:start(?:ing)? )?tracking|keep(?:ing)? tabs on|keep(?:ing)? (?:an|a close|a|one) eye on|stay(?:ing)? on top of|keep(?:ing)? on top of|keep(?:ing)? up with|monitor(?:ing)?|see(?= (?:where|how far) (?:each|every|all|our)\\b))';
const HEAD: readonly RegExp[] = [
  // "make me a tracker for repairs", "I need a simple CRM for our wholesale customers", "a board for campaign ideas"
  new RegExp(`^${POLITE}(?:(?:i|we)(?:'m| am| are)?\\s+)?(?:${MAKE}\\s+)?${A}\\s+${ADJ}(?<before>(?:[\\p{L}'-]+\\s+){0,3}?)(?<noun>${STRONG})\\b(?<rest>.*)$`, 'isu'),
  // "a table where we can see …", "a system to manage …", "a place for all our contracts"
  new RegExp(`^${POLITE}(?:(?:i|we)(?:'m| am| are)?\\s+)?(?:${MAKE}\\s+)?(?:${A}\\s+|(?=something\\b))${ADJ}(?<before>(?:[\\p{L}'-]+\\s+){0,3}?)(?<noun>${WEAK})\\s+(?:(?:where|in which)\\s+(?:we|i|you|everybody|everyone|the team)\\s+(?:can\\s+)?(?:see|note(?: down)?|write down|put down|jot down|put|keep|store|collect|list|log|keep track of|track|enter|record)|to (?:keep track of|track|log|follow(?: up (?:on|with))?|note(?: down)?|record|manage|see|(?:keep|collect|store|save|put|gather) (?=(?:all|our|my|every)\\b))|for (?:tracking|keeping track of|logging|managing|following|recording)|that (?:tracks|keeps track of|shows)|(?<=(?:place|system|app|tool|database)\\s)for (?=(?:all|our|my|every|the)\\b))\\b(?<rest>.*)$`, 'isu'),
  // "keep track of …", "keep an eye on …", "keep a list of …"
  new RegExp(`^${POLITE}(?:start(?:ing)? to )?(?<noun>${FOLLOW}|(?:keep(?:ing)?|start(?:ing)?) (?:an?|the|a running|one)\\s+${ADJ}(?:list|log|record|register|overview|track) (?:of|about|on|for))\\b(?<rest>.*)$`, 'isu'),
  // "our lost luggage cases need tracking: passenger, flight"
  new RegExp(`^(?:(?:all|our|my|the)\\s+)*(?<before>(?:[\\p{L}'-]+\\s+){1,5}?)(?:needs?|has|have) (?<noun>tracking|to be (?:tracked|kept track of|logged)|a tracker|a board)\\b(?<rest>.*)$`, 'isu'),
  // "Repairs tracker: customer, item, status"; "tracker: lost property"; "Kanban board for the summer campaign"
  new RegExp(`^${ADJ}(?<before>(?:[\\p{L}'-]+\\s+){0,3}?)(?<noun>tracker|(?:tracking|status) (?:sheet|list|table)|kanban(?: board)?|crm|log ?book|pipeline|waiting list|board|inventory|register|backlog|log|wish ?list)\\b(?<rest>(?:\\s*[:–-]\\s|\\s+(?:for|with|of)\\b).*)$`, 'isu'),
]; // prettier-ignore
/** "Log every call", "follow 30 properties through …", "manage our bookings". */
const MAYBE = new RegExp(`^${POLITE}(?<noun>log|record|register|manage|organi[sz]e|follow(?: up on)?|note(?: down)?|write down|collect|gather)\\s+(?<rest>.+)$`, 'isu'); // prettier-ignore
const VERBS =
  '(?:report|request|ask (?:for|us for)|submit|suggest|send (?:in|us)|enter|hand in|propose|tell us (?:about|of|when|if|that)|let us know (?:about|when|if|that)|sign up for|apply for|put(?: in| down)?|write down|leave|book|reserve)';
const DOOR: readonly RegExp[] = [
  new RegExp(`^${POLITE}(?:i want |we want |i'd like )?${FOLKS}(?:\\s+\\p{L}+)?\\s+(?:should|can|could|need to|must|to|have to|want to|needs? (?:a|some) (?:place|way|form|page|spot) (?:to|where they can))(?:\\s+be able to)?\\s+(?:easily\\s+)?(?<verb>${VERBS})\\s+(?<rest>.+)$`, 'isu'),
  new RegExp(`^${POLITE}(?:give|offer)\\s+(?:our |the |all )?${FOLKS}(?:\\s+\\p{L}+)?\\s+(?:a|an|some|one)\\s+(?:\\p{L}+\\s+)?(?:way|place|form|page|link|spot)\\s+(?:to|where they can)\\s+(?<verb>${VERBS})\\s+(?<rest>.+)$`, 'isu'),
  new RegExp(`^${POLITE}(?:let|have|allow|get)\\s+(?:our |the |all )?${FOLKS}(?:\\s+\\p{L}+)?\\s+(?:to\\s+)?(?:easily\\s+)?(?<verb>${VERBS})\\s+(?<rest>.+)$`, 'isu'),
  new RegExp(`^${POLITE}(?:${MAKE}\\s+)?${A}\\s+${ADJ}(?:form|page|place|link|way|board|list|tool|app|system|portal|box|website)\\s+(?:where|for|so that|through which|on which|with which|in which)\\s+${FOLKS}(?:\\s+\\p{L}+)?\\s+(?:can|could|to|may)\\s+(?<verb>${VERBS})\\s+(?<rest>.+)$`, 'isu'),
]; // prettier-ignore
const WATCHES = new RegExp(`^${POLITE}${FOLLOW}\\b`, 'iu');
const MADE = new RegExp(`^${POLITE}(?:(?:i|we)(?:'m| am| are)?\\s+)?${MAKE}\\s`, 'isu');
/** Figures, watches, plans and letters: other parts of XO do those. */
const NOT =
  /\b(?:every (?:day|week|month|morning|monday|tuesday|wednesday|thursday|friday)|tell me when|let me know when|alert me|remind|chase|e-?mail|warn (?:me|us)|notify|before (?:we|i|it) runs? out|send (?:me|them|everyone|an?)\b|write (?:me|a|an|to)|below \d|above \d|over \d|under \d|chart|graph|plot(?! numbers?\b)|per (?:month|week|day)|by month|by week)\b/i;
/** A trail of one figure over time. */
const FIGURE =
  /^\W*(?:all |our |my |the )*(?:(?:total|daily|weekly|monthly|yearly)\s+)*(?:sales|revenue|turnover|profit|takings|traffic|page ?views|conversion|website visitors|footfall|kpis?|performance|progress|growth|results|time|spending against|budget)\b/i;

/** "How many steps I walk each day", "my weight": one figure, again and again. */
const TRAILS =
  /^(?:how (?:many|much) (?<of>\p{L}+(?: \p{L}+)?) (?:i|we|he|she|they) \p{L}+(?: (?:each|every|a|per) \p{L}+)?|(?:my|our|the|his|her) (?:daily |own |body )?(?<own>weight|steps|sleep|heart rate|resting pulse|pulse|blood pressure|blood sugar|calories|water intake|mileage|meter readings?|electricity use|fuel use|temperatures?|heating|rainfall|savings))\s*(?:each|every|per|over)?\s*(?:day|week|month|morning|evening|night|time)?\s*$/iu;
const NUM = "(?:\\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|thirty|fifty|a dozen|dozens of|a few|several|many|lots of|some|so many)"; // prettier-ignore
const NOUN = "[\\p{L}'-]+(?: [\\p{L}'-]+)?";
/** What it hurts with, where nobody asked for a list: "our keys keep disappearing", "customers always ask where their order is". */
const HURTS: readonly RegExp[] = [
  new RegExp(`\\b${FOLKS}(?:\\s+\\p{L}+)?\\s+(?:(?:keep|always|constantly|often|all) )*(?:ask(?:ing|s)?|want to know|call(?:ing|s)?(?: to ask)?|phon(?:e|ing)|writ(?:e|ing))\\b.{0,24}?\\b(?:how far|where|when|if|whether|what happened (?:to|with))\\s+(?:their|the|an?|his|her)\\s+(?<of>\\p{L}+(?: \\p{L}+)?)\\s+(?:is|are|will|has|have|stands?|comes?|gets?)\\b`, 'iu'),
  new RegExp(`\\b(?:chasing|juggling|get|receive|dealing with|talking to|waiting for|working on|looking after|responsible for|in charge of|have|got|own|manage|run|lend(?: out)?|look after)\\s+(?:${NUM}|our|all our|all the|the)\\s+(?<of>${NOUN}?)(?=\\s+(?:for|in|at|on|from|and|to|that|which|who|here|out)\\b|[.,;!?]|$)`, 'iu'),
  new RegExp(`\\b(?:our|my|the|these|all)\\s+(?<of>${NOUN}?)\\s+(?:always|constantly|often|keep|keeps|get|gets|are|is|go|goes|end up)\\b`, 'iu'),
]; // prettier-ignore
const LOSES =
  /\b(?:who has (?:which|what|our|the|it|one)|who (?:borrowed|took|got) (?:which|what|our|the)|los(?:e|ing) (?:the thread|track|sight|half|some|many|most|a lot)|lost (?:the thread|track)|(?:keep|keeps|always) (?:disappearing|vanishing|going missing|getting (?:lost|forgotten))|go(?:es)? missing|stay on top of|keep(?:s|ing)? asking|always ask|slip(?:s|ping)? (?:through|my mind)|forget(?:ting)? (?:who|what|which|where|half)|can't keep up|no overview|don't have an overview)\b/i;
const SUBJECT = /^(?:thing|stuff|time|problem|question|moment|day|week|team|office|house|mind|head|way|lot|people)s?$/i;
const CUT =
  /\s*(?::|;|\n|\(|\s[–—-]\s|,?\s+(?:with|showing|including|incl\.?|containing|and (?:see|show|note)|through|which go(?:es)? through|that go(?:es)? through|going (?:through|from)|from (?=(?:the )?\p{L}+(?:\s\p{L}+){0,2} to\b)|so (?:that )?(?:nothing|we|i|nobody|it|they)|by (?:stage|status)|as (?:a|an)|and (?:their|its|his|her|the) (?:status|stage)|and (?:then )?(?:follow|check|track|watch|look up|find out|know)\b|and (?:how far|where|what|who|when|which|why|whether|by when)\b)|[.!?](?:\s|$))/iu;
const TRIM_NAME = (s: string): string =>
  squash(s)
    .replace(/^[?!.,;:\s–—-]+/, '')
    .replace(/^(?:the\s+)?(?:status|state|progress|follow[- ]?up|course|whereabouts) (?:of|on)\s+/i, '')
    .replace(/,.*$/s, '')
    .replace(
      /^(?:of|for|on|about|to|with|all|every|each|any|the|our|my|your|their|these|those|new|incoming|open|different|various|some|a|an|which|what)\s+/i,
      '',
    )
    .replace(/^(?:of|for|all|the|our|my|new|incoming|open|different|every)\s+/i, '')
    .replace(/\s+(?:that|which|who|whom|where|when|we|i|you|they|people|somebody|someone|and when|and who)\s+.*$/i, '')
    .replace(
      /\s+(?:please|thanks|properly|better|somehow|for me|for us|here|at the moment|right now|(?:all )?in one place|somewhere|online|centrally)$/i,
      '',
    )
    .replace(/[,.:;!?\s]+$/, '')
    .trim();
export interface Wanted {
  readonly read: Found;
  /** The words themselves ask for it. */
  readonly sure: boolean;
  /** What it is about is kept nowhere in XO: passwords and the like. */
  readonly no?: true;
}
const MASS =
  /^(?:maintenance|hiring|recruiting|recruitment|feedback|funding|equipment|inventory|stock|furniture|insurance|content|spending|mileage|leave|leaving|time off|time|crm|pipeline|support|costs|people|staff|new business|damage)$/i;
/** Before a noun these say nothing of what it is about: "a project tracker for the kitchen". */
const EMPTY_LEAD = /^(?:project|status|progress|work|team|overview|planning|general|main|own|personal|family|office|group|company)$/i;
const nameOf = (y: string, u: Usual): string | undefined => {
  if (/^(?:who|what|which|where|how|whether|when|if)\b/i.test(squash(y).replace(/^(?:of|on)\s+/i, '')))
    return u === PLAIN ? undefined : u.called;
  const n = TRIM_NAME(y).replace(new RegExp(`^(?:about |around |over |more than )?${NUM}\\s+`, 'i'), '');
  if (n === '' || n.split(/\s+/).length > 6 || !/\p{L}{2}/u.test(n)) return u === PLAIN ? undefined : u.called;
  if (/^(?:things?|stuff|it|them|this|that|everything|something)$/i.test(n)) return u.called;
  // "a problem" and "a lead tracker" are about many; "the shop refit" is one thing
  const [, main, more] = /^(.+?)(\s+(?:in|at|on|for|from|of|with|by)\s+.+)?$/i.exec(n)!;
  const last = main!.split(/\s+/).at(-1)!;
  const many =
    (/^\W*(?:every|each)\s/i.test(y) || (u !== PLAIN && u.said.test(last))) && singular(last) === last.toLowerCase() && !MASS.test(last);
  return cap(many ? `${main!.slice(0, main!.length - last.length)}${plural(last)}${more ?? ''}` : n);
};
interface About {
  readonly name: string;
  readonly one?: string;
  readonly stages?: readonly string[];
  readonly fields?: Rest['fields'];
  /** What is listed after it is where each of them can be. */
  readonly way?: true;
  /** Nothing is left to do about one once it is written down. */
  readonly record?: true;
}
const X = "\\p{L}[\\p{L}'-]*(?: (?!still|yet|we|i|they|you|have|has|need|did|are|is|were|was)\\p{L}[\\p{L}'-]*)?";
const TO_DO = new RegExp(`^(?:which|what)\\s+(${X})\\s+(?:(?:we|i|they|you)\\s+)?(?:still\\s+|yet\\s+)*(?:have|has|needs?)\\s+(?:still\\s+|yet\\s+)*to\\s+(be\\s+)?(\\p{L}+)\\b`, 'iu'); // prettier-ignore
const WERE = new RegExp(`^(?:which|what)\\s+(${X})\\s+(?:are|were|is|was|have been|has been|got)\\s+(?:already\\s+)?(\\p{L}{2,}(?:ed|en|id|nt|ne|ld)(?: (?:back|out|in|off|up))?)\\b`, 'iu'); // prettier-ignore
const WHO_DID = new RegExp(`^(?:who|which\\s+(?<one>${X}))\\s+(?:of us\\s+)?(?:has\\s+|have\\s+|already\\s+)*(?<did>did|done|made|given|sent|\\p{L}{3,}ed|paid|read|seen|got back)\\s*(?:for\\s+)?(?:(?:the|their|his|her|our|a|an|its)\\s+)?(?<of>(?:[\\p{L}'-]+\\s*){0,4})$`, 'iu'); // prettier-ignore
const DOING = new RegExp(`^how\\s+(?:all\\s+)?(?:our|the|my|each|every)\\s+(${X})\\s+(?:is|are|does|do)\\s*(?:doing|going|getting on|progressing|coming along|developing)?\\s*$`, 'iu'); // prettier-ignore
const WHERE_EACH = new RegExp(`^(?:where|how far)\\s+(?:each|every|all|our|all our|the|my)\\s+(?:of\\s+)?(?:our\\s+|the\\s+)?(${X})\\s+(?:is|are|stands?|has got|have got|gets?)\\b`, 'iu'); // prettier-ignore
const WE_DO = /^(?:(?:what|everything|all) (?:i|we|he|she|they)|what (?:the|our|my) \p{L}+) \p{L}+(?: \p{L}+){0,3}$/iu;
/** "Which rooms still have to be painted", "who paid the fee", "where each project is": what it is about, and how far each can be. */
function aboutOf(s: string): About | undefined {
  const x = squash(s).replace(/[.!?\s]+$/, '');
  const many = (w: string): string => cap(singular(w.split(' ').at(-1)!) === w.split(' ').at(-1)!.toLowerCase() ? plural(w) : w);
  const to = TO_DO.exec(x);
  if (to !== null) return { name: many(to[1]!), stages: to[2] !== undefined ? [`To be ${to[3]!}`, `${cap(to[3]!)}.`] : [`To ${to[3]!}`, 'Done.'] }; // prettier-ignore
  const left =
    /^(?:(?:the|our|my|all)\s+)*(\p{L}[\p{L}'-]*(?: \p{L}[\p{L}'-]*)?)\s+(?:that\s+)?(?:we|i|they)\s+(?:still\s+)?(?:have|need)\s+to\s+(\p{L}+)$/iu.exec(
      x,
    );
  if (left !== null) return { name: many(left[1]!), stages: [`To ${left[2]!}`, 'Done.'] };
  const last = /^(?:which|what)\s+(\p{L}[\p{L}'-]*)\s+(?:i|we)\s+(?:have\s+|already\s+)*(\p{L}{3,}ed|fed|cut|paid|sent)$/iu.exec(x);
  if (last !== null) return { name: many(last[1]!), record: true, fields: [{ name: cap(singular(last[1]!)), kind: 'text' }, { name: `Last ${last[2]!.toLowerCase()}`, kind: 'date' }] }; // prettier-ignore
  const need = /^(?:which|what)\s+(\p{L}[\p{L}'-]*)\s+(?:still\s+)?needs?\s+(\p{L}+ing)$/iu.exec(x);
  if (need !== null) return { name: many(need[1]!), stages: [`Needs ${need[2]!}`, 'Done.'] };
  const was = WERE.exec(x);
  if (was !== null) return { name: cap(`${was[2]!} ${was[1]!.toLowerCase()}`) };
  const did = WHO_DID.exec(x)?.groups;
  if (did !== undefined && !/^(?:borrowed|needed|wanted|promised|asked)$/i.test(did['did']!)) {
    const v = /^(?:did|done|made)$/i.test(did['did']!) ? 'Done' : cap(did['did']!);
    const of = squash(did['of'] ?? '');
    return { name: of === '' ? v : cap(of), one: singular((did['one'] ?? 'person').split(' ').at(-1)!), stages: ['Not yet', `${v}.`], fields: [{ name: 'Name', kind: 'person' }] }; // prettier-ignore
  }
  const each = WHERE_EACH.exec(x);
  if (each !== null) return { name: many(each[1]!), way: true };
  const doing = DOING.exec(x);
  if (doing !== null) return { name: many(doing[1]!) };
  if (WE_DO.test(x) && usualFor(x).id !== 'lent') return { name: cap(x.replace(/\bi\b/g, 'I')), one: 'entry', record: true, fields: [{ name: 'What', kind: 'text' }, { name: 'Day', kind: 'date' }] }; // prettier-ignore
  return undefined;
}
const build = (o: {
  readonly name: string | undefined;
  readonly r: Rest;
  readonly u: Usual;
  readonly one?: string;
  readonly door?: boolean;
  readonly stages?: readonly string[];
  readonly fields?: Rest['fields'];
  readonly record?: boolean;
}): Found =>
  trackFrom({
    ...(o.name !== undefined ? { name: o.name } : {}),
    ...(o.one !== undefined ? { one: o.one } : {}),
    ...(o.record === true ? { record: true } : {}),
    fields: o.r.fields.length === 0 && o.fields !== undefined ? o.fields : o.r.fields,
    ...(o.r.stages !== undefined ? { stages: o.r.stages } : o.stages !== undefined ? { stages: stagesFrom(o.stages) } : {}),
    ...(o.r.photo === true ? { photo: true } : {}),
    ...(o.door === true || o.r.door === true ? { door: true } : {}),
    usual: o.u,
    left: o.r.left,
  });
const NOTHING: Rest = { fields: [], left: [] };
const answered = (read: Found, sure: boolean): Wanted => ({ read, sure, ...(SECRET.test(read.name) ? { no: true as const } : {}) });
/** Does it tell something about a thing: "deadline", "how much", "name"? */
const telling = (x: string): boolean => {
  const f = fieldFrom(x);
  return f !== undefined && (f.kind !== 'text' || f.stages !== undefined || /^(?:names?|titles?|notes?|comments?|address|place|where|reason|department|room|size|colou?r|(?:.+ )?number|type|kind|category|plus one|what .+|how .+|why)$/i.test(f.name)); // prettier-ignore
};
/** "Repairs: customer, item" is about repairs, and the rest says what is known of each. */
function apart(given: string): { readonly about: string; readonly more: string } {
  const { about, more } = cutAt(given);
  // "boxes, where each one is": no name has a comma, and nothing behind it is passed over
  const k = about.indexOf(',');
  return k < 1
    ? { about, more }
    : {
        about: squash(about.slice(0, k)),
        more: `${about.slice(k + 1)}${/\b(?:stages?|status(?:es)?|columns?|fields?|details)\s*$/i.test(about) ? ':' : ','} ${more.replace(/^\s*(?:and|,)\s*/i, '')}`,
      };
}
function cutAt(given: string): { readonly about: string; readonly more: string } {
  const s = ` ${given}`;
  const m = CUT.exec(s);
  // "my projects, client, deadline, fee": the first comma, where things that are known of each follow
  const comma = s.indexOf(',');
  if (comma > 0 && (m === null || m.index > comma) && listOf(s.slice(comma + 1)).filter(telling).length >= 2)
    return { about: squash(s.slice(0, comma)), more: s.slice(comma + 1) };
  if (m === null) return { about: squash(s), more: '' };
  // "orders with suppliers: supplier, day"
  const colon = /^[^,.;:(]{3,60}(?=:\s)/.exec(s);
  if (colon !== null && m.index < colon[0].length && !/^\s*(?:,|\()/.test(m[0]) && !/\b(?:stages?|status|columns?|fields?|details)\s*$/i.test(colon[0]) && !/\bthrough\b/i.test(colon[0])) return { about: squash(colon[0]), more: s.slice(colon[0].length + 1) }; // prettier-ignore
  const after = s.slice(m.index + m[0].length);
  if (/\($/.test(m[0].trim())) return { about: squash(s.slice(0, m.index)), more: after.replace(/\)\s*/, ', ').replace(/[,.!?\s]+$/, '') };
  const cut = m[0].replace(/^[\s,;:–—-]+/, '');
  return { about: squash(s.slice(0, m.index)), more: `${cut} ${after}` };
}
/** A tracker, where one is asked for. */
export function trackIn(text: string): Wanted | undefined {
  const t = squash(text.replace(/\r\n?/g, '\n'));
  if (t.length < 6 || t.length > 2_000) return undefined;
  const first = t.split('\n')[0]!;
  if (/\?\s*$/.test(first) && !t.includes('\n') && WHERE_TO.test(first)) return whereTo(first);
  if (/\?\s*$/.test(first) && ASKS.test(first)) return /[.!]\s/.test(first) ? hurting(t) : undefined;
  const whole = doorIn(t) ?? askedFor(t) ?? noted(t);
  if (whole !== undefined) return whole;
  // "We are moving house. Keep track of the boxes: …"
  const later = t.length > 600 || t.includes('\n') ? [] : t.split(/(?<=[^\s.!?]{2}[.!?])\s+(?=\p{L})/u).slice(1, 4);
  for (const x of later) {
    const at = t.slice(t.indexOf(x));
    const w = MADE.test(at) || WATCHES.test(at) || /^keep\b/i.test(at) ? (doorIn(at) ?? askedFor(at) ?? listed(at)) : undefined;
    if (w !== undefined) return w;
  }
  return hurting(t) ?? listed(t);
}
/** A question about what is there, and not "can you make …?". */
const ASKS = /^(?:who|what|which|where|when|why|how|is|are|was|were|do|does|did|has|have|should|shall|may|any)\b/i;
/** "Where can guests tell us that something is broken?": there is no such place yet. */
const WHERE_TO = new RegExp(`^(?:(?:where|how) )?(?:can|could|do|should|may) (?:our |the )?${FOLKS}(?:\\s+\\p{L}+)?\\s+(?<verb>${VERBS})\\s+(?<rest>.+?)\\?\\s*$`, 'iu'); // prettier-ignore
function whereTo(first: string): Wanted | undefined {
  const g = WHERE_TO.exec(first)?.groups;
  if (g === undefined) return undefined;
  const { about } = apart(g['rest']!);
  const u = usualFor(`${g['verb']!} ${about}`);
  return answered(build({ name: /^(?:that|if|when)\b/i.test(about) ? u.called : nameOf(about, u), r: NOTHING, u, door: true }), false); // prettier-ignore
}
function doorIn(t: string): Wanted | undefined {
  for (const re of DOOR) {
    const m = re.exec(t);
    if (m === null) continue;
    const { about, more } = apart(m.groups!['rest']!);
    const u = usualFor(`${m.groups!['verb']} ${about}`);
    const word = /^suggest|^propose/i.test(m.groups!['verb']!) && u.id !== 'ideas' ? 'Suggestions' : undefined;
    return answered(build({ name: word ?? nameOf(about, u), r: restOf(more), u, door: true }), true);
  }
  return undefined;
}
const OTHER_BOARD =
  /^(?:dash|notice|key|skirting|chess|sur|white|black|chopping|menu|bill|score|spring|star|story|vision|mood|ironing|circuit|cheese)$/i;
function askedFor(t: string): Wanted | undefined {
  const made = MADE.test(t);
  for (const [i, re] of HEAD.entries()) {
    const m = re.exec(t);
    if (m === null) continue;
    const g = m.groups!;
    const noun = g['noun']!.toLowerCase();
    const tail = g['rest']!;
    const before = squash(g['before'] ?? '').replace(/^(?:for|of|to)\s+/i, '');
    // "a place to log our hours": the log is no noun there
    if (/\b(?:to|for|of|where|that|which|we|i)\b/i.test(before)) continue;
    // "the board has to decide", and a list that has a title of this kind
    if (!made && i === 0 && !/^\s*(?:$|[:(–-]|(?:for|of|with|to|where|that|showing|which)\b)/i.test(tail)) return undefined;
    if (!made && i !== 1 && i !== 2 && t.includes('\n')) return undefined;
    if (noun === 'board' && (OTHER_BOARD.test(before) || /^\s*(?:meeting|member|game|room|pack|report|paper|resolution)s?\b/i.test(tail)))
      return undefined;
    if (noun === 'log' && /^\s*(?:in|into|out|me|on|off)\b/i.test(tail)) return undefined;
    if (noun === 'tracking' && /^\s*(?:sheet|list|table|board|tool|system)\b/i.test(tail)) continue;
    if (/^track(?:ing)?$/.test(noun) && (/^\s*(?:record|changes|number|\d+\s*$)/i.test(tail) || /\b(?=\w*\d{5})\w{7,}\b/.test(tail))) return undefined; // prettier-ignore
    const lead = squash(tail).replace(/^(?:(?:for|of|to (?:keep track of|track|log|manage|follow|organi[sz]e|see)|on|about|where (?:we|i) (?:can )?(?:see|note|log|track)|that (?:tracks|shows))\s+)/i, '').replace(/^[:–-]\s+(?=[^,/→>:.(]{3,40}[.:(]\s*\S)/, ''); // prettier-ignore
    // "a bug tracker for our app" is about bugs; "a project tracker for the kitchen" about the kitchen
    const own = before !== '' && !EMPTY_LEAD.test(before);
    const cut = own || (before !== '' && !/^\s*(?:for|of|to|about|on)\b/i.test(tail)) ? apart(`${before}${/^\s*[:(–\n-]/.test(tail) || tail === '' ? '' : ' '}${tail}`) : apart(lead); // prettier-ignore
    const about0 = own ? squash(cut.about.replace(/^(\S.*?)\s+(?:for|of|at|in|to|on|about)\s+.*$/i, '$1')) : cut.about;
    // "a board with to do, doing and done for our campaign ideas"
    const after =
      about0 === '' && before === '' ? /\b(?:for|of)\s+((?:(?:our|my|the|all)\s+)?[\p{L}'\s-]{3,50})[.!\s]*$/iu.exec(cut.more) : null;
    // "tracker: lost property. What was found, where, when"
    const about = after === null ? about0 : squash(after[1]!);
    const rest = after === null ? cut.more : cut.more.slice(0, after.index);
    const trail = TRAILS.exec(TRIM_NAME(about) === '' ? about : squash(about))?.groups;
    if (i === 4 && before === '' && about.split(' ').length > 5) return undefined;
    if (trail !== undefined) return answered(trailOf(trail['of'] ?? trail['own']!), true);
    if (
      i === 2 &&
      (FIGURE.test(about.replace(/^(?:the )?(?:status|state|progress) of /i, '')) || /\b(?:below|above|over|under)\s+\d/i.test(t))
    )
      return undefined;
    const which = aboutOf(about);
    const r = restOf(rest, { way: which?.way === true || /^(?:pipeline|kanban(?: board)?|board|trello(?: board)?)$/.test(noun) });
    if (NOT.test(cut.more) && r.stages === undefined && r.fields.length < 2) return undefined;
    if (NOT.test(about) || (i === 4 && r.left.length > 0)) return undefined;
    const said = `${before} ${about}`;
    const box = / (?:box|book)$/.test(noun) ? cap(plural(singular(noun.replace(/ (?:box|book)$/, '')))) : undefined;
    const u = usualFor(/crm|pipeline/.test(noun) && usualFor(said) === PLAIN ? `${said} leads` : /waiting list|wait ?list/.test(noun) ? 'waiting list' : /crm/.test(noun) ? `${said} crm` : /inventory|stock list/.test(noun) ? 'inventory' : /wish ?list/.test(noun) ? 'wishes' : box ?? said); // prettier-ignore
    const plainName = which?.name ?? box ?? nameOf(about, u) ?? (before !== '' ? cap(before) : undefined);
    const called = u.id === 'waiting' ? 'Waiting list' : /wish ?list/.test(noun) && about !== '' ? 'Wish list' : /stock list/.test(noun) ? 'Stock' : undefined; // prettier-ignore
    const name = called === undefined || plainName === undefined || /waiting|wish/i.test(plainName) ? plainName : called === 'Stock' ? called : `${called} for ${low(plainName)}`; // prettier-ignore
    const enough =
      i !== 0 || !/^(?:log|register|board|inventory)$/.test(noun) || about !== '' || before !== '' || r.stages !== undefined || r.fields.length > 1; // prettier-ignore
    // "a place for all our contracts" may be a folder; with what is known of each it is this
    const place = i !== 1 || !/^\s*for\b/i.test(t.slice(m[0].length - tail.length - 4)) || r.fields.length > 0 || r.stages !== undefined;
    const record =
      which?.record === true ||
      (/^(?:log ?book|log|register|registry)$/.test(noun) && (u === PLAIN || RECORDS.has(u.id))) ||
      (noun === 'database' && u === PLAIN);
    return answered(build({ ...which, name, r, u, record, ...(/ box$/.test(noun) ? { door: true } : {}) }), enough && place); // prettier-ignore
  }
  return undefined;
}
/** What is written down, where nothing is to be done about one. */
const RECORDS: ReadonlySet<string> = new Set(['visits', 'spent', 'contacts']);
const trailOf = (what: string): Found =>
  trackFrom({
    name: cap(what),
    one: 'entry',
    fields: [
      { name: cap(what), kind: 'number' },
      { name: 'Day', kind: 'date' },
      { name: 'Note', kind: 'text' },
    ],
    usual: TRAIL,
  });
/** "Log every call we get: who called, about what", "manage our bookings". */
function noted(t: string): Wanted | undefined {
  const m = MAYBE.exec(t);
  const trail = m === null ? undefined : TRAILS.exec(squash(m.groups!['rest']!).replace(/[.!\s]+$/, ''))?.groups;
  if (trail !== undefined) return answered(trailOf(trail['of'] ?? trail['own']!), true);
  if (m === null || NOT.test(t)) return undefined;
  const { about, more } = apart(m.groups!['rest']!);
  if (FIGURE.test(about)) return undefined;
  const r = restOf(more);
  const u = usualFor(about);
  const which = aboutOf(about);
  const each = new RegExp(`^(?:all|every|each|our|my|the|new|incoming|${NUM})\\b`, 'i').test(squash(about));
  const much = r.stages !== undefined || r.fields.length >= 2 || r.photo === true || /\bin one place\b/i.test(t);
  const from = new RegExp(`\\bfrom (?:our |the |all )?${FOLKS}\\b`, 'iu').test(about);
  if (which === undefined && (u === PLAIN ? !much || (!each && r.fields.length < 3) : !much && !each && !/s$/i.test(about)))
    return undefined;
  const record = /^(?:log|record|note|write)/i.test(m.groups!['noun']!) && RECORDS.has(u.id);
  return answered(build({ ...which, name: which?.name ?? nameOf(u === PLAIN ? plural(singular(TRIM_NAME(about))) : about, u), r, u, record, door: from }), much || PAIN.test(t)); // prettier-ignore
}
/** Nobody asked for a list, and a list is what would help: offered where nothing else knows what to do with the words. */
function hurting(t: string): Wanted | undefined {
  if (t.length > 400 || t.includes('\n')) return undefined;
  // "I need to know which seedlings need potting"
  const know =
    /\b(?:(?:need|want|like|have) to (?:know|see|remember)|(?:keep |always )?forget(?:ting)?|never know)\s+((?:which|what)\s.+?)[.!]*$/i.exec(
      t,
    );
  const which = know === null ? undefined : aboutOf(know[1]!);
  if (which !== undefined && (which.stages !== undefined || which.record === true)) return answered(build({ ...which, r: NOTHING, u: PLAIN }), /forget|never know/i.test(t)); // prettier-ignore
  const asked = HURTS[0]!.exec(t)?.groups?.['of'];
  if (asked === undefined && !LOSES.test(t) && !PAIN.test(t)) return undefined;
  const whose = /\bwho (?:has|borrowed|took|got)\b/i.test(t);
  const of = asked ?? HURTS.slice(1).map((re) => re.exec(t)?.groups?.['of']).find((x) => x !== undefined && !SUBJECT.test(x)); // prettier-ignore
  const about = of === undefined ? undefined : TRIM_NAME(of);
  const u = whose ? USUAL.find((x) => x.id === 'lent')! : usualFor(about ?? t.replace(/\b(?:list|people)\b/gi, ' '));
  if (about === undefined || about === '') return u === PLAIN ? undefined : answered(build({ name: u.called, one: u.one, r: NOTHING, u }), false); // prettier-ignore
  const last = about.split(' ').at(-1)!;
  const name = cap(singular(last) === last.toLowerCase() ? plural(about) : about);
  return answered(build({ name, r: NOTHING, u, ...(asked !== undefined ? { door: true } : {}) }), false);
}
/** "Set up a reading list", "an overview of all our grants, how much, when we hear back", "Guests: name, plus one, coming or not". */
const LIST = new RegExp(`^${POLITE}(?:(?:i|we)(?:'m| am| are)?\\s+)?(?:${MAKE}\\s+)?(?:${A}\\s+)?${ADJ}(?:[\\p{L}-]+[\\s-])?(?:list|table|overview|spreadsheet|sheet|database)\\s+(?:of|for|with|about)\\s+(?<rest>.+)$`, 'isu'); // prettier-ignore
const NAMED = new RegExp(`^${POLITE}(?:set (?:me |us )?up|start|begin|keep)\\s+(?:me\\s+|us\\s+)?${A}\\s+${ADJ}(?<name>\\p{L}+ list)\\b(?<rest>.*)$`, 'isu'); // prettier-ignore
function listed(t: string): Wanted | undefined {
  if (t.length > 600 || NOT.test(t)) return undefined;
  const own = NAMED.exec(t)?.groups;
  if (own !== undefined) {
    const u = usualFor(own['name']!);
    return answered(build({ name: cap(own['name']!), ...(u === PLAIN ? {} : { one: u.one }), r: restOf(apart(own['rest']!).more), u }), true); // prettier-ignore
  }
  const l = LIST.exec(t)?.groups?.['rest'];
  const bare = l !== undefined ? undefined : /^(\p{L}[\p{L}' -]{2,40}):\s*([^\n:]{8,300})$/u.exec(t);
  if (l === undefined && (bare === null || bare === undefined)) return undefined;
  const { about, more } = l !== undefined ? apart(l) : { about: bare![1]!, more: bare![2]! };
  if (FIGURE.test(about) || about === '') return undefined;
  const which = l === undefined ? undefined : aboutOf(about);
  const parts = listOf(more);
  const n = parts.filter(telling).length;
  if ((n < 2 && which?.stages === undefined) || (bare !== undefined && (parts.length < 3 || n < parts.length * 0.5 || /\d/.test(more))))
    return undefined;
  const u = usualFor(about);
  // columns that are named after a colon leave no doubt
  const named = /:\s/.test(t) && parts.length >= 3 && (l !== undefined || /\b(?:list|table|log|overview)$/i.test(about));
  return answered(build({ ...which, name: which?.name ?? nameOf(about.replace(/\s+(?:list|table|log|overview)$/i, ''), u), r: restOf(more), u }), named); // prettier-ignore
}
