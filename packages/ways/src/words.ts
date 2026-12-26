/** What a request asks to be done, told by its verbs. The words of a business come from its own files, never from here. */

export type Act = 'reach' | 'list' | 'watch' | 'aim' | 'hand' | 'write';
/** How somebody asked to be reached, where that is not by email. */
export type Channel = 'text' | 'call';

const ME = '(?:me|us|the\\s+team|everyone\\s+here|everybody\\s+here)';
const POLITE =
  /^\s*(?:(?:hey|hi|ok|okay|so|please|xo|kindly|now|also|and)[\s,]+)*(?:(?:can|could|would|will)\s+(?:you|xo|we)\s+(?:please\s+)?|(?:i|we)\s+(?:want|need|would\s+like|'d\s+like|wish)\s+(?:you|xo)\s+to\s+|(?:i|we)\s+(?:want|need|would\s+like|'d\s+like|have)\s+to\s+|help\s+(?:me|us)\s+(?:to\s+)?|let'?s\s+|please\s+)?/i;
export const bare = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(POLITE, '')
    .replace(/[?.!\s]+$/, '');

const COUNT = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
/** "a week", "two weeks", "a fortnight": with their numbers, as the conditions are read. */
export const withNumbers = (text: string): string =>
  text
    .replace(/\ba\s+fortnight\b/gi, '14 days')
    .replace(/\b(in|within)\s+the\s+(?:next|coming)\s+(day|week|month|year)\b/gi, '$1 the next 1 $2')
    .replace(/\b(?:a|an|one)\s+(day|week|month|year)\b/gi, '1 $1')
    .replace(
      new RegExp(`\\b(${COUNT.slice(2).join('|')})\\s+(days|weeks|months|years)\\b`, 'gi'),
      (_m, a: string, u: string) => `${COUNT.indexOf(a.toLowerCase())} ${u}`,
    )
    .replace(/\b(\d+)\s+years?\b/gi, (_m, n: string) => `${Number(n) * 12} months`);

const TELL = new RegExp(
  `\\b(?:let\\s+${ME}\\s+know|(?:tell|warn|alert|notify|remind|e-?mail|message|show|send|ping)\\s+${ME}\\b)|\\bkeep\\s+(?:me|us)\\s+(?:posted|informed|up\\s+to\\s+date)\\b`,
  'i',
);
const EYE = /\b(?:keep\s+(?:an\s+)?(?:eye|watch)\s+on|watch(?:\s+(?:for|over|out))?|monitor|look\s+out\s+for|track)\b/i;
const HAPPENS =
  /\b(?:when(?:ever)?|as\s+soon\s+as|if|before|once|the\s+moment)\b.*\b(?:is|are|has|have|we|there|drops?|falls?|dips?|goes?|gets?|rises?|reach(?:es)?|runs?|hits?|arrives?|comes?|stops?|changes?|passes|need|needs)\b/i;
const REACH =
  /\b(?:apologi[sz]e|welcome|congratulate|reassure|say\s+sorry|offer(?=\s+.+\s+to\s+)|e-?mail(?:s|ing)?|mail|message|write\s+to|notify|remind(?:ers?)?|chase|chasing|nudge|invite|thank|contact|tell|ask|inform|let\s+\w+(?:\s+\w+)?\s+know|follow\s+up\s+with|send|text|sms|whatsapp|call|phone|ring)\b/i;
const TEXTS = /\b(?:text(?:s|ing)?(?!\s+(?:file|document))|sms|whatsapp)\b/i;
const CALLS = /\b(?:call|phone|ring)\b/i;
const LIST =
  /\b(?:list|spreadsheet|excel|csv|table|export|find|which|who|whom|whose|show|look\s+up|pull\s+(?:up|out)|give\s+(?:me|us)|get\s+(?:me|us))\b|\bwhat\s+(?:is|are|do|does)\b/i;
const FEWER =
  /\b(?:fewer|less|lower|no\s+more|reduce|cut(?:\s+down)?|bring\s+down|shrink|stop|avoid|clear|get\s+rid\s+of|zero|get\s+.{1,40}\s+down)\b/i;
const MORE = /\b(?:more|higher|increase|grow|raise|boost|improve|get\s+.{1,40}\s+up)\b/i;
const BACK = /\b(?:win|bring|get)\s+(?:.{1,40}\s+)?back\b|\bcome\s+back\b/i;
const WISH =
  /^\s*(?:(?:i|we)\s*(?:'d)?\s*(?:want|need|would\s+like|like|wish|hope)|how\s+(?:can|do|could|should)\s+(?:i|we)|(?:what(?:'s|\s+is)\s+)?the\s+best\s+way\s+to|get|make\s+sure|reduce|increase|grow|improve|cut|lower|raise|boost|stop|avoid|win|bring|clear|shrink)\b/i;
const PIECE =
  '(?:letters?|e-?mails?|posts?|posters?|flyers?|leaflets?|pages?|notes?|repl(?:y|ies)|answers?|summar(?:y|ies)|reports?|proposals?|quotes?|quotations?|plans?|checklists?|speech|descriptions?|offers?|messages?|agenda|minutes|blog|article|captions?|slogans?|names?|advert|ad|cv|job\\s+(?:ad|post|description)|contract|policy|instructions?|guide|script|invitation|rota|schedule|menu)';
const WRITE = new RegExp(
  `\\b(?:write|draft|compose|prepare|make|create|design|come\\s+up\\s+with|give\\s+(?:me|us)|do)\\s+(?:me\\s+|us\\s+)?(?:an?\\s+|the\\s+|some\\s+|up\\s+)?(?:[\\p{L}-]+\\s+){0,4}?${PIECE}\\b|\\bturn\\b.+\\binto\\b|\\b(?:summari[sz]e|translate|reword|rewrite|proof-?read|shorten)\\b`,
  'iu',
);
/** Work whose parts are not in a sentence of this kind: planned in full, step by step (ADR 0089). */
export const IN_FULL =
  /\b(?:their\s+own|own\s+(?:certificate|file|document|copy)|attach\w*|certificates?|classif\w*|sort\s+(?:each|every|incoming)|categori[sz]e|extract|read\s+the\s+.+\s+from|reconcil\w*|compare\b.*\b(?:with|to|against)\b.*\b(?:list|statement|file|record)|match\s+(?:each|every|the)|approv\w*|sign[- ]?off|check\s+(?:that\s+)?(?:each|every)|folder|workflow|process|automat\w*|procedure|duplicat\w*|de-?dup\w*|then\b.*\bthen\b)/i;

export interface Asked {
  /** What the words ask for, the most likely first. */
  readonly acts: readonly Act[];
  readonly channel?: Channel;
  readonly direction?: 'down' | 'up';
}
export function actsIn(text: string): Asked {
  const t = bare(text);
  const forMe = TELL.test(t);
  const others = t.replace(new RegExp(TELL.source, 'gi'), ' ');
  const acts: Act[] = [];
  const add = (a: Act) => {
    if (!acts.includes(a)) acts.push(a);
  };
  const wish = WISH.test(text.trim()) || WISH.test(t);
  const direction = FEWER.test(t) ? 'down' : MORE.test(t) ? 'up' : undefined;
  const writing = WRITE.test(t);
  if (
    EYE.test(t) ||
    (forMe && (HAPPENS.test(t) || /\b(?:when(?:ever)?|as\s+soon\s+as|the\s+moment)\b|\b(?:days?|weeks?|months?)\s+before\b/i.test(t)))
  )
    add('watch');
  if (wish && (direction !== undefined || BACK.test(t)) && !writing) add('aim');
  // "write an email to Nordic asking for a price list" is one letter; "email every customer" is not
  const everyone =
    /\b(?:each|every(?:one|body)?|all|any(?:one|body)?|whose|who|those|them|people|customers?|clients?|members?|staff)\b/i.test(others);
  if (writing && !(REACH.test(others) && everyone && !/\b(?:to\s+(?:a|an|one)\b|reply|summar)/i.test(t))) add('write');
  if (REACH.test(others) && !/^\s*(?:who|which|what)\b/i.test(t) && !(writing && acts.includes('write'))) add('reach');
  if (LIST.test(t) || CALLS.test(others)) add('list');
  if (forMe && !acts.includes('watch')) add(/\b(?:every|each|daily|weekly|monthly)\b/i.test(t) ? 'watch' : 'list');
  const channel =
    acts.includes('reach') || acts.includes('list') ? (TEXTS.test(others) ? 'text' : CALLS.test(others) ? 'call' : undefined) : undefined;
  return { acts, ...(channel !== undefined ? { channel } : {}), ...(direction !== undefined && acts.includes('aim') ? { direction } : {}) };
}

/** Words that carry no part of what is asked: said to nobody when they are not used. */
export const GLUE = new Set(
  (
    'a an the and or but so then than that this these those there here it its is are was were be been being am do does did done has have had having of to for from with without in on at by as into onto over under out up off down about per via ' +
    'i me my we us our you your he she they them their his her who whom whose which what when where why how if because while once before after during until till since between among ' +
    'please kindly can could would should will shall may might must need needs want like wish hope let make sure get got give gave take put set keep go going come help also just only still yet already now today soon really very too quite some any all each every both either other others else same such more less most least many much few several enough ' +
    'xo xos something anything everything nothing somebody someone anyone everyone everybody anybody people person thing things way ways time times one ones work ok okay yes no not never none dont'
  ).split(' '),
);
/** What was read as a verb of doing, so that it is not said to have been passed over. */
export const DOING = new Set(
  (
    'apologise apologize welcome congratulate reassure sorry email emails emailing mail message write notify remind reminder reminders chase chasing nudge invite thank contact tell ask inform know follow send text sms whatsapp call phone ring list letter spreadsheet excel csv table export find show look pull ' +
    'warn alert ping watch eye monitor track posted informed fewer reduce cut lower higher increase grow raise boost improve stop avoid clear win back best better sitting left waiting'
  ).split(' '),
);
