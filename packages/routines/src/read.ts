/**
 * ADR 0168 — a checklist an assistant wrote, instructions of one's own, a scribble or a sentence, read into steps. Each step is answered with what tells most: a
 * reading, a photo or a choice where the words ask for one, and a tick only where nothing else would do. The same text gives the same steps every time.
 */
import {
  BAD_CHOICE,
  BAD_YES,
  CLOSER,
  DO,
  FIGURE,
  IN_WORDS,
  MEASURE,
  META,
  NOTE_DOWN,
  PHOTO,
  PHOTO_IF,
  STEPS_HEAD,
} from './lexicon/words.js';
import { limitsIn, measured, unitIn, usual, type Limits } from './limits.js';
import { bare, linesOf, sentences, type Line } from './lines.js';
import { LIMITS, type Found, type Step, type StepAsk, type StepKind } from './model.js';
import { daysIn, timeIn, whenIn, type Timed } from './when.js';

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const tidy = (s: string): string =>
  cap(
    s
      .replace(/\s+/g, ' ')
      .replace(/^\s*(?:[-–—,:;.)]\s*)+/, '')
      .replace(/\s*(?:[-–—,:;(]\s*)+$/, '')
      .replace(/(?<!\betc)(?<!\bLtd)[.!]+$/, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s+([,.;:?)])/g, '$1')
      .trim(),
  );
const BLANK =
  /[_…]{2,}|\.{4,}|\[\s*\]|\(\s*(?:number|value|amount|figure|#|text|write here|fill in|name|signature)\s*\)|(?<=[:=])\s*(?:\.{3}|…)\s*/gi;
const YESNO = /\s*[([]?\s*\b(?:yes\s*(?:\/|or)\s*no|y\s*\/\s*n|ja\s*\/\s*nein)\b\s*[)\]]?\s*[,;:.]?/i;
const ASKS = /^(?:is|are|was|were|has|have|does|do|did|can|could|any|anything|anybody|anyone|all|everything|everybody)\b/i;
const OPEN_ASK = /^(?:what|which|who|when|where|how(?!\s+(?:many|much)))\b/i;
/** "(calm / busy / chaotic)", "ok / expired", ": good, ok, tense". */
function choicesIn(t: string): { readonly choices: string[]; readonly rest: string } | undefined {
  const clean = (l: string[]): string[] => l.map((x) => x.replace(/^[\s"“(]+|[\s"”).]+$/g, '').trim()).filter((x) => x !== '');
  const good = (l: string[]): boolean =>
    l.length >= 2 &&
    l.length <= LIMITS.choices &&
    new Set(l.map((x) => x.toLowerCase())).size === l.length &&
    l.every((x) => x.split(/\s+/).length <= 3 && x.length <= LIMITS.choice && /[\p{L}\d]/u.test(x));
  const p = /\(([^()]*?(?:\s\/\s|\/|\|)[^()]*)\)\s*[.?]?$/.exec(t);
  const inside = p === null ? undefined : clean(p[1]!.split(/\s*[/|]\s*/));
  if (p !== null && inside !== undefined && good(inside) && !UNITY.test(p[1]!)) return { choices: inside, rest: t.slice(0, p.index) };
  const q = /\(([^()]*,[^()]*)\)\s*[.?]?$/.exec(t);
  const few = q === null ? [] : clean(q[1]!.split(/\s*,\s*(?:or\s+)?|\s+or\s+/));
  if (q !== null && few.length >= 3 && good(few) && RATED.test(t.slice(0, q.index)) && !DO.test(t))
    return { choices: few, rest: t.slice(0, q.index) };
  const c = /^(.{2,80}?)\s*[:：]\s*([^:]+)$/.exec(t);
  if (c !== null) {
    const spaced = /\s\/\s/.test(c[2]!) ? clean(c[2]!.split(/\s+\/\s+/)) : clean(c[2]!.split('/'));
    if (spaced.length >= 2 && good(spaced) && !UNITY.test(c[2]!)) return { choices: spaced, rest: c[1]! };
    const listed = clean(c[2]!.split(/\s*,\s*(?:or\s+)?|\s+or\s+/));
    if (listed.length >= 3 && good(listed) && listed.every((x) => x.split(/\s+/).length <= 2) && RATED.test(c[1]!) && !DO.test(listed[0]!))
      return { choices: listed, rest: c[1]! };
  }
  const e = /^(.{3,80}?)\s+([\p{L}\d]+(?:\s[\p{L}\d]+)?(?:\s\/\s[\p{L}\d]+(?:\s[\p{L}\d]+)?){2,})$/u.exec(t);
  if (e !== null) {
    const l = clean(e[2]!.split(/\s\/\s/));
    if (good(l)) return { choices: l, rest: e[1]! };
  }
  return undefined;
}
const UNITY = /\b(?:mg|m|km|g|kg|l|and)\s?\/\s?(?:l|s|h|m3|or|week|day)\b|\d\s*\/\s*\d(?!\s*\/|.*\/\s*\p{L})/iu;
const RATED =
  /\b(?:gauge|fuel|tank|mood|state|condition|level|status|rate|rating|quality|weather|colou?r|size|how|result|feeling|cleanliness|traffic)\b/i;
const HIGH = /^(?:is|are)\b.*\b(?:lower|higher|above|below)\b/i;

/** "£____", "____ °C": a figure goes there. */
const MONEY_GAP = /[€£$₹]\s*_{2,}|_{2,}\s*(?:[€£$₹%°]|(?:kg|g|l|ml|km|bar|kwh)\b)/i;
export interface Told {
  readonly part?: string | undefined;
  readonly label?: string | undefined;
  /** What a table says the answer should be. */
  readonly target?: string | undefined;
  /** What a table says the answer is: "photo", "°C", "✓". */
  readonly type?: string | undefined;
  readonly line?: string | undefined;
  /** It stands in a list of what is counted. */
  readonly counting?: boolean | undefined;
  /** It stood among plain sentences. */
  readonly loose?: boolean | undefined;
}
type Made = Omit<Step, 'id'>;
/** The words of the limit go out of the step: they stand beside it. */
function withoutLimit(t: string, l: Limits): string {
  const said = l.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const paren = new RegExp(String.raw`\s*[([][^()[\]]*${said}[^()[\]]*[)\]]`, 'i');
  if (paren.test(t)) return t.replace(paren, ' ');
  const cut = t
    .replace(
      new RegExp(
        String.raw`\s*(?:[-–—,:;]\s*)?(?:\b(?:(?:it|this|which|that)\s+)?(?:should|must|has to|needs? to|ought to|to)\s+(?:be|stay|read|show|have)\b|\bis\b|\bare\b|\bat\b|\bof\b)?\s*(?:a\s+|the\s+)?${said}(?:\s*(?:°\s?[CF]?|%|degrees?(?:\s+celsius)?|\p{L}{1,3}\b(?=\s*$)))?`,
        'iu',
      ),
      ' ',
    )
    // "pressure should not fall (below 3 bar)": what turned the limit round goes with it
    .replace(/\s*,?\s*\b(?:it\s+)?(?:(?:should|must|shall|may|can|has to|do|let it)\s+)?(?:not|never)\b(?:\s+[a-z]+){0,4}\s*$/i, '')
    .replace(/\s*[,:;–—-]?\s*\b(?:should|must|shall|has to)\s*$/i, '')
    .replace(/\s*[-–—,:;]\s*$/, '')
    .trim();
  return /\p{L}{2,}/u.test(
    cut.replace(/\b(?:must|should|shall|may|can|has to|have to|not|no|be|is|it|always|never|keep|do|let|go|fall|present)\b/gi, ' '),
  )
    ? cut
    : t;
}
/** What is said after "if": what to do where it is not as it should be. */
const IF =
  /(?:^|[,.;–—-]\s*when\s+|[,.;–—-]\s*|\s(?=if|in case))((?:if|in case)\s+(?:(?:it|this|that|they|one|any|a|the|not|there|yes|no|more|less|something)\b)[^.;]*)[.;]?\s*$/i;

export function stepOf(raw: string, o: Told = {}): Made | undefined {
  let t = bare(raw)
    .replace(/^(?:\(?\d{1,2}\)?[.):]\s+)/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t === '' || !/\p{L}{2,}/u.test(t)) return undefined;
  const line = o.line ?? t;
  const all = sentences(t);
  const notes: string[] = [];
  let otherwise: string | undefined;
  // "Check the tyre pressure. It should be between 3.0 and 3.5 bar." belongs together; what else is said is how it is done
  if (all.length > 1) {
    const keep: string[] = [all[0]!];
    for (const s of all.slice(1)) {
      if (/^\W*(?:yes\s*(?:\/|or)\s*no|y\s*\/\s*n)\W*$/i.test(s)) keep.push(s);
      else if (/^how (?:many|much)\b/i.test(s)) keep.push(s);
      else if (/^(?:if|in case|when)\b/i.test(s)) otherwise = [otherwise, s].filter((x) => x !== undefined).join(' ');
      else if (limitsIn(s) !== undefined && limitsIn(all[0]!) === undefined && !/\b(?:minutes?|hours?|seconds?)\b/i.test(s)) keep.push(s);
      else notes.push(s);
    }
    t = keep.join(' ');
  }
  const cond = IF.exec(t);
  // "take pictures if something is broken": only then, and no photo each time
  const sometimes = cond !== null && PHOTO.test(t.slice(0, cond.index));
  if (cond !== null && cond.index > 3 && !sometimes) {
    const rest = t.slice(0, cond.index).trim();
    if (/\p{L}{3,}/u.test(rest)) {
      otherwise = [cond[1]!, otherwise].filter((x) => x !== undefined).join('. ');
      t = rest.replace(/[,;–—-]\s*$/, '');
    }
  }
  const has = `${t} ${o.target ?? ''}`.trim();
  const blank = new RegExp(BLANK.source, 'i').test(t);
  const figures = /\(\s*(?:number|value|amount|figure|#)\s*\)/i.test(t);
  t = t.replace(BLANK, ' ').replace(/\s+/g, ' ').trim();
  const said =
    o.label !== undefined && !t.toLowerCase().includes(o.label.toLowerCase()) ? `${o.label}: ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t;
  const type = o.type ?? '';
  const only = onlyIn(t);
  if (only !== undefined) t = t.replace(only.said, ' ').trim();
  let kind: StepKind | undefined;
  let ask: StepAsk | undefined;
  let choices: readonly string[] | undefined;
  let text = only !== undefined ? said.replace(only.said, ' ') : said;
  let limit: Limits | undefined;
  let unit: string | undefined;
  const photo = PHOTO.test(t) && !PHOTO_IF.test(t.slice(Math.max(0, t.search(PHOTO) - 4)));
  const c = choicesIn(t);
  const rate = /[([]\s*([01])\s*(?:-|–|to)\s*(5|10)\s*[)\]]|\bfrom\s+([01])\s+to\s+(5|10)\b/i.exec(t);
  if (rate !== null && /\b(?:rate|rating|score|grade|how|satisf\p{L}*|mood|scale|stars?)\b/iu.test(t) && Number(rate[2] ?? rate[4]) === 5) {
    const low = Number(rate[1] ?? rate[3]);
    kind = 'choice';
    choices = Array.from({ length: 6 - low }, (_x, i) => String(i + low));
    text = said.replace(rate[0], ' ');
  } else if (/photo|picture|image|screenshot/i.test(type)) kind = 'photo';
  else if (YESNO.test(t)) {
    kind = 'yes_no';
    text = said.replace(YESNO, ' ');
  } else if (c !== undefined) {
    kind = 'choice';
    choices = c.choices;
    text = o.label !== undefined ? `${o.label}: ${c.rest}` : c.rest;
  } else if (photo) kind = 'photo';
  else {
    limit = limitsIn(has);
    // "0" or "0–4" in a column of its own
    if (limit === undefined && o.target !== undefined) limit = targetIn(o.target, `${t} ${type}`);
    unit = limit?.unit ?? unitIn(type) ?? undefined;
    const figure = FIGURE.test(t) || measured(t) || /\bhow (?:many|much)\b/i.test(t);
    const down = NOTE_DOWN.test(t);
    const zero = /^(.{2,40}?)\s*[:=]\s*(\d+(?:[.,]\d+)?)$/.exec(t);
    if (/^(?:order|buy|get|call|ask|refill|restock)\b/i.test(t) && /\bif\b/i.test(t)) kind = 'tick';
    else if (limit !== undefined && !HIGH.test(t)) kind = 'number';
    else if (zero !== null && measured(t)) {
      kind = 'number';
      const n = Number(zero[2]!.replace(',', '.'));
      limit = { min: n, max: n, said: zero[2]!, at: 0, ...(usual(t) !== undefined ? { unit: usual(t)! } : {}) };
      text = zero[1]!;
    } else if (/^(?:number|numeric|figure|value|°c|%|count|integer)$/i.test(type.trim()) || (type !== '' && unitIn(type) !== undefined))
      kind = 'number';
    else if (blank && o.counting === true && !IN_WORDS.test(t) && !/\bby\s*$/i.test(t)) kind = 'number';
    else if (blank && /\(\p{L}{1,12}\)\s*$/u.test(t) && !IN_WORDS.test(t)) kind = 'number';
    else if (MONEY_GAP.test(raw)) kind = 'number';
    else if (
      (!DO.test(t) || /\b(?:meter|gauge|counter)\s+readings?\W*$/i.test(t)) &&
      /\breadings?\W*$/i.test(t) &&
      t.split(/\s+/).length <= 5
    )
      kind = 'number';
    else if (figures || /\bhow (?:many|much)\b/i.test(t) || (blank && figure && !IN_WORDS.test(t))) kind = 'number';
    else if (MEASURE.test(t.replace(/^(?:please|then|also)\s+/i, '')) && !(IN_WORDS.test(t) && !figure) && !/\b(?:out|through)\b/i.test(t))
      kind = 'number';
    else if (down && figure && !/\bif\b/i.test(t)) kind = 'number';
    else if (!DO.test(t) && figure && t.split(/\s+/).length <= 5 && !/\?$/.test(t) && !/\p{L}+ed\b/iu.test(t)) kind = 'number';
    else if (/^(?:check|verify|control|test|look at|monitor|see)\b/i.test(t) && measured(t)) [kind, ask] = ['number', 'kind'];
    if (kind === 'number') {
      const own = /\((\p{L}{1,12})\)\s*$/u.exec(t);
      if (unit === undefined && own !== null) {
        unit = unitIn(`1 ${own[1]!}`) ?? own[1]!.toLowerCase();
        text = text.replace(/\s*\(\p{L}{1,12}\)\s*$/u, '');
      }
      unit = unit ?? unitIn(t.replace(/\d+\s*(?:min|minutes|hours?)\b/gi, '')) ?? usual(t);
      if (unit === '°') unit = '°C';
      if (limit !== undefined) text = withoutLimit(text, limit);
    }
  }
  if (kind === undefined) {
    if (/\?\s*$/.test(t) && OPEN_ASK.test(t)) kind = 'words';
    // "Lost property: what and where", "Damage to report"
    else if (!DO.test(t) && (/[:：]\s*(?:what|where|who|which)\b/i.test(t) || /\bto (?:report|mention|pass on|note)\W*$/i.test(t)))
      kind = 'words';
    else if (/\?\s*$/.test(t))
      kind =
        /^any(?:thing)?\b.*\b(?:to|for|else|unusual|other|notes?|comments?|open|remarks?|know|know about|tell|mention|say|report|pass on)\b/i.test(
          t,
        )
          ? 'words'
          : 'yes_no';
    else if (/^any(?:thing|body|one)\b/i.test(t)) kind = 'words';
    else if (ASKS.test(t) && /^(?:is|are|has|does|any|anything)\b/i.test(t) && !DO.test(t))
      kind = /^any(?:thing)?\b/i.test(t) && /\b(?:unusual|to|else)\b/i.test(t) ? 'words' : 'yes_no';
    else if (blank) kind = 'words';
    else if (
      NOTE_DOWN.test(t) &&
      (/^(?:please\s+)?(?:write|note|describe|record|jot|enter|log|fill in|list)\b/i.test(t) || /\b(?:written|noted) down\b/i.test(t))
    )
      kind = 'words';
    else if (/^describe\b/i.test(t) || /^(?:(?:other|any)\s+)?(?:notes?|comments?|remarks?|observations?)\W*$/i.test(t)) kind = 'words';
    // "Name of the person who checked:": it ends where something is to be written
    else if (/[:：]\s*$/.test(raw) && !DO.test(t) && t.split(/\s+/).length <= 8) kind = FIGURE.test(t) ? 'number' : 'words';
    else if (!DO.test(t) && t.split(/\s+/).length <= 5 && IN_WORDS.test(t) && !/\p{L}+ed$/iu.test(t)) kind = 'words';
    else if (/^(?:start |end |arrival |departure )?time\b(?!\s+to\b)/i.test(t) && !/\d/.test(t)) kind = 'words';
    else kind = 'tick';
  }
  if (type !== '' && kind === 'tick' && /text|note|comment|signature|name/i.test(type)) kind = 'words';
  text = tidy(text.replace(BLANK, ' '));
  if (text === '' || !/\p{L}{2,}/u.test(text)) text = tidy(t);
  // a long line among sentences, with nobody doing anything in it, may be no step
  if (ask === undefined && kind === 'tick' && o.loose === true && !DO.test(t) && t.split(/\s+/).length > 7) ask = 'step';
  // "damage? yes/no": the no in it says nothing of the damage
  const plain = t.replace(YESNO, ' ');
  const odd =
    kind === 'yes_no'
      ? [BAD_YES.test(plain) && !/\b(?:no|without|free of|clear of)\b/i.test(plain) ? 'Yes' : 'No']
      : kind === 'choice'
        ? choices!.filter((x) => BAD_CHOICE.test(x))
        : [];
  return {
    text: text.slice(0, LIMITS.text),
    kind,
    ...(unit !== undefined && kind === 'number' ? { unit: unit.slice(0, LIMITS.unit) } : {}),
    ...(kind === 'number' && limit?.min !== undefined ? { min: limit.min } : {}),
    ...(kind === 'number' && limit?.max !== undefined ? { max: limit.max } : {}),
    ...(kind === 'number' && limit?.over === true ? { over: true as const } : {}),
    ...(kind === 'number' && limit?.under === true ? { under: true as const } : {}),
    ...(choices !== undefined ? { choices } : {}),
    ...(odd.length > 0 && odd.length < (choices?.length ?? 9) ? { odd } : {}),
    ...(notes.length > 0 ? { note: notes.join(' ').slice(0, LIMITS.note) } : {}),
    ...(otherwise !== undefined ? { otherwise: cap(otherwise).slice(0, LIMITS.note) } : {}),
    ...(o.part !== undefined ? { part: o.part.slice(0, LIMITS.part) } : {}),
    ...(only !== undefined ? { only: only.days } : {}),
    ...(line.toLowerCase() !== text.toLowerCase() ? { line: line.slice(0, LIMITS.note) } : {}),
    ...(ask !== undefined ? { ask } : {}),
  };
}
function targetIn(target: string, about: string): Limits | undefined {
  const t = target.trim();
  if (/^\d+(?:[.,]\d+)?\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?/.test(t)) {
    const m = /^(\d+(?:[.,]\d+)?)\s*(?:-|–|to)\s*(\d+(?:[.,]\d+)?)/.exec(t)!;
    const unit = unitIn(t) ?? unitIn(about) ?? usual(about);
    return {
      min: Number(m[1]!.replace(',', '.')),
      max: Number(m[2]!.replace(',', '.')),
      said: m[0],
      at: 0,
      ...(unit !== undefined ? { unit: unit === '°' ? '°C' : unit } : {}),
    };
  }
  return undefined;
}
function onlyIn(t: string): { readonly days: readonly number[]; readonly said: string } | undefined {
  const m =
    /\s*[([]\s*(?:only\s+)?(?:on\s+)?([^()[\]]{3,40})[)\]]/i.exec(t) ??
    /\s+(only\s+on\s+.{3,30}|on\s+\w+days(?:\s+(?:and|&)\s+\w+days)?)$/i.exec(t);
  if (m === null) return undefined;
  const d = daysIn(m[1]!);
  const rest = d === undefined ? m[1]! : m[1]!.replace(d.said, '');
  return d === undefined || /\p{L}{3,}/u.test(rest.replace(/\b(?:only|on|and|days?|every)\b/gi, ''))
    ? undefined
    : { days: d.days, said: m[0] };
}

// ---- sentences into steps ----------------------------------------------------------------------------------------------------------------------

/** What stands in front of what is done: "first they get", "someone has to", "please". */
const LEAD =
  /^(?:(?:and|then|next|first(?:ly)?(?!\s+(?:aid|floor|class|name|of all))|second(?:ly)?(?!\s+floor)|third(?:ly)?(?!\s+(?:aid|floor|party))|finally|lastly|after (?:that|this)|afterwards|also|now|please|always|in the end|at the end|before that)\b[,:]?\s*)+/i;
const WHO =
  /^(?:(?:the|our|my)\s+(?:\p{L}+\s+){1,2}(?=(?:has to|have to|must|should|needs? to|will)\b)|(?:we|they|you|i|he|she|somebody|someone|everybody|everyone|staff|(?:the|my|our|each|every)\s+(?:team|staff|person|people|colleagues?|last person|driver|user)|(?:the\s+)?\p{Lu}\p{Ll}+)\s+)(?:(?:always|also|usually|then|just)\s+)?(?:(?:have to|has to|must|should|need to|needs to|will|shall|can|are to|is to|want to|would)\s+)?/u;
const clauseOf = (s: string): string => {
  const a = s.replace(LEAD, '').trim();
  const b = a.replace(WHO, '').trim();
  // "we take a photo" is what is done; "they are happy" is nothing
  return b !== a && (DO.test(b) || /^(?:get|take|sign|give|send|receive|shadow|go)\b/i.test(b)) ? b : a;
};
/** Commas that part a list, not those within a figure or in brackets. */
function commas(s: string): string[] {
  const out: string[] = [];
  let [depth, from] = [0, 0];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if ((ch === ',' || ch === ';') && depth === 0 && !(/\d/.test(s[i - 1] ?? '') && /\d/.test(s[i + 1] ?? ''))) {
      out.push(s.slice(from, i));
      from = i + 1;
    }
  }
  out.push(s.slice(from));
  return out.map((x) => x.trim()).filter((x) => x !== '');
}
function partsOf(s: string, listed: boolean): string[] {
  const t = s.replace(/[.!]+$/, '');
  const l = commas(t).flatMap((x, i, all) => {
    const last = i === all.length - 1;
    const y = x.replace(/^(?:and|then|&)\s+/i, '');
    // "take out the bins and lock up": the last two of a list, or two things done
    const m = /^(.{3,}?)\s+(?:and|&|then)\s+(?:then\s+)?(.{3,})$/i.exec(y);
    if (
      m !== null &&
      ((last && all.length >= 2) || all.length === 1) &&
      DO.test(clauseOf(m[2]!)) &&
      DO.test(clauseOf(m[1]!)) &&
      !NOTE_DOWN.test(clauseOf(m[2]!)) &&
      !/\b(?:it|them|this)\b/i.test(m[2]!)
    )
      return [m[1]!, m[2]!];
    if (m !== null && last && all.length >= 3 && !DO.test(y)) return [m[1]!, m[2]!];
    return [y];
  });
  const short = l.every((x) => x.split(/\s+/).length <= 14);
  const doing = l.filter((x) => DO.test(clauseOf(x))).length;
  if (l.length >= 3 && short) return l;
  if (l.length === 2 && (listed || doing === 2)) return l;
  return [t];
}
interface Loose {
  readonly name?: string;
  readonly when?: Timed;
  readonly steps: readonly Made[];
  readonly left: readonly string[];
}
const ORDER =
  /^(?:(?:please|can you|could you|help me(?: to)?|i (?:want|need|would like)(?: you)?(?: to)?|we (?:want|need)(?: you)?(?: to)?|let's)\s+)*(?:make|create|build|set up|turn|write|give|keep|save|have|get|need|want)?\s*(?:me |us )?(?:this |it |these )?(?:into |as )?(?:a|an|the|our|my|something)?\s*(?:new |simple |short |daily |weekly |monthly )*(?:check-?list|routine|procedure|sop|list|something|steps?)\b(?:\s+(?:of|for|that|my|our|the|which|to|we|i|people|team|staff|can|tick|off|out|go|through|with))*\s*/i;
/** One or two sentences: what comes before the colon says when and what it is; what comes behind it are the steps. */
function fromWords(text: string): Loose {
  const t = text.replace(/\s+/g, ' ').trim();
  const colon = /^([^:]{3,160}?)\s*[:：]\s+(?=\S)/.exec(t);
  let when: Timed | undefined;
  let name: string | undefined;
  let rest = t;
  let listed = false;
  if (colon !== null && !/\d$/.test(colon[1]!)) {
    const lead = colon[1]!;
    const after = t.slice(colon[0].length);
    if (commas(after).length >= 2 || sentences(after).length >= 2) {
      when = whenIn(lead);
      name = nameFrom(lead, when);
      rest = after;
      listed = true;
    }
  }
  const steps: Made[] = [];
  const left: string[] = [];
  for (const s of sentences(rest)) {
    // "Do this for every delivery.", "The van is loaded in this order."
    const all = aboutAll(s);
    if (all !== undefined) {
      when ??= all;
      continue;
    }
    if (/\b(?:in (?:this|the following) order|like this|as follows|the following)\W*$/i.test(s)) {
      left.push(s);
      continue;
    }
    const w = when === undefined ? whenIn(s) : undefined;
    let body = s;
    if (w !== undefined) {
      when = w;
      const cut = s
        .replace(w.said, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^\s*[,:;–—-]\s*/, '')
        .trim();
      // "We need a routine for new volunteers.", "Do this once a month."
      if (!DO.test(clauseOf(cut)) || /^(?:do|run|repeat|use|follow|complete)\s+(?:this|it|these|the)\b/i.test(cut) || ORDER.test(cut)) {
        const inner = /[:：]\s*(.+)$/.exec(cut);
        if (inner !== null && commas(inner[1]!).length >= 2) body = inner[1]!;
        else if (commas(cut).length >= 3) body = cut.replace(ORDER, '');
        else {
          name ??= nameFrom(s, w);
          if (name === undefined && !ORDER.test(cut)) left.push(s);
          continue;
        }
      } else {
        body = cut;
        const c = clauseOf(cut);
        // "After every rental we check the bikes. Tyres pumped up, brakes working …": the first says what it is
        if (
          steps.length === 0 &&
          commas(c).length === 1 &&
          sentences(rest).length >= 3 &&
          /^(?:check|inspect|clean|prepare|do|go through|look at|test)\b/i.test(c) &&
          c.split(/\s+/).length <= 5
        ) {
          name ??= cap(c.replace(/[.!]+$/, ''));
          continue;
        }
      }
    }
    if (CLOSER.test(body)) continue;
    const before = steps.at(-1);
    if (/^(?:if|in case)\b/i.test(body) && before !== undefined) {
      steps[steps.length - 1] = {
        ...before,
        otherwise: [before.otherwise, cap(body)]
          .filter((x) => x !== undefined)
          .join('. ')
          .slice(0, LIMITS.note),
      };
      continue;
    }
    const asked = ORDER.exec(body);
    if (asked !== null && asked[0].length > 6 && /check|routine|list|procedure|sop|something|step/i.test(asked[0])) {
      const more = body.slice(asked[0].length).trim();
      if (commas(more).length < 2) {
        name ??= nameFrom(body, undefined);
        continue;
      }
      body = more;
    }
    for (const p of partsOf(body, listed)) {
      const c = clauseOf(p);
      const x = stepOf(c, { loose: !listed, line: s });
      if (x === undefined) continue;
      // "I want my team to do the same thing": said about it, and no step
      if (!listed && x.kind === 'tick' && !DO.test(c) && c.split(/\s+/).length > 9) left.push(p);
      else steps.push(x);
    }
  }
  return { ...(name !== undefined ? { name } : {}), ...(when !== undefined ? { when } : {}), steps, left };
}
/** "Closing the café", "House check while the owners are away": the words over a list, without how often and what kind of thing it is. */
export function nameFrom(raw: string, when: Timed | undefined): string | undefined {
  let t = bare(raw.replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' '))
    .replace(/\s*[:：]\s*$/, '')
    .replace(/\s*\([^)]*\)\s*$/, (m) => (whenIn(m) !== undefined || timeIn(m) !== undefined ? '' : m));
  t = t
    .replace(
      /^(?:sop|standard operating procedure|procedure|checklist|routine|instructions?|how[- ]?to)\s*(?:[-#]?\s?\d+)?\s*[:–—-]\s*/i,
      '',
    )
    .replace(/^sop[-\s#]*\d+\s+/i, '')
    .replace(/\s+(?:that\s+)?you can (?:use|follow|copy)\b.*$/i, '')
    .replace(/^how (?:to|we)\s+(?=\p{L})/iu, '')
    .replace(ORDER, '')
    .replace(/^(?:sure[!,.]?\s*|of course[!,.]?\s*|certainly[!,.]?\s*)?here(?:'s| is| are)\s+(?:a|an|the|your|our)\s+(?=\p{L})/iu, '')
    .replace(/\s+for your\s+.*$/i, '')
    .replace(
      /^(?:(?:i want|we want|we need|i need|there is|this is|here(?:'s| is)|before every|every|each)\b.*|(?:someone|somebody|we|they|people)\s+(?:always|has|have|needs?|must|should|will)\b.*)$/i,
      '',
    )
    .replace(
      /\b(?:standard operating procedure|sop|check-?list|to-?do list|routine|procedure|step[- ]by[- ]step guide|guide)\b(?:\s+for\b)?/gi,
      ' ',
    )
    .replace(/[.!]+$/, '')
    .replace(/^\s*(?:the\s+)?(?:daily|weekly|monthly|yearly|annual|quarterly)\b/i, ' ');
  if (when !== undefined && when.said.length < t.length && when.when?.kind !== 'each' && !/\bend\b/i.test(when.said))
    t = t.replace(when.said, ' ');
  if (when?.when?.kind === 'each' && t.split(/\s+/).length > 7)
    t = t.replace(new RegExp(String.raw`,?\s*(?:the\s+\w+\s+)?${when.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\s*$`, 'i'), '');
  t = t
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:[-–—,:;.]\s*|(?:a|an|the|for|of|every|each)\s+)+/i, '')
    .replace(/(?:\s*[-–—,:;(]|\s+(?:for|of|at|on|in|the|a|before|after|by))+\s*$/i, '')
    .trim();
  if (t.length > 5 && t === t.toUpperCase()) t = t.toLowerCase();
  return t.length >= 3 && t.length <= 80 && t.split(/\s+/).length <= 10 && /\p{L}{3}/u.test(t) ? cap(t) : undefined;
}

// ---- the whole of it ---------------------------------------------------------------------------------------------------------------------------

type Col = 'no' | 'what' | 'type' | 'target' | 'note' | 'who' | 'when';
const COLS: readonly (readonly [Col, RegExp])[] = [
  ['no', /^(?:#|no\.?|nr\.?|step(?: no\.?)?|item no\.?|s\.?\s?no\.?|✓|done|check|ok|status|initials|sign|time done)$/i],
  [
    'what',
    /^(?:tasks?|what(?: to do)?|steps?|activit(?:y|ies)|actions?|items?|description|instructions?|check(?:s|point)?|details of task|todo|to do|procedure)$/i,
  ],
  ['type', /^(?:type|unit|answer|input|field|how|record)$/i],
  [
    'target',
    /^(?:target|expected(?: result| value)?|limits?|accept(?:ed|able)?(?: range)?|allowed|range|standard|acceptable(?: range)?|criteria|should be|ok if|requirement|threshold|norm|result|(?:how we|it is) (?:know|right|done).*|(?:right|done|ok|fine) (?:when|if)|must be)$/i,
  ],
  ['note', /^(?:notes?|details?|tips?|comments?|remarks?|why|hints?)$/i],
  ['who', /^(?:who|owner|responsible|role|person|by)$/i],
  ['when', /^(?:when|frequency|time|how often|due)$/i],
];
function fromTable(rows: readonly Line[], part: string | undefined): { steps: Made[]; left: string[] } | undefined {
  const head = rows[0]!.cells!;
  const cols = head.map((h) => COLS.find(([, r]) => r.test(h.trim()))?.[0]);
  let what = cols.indexOf('what');
  if (what < 0) {
    // "Step | …": the number stands under it, or the words do
    const s = head.findIndex(
      (h, i) => cols[i] === 'no' && /step|check/i.test(h) && rows.slice(1).some((r) => /\p{L}{3}/u.test(r.cells![i] ?? '')),
    );
    if (s < 0) return undefined;
    what = s;
  }
  // a column of its own for what is right, whatever it is called
  if (!cols.includes('target')) {
    const body = rows.slice(1);
    const best = head
      .map((_h, i) => ({
        i,
        k: i === what || cols[i] !== undefined ? 0 : body.filter((r) => limitsIn(r.cells![i] ?? '') !== undefined).length,
      }))
      .sort((a, b) => b.k - a.k)[0];
    if (best !== undefined && best.k >= 1) cols[best.i] = 'target';
  }
  const at = (r: Line, c: Col): string | undefined => {
    const i = cols.indexOf(c);
    const v = i < 0 || i === what ? '' : (r.cells![i] ?? '').trim();
    return v === '' ? undefined : v;
  };
  const steps: Made[] = [];
  const left: string[] = [];
  for (const r of rows.slice(1)) {
    const t = (r.cells![what] ?? '').trim();
    if (t === '') continue;
    const target = at(r, 'target');
    const x = stepOf(t, { part, target, type: at(r, 'type'), line: r.cells!.filter((c) => c !== '').join(' | ') });
    if (x === undefined) left.push(r.text);
    else {
      const more = [target !== undefined && x.min === undefined && x.max === undefined ? target : undefined, at(r, 'note')].filter(
        (y) => y !== undefined && !/^[✓✔-]$/.test(y),
      );
      steps.push(more.length > 0 && x.note === undefined ? { ...x, note: more.join('. ').slice(0, LIMITS.note) } : x);
    }
  }
  return { steps, left };
}
const metaOf = (label: string): (typeof META)[number][0] | undefined => META.find(([, r]) => r.test(label.trim()))?.[0];
/** Said about the whole of it, and no step: "Do this once a month.", "Monday to Friday 6 am", "after each guest". */
function aboutAll(t: string): Timed | undefined {
  const w = whenIn(t);
  if (w === undefined) return undefined;
  const rest = t
    .replace(w.said, ' ')
    .replace(
      /\b(?:do|run|repeat|use|follow|complete|perform|carry out|done|take|record|log|readings?|measurements?|values|to be|must be|should be|is|are)\b|\b(?:this|it|these|the|list|checklist|check|routine|at|by|before|after|from|on|in|and|every|each|weekends?|weekdays?|days?|morning|afternoon|evening|first trip|once|please|also|only|to be completed|noon)\b|\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?\b|[(),.;:&–—-]/gi,
      ' ',
    )
    .trim();
  return /\p{L}{3,}/u.test(rest) ? undefined : w;
}
/** "Sunday service setup": the day in a title says when. */
const weekdayIn = (t: string): Timed | undefined => {
  const d = daysIn(t);
  return d !== undefined && /day/i.test(d.said) ? { when: { kind: 'days', days: d.days }, said: d.said } : undefined;
};
export function readRoutine(text: string): Found {
  const lines = linesOf(text.slice(0, LIMITS.chars));
  const steps: Made[] = [];
  const left: string[] = [];
  let name: string | undefined;
  let when: Timed | undefined;
  let who: string | undefined;
  let needs: string | undefined;
  let part: string | undefined;
  const marked = lines.filter((l) => l.bullet).length;
  const table = lines.some((l) => l.cells !== undefined);
  const heads = lines.filter((l) => l.head === true).length;
  // one line, or sentences without a list
  if (
    lines.length === 1 ||
    (marked === 0 && !table && lines.every((l) => sentences(l.text).length >= 2 || l.head === true) && heads <= 1)
  ) {
    const over = lines[0]!.head === true && lines.length > 1 ? lines[0] : undefined;
    const r = fromWords(
      (over === undefined ? lines : lines.slice(1)).map((l) => (l.label !== undefined ? `${l.label}: ${l.text}` : l.text)).join(' '),
    );
    const w = over === undefined ? r.when : (whenIn(over.text) ?? r.when);
    return finish({ steps: r.steps, left: [...r.left], name: over === undefined ? r.name : (nameFrom(over.text, w) ?? r.name), when: w });
  }
  const set = (w: Timed | undefined): void => {
    // "Weekly" in the title, "every Friday" below it: the later one says more
    if (w !== undefined && (when === undefined || when.when === undefined || (when.often !== undefined && w.often === undefined))) when = w;
  };
  const counted = (p: string | undefined): boolean =>
    /\b(?:count|stock|inventory|log|till|readings?|levels)\b/i.test(`${name ?? ''} ${p ?? ''}`);
  for (let i = 0; i < lines.length; i++) {
    const r = lines[i]!;
    // "till: cash ___ card ___": as many as there are blanks
    const gaps = r.cells === undefined ? r.text.split(/_{2,}/) : [];
    if (gaps.length >= 3 && gaps.slice(0, -1).every((g) => /\p{L}{2,}/u.test(g))) {
      const head = /^([^:]{2,30}):\s*(.*)$/.exec(gaps[0]!);
      const all = [head?.[2] ?? gaps[0]!, ...gaps.slice(1, -1)].filter((g) => !/^\W*(?:date|time)\W*$/i.test(g));
      for (const g of all) {
        const x = stepOf(`${g.replace(/^[\s,;|/*]+/, '')} ___`, {
          part,
          line: r.text,
          label: r.label ?? head?.[1],
          counting: counted(part) || /\b(?:till|cash|count|stock)\b/i.test(head?.[1] ?? ''),
        });
        if (x !== undefined) steps.push(x);
      }
      continue;
    }
    if (r.cells !== undefined) {
      const group: Line[] = [];
      while (i < lines.length && lines[i]!.cells !== undefined) group.push(lines[i++]!);
      i -= 1;
      const got = fromTable(group, part);
      if (got === undefined) left.push(...group.map((g) => g.text));
      else {
        steps.push(...got.steps);
        left.push(...got.left);
      }
      continue;
    }
    const plain = !r.bullet && r.head !== true;
    // "Frequency: every day", "**Notes:** do not drive"
    const m = r.label !== undefined ? undefined : /^([^:：]{2,40}?)\s*[:：]\s*(\S.*)$/.exec(r.text);
    const label = r.label ?? m?.[1];
    const said = label === undefined ? undefined : metaOf(label);
    // "- **How often:** twice a week" is no step; "- Time: ____" is one
    const meta = !r.bullet || (r.label !== undefined && (said === 'when' || said === 'who') && !/_{2,}/.test(r.text)) ? said : undefined;
    if (meta !== undefined) {
      const rest = m?.[2] ?? r.text;
      if (meta === 'when') {
        const w = whenIn(rest);
        if (w?.when !== undefined) when = w;
        else set(w);
        const t = timeIn(rest);
        const now = when as Timed | undefined;
        if (now?.when !== undefined && 'days' in now.when && now.when.by === undefined && t !== undefined)
          when = { ...now, when: { ...now.when, by: t.by } };
        if (now === undefined && t === undefined) left.push(r.text);
        else if (now === undefined && t !== undefined) when = { said: rest, when: { kind: 'days', days: [1, 2, 3, 4, 5, 6, 7], by: t.by } };
      } else if (meta === 'who' && /_{2,}/.test(rest)) {
        const x = stepOf(`${label!}: ___`, { part });
        if (x !== undefined) steps.push(x);
      } else if (meta === 'who') who = rest;
      else if (meta === 'needs') needs = rest;
      else if (meta === 'name') name ??= nameFrom(rest, undefined);
      else if (meta === 'note') {
        const last = steps.at(-1);
        // a hint right under a step is about it; one over or under the whole list is about the list
        if (last !== undefined && r.depth > 1)
          steps[steps.length - 1] = {
            ...last,
            note: [last.note, rest]
              .filter((x) => x !== undefined)
              .join(' ')
              .slice(0, LIMITS.note),
          };
        else left.push(r.text);
      }
      continue;
    }
    if (r.head === true) {
      const w = whenIn(r.text);
      const k = metaOf(r.text.replace(/\s*\(.*\)$/, ''));
      if (k !== undefined && !STEPS_HEAD.test(r.text)) {
        // what stands below "Purpose" or "You will need" is no step
        const below: string[] = [];
        while (
          i + 1 < lines.length &&
          lines[i + 1]!.head !== true &&
          lines[i + 1]!.cells === undefined &&
          !(lines[i + 1]!.bullet && steps.length === 0 && k === 'name')
        )
          below.push(lines[++i]!.text);
        if (k === 'needs') needs = below.join(', ');
        else if (k === 'who') who = below.join(', ');
        else if (k === 'when') set(whenIn(below.join(' ')));
        else if (k === 'note') left.push(...below);
        else if (k === 'name') name ??= nameFrom(r.text, w);
        continue;
      }
      if (name === undefined && steps.length === 0 && i <= 2 && !STEPS_HEAD.test(r.text)) {
        set(w ?? weekdayIn(r.text));
        const n = nameFrom(r.text, w);
        const more = lines.slice(i + 1).some((l) => l.head === true && (l.level ?? 9) >= (r.level ?? 9));
        const first = i === 0 || (i === 1 && lines[0]!.head !== true);
        if (n !== undefined && (first || !more)) {
          name = n;
          continue;
        }
        if (n === undefined) continue;
      }
      part = STEPS_HEAD.test(r.text) ? undefined : r.text;
      set(w !== undefined && (w.when?.kind !== 'days' || w.when.days.length < 7 || steps.length === 0) ? w : undefined);
      continue;
    }
    if (plain) {
      const w = aboutAll(r.text.replace(/^[("*_]+|[)"*_]+$/g, ''));
      if (w !== undefined) {
        set(w);
        continue;
      }
      if (
        i === 0 &&
        name === undefined &&
        (lines.length > 2 || (lines.length === 2 && commas(lines[1]!.text).length >= 4)) &&
        r.text.split(/\s+/).length <= 9 &&
        !/[.!?,;]$/.test(r.text)
      ) {
        const t = whenIn(r.text);
        // "Daily walk through the greenhouse, 7am and 3pm": over plain lines
        if (marked > 0 || !DO.test(r.text) || t !== undefined || /ing\b/.test(r.text.split(/\s+/)[0]!)) {
          set(t ?? weekdayIn(r.text));
          name = nameFrom(r.text, t);
          continue;
        }
      }
      if (CLOSER.test(r.text)) continue;
      if (marked > 0) {
        // words around a list: how often it is done may stand there
        const t = whenIn(r.text);
        if (t !== undefined && (when === undefined || steps.length > 0)) set(t);
        if (name === undefined && steps.length === 0 && i === 0) name = nameFrom(r.text, t);
        const last = steps.at(-1);
        if (r.depth > 1 && last !== undefined)
          steps[steps.length - 1] = {
            ...last,
            note: [last.note, r.text]
              .filter((x) => x !== undefined)
              .join(' ')
              .slice(0, LIMITS.note),
          };
        else if (t === undefined && name !== r.text) left.push(r.text);
        continue;
      }
      // "if more than 5 € off call Petra", under what it is about
      const last = steps.at(-1);
      if (/^(?:if|in case)\b/i.test(r.text) && last !== undefined) {
        steps[steps.length - 1] = {
          ...last,
          otherwise: [last.otherwise, cap(r.text)]
            .filter((x) => x !== undefined)
            .join('. ')
            .slice(0, LIMITS.note),
        };
        continue;
      }
      const all = sentences(r.text);
      const lead = /^([^:]{3,60})[:：]\s+(\S.*)$/.exec(r.text);
      if (all.length >= 3 || (lead !== null && commas(lead[2]!).length >= 3) || (lines.length <= 3 && commas(r.text).length >= 4)) {
        const g = fromWords(r.text);
        set(g.when);
        steps.push(...g.steps.map((x) => ({ ...x, ...(g.name !== undefined || part !== undefined ? { part: (part ?? g.name)! } : {}) })));
        left.push(...g.left);
        continue;
      }
      // "Day of notice: confirm in writing, plan the handover"
      if (lead !== null && !measured(lead[1]!) && commas(lead[2]!).length === 2 && commas(lead[2]!).every((x) => DO.test(x))) {
        for (const p of commas(lead[2]!)) {
          const x = stepOf(p, { part: lead[1]!, line: r.text });
          if (x !== undefined) steps.push(x);
        }
        continue;
      }
      const x = stepOf(r.text.replace(/[,;]$/, ''), { part, loose: true, counting: counted(part) });
      if (x !== undefined) steps.push(x);
      else left.push(r.text);
      continue;
    }
    if (CLOSER.test(r.text) && r.text.split(/\s+/).length > 6) {
      left.push(r.text);
      continue;
    }
    const last = steps.at(-1);
    if (last !== undefined && /^(?:if|in case)\b/i.test(r.text)) {
      steps[steps.length - 1] = {
        ...last,
        otherwise: [last.otherwise, cap(r.text)]
          .filter((x) => x !== undefined)
          .join('. ')
          .slice(0, LIMITS.note),
      };
      continue;
    }
    // bullets under a numbered step say how it is done
    const up = [...lines.slice(0, i)].reverse().find((l) => l.depth < r.depth && l.bullet);
    if (
      up !== undefined &&
      last !== undefined &&
      r.depth >= 2 &&
      /^\s*(?:\*\*)?(?:\d|step)/i.test(up.raw) &&
      !limitsIn(r.text) &&
      !PHOTO.test(r.text) &&
      !/\?$|_{2,}/.test(r.text)
    ) {
      steps[steps.length - 1] = {
        ...last,
        note: [last.note, r.text]
          .filter((x) => x !== undefined)
          .join('. ')
          .slice(0, LIMITS.note),
      };
      continue;
    }
    // "**Signature:** ________": the label is what is asked for
    const x =
      r.label !== undefined && !/\p{L}{2,}/u.test(r.text)
        ? stepOf(`${r.label}: ${r.text}`, { part })
        : stepOf(r.text, { part, label: r.label, counting: counted(part) });
    if (x !== undefined) steps.push(x);
    else left.push(r.text);
  }
  return finish({ steps, left, name, when, who, needs });
}
/** The one step that shares a word with it that the others do not have. */
function speaksOf(l: string, steps: readonly Made[]): number {
  const words = (t: string): string[] => (t.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.replace(/s$/, ''));
  const said = new Set(words(l));
  const hits = steps
    .map((s, i) => ({
      i,
      own: words(s.text).filter((w) => said.has(w) && steps.filter((y) => words(y.text).includes(w)).length === 1).length,
    }))
    .filter((x) => x.own > 0);
  return hits.length === 1 ? hits[0]!.i : -1;
}
function finish(r: {
  steps: readonly Made[];
  left: readonly string[];
  name?: string | undefined;
  when?: Timed | undefined;
  who?: string | undefined;
  needs?: string | undefined;
}): Found {
  const w = r.when;
  // "If the fridge is too warm call Petra", below the list: it belongs to the step it speaks of
  const left: string[] = [];
  for (const l of r.left) {
    const at = /^(?:if|in case|when)\b/i.test(l) ? speaksOf(l, r.steps) : -1;
    if (at < 0) left.push(l);
    else {
      const s = r.steps[at]!;
      (r.steps as Made[])[at] = {
        ...s,
        otherwise: [s.otherwise, l.replace(/[.!]+$/, '')]
          .filter((x) => x !== undefined)
          .join('. ')
          .slice(0, LIMITS.note),
      };
    }
  }
  return {
    ...(r.name !== undefined ? { name: r.name } : {}),
    ...(w?.when !== undefined ? { when: w.when } : {}),
    ...(w !== undefined ? { whenSaid: w.said } : {}),
    ...(w?.often !== undefined ? { often: w.often } : {}),
    ...(r.who !== undefined && r.who !== '' ? { who: r.who.slice(0, 120) } : {}),
    ...(r.needs !== undefined && r.needs !== '' ? { needs: r.needs.slice(0, LIMITS.note) } : {}),
    steps: r.steps.slice(0, LIMITS.steps).map((s, i) => ({ id: `s${i + 1}`, ...s })),
    left: [...left, ...r.steps.slice(LIMITS.steps).map((s) => s.line ?? s.text)].slice(0, 80),
  };
}
