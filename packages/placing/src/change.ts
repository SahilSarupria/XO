/**
 * ADR 0150 — what somebody says about a plan that stands: "Ben is ill on Thursday", "swap Asha and Cleo on Friday", "three on Saturday", "who
 * can step in?", "the same again next week". A day of the week is the one in the plan; every other word is read as it was the first time.
 */
import { dayNo, isoOf, weekday, type Rule, type Spot } from './model.js';
import { grammar, readRules, type RuleContext } from './rules.js';
import { daysOf, type Need, type PlanSpec } from './spec.js';
import { count, hoursIn, oneDay, spanIn } from './when.js';
import { esc, Said } from './words.js';
import { DOING, GLUE } from '@xo/ways';

export interface Move {
  /** Whoever goes, by their id. */
  readonly out?: string;
  readonly in?: string;
  /** Both change places, wherever they are. */
  readonly swap?: readonly [string, string];
  readonly where?: Spot;
  /** All of theirs, and not only the first. */
  readonly all?: true;
  /** Where they are taken from, where that was said too: "from Tuesday to Wednesday". */
  readonly from?: Spot;
}
export type PlanChange =
  | { readonly kind: 'undo' }
  | { readonly kind: 'send' }
  | { readonly kind: 'ask' }
  | { readonly kind: 'again'; readonly from?: string; readonly to?: string }
  | { readonly kind: 'who'; readonly where?: Spot; readonly out?: string }
  | { readonly kind: 'move'; readonly move: Move }
  /** Another plan that is as good; and only what is empty or breaks a rule put right. */
  | { readonly kind: 'another' }
  | { readonly kind: 'mend' }
  /** Asked, and nothing changes: what somebody has, who is there then, how evenly it is shared. */
  | { readonly kind: 'about'; readonly unit: string }
  | { readonly kind: 'on'; readonly where: Spot }
  | { readonly kind: 'fair'; /** Asked for those who have none. */ readonly none?: true }
  /** Out of the plan as a whole, or in it again; where things are shared out, somebody who gets none. */
  | { readonly kind: 'people'; readonly out: readonly string[]; readonly back: readonly string[]; readonly from?: string }
  /** One more there than now. */
  | { readonly kind: 'more'; readonly n: number; readonly where?: Spot }
  /** One more, or one fewer, for somebody; of one part of the day where that was said. */
  | { readonly kind: 'share'; readonly unit: string; readonly by: number; readonly rows?: readonly string[] }
  /** Agreed: whoever is there now stays there, whatever changes. */
  | { readonly kind: 'keep'; readonly where: Spot }
  | { readonly kind: 'hours'; readonly part: string; readonly from?: number; readonly to?: number }
  | { readonly kind: 'span'; readonly from?: string; readonly to?: string; readonly weeks?: number; readonly open?: readonly number[] }
  | { readonly kind: 'groups'; readonly count?: number; readonly by?: number }
  | {
      readonly kind: 'rules';
      readonly rules: readonly Rule[];
      readonly needs: readonly Need[];
      readonly need?: number;
      readonly size?: number;
      readonly closed: readonly string[];
      readonly shut: readonly number[];
      /** Somebody cannot, for once: what stands is mended with as few changes as can be. */
      readonly away: readonly string[];
    };
export interface ReadChange {
  readonly change: PlanChange;
  readonly unknown: readonly string[];
  readonly doubts: readonly string[];
  /** First names more than one of them has, and nothing else was said to tell them apart. */
  readonly twice?: readonly string[];
}
/** "The same again next week", "now the week after", "next week too": a plan like this one, for other days. */
export const AGAIN =
  /\b(?:the\s+)?same\s+(?:again|thing|one|plan|rota|roster|for|next|but)\b|\bsame\s*[.!?]*$|\b(?:do|make|plan|draw|repeat|copy|run)\s+(?:it|this|that|one|them|the\s+(?:rota|roster|plan|groups?|turns?))\s+(?:again|once\s+more|for\s+(?:next|the))\b|^\W*(?:(?:and|now|ok(?:ay)?|then|what\s+about)\s+)*(?:for\s+)?(?:the\s+)?(?:next|following)\s+(?:week|month)(?:'s)?(?:\s+(?:too|as\s+well|please|rota|roster|plan|now))*\W*$|^\W*(?:(?:and|now|ok(?:ay)?|then)\s+)*(?:do\s+|for\s+)?the\s+(?:week|month)\s+after(?:\s+(?:that|too|please))*\W*$|\b(?:next|following)\s+(?:week|month)\s+(?:too|as\s+well)\b/i;
const THEM =
  '(?:them|every(?:one|body)|all(?:\\s+of\\s+them)?|people|the\\s+(?:team|staff|crew|guests?|volunteers?|others?|rest|group|people|class)|each(?:\\s+(?:person|one|of\\s+them))?)';

export function readChange(
  text: string,
  s: PlanSpec,
  c: Omit<RuleContext, 'kind' | 'parts' | 'word' | 'span' | 'later'>,
  today: string,
): ReadChange | undefined {
  let t = text.normalize('NFKC').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  if (t === '' || t.length > 400) return undefined;
  t = t
    .replace(/\b(?:(?:has|have)\s+)?(?:rang|rung|called|phoned|texted|reported)\s+(?:in\s+)?(?:sick|ill)\s+(?:for|on)\b/i, 'is ill on')
    .replace(/\b(?:(?:has|have)\s+)?(?:rang|rung|called|phoned|texted|reported)\s+(?:in\s+)?(?:sick|ill)\b/i, 'is ill')
    .replace(/\b(?:a|one)\s+fortnight\b/i, 'two weeks');
  const only = (change: PlanChange): ReadChange => ({ change, unknown: [], doubts: [] });
  if (
    /^(?:please\s+)?(?:undo(?:\s+(?:that|it|this|(?:(?:that|the)\s+)?last\s+(?:one|change|thing|bit)))?|(?:go\s+)?back(?:\s+to\s+(?:the\s+)?(?:one|version|plan|way\s+it\s+was)\s*(?:before|we\s+had)?)?|put\s+it\s+back(?:\s+(?:to\s+)?(?:how|as|the\s+way|like)\s+it\s+was)?|(?:change\s+it\s+)?back\s+(?:to\s+)?(?:as|how|what)\s+it\s+was|as\s+it\s+was(?:\s+before)?|never\s*mind(?:\s+that)?)[.!\s]*$/i.test(
      t,
    )
  )
    return only({ kind: 'undo' });
  if (
    new RegExp(
      `^(?:please\\s+|now\\s+|ok(?:ay)?,?\\s+|can\\s+you\\s+|and\\s+)*(?:(?:send|e-?mail|text|message|give|show|mail|share)\\s+(?:them\\s+)?(?:it|this|the\\s+(?:rota|roster|plan|seating|list|groups?|turns?)|their\\s+\\S+|this\\s+\\S+)?\\s*(?:out\\s+)?(?:to\\s+)?${THEM}?|(?:tell|let|notify|inform)\\s+${THEM}(?:\\s+(?:know|when|where|about\\s+it|their\\s+\\S+|which\\s+\\S+|what\\s+\\S+).*)?|send\\s+(?:it|them)(?:\\s+out)?|(?:send|e-?mail|tell|let|inform|notify)\\s+(?:(?:the\\s+)?(?:new|changed)\\s+\\S+\\s+(?:to\\s+)?)?(?:those|the\\s+ones|the\\s+people|only\\s+those|who(?:ever)?|everyone|everybody|only\\s+the\\s+ones)(?:\\s+(?:it\\s+)?(?:affected|changed(?:\\s+for)?|concerned|it\\s+changed\\s+for|who\\s+\\S+(?:\\s+\\S+){0,3}|know))*)(?:\\s+(?:their\\s+\\S+|by\\s+e-?mail|now|please))*[.!\\s]*$`,
      'i',
    ).test(t) &&
    !/\bask\b/i.test(t)
  )
    return only({ kind: 'send' });
  if (
    new RegExp(
      `\\bask\\s+${THEM}\\s+(?:when|which\\s+(?:days?|times?|shifts?)|what\\s+(?:days?|times?)|for\\s+their\\s+(?:days?|availability)|if|whether)\\b|\\b(?:find\\s+out|collect|get)\\s+(?:when|which\\s+days|everyone's\\s+(?:days|availability)|their\\s+(?:days|availability)|the\\s+availability)\\b`,
      'i',
    ).test(t)
  )
    return only({ kind: 'ask' });
  if (AGAIN.test(t)) {
    const span = /\bthe\s+(?:week|month)\s+after\b|\bthe\s+following\s+(?:week|month)\b/i.test(t) ? undefined : spanIn(t, today);
    // "the same next week", said of next week's plan, is the one after it
    const later = span !== undefined && (s.to === undefined || span.from > s.to || span.to < (s.from ?? ''));
    return only({ kind: 'again', ...(later ? { from: span.from, to: span.to } : {}) });
  }
  const parts = (s.parts ?? []).flatMap((p) => (p.name !== undefined ? [p.name] : []));
  const ctx: RuleContext = {
    ...c,
    kind: s.kind,
    parts,
    ...(s.word !== undefined ? { word: s.word } : {}),
    ...(s.from !== undefined ? { span: { from: s.from, to: s.to ?? s.from } } : {}),
    later: true,
  };
  const g = grammar(ctx);
  const days = s.kind === 'turns' ? [] : daysOf(s);
  /** "On Thursday" is the next one of the plan; "on Thursdays" is each. */
  const inPlan = (w: Spot | undefined, said: string): Spot | undefined => {
    if (
      w?.days === undefined ||
      new RegExp(
        `\\b(?:every|each|all|always|never)\\b|\\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\\b|\\bweek(?:days|ends)\\b`,
        'i',
      ).test(said)
    )
      return w;
    const from = days.filter((d) => d >= today);
    const { days: want, ...rest } = w;
    const dates = want.flatMap((d) => {
      const x = (from.length > 0 ? from : days).find((y) => weekday(y) === d);
      return x === undefined ? [] : [x];
    });
    if (dates.length > 0) return { ...rest, dates: [...(rest.dates ?? []), ...dates] };
    // turns, and days outside the plan: the next one there is
    const near = want.map((d) => isoOf(dayNo(today) + ((d - weekday(today) + 7) % 7 || 7)));
    return { ...rest, dates: [...(rest.dates ?? []), ...near] };
  };
  const spot = (said: string | undefined) => (said === undefined ? undefined : inPlan(g.spotOf(said), said));
  const one = (said: string | undefined) => (said === undefined ? undefined : g.names.ids(said)[0]);
  // "Cleo has the flu, she won't be in on Wednesday": she is Cleo, where nobody else is named
  const said = g.names.ids(t);
  const twice = said.length === 0 ? g.names.twice(t) : [];
  if (twice.length > 0)
    return { change: { kind: 'rules', rules: [], needs: [], closed: [], shut: [], away: [] }, unknown: [], doubts: [], twice };
  if (said.length === 1 && /\b(?:she|he|they)\b/i.test(t)) {
    const name = new RegExp(g.NM, 'iu').exec(t)![0];
    const both = t.slice(t.toLowerCase().indexOf(name.toLowerCase()) + name.length);
    const again = /\b(?:she|he|they)\b(.*)$/i.exec(both);
    if (again !== null && new RegExp(g.SPOT, 'iu').test(again[1]!)) t = `${name}${again[1]!}`;
  }
  // "Dev is new, put him with Asha"
  if (said.length === 2) {
    const [name] = new RegExp(g.NM, 'iu').exec(t)!;
    const m2 = /[,.;:]\s*(?:so\s+|please\s+|and\s+)*((?:put|have|let|keep|pair|seat|sit|give|move)\s+)(?:him|her|them)\b(.*)$/i.exec(t);
    if (m2 !== null && g.names.ids(m2[2]!).length === 1 && m2.index > t.indexOf(name)) t = `${m2[1]!}${name}${m2[2]!}`;
  }
  const near = new RegExp(`(?:${g.SPOT})`, 'iu').exec(t)?.[0];
  if (
    /^(?:please\s+|and\s+|now\s+|can\s+you\s+|give\s+me\s+|show\s+me\s+|try\s+|get\s+(?:me\s+)?|make\s+)*(?:an?\s+)?(?:another|different|other|new|second)\s+(?:way|version|one|option|idea|try|go|rota|roster|plan|variant|suggestion|arrangement|seating)\b[^,.;]{0,20}[.!?\s]*$|^(?:please\s+)?(?:try|shuffle|mix|start|begin|do)\s+(?:it\s+|them\s+|this\s+)?(?:again|over|up|once\s+more)(?:\s+(?:from\s+scratch|from\s+the\s+(?:start|beginning)|again))?[.!\s]*$/i.test(
      t,
    )
  )
    return only({ kind: 'another' });
  if (
    /^(?:please\s+|and\s+|now\s+|can\s+you\s+)*(?:fill|close|fix|solve|sort\s+out|mend|repair)\s+(?:in\s+)?(?:the\s+|all\s+(?:the\s+)?|any\s+|that\s+|those\s+|what(?:'s|\s+is)\s+)?(?:gaps?|holes?|empty|open|missing|problems?|it)\b/i.test(
      t,
    )
  )
    return only({ kind: 'mend' });
  if (
    /^(?:is|are|does|do|did)\b.*\b(?:same|even(?:ly)?|equal(?:ly)?|fair(?:ly)?)\b/i.test(t) ||
    /^(?:is|are|does|do|has|have)\s+(?:any(?:one|body)|some(?:one|body)|one\s+of\s+them)\b.*\b(?:more|less|fewer|most|too\s+(?:much|many|often))\b/i.test(
      t,
    )
  )
    return only({ kind: 'fair' });
  if (
    /^(?:so\s+|and\s+)*(?:who|(?:is|are)\s+(?:there\s+)?any(?:one|body)|any(?:one|body))\s+(?:(?:has|have|does|is)(?:n't|\s+not)?|with(?:out)?)\s+(?:(?:got|have|been\s+given|without)\s+)?(?:an?|any|no|nothing)?\s*(?:shifts?|turns?|slots?|tables?|places?|seats?|one|anything|yet)\b/i.test(
      t,
    ) &&
    /n't|\bnot\b|\bno\b|without|nothing/i.test(t) &&
    near === undefined
  )
    return only({ kind: 'fair', none: true });
  // "who's sitting with Asha?"
  if (
    said.length === 1 &&
    /^(?:and\s+|so\s+)?who(?:'s|\s+is|\s+are|\s+sits|\s+works)\s+(?:\p{L}+\s+)?(?:with|next\s+to|beside)\b/iu.test(t)
  )
    return only({ kind: 'about', unit: said[0]! });
  if (
    said.length === 1 &&
    /^(?:how\s+(?:many|often|much)|when|what|which|where|does|is|show|and)\b/i.test(t) &&
    /\?\s*$|^(?:how|when|what|which|where|show)\b/i.test(t) &&
    !/\b(?:if|about|can|could|put|move|swap)\b/i.test(t)
  )
    return only({ kind: 'about', unit: said[0]! });
  if (
    /^(?:(?:and|so)\s+)?who(?:se\s+(?:turn|shift|go)\s+(?:is|was)|'s|\s+is|\s+are|\s+works?|\s+sits?|\s+has|\s+does)\b/i.test(t) &&
    near !== undefined &&
    !/\b(?:can|could|free|available|spare|instead)\b/i.test(t)
  ) {
    const where = spot(near);
    if (where !== undefined) return only({ kind: 'on', where });
  }
  if (
    /^(?:how\s+many|(?:do|have)\s+we\s+(?:have\s+|got\s+)?enough|is\s+(?:there\s+)?(?:enough|everyone|everybody))\b.*\b(?:on|in|there|at|working|for)\b/i.test(
      t,
    ) &&
    near !== undefined &&
    said.length === 0
  ) {
    const where = spot(near);
    if (where !== undefined) return only({ kind: 'on', where });
  }
  // "how come nobody is on Saturday late?": the place itself says why
  if (/^(?:so\s+|and\s+)*(?:why|how\s+come)\b/i.test(t) && near !== undefined && said.length === 0) {
    const where = spot(near);
    if (where !== undefined) return only({ kind: 'on', where });
  }
  if (
    /\bwho(?:'s|\s+(?:has|is|have|still\s+has))\s+(?:got\s+)?(?:any\s+)?(?:room|space|time|capacity|free|spare)\b/i.test(t) &&
    said.length === 0
  ) {
    const where = spot(near);
    return only({ kind: 'who', ...(where !== undefined ? { where } : {}) });
  }
  if (
    /^(?:so\s+|and\s+|ok(?:ay)?,?\s+)*(?:who|any(?:one|body)|is\s+(?:there\s+)?any(?:one|body)|somebody)\b.*\b(?:can|could|free|available|step\s+in|cover|take|do|work|swap|instead|spare)\b/i.test(
      t,
    )
  ) {
    const out = one(
      /\b(?:for|instead\s+of|replace)\s+(.+)$/i.exec(t)?.[1] ??
        new RegExp(`(${g.NM})(?:'s)\\s+(?:shifts?|place|turn|spot|slot|days?|duty)`, 'iu').exec(t)?.[1],
    );
    const where = spot(near);
    return only({ kind: 'who', ...(where !== undefined ? { where } : {}), ...(out !== undefined ? { out } : {}) });
  }
  let m = new RegExp(
    `(${g.NM})\\s+and\\s+(${g.NM})\\s+(?:(?:want\\s+to|would\\s+like\\s+to|should|can|could|to|will)\\s+)*(?:swap|switch|exchange|trade|change\\s+places)(?:.*?(${g.SPOT}))?`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [a, b] = [one(m[1]), one(m[2])];
    const where = spot(m[3]?.replace(/days\b/i, 'day'));
    if (a !== undefined && b !== undefined && a !== b)
      return only({ kind: 'move', move: { swap: [a, b], ...(where !== undefined ? { where } : {}) } });
  }
  m = new RegExp(
    `(${g.NM})\\s+(?:(?:has|have|had|is|will|wants?\\s+to|would\\s+like\\s+to|can|could)\\s+)*(?:swap(?:s|ped|ping)?|switch(?:es|ed|ing)?|trad(?:es?|ed|ing)|chang(?:es?|ed|ing))\\s+(?:\\p{L}+\\s+)?with\\s+(${g.NM})(?:.*?(${g.SPOT}))?`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [a, b] = [one(m[1]), one(m[2])];
    const where = spot(m[3]);
    if (a !== undefined && b !== undefined && a !== b)
      return only({ kind: 'move', move: { swap: [a, b], ...(where !== undefined ? { where } : {}) } });
  }
  m = new RegExp(
    `\\b(?:swap|switch|exchange|trade)\\s+(?:over\\s+)?(${g.NM})\\s+(?:and|with|for)\\s+(${g.NM})(?:.*?(${g.SPOT}))?`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [a, b] = [one(m[1]), one(m[2])];
    const where = spot(m[3]);
    if (a !== undefined && b !== undefined && a !== b)
      return only({ kind: 'move', move: { swap: [a, b], ...(where !== undefined ? { where } : {}) } });
  }
  m = new RegExp(
    `(?:\\b(?:put|use|have|give|let)\\s+)?(${g.NM})\\s+(?:(?:does|will|can|should|to|takes?|works?|covers?|steps?|is|go(?:es)?|in|do|cover|take|it|over)\\s+)*(?:(?:on|at|in)?\\s*(${g.SPOT})\\s+)?(?:(?:instead\\s+of|in\\s+place\\s+of|for|replaces?|not|rather\\s+than|over\\s+from|from)\\s+)(${g.NM})(?:.*?(${g.SPOT}))?`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [a, b] = [one(m[1]), one(m[3])];
    const where = spot(m[2] ?? m[4]);
    if (a !== undefined && b !== undefined && a !== b)
      return only({ kind: 'move', move: { in: a, out: b, ...(where !== undefined ? { where } : {}) } });
  }
  m = new RegExp(`\\breplace\\s+(${g.NM})\\s+(?:with|by)\\s+(${g.NM})(?:.*?(${g.SPOT}))?`, 'iu').exec(t);
  if (m !== null) {
    const where = spot(m[3]);
    return only({ kind: 'move', move: { out: one(m[1])!, in: one(m[2])!, ...(where !== undefined ? { where } : { all: true as const }) } });
  }
  m = new RegExp(`\\b(?:move|shift|switch|put|change)\\s+(${g.NM})\\s+from\\s+(${g.SPOT})\\s+(?:in)?to\\s+(${g.SPOT})`, 'iu').exec(t);
  if (m !== null) {
    const [a, from, where] = [one(m[1]), spot(m[2]), spot(m[3])];
    if (a !== undefined && from !== undefined && where !== undefined) return only({ kind: 'move', move: { in: a, from, where } });
  }
  m = new RegExp(
    `^(?:please\\s+|now\\s+|and\\s+|can\\s+you\\s+)*(?:put|move|add|place|seat|sit|shift|give|assign|hand)\\s+(${g.NM})\\s+(?:over\\s+)?(?:(?:on|at|in|to|into|onto|with)\\s+)*(${g.SPOT})[.!?\\s]*$`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [a, where] = [one(m[1]), spot(m[2])];
    if (a !== undefined && where !== undefined) return only({ kind: 'move', move: { in: a, where } });
  }
  m = new RegExp(
    `^(?:please\\s+|now\\s+|and\\s+|can\\s+you\\s+)*(?:take|remove|drop|pull)\\s+(${g.NM})\\s+(?:off|out\\s+of|from|out)\\s*(?:of\\s+)?(?:(${g.SPOT}))?[.!?\\s]*$`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [a, where] = [one(m[1]), spot(m[2])];
    if (a !== undefined) return only({ kind: 'move', move: { out: a, ...(where !== undefined ? { where } : {}) } });
  }
  // "take Finn off Thursday and put Ines on"
  m = new RegExp(
    `^(?:please\\s+|and\\s+|can\\s+you\\s+)*(?:take|get|drop|pull)\\s+(${g.NM})\\s+(?:off|out\\s+of|from)\\s+(${g.SPOT})\\s*(?:,|and|then|&)+\\s*(?:then\\s+)?(?:put|get|add|have|use)\\s+(${g.NM})\\s+(?:on|in|there|instead)\\b`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const [out, where, a] = [one(m[1]), spot(m[2]), one(m[3])];
    if (out !== undefined && a !== undefined && where !== undefined && out !== a)
      return only({ kind: 'move', move: { in: a, out, where } });
  }
  // "Gita and Hugo are coming as a couple"
  if (
    said.length === 2 &&
    /\b(?:as\s+a\s+(?:couple|pair)|(?:are|is)\s+(?:a\s+(?:couple|pair)|married|partners|together)|belong\s+together|(?:want|like)\s+the\s+same\s+\p{L}+)\b/iu.test(
      t,
    ) &&
    !/n't|\bnot\b|\bno\s+longer\b/i.test(t)
  )
    return only({
      kind: 'rules',
      rules: [{ id: `c${dayNo(today)}.1`, kind: 'together', by: { ids: said } }],
      needs: [],
      closed: [],
      shut: [],
      away: [],
    });
  // "give the Saturday late to Cleo", "move Hugo to the table with Kira"
  m = new RegExp(`^(?:please\\s+|and\\s+|can\\s+you\\s+)*(?:give|hand|offer)\\s+(${g.SPOT})\\s+to\\s+(${g.NM})[.!?\\s]*$`, 'iu').exec(t);
  if (m !== null) {
    const [where, a] = [spot(m[1]), one(m[2])];
    if (where !== undefined && a !== undefined) return only({ kind: 'move', move: { in: a, where } });
  }
  if (
    said.length === 2 &&
    s.kind === 'groups' &&
    new RegExp(
      `\\b(?:move|put|seat|sit|place|bring)\\s+(?:${g.NM})\\s+(?:over\\s+)?(?:to|at|on|in|into)\\s+(?:the\\s+)?(?:same\\s+)?\\p{L}+\\s+(?:with|as|of|where)\\s+(?:${g.NM})`,
      'iu',
    ).test(t)
  )
    return only({
      kind: 'rules',
      rules: [{ id: `c${dayNo(today)}.1`, kind: 'together', by: { ids: said } }],
      needs: [],
      closed: [],
      shut: [],
      away: [],
    });
  // "Ben and Finn argue, split them up"
  if (
    said.length === 2 &&
    /\b(?:(?:does|do)(?:\s*n't|\s+not)\s+(?:want|like)\s+(?:to\s+(?:work|be|sit|go)|working|sitting|being)\s+(?:on\s+)?(?:with|next\s+to)|(?:rather|prefers?)\s+not\s+(?:to\s+)?(?:work|be|sit)\s+with|split|separate|apart|argu(?:e|ing)|fight(?:ing)?|fell\s+out|(?:do\s*n't|do\s+not|can't|cannot)\s+(?:get\s+(?:on|along)|stand|work\s+together|(?:do|work|be\s+on|have|share)\s+the\s+same\s+\p{L}+)|not\s+(?:to\s+)?(?:be|work|sit|go)\s+(?:on\s+|together\s+)?with)\b/iu.test(
      t,
    ) &&
    !/\b(?:no\s+longer|any\s*more|not\s+(?:split|separate|apart))\b/i.test(t)
  )
    return only({
      kind: 'rules',
      rules: [{ id: `c${dayNo(today)}.1`, kind: 'apart', by: { ids: said } }],
      needs: [],
      closed: [],
      shut: [],
      away: [],
    });
  // "Asha prefers Saturday off", "Cleo needs one more day off"
  if (said.length === 1 && s.kind !== 'groups') {
    const busy = new RegExp(
      `(?:${g.NM})\\s+(?:has|have|had|'s\\s+got|has\\s+got)\\s+(?:an?|her|his|their|to\\s+(?:go|be|see|take|pick|drive)\\s+\\p{L}+)\\s+(?:(?!shift|turn|${g.partRe})[\\p{L}']+\\s+){1,4}?(${g.SPOT})[.!\\s]*$`,
      'iu',
    ).exec(t);
    const then = busy === null || /\b(?:shifts?|turns?|slots?|more|less|fewer|extra)\b/i.test(t) ? undefined : spot(busy[1]);
    if (then !== undefined)
      return only({
        kind: 'rules',
        rules: [{ id: `c${dayNo(today)}.1`, kind: 'not', who: { ids: said }, where: then }],
        needs: [],
        closed: [],
        shut: [],
        away: said,
      });
    const away = new RegExp(`(?:${g.NM})\\s+(?:[\\p{L}']+\\s+){0,4}?(${g.SPOT})\\s+off\\b`, 'iu').exec(t);
    const where = away === null || /\b(?:no|not|never)\b|n't\b/i.test(t) ? undefined : spot(away[1]);
    if (where !== undefined)
      return only({
        kind: 'rules',
        rules: [{ id: `c${dayNo(today)}.1`, kind: 'not', who: { ids: said }, where }],
        needs: [],
        closed: [],
        shut: [],
        away: said,
      });
    if (/\b(?:an?|one)\s+(?:more|extra|additional|other)?\s*days?\s+off\b/i.test(t) && near === undefined)
      return only({ kind: 'share', unit: said[0]!, by: -1 });
    // "Elin's off until Thursday": back on Thursday
    const till = new RegExp(
      `(?:${g.NM})(?:'s|\\s+is|\\s+will\\s+be)?\\s+(?:off|away|ill|sick|out|not\\s+(?:here|in|back|available)|unavailable|on\\s+(?:holiday|leave))\\s+(?:until|till)\\s+(${g.SPOT})[.!\\s]*$`,
      'iu',
    ).exec(t);
    const back = till === null ? undefined : spot(till[1])?.dates?.[0];
    if (back !== undefined && days.some((d) => d < back))
      return only({
        kind: 'rules',
        rules: [{ id: `c${dayNo(today)}.1`, kind: 'not', who: { ids: said }, where: { dates: days.filter((d) => d < back) } }],
        needs: [],
        closed: [],
        shut: [],
        away: said,
      });
    // "get someone else for Hugo's Friday late"
    const other = new RegExp(
      `\\b(?:get|find|need|want)\\s+(?:some(?:one|body)|any(?:one|body))\\s+(?:else\\s+)?(?:to\\s+(?:do|take|cover)|for)\\s+(?:${g.NM})(?:'s)?\\s+(${g.SPOT})`,
      'iu',
    ).exec(t);
    const of = other === null ? undefined : spot(other[1]);
    if (of !== undefined)
      return only({
        kind: 'rules',
        rules: [{ id: `c${dayNo(today)}.1`, kind: 'not', who: { ids: said }, where: of }],
        needs: [],
        closed: [],
        shut: [],
        away: said,
      });
    if (
      new RegExp(`(?:${g.NM})\\s+(?:[\\p{L}']+\\s+){0,5}?(?:work|do|take|help)\\s+(?:a\\s+(?:bit|little)\\s+)?more[.!\\s]*$`, 'iu').test(
        t,
      ) &&
      !/n't|\bnot\b|\bno\b/i.test(t)
    )
      return only({ kind: 'share', unit: said[0]!, by: 1 });
    const can = new RegExp(
      `(?:${g.NM})\\s+can\\s+(?:(?:do|work|come|make|be\\s+there|manage)\\s+)*(?:in\\s+)?(${g.SPOT})\\s+after\\s+all\\b`,
      'iu',
    ).exec(t);
    const from = can === null ? undefined : spot(can[1])?.dates?.[0];
    if (from !== undefined) return only({ kind: 'people', out: [], back: said, from });
    t = t.replace(
      new RegExp(`(${g.NM})\\s+only\\s+(?:(?:wants?|can|likes?|does|do|works?|to|come|manage)\\s+)+(?=${g.SPOT})`, 'iu'),
      '$1 only ',
    );
  }
  // "only one is needed on Tuesday late", "one is enough on Monday"
  m = new RegExp(
    `^(?:only\\s+|just\\s+|please\\s+|and\\s+)*(one|two|three|four|five|six|\\d{1,2})\\s+(?:people\\s+|person\\s+|of\\s+them\\s+)?(?:is|are|will\\s+be|would\\s+be|'s)\\s+(?:needed|enough|plenty|fine|wanted|all\\s+we\\s+need)\\s+(${g.SPOT})[.!\\s]*$`,
    'iu',
  ).exec(t);
  if (m !== null && s.kind === 'shifts') t = `${m[1]!} ${m[2]!}`;
  // "skip Wednesday, we are doing a stocktake"
  m = new RegExp(
    `^(?:please\\s+|and\\s+|ok(?:ay)?,?\\s+)*(?:skip|leave\\s+out|cancel|drop|close|shut)\\s+(${g.SPOT})(?=\\s*(?:[,.;:!]|because\\b|as\\b|since\\b|$))`,
    'iu',
  ).exec(t);
  if (m !== null && said.length === 0 && s.from !== undefined && spot(m[1])?.rows === undefined && spot(m[1])?.cols === undefined)
    t = `closed ${/^on\b/i.test(m[1]!) ? '' : 'on '}${m[1]!}`;
  // "cut Monday down to one person"
  m = new RegExp(
    `^(?:please\\s+|and\\s+|can\\s+(?:you|we)\\s+)*(?:cut|bring|take|reduce|drop|go|get|raise|increase|put)\\s+(${g.SPOT})\\s+(?:down\\s+|up\\s+|back\\s+)?to\\s+(one|two|three|four|five|six|\\d{1,2})\\b(?!\\s*(?::|am|pm))`,
    'iu',
  ).exec(t);
  if (m !== null && s.kind === 'shifts' && said.length === 0) {
    const where = spot(m[1]);
    if (where !== undefined && where.cols === undefined)
      return only({
        kind: 'rules',
        rules: [],
        needs: (where.rows ?? [undefined]).map((part): Need => ({
          n: count(m![2]!),
          ...(part !== undefined ? { part } : {}),
          ...(where.days !== undefined ? { days: where.days } : {}),
          ...(where.dates !== undefined ? { dates: where.dates } : {}),
        })),
        closed: [],
        shut: [],
        away: [],
      });
  }
  t = t.replace(/\bnot\s+(?:open(?:ing)?|working)\s+(?=(?:on\s+)?\p{L}+day)/iu, 'closed ').replace(/\s+after\s+all\b/i, '');
  // ---- the plan itself ------------------------------------------------------------------------------------------------------------------
  const POLITE =
    '^(?:please\\s+|now\\s+|and\\s+|ok(?:ay)?,?\\s+|can\\s+you\\s+|we\\s+need\\s+(?:to\\s+)?|let\\s+us\\s+|make\\s+(?:it\\s+)?|use\\s+|add\\s+|with\\s+)*';
  const who = s.kind === 'share' ? g.seats : g.names;
  const everyWord = who.re;
  // "Asha is not coming", "take Finn out of the plan", "Ben is away" where things are shared out
  m =
    new RegExp(
      `^(?:please\\s+|and\\s+|sorry,?\\s+)*(${everyWord}(?:\\s*(?:,|and|&)+\\s*${everyWord})*)\\s+(?:(?:is|are|will)(?:n't|\\s+not)\\s+(?:be\\s+)?(?:coming|there|in\\s+it|taking\\s+part|on\\s+it|attending)|(?:can't|cannot|won't)\\s+(?:come|make\\s+it|be\\s+there|attend)|(?:has|have)\\s+(?:left|cancelled|dropped\\s+out|resigned|quit)|no\\s+longer\\s+(?:works?|helps?|is|comes?)\\s+(?:here|with\\s+us|for\\s+us)|(?:is|are)\\s+leaving(?:\\s+(?:us|the\\s+\\p{L}+))?|dropped\\s+out|cancelled|(?:is|are)\\s+out)[.!\\s]*$`,
      'iu',
    ).exec(t) ??
    new RegExp(
      `^(?:please\\s+|and\\s+)*(?:take|leave|remove|drop|cross|keep)\\s+(${everyWord}(?:\\s*(?:,|and|&)+\\s*${everyWord})*)\\s+(?:off\\s+(?:everything|all\\s+of\\s+(?:it|them)|all\\s+(?:the\\s+)?\\p{L}+)|out(?:\\s+(?:of|from)\\s+(?:it|this|the\\s+(?:plan|rota|roster|list|seating|group|draw|whole\\s+\\p{L}+)))?|off\\s+(?:the\\s+(?:plan|rota|roster|list)|it)|from\\s+(?:it|the\\s+(?:plan|rota|roster|list)))(?:\\s+(?:completely|altogether|this\\s+time))?[.!\\s]*$`,
      'iu',
    ).exec(t) ??
    (s.kind === 'share'
      ? new RegExp(
          `^(?:please\\s+|and\\s+)*(${everyWord})\\s+(?:is\\s+|'s\\s+)?(?:away|off|ill|sick|out|on\\s+(?:holiday|leave)|not\\s+(?:here|there|in))\\b`,
          'iu',
        ).exec(t)
      : null);
  if (m !== null) {
    const out = who.ids(m[1]!);
    if (out.length > 0) return only({ kind: 'people', out, back: [] });
  }
  m = new RegExp(
    `^(?:please\\s+|and\\s+)*(?:(?:put|bring|take|add|include)\\s+(${everyWord})\\s+(?:back|in|to\\s+(?:it|the\\s+(?:plan|rota|roster|list))|again|as\\s+well|too|back\\s+in)|(${everyWord})\\s+(?:is|can|comes?|will\\s+be)\\s+(?:coming|come|back|better|well)(?:\\s+(?:again|after\\s+all|at\\s+work|in))*)(?:\\s*(${g.SPOT}))?[.!\\s]*$`,
    'iu',
  ).exec(t);
  if (m !== null) {
    const back = who.ids(m[1] ?? m[2]!);
    const from = spot(m[3])?.dates?.[0];
    if (back.length > 0) return only({ kind: 'people', out: [], back, ...(from !== undefined ? { from } : {}) });
  }
  // "lock Friday", "leave Monday as it is"
  m = new RegExp(
    `^(?:please\\s+|and\\s+|now\\s+|ok(?:ay)?,?\\s+)*(?:(?:lock|freeze|pin|(?:do\\s*n't|do\\s+not)\\s+(?:touch|change|move))\\s+(?:in\\s+)?(${g.SPOT})|(?:keep|leave)\\s+(${g.SPOT})\\s+(?:exactly\\s+|just\\s+)?(?:as\\s+(?:it|they)\\s+(?:is|are|stands?)|alone|like\\s+(?:that|this)|unchanged)|(${g.SPOT})\\s+(?:stays?\\s+(?:as|like|the\\s+same)|is\\s+(?:fixed|final|agreed|settled|sorted|done|perfect)))\\b`,
    'iu',
  ).exec(t);
  if (m !== null && said.length === 0) {
    const where = spot(m[1] ?? m[2] ?? m[3]);
    if (where !== undefined) return only({ kind: 'keep', where });
  }
  // "add Sunday as well", "open on Sunday too"
  if (s.from !== undefined && s.kind !== 'groups' && s.kind !== 'share' && said.length === 0) {
    m = new RegExp(
      `^(?:please\\s+|and\\s+|now\\s+|can\\s+(?:you|we)\\s+|we\\s+(?:are|'re)\\s+|let's\\s+)*(?:(?:also\\s+)?(?:add|include|open|do|work|plan)\\s+(?:up\\s+)?(?:on\\s+)?(${g.SPOT})(?:\\s+(?:as\\s+well|too|also|back))?|(?:also|and)\\s+(?:on\\s+)?(${g.SPOT})(?:\\s+(?:as\\s+well|too))?|(?:on\\s+)?(${g.SPOT})\\s+(?:as\\s+well|too|also))[.!?\\s]*$`,
      'iu',
    ).exec(t);
    const where = m === null ? undefined : g.spotOf((m[1] ?? m[2] ?? m[3])!);
    if (where?.days !== undefined && where.rows === undefined && where.dates === undefined && where.cols === undefined)
      return only({ kind: 'span', open: where.days });
  }
  // "only the early on Saturday", "no late on Saturday": the other times of that day are not worked
  if (s.kind === 'shifts' && parts.length > 1 && said.length === 0 && !/\b(?:after|before|then|follow\p{L}*|than|row|\d+)\b/iu.test(t)) {
    const just = new RegExp(
      `\\b(?:only|just)\\s+(?:have\\s+|need\\s+|do\\s+|run\\s+)?(?:the\\s+|an?\\s+)?(?:${g.partRe})\\b|\\b(?:${g.partRe})(?:\\s+shifts?)?\\s+only\\b`,
      'iu',
    ).test(t);
    const none =
      /^(?:please\s+|and\s+|now\s+|we\s+(?:have|need|want)\s+|there\s+is\s+)*(?:no|nobody|no-?one|cancel|drop|skip|leave\s+out|without)\b/i.test(
        t,
      );
    const where = just || none ? spot(t) : undefined;
    if (where?.rows !== undefined && (where.days ?? where.dates) !== undefined) {
      const { rows } = where;
      const needs = (none ? rows : parts.filter((p) => !rows.includes(p))).map((part): Need => ({
        n: 0,
        part,
        ...(where.days !== undefined ? { days: where.days } : {}),
        ...(where.dates !== undefined ? { dates: where.dates } : {}),
      }));
      if (needs.length > 0) return only({ kind: 'rules', rules: [], needs, closed: [], shut: [], away: [] });
    }
  }
  // "Asha asked for fewer lates"
  if (s.kind === 'shifts' && parts.length > 0) {
    m = new RegExp(
      `(${g.NM})\\s+(?:[\\p{L}']+\\s+){0,5}?(?:(one|an?|two|three|\\d)\\s+)?(more|extra|less|fewer)\\s+(${g.partRe})\\b`,
      'iu',
    ).exec(t);
    const rows = m === null ? undefined : g.spotOf(m[4]!)?.rows;
    const unit = m === null ? undefined : one(m[1]);
    if (m !== null && unit !== undefined && rows !== undefined)
      return only({ kind: 'share', unit, by: (/more|extra/i.test(m[3]!) ? 1 : -1) * count(m[2] ?? 'one'), rows });
  }
  // "more people on Saturday", "take one person off Tuesday early"
  m = new RegExp(
    `^(?:please\\s+|and\\s+|we\\s+need\\s+|can\\s+we\\s+have\\s+)*(?:(more)\\s+(?:people\\s+|staff\\s+|hands\\s+|help\\s+|cover\\s+)?(${g.SPOT})|(?:take|have|with)\\s+(one|two|three|\\d)\\s+(?:people\\s+|person\\s+)?(?:off|fewer|less)\\s+(${g.SPOT})|(one|two|three|\\d)\\s+(?:people\\s+|person\\s+)?(?:fewer|less)\\s+(?:people\\s+|person\\s+)?(${g.SPOT}))(?:\\s+please)?[.!?\\s]*$`,
    'iu',
  ).exec(t);
  if (m !== null && s.kind === 'shifts' && said.length === 0) {
    const where = spot(m[2] ?? m[4] ?? m[6]);
    if (where !== undefined) return only({ kind: 'more', n: m[1] !== undefined ? 1 : -count((m[3] ?? m[5])!), where });
  }
  // "one more on Friday evening", "an extra pair of hands"
  m = new RegExp(
    `\\b(one|an?|two|three|\\d)\\s+(?:more|extra|additional)\\s*(?:people|person|pairs?\\s+of\\s+hands|hands|of\\s+them|staff|helpers?|volunteers?)?\\s*(${g.SPOT})?(?=\\s*(?:[.!?]|$|please))`,
    'iu',
  ).exec(t);
  if (m !== null && s.kind === 'shifts' && said.length === 0) {
    const where = spot(m[2]);
    return only({ kind: 'more', n: count(m[1]!), ...(where !== undefined ? { where } : {}) });
  }
  m = new RegExp(
    `\\b(?:give|let)?\\s*(${g.NM})\\s+(?:(?:should|to|do|have|gets?|has|does|works?|wants?|would\\s+like|said|says|he|she|they|can|could|will|happily|take|asked\\s+for|needs?)\\s+)*(one|an?|two|three|\\d)\\s+(?:\\p{L}+\\s+)?(more|extra|less|fewer)\\b|(${g.NM})\\s+(?:(?:should|to|do|have|gets?|has|does|works?|wants?|would\\s+like)\\s+)*(more|less|fewer)\\s+(?:shifts?|days?|turns?|jobs?)\\b`,
    'iu',
  ).exec(t);
  if (m !== null && s.kind !== 'groups' && s.kind !== 'slots') {
    const unit = one(m[1] ?? m[4]);
    const up = /more|extra/i.test(m[3] ?? m[5]!);
    if (unit !== undefined) return only({ kind: 'share', unit, by: (up ? 1 : -1) * count(m[2] ?? 'one') });
  }
  // "one more table", "use seven tables"
  const word = (s.word ?? 'group').toLowerCase();
  if (s.kind === 'groups') {
    m = new RegExp(
      `${POLITE}(one|an?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2})\\s+(more\\s+|extra\\s+|another\\s+|fewer\\s+|less\\s+)?(?:${word}|table|group|team|room)s?(\\s+(?:more|extra|fewer|less|please|instead))*[.!?\\s]*$|${POLITE}(another)\\s+(?:${word}|table|group|team|room)[.!?\\s]*$`,
      'iu',
    ).exec(t);
    if (m !== null) {
      const more = `${m[2] ?? ''}${m[3] ?? ''}${m[4] ?? ''}`;
      const n = m[1] === undefined ? 1 : count(m[1]);
      if (/more|extra|another/i.test(more)) return only({ kind: 'groups', by: n });
      if (/fewer|less/i.test(more)) return only({ kind: 'groups', by: -n });
      if (n >= 1) return only({ kind: 'groups', count: n });
    }
  }
  // "early until 14:00", "the late shift starts at 4pm"
  if (s.kind === 'shifts' && parts.length > 0) {
    m = new RegExp(
      `\\b(${parts.map(esc).join('|')})s?(?:\\s+shifts?)?\\s+(?:(?:to\\s+)?(?:be|start|end|finish|run)\\s+)?(?:(one|an|two|three)\\s+hours?|half\\s+an\\s+hour|(\\d{1,3})\\s+min(?:ute)?s?)\\s+(longer|shorter|earlier|later)\\b`,
      'iu',
    ).exec(t);
    if (m !== null) {
      const part = s.parts!.find((p) => p.name?.toLowerCase() === m![1]!.toLowerCase())!;
      const by =
        (m[3] !== undefined ? Number(m[3]) : m[2] === undefined ? 30 : 60 * count(m[2] === 'an' ? 'one' : m[2])) *
        (/longer|later/i.test(m[4]!) ? 1 : -1);
      const both = /earlier|later/i.test(m[4]!);
      if (
        part.from !== undefined &&
        part.to !== undefined &&
        part.to + by <= 1440 &&
        part.from + (both ? by : 0) >= 0 &&
        part.to + by > part.from
      )
        return only({ kind: 'hours', part: part.name!, ...(both ? { from: part.from + by } : {}), to: part.to + by });
    }
    m = new RegExp(
      `\\b(${parts.map(esc).join('|')})s?(?:\\s+shifts?)?\\b[^,.;]{0,24}?\\b(to|until|till|ends?(?:\\s+at)?|finish(?:es)?(?:\\s+at)?|from|starts?(?:\\s+at)?|begins?(?:\\s+at)?)\\s+(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?(?![\\d:])`,
      'i',
    ).exec(t);
    // the hours of one part are the same on every day of a plan
    if (m !== null && new RegExp(`\\b(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?\\b`, 'i').test(t)) return undefined;
    if (m !== null && hoursIn(t).length === 0) {
      const part = s.parts!.find((p) => p.name?.toLowerCase() === m![1]!.toLowerCase())!;
      const ends = /^(?:to|until|till|end|finish)/i.test(m[2]!);
      const h = Number(m[3]);
      const plain = h * 60 + Number(m[4] ?? 0);
      const at =
        /pm/i.test(m[5] ?? '') && h < 12
          ? plain + 720
          : m[5] === undefined && m[4] === undefined && h <= 12 && ends && part.from !== undefined && plain <= part.from
            ? plain + 720
            : plain;
      if (at <= 1440) return only({ kind: 'hours', part: part.name!, ...(ends ? { to: at } : { from: at }) });
    }
  }
  // "start on Tuesday instead", "until the 24th", "make it two weeks"
  if (s.from !== undefined && said.length === 0) {
    m = new RegExp(
      `${POLITE}(?:start(?:ing)?|begin(?:ning)?|from)\\s+(?:on\\s+|from\\s+|it\\s+on\\s+)?(?:the\\s+)?([\\p{L}\\d ]{3,24}?)(?:\\s+(?:instead|please|rather))?[.!\\s]*$`,
      'iu',
    ).exec(t);
    const from = m === null ? undefined : oneDay(m[1]!, today) === undefined ? undefined : (spot(m[1])?.dates?.[0] ?? oneDay(m[1]!, today));
    if (from !== undefined) return only({ kind: 'span', from });
    m = new RegExp(
      `${POLITE}(?:it\\s+)?(?:go(?:es)?\\s+on\\s+|run\\s+|extend\\s+(?:it\\s+|the\\s+\\p{L}+\\s+)?)?(?:until|till|up\\s+to|to)\\s+(?:the\\s+)?([\\p{L}\\d ]{3,24}?)(?:\\s+(?:instead|please|rather|too))?[.!\\s]*$`,
      'iu',
    ).exec(t);
    const end = /^(?:the\s+)?end\s+of\s+(?:the\s+)?(.+)$/i.exec(m?.[1] ?? '')?.[1];
    const to =
      m === null
        ? undefined
        : end !== undefined
          ? spanIn(/^month$/i.test(end) ? 'this month' : end, today)?.to
          : (oneDay(m[1]!, today, s.from) ?? oneDay(`the ${m[1]!}`, today, s.from));
    if (to !== undefined) return only({ kind: 'span', to });
    m =
      /^(?:please\s+|and\s+)*(?:(?:make|run|do|plan)\s+(?:it\s+)?(?:for\s+)?|for\s+|it\s+for\s+)(one|two|three|four|five|six|eight|\d{1,2})\s+weeks?(?:\s+(?:instead|please|long))?[.!\s]*$/i.exec(
        t,
      );
    if (m !== null && s.kind !== 'slots') return only({ kind: 'span', weeks: count(m[1]!) });
  }
  // "put the vegetarians at table 2", "the Rao family at table 1": whoever a column says they are
  if (s.kind === 'groups')
    t = t
      .replace(/^(?:please\s+|and\s+)*(?:put|seat|sit|place)\s+(?=the\s|all\s)/i, '')
      .replace(
        new RegExp(`(${g.VAL})\\s+(?:family|families|side|group|party|household|${c.facts.map((f) => esc(f.header)).join('|')})\\b`, 'giu'),
        '$1',
      );
  const w = new Said(t);
  const read = readRules(w, ctx);
  // somebody who is on the list is known, whatever was said of them
  const r = { ...read, unknown: read.unknown.filter((u) => g.names.ids(u).length === 0 && g.kinds.pick(u) === undefined) };
  // a day, a time or a table that was said and used for nothing
  const left = [...w.text.matchAll(new RegExp(g.SPOT, 'giu'))].map((x) => x[0].trim()).filter((x) => g.spotOf(x) !== undefined);
  const wide = r.rules.find(
    (x) => (x.kind === 'most' && x.who === undefined && x.where === undefined) || (x.kind === 'least' && x.who === undefined),
  );
  // "no more than two on Friday" is said of Friday, and of nobody's whole week
  if (wide !== undefined && left.length > 0) {
    const where = spot(left.join(' and '));
    if (s.kind !== 'shifts' || wide.kind !== 'most' || r.rules.length > 1 || where === undefined || where.cols !== undefined)
      return undefined;
    const on = { ...(where.days !== undefined ? { days: where.days } : {}), ...(where.dates !== undefined ? { dates: where.dates } : {}) };
    const needs = (where.rows ?? [undefined]).map((part): Need => ({ n: wide.n, ...(part !== undefined ? { part } : {}), ...on }));
    return only({ kind: 'rules', rules: [], needs, closed: [], shut: [], away: [] });
  }
  // a name that was left out of it, or a word that turns the meaning round: what was read is not what was said
  const taken = r.rules.length + r.needs.length + r.closed.length + r.shut.length > 0 || r.need !== undefined || size0(r) !== undefined;
  const over = w.text.replace(new RegExp(g.SPOT, 'giu'), ' ');
  if (
    taken &&
    (g.names.ids(over).length > 0 ||
      /\b(?:off|not|never|nobody|no-?one|none|both|except|unless|without|swap\p{L}*|only|unhappy|anymore|any\s+more|no\s+longer)\b|n't\b/iu.test(
        over,
      ))
  )
    return undefined;
  const rest = taken
    ? over
        .split(/[^\p{L}\p{N}'-]+/u)
        .filter((x) => x.length > 3 && !GLUE.has(x.toLowerCase()) && !DOING.has(x.toLowerCase()) && !SMALL.has(x.toLowerCase()))
        .slice(0, 3)
    : [];
  const doubts = [...new Set([...r.doubts, ...left, ...rest])];
  // "nobody more than eight", where things are shared out, is how many somebody gets
  const each = s.kind !== 'share' ? undefined : r.rules.find((x) => x.kind === 'most' && x.who === undefined && x.where === undefined);
  const size = r.size ?? (each?.kind === 'most' ? each.n : undefined);
  const once = (x: Rule): Rule => ('where' in x && x.where !== undefined ? ({ ...x, where: inPlan(x.where, t) ?? x.where } as Rule) : x);
  const rules = r.rules
    .filter((x) => x !== each)
    .map(once)
    .map((x, i): Rule => ({ ...x, id: `c${dayNo(today)}.${i + 1}` }));
  const needs = r.needs.map((x): Need => {
    const y = inPlan({ ...(x.days !== undefined ? { days: x.days } : {}), ...(x.dates !== undefined ? { dates: x.dates } : {}) }, t);
    return {
      n: x.n,
      ...(x.part !== undefined ? { part: x.part } : {}),
      ...(y?.days !== undefined ? { days: y.days } : {}),
      ...(y?.dates !== undefined ? { dates: y.dates } : {}),
    };
  });
  const shut = inPlan({ days: r.shut }, t);
  if (rules.length + needs.length + r.closed.length + r.shut.length === 0 && r.need === undefined && size === undefined)
    return r.unknown.length > 0
      ? { change: { kind: 'rules', rules: [], needs: [], closed: [], shut: [], away: [] }, unknown: r.unknown, doubts }
      : undefined;
  return {
    change: {
      kind: 'rules',
      rules,
      needs,
      ...(r.need !== undefined ? { need: r.need } : {}),
      ...(size !== undefined ? { size } : {}),
      closed: [...r.closed, ...(shut?.dates ?? [])],
      shut: shut?.days ?? [],
      away: rules.flatMap((x) => (x.kind === 'not' && 'ids' in x.who ? x.who.ids : [])),
    },
    unknown: r.unknown,
    doubts,
  };
}

const size0 = (r: { readonly size?: number }): number | undefined => r.size;
/** Said around a change, and nothing of it. */
const SMALL = new Set(
  'please thanks thank would could should think maybe make made need needs want wants like just also well today tomorrow because since still sorry okay instead people person shift shifts rota roster plan table tables group groups smaller bigger larger everyone everybody there them they week each every have least most more than'.split(
    ' ',
  ),
);
