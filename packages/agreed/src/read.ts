/**
 * ADR 0164 — notes read without a model: headings first, then what a line says of itself, then who does what in it. What nobody plainly agreed to is never
 * kept as something to do: a person is asked, and what nothing was read from is listed.
 */
import { oneDate } from '@xo/roads';
import { whenIn, without, type When } from './days.js';
import { doubtOf } from './doubt.js';
import {
  AGAINST,
  CHANGE,
  DECIDED,
  DONE_MARK,
  DROPPED,
  FACT,
  GROUP,
  HAPPENED,
  LABELS,
  LACKS,
  MAYBE,
  NOBODY,
  OPEN,
  TOLD_US,
  VERB,
  type Part,
} from './lexicon/words.js';
import { partIn, partOf } from './lexicon/words.js';
import { LIMITS, type Agreed, type Ask, type Found, type Left } from './model.js';
import { cap, NAME, Names } from './names.js';
import { doerIn, isThing, plainVerb } from './owner.js';
import { bare, headed, rowsOf, type Row } from './rows.js';
import { isTalk, talkIn } from './said.js';

export interface ReadRules {
  readonly today: string;
  readonly monthFirst?: boolean;
  /** Everybody the workspace knows. */
  readonly people?: readonly string[];
}
export interface Rough extends Found {
  /** Under which kind of heading it stood. */
  readonly part?: Part;
  /** "will", "has to": plainly something to do. */
  readonly will?: true;
}
const DETAIL =
  /^(owners?|who|assignees?|assigned to|responsible|leads?|dri|due(?: date)?|deadline|by when|when|date|target(?: date)?|status|priority|notes?|context|effort|dependenc(?:y|ies))\s*[:：]\s*(.+)$/i;
const NONE =
  /^(?:none|n\/?a|tb[dca]|open|nobody|no ?one|unassigned|unowned|no owner|not assigned|to be (?:assigned|confirmed|decided)|\?+|-+|–|—|)$/i;
const NO_ITEM =
  /^(?:none(?: (?:today|this time|so far|yet))?|nothing|n\/?a|no (?:decisions?|open questions?|action items?|questions?)(?: .*)?|-+)\.?$/i;
/** Words that only say that something is open: what it is stands before them. */
const BARE_OPEN =
  /^(?:(?:we |they )?(?:agreed|decided) to (?:sleep on it|think about it|decide|wait|vote)|to be (?:discussed|decided|confirmed|clarified)|(?:this |that |it )?(?:is |was |stays |remains )?(?:still |left )?open(?=\s*[.!]*$)|no decision(?: yet)?|(?:this was |we have )?not (?:yet )?decided|we(?:'ll| will| need to| have to| must| should)? think about (?:it|that|this)|nobody knows|(?:decision )?postponed)\b/i;
const LATER = /\b(?:next (?:time|meeting|week's meeting|session|call)|at the next (?:meeting|call))\b/i;
/** Something to settle, and nothing to do. */
const SETTLE = /^(?:decide|discuss|talk about|agree on|vote on|revisit|come back to|settle)\b/i;
const LEAD =
  /^(?:(?:and|so|then|also|finally|in the end|overall|ultimately|after (?:some )?discussion,?)\s+)*(?:(?:it (?:was|is|has been)|there was (?:an )?agreement|we(?:'ve| have)?|the (?:team|board|group|committee|council|family|meeting|members)(?:'s)?(?: (?:has|have))?|everyone|everybody|they|all|both)\s+)?(?:(?:also|then|unanimously|finally|now|jointly|all|therefore)\s+)*(?:agreed|decided|resolved|settled)(?:\s+(?:that|to|on|upon))?\s+(?=\S)/i;

export function sentences(t: string): string[] {
  return (
    t
      .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.(?=\s\d)/g, '$1\u0001')
      .replace(/\b(Dr|Mr|Mrs|Ms|Prof|Fr|St|No|approx|incl|excl|e\.g|i\.e|etc|vs|ca|resp|tel|min|max)\.(?=\s)/g, '$1\u0001')
      // "J. Okafor" is one name, "version B. Agnieszka …" is not
      .replace(/(^|[(,&/]\s*|\p{Lu}[\p{L}.]*\s)(\p{Lu})\.(?=\s?\p{Lu})/gu, '$1$2\u0001')
      .replace(/\bu\b(?=\s+\p{Ll})/gu, 'you')
      .split(/;\s+|(?<=[!?]{2,})\s+(?=\S)/)
      .flatMap((x) =>
        x.split(
          /(?<=[.!?…])["”)]?\s+(?!\([^)]*\)\s*[.!]?$)(?=["“(@]?[\p{Lu}\d@])|(?<=[.!?])\s+(?=(?:we|i|the|it|so|and|then|he|she|they)\b)/u,
        ),
      )
      .map((s) => s.replaceAll('\u0001', '.').trim())
      .filter((s) => s !== '')
  );
}
/** "Sara does the flowers, Imran the music, I'm doing the speech": what each does stands for itself. */
export function clauses(s: string, names: Names): string[] {
  const raw = s
    .split(
      /\s*;\s+|\s*,\s+(?:and\s+|but\s+|while\s+|so\s+)?|\s+so\s+(?=please\b|let's\b|we need\b)|\s+(?:and|but|while)\s+(?=(?:I|I'm|I'll|@|\p{L}+\s+(?:will|to|is|does|asks|takes|does|can|has)\b))/u,
    )
    .filter((x) => x !== '');
  // "Alan and Tess will …" is one thing
  const parts: string[] = [];
  for (const p of raw) {
    const was = parts.at(-1);
    if (was !== undefined && names.many(was.replace(/^.*:\s*/, ''), false) !== undefined)
      parts[parts.length - 1] = s.slice(s.indexOf(was), s.indexOf(p, s.indexOf(was) + was.length) + p.length);
    else parts.push(p);
  }
  if (parts.length < 2) return [s];
  const out: string[] = [];
  let verb = '';
  let rest = s;
  for (const p of parts) {
    const d = doerIn(p, names);
    let mine = p;
    let starts =
      d?.strong === true &&
      !/^\W*(?:(?:do|handle|sort|take|have)\s+)?(?:it|this|that|them)?\W*$/i.test(d.text) &&
      new RegExp(`^(?:@|I\\b|${NAME}\\b|\\p{Ll}+\\b)`, 'u').test(p);
    if (!starts && /^(?:please\s+\p{Ll}|we need\s)/iu.test(p)) starts = true;
    if (!starts && verb !== '' && d === undefined) {
      // "Imran the music" does what the one before does
      const m = new RegExp(`^(${NAME}|\\p{Ll}+)\\s+((?:the|a|an|our|all)\\s+.+|\\p{L}+(?:\\s*(?:\\+|&|and)\\s*\\p{L}+)?)$`, 'u').exec(p);
      if (
        m !== null &&
        (/^(?:the|a|an|our|all)\s/i.test(m[2]!) || names.known(m[1]!) !== undefined || names.isGiven(m[1]!)) &&
        names.one(m[1]!, false) !== undefined &&
        names.one(m[1]!, false) !== 'me'
      ) {
        mine = `${m[1]!} ${verb} ${m[2]!}`;
        starts = true;
      }
    }
    if (starts || out.length === 0) {
      const at = rest.indexOf(p);
      if (out.length > 0 && at > 0) out[out.length - 1] = `${out.at(-1)!}${rest.slice(0, at).replace(/[\s,;]*(?:and|but|while)?\s*$/, '')}`;
      out.push(mine);
      rest = rest.slice(at + p.length);
      const v = d === undefined ? undefined : /^\S+/.exec(d.text)?.[0].toLowerCase();
      if (d?.strong === true && v !== undefined) verb = p.toLowerCase().includes(`${v}s`) ? `${v}s` : /^do$/.test(v) ? 'does' : verb;
    } else {
      const at = rest.indexOf(p);
      out[out.length - 1] = `${out.at(-1)!}${rest.slice(0, at)}${p}`;
      rest = rest.slice(at + p.length);
    }
  }
  return out.map((x) => x.trim());
}
const tidy = (s: string): string =>
  cap(
    s
      .replace(/\s*\(\d{1,2}:\d{2}(?::\d{2})?\)\s*$/, '')
      .replace(/\s+([,;:.!?])/g, '$1')
      .replace(/^(?:[-–—:,;.)\]]\s*)+/, '')
      .replace(/^(?:and|so|then|also|but|ok(?:ay)?|yes|please)[,:]?\s+(?=\S)/i, '')
      .replace(/\s*(?:[-–—,:;|([]\s*)+$/, '')
      .replace(/(?<!\betc)(?<!\bLtd)(?<!\bInc)(?<!\bCo)[.!]+$/, '')
      .replace(/\s+/g, ' ')
      .trim(),
  ).slice(0, LIMITS.text);

export class Reader {
  readonly items: Rough[] = [];
  readonly left: Left[] = [];
  /** Lines that only begin with something to do. */
  readonly first: number[] = [];
  /** The day of the next meeting. */
  next: string | undefined;
  /** The sentence that is being read, where a line holds several. */
  src: string | undefined;
  constructor(
    readonly names: Names,
    readonly o: ReadRules,
  ) {}
  when(t: string): When | undefined {
    return whenIn(t, this.o);
  }
  push(x: Omit<Rough, 'who'> & { who?: readonly string[] }): void {
    if (this.items.length >= LIMITS.items) return;
    if (x.text.replace(/[^\p{L}\p{N}]+/gu, '').length < 2) return;
    this.items.push({ ...x, who: x.who ?? [] });
  }
  leave(r: Row, why: Left['why'], said = r.text): void {
    const line = said.trim().slice(0, LIMITS.line);
    // a word of thanks is nothing left out
    if (line.replace(/[^\p{L}\p{N}]+/gu, '').length < 4 || GREETING.test(line)) return;
    if (this.left.length < LIMITS.left && !this.left.some((x) => x.no === r.no && x.line === line)) this.left.push({ line, no: r.no, why });
  }
  /** A task out of these words, with who and by when taken out of them. */
  task(
    t: string,
    r: Row,
    x: {
      lead?: boolean | undefined;
      part?: Part | undefined;
      who?: readonly string[] | undefined;
      topic?: string | undefined;
      before?: string | undefined;
      ask?: Ask | undefined;
      about?: string | undefined;
    },
  ): void {
    // "Fire drill – all to suggest dates"
    const dash = /^(.{3,}?)\s+[-–—]\s+(.+)$/.exec(t);
    const far = dash === null ? undefined : doerIn(dash[2]!, this.names);
    if (far?.will === true && x.about === undefined) {
      this.task(dash![2]!, r, { ...x, about: dash![1]! });
      return;
    }
    const seg = segments(t, this, x.part === 'task');
    const line = (seg?.text ?? t)
      .replace(/\s*\(\d{1,2}:\d{2}(?::\d{2})?\)/g, '')
      .replace(/^(?:someone|somebody|we)\s+(?:needs?\s+to|has\s+to|have\s+to|should|must|will)\s+/i, '');
    const w = seg?.when ?? this.when(line);
    // the day is taken out first: "Order the grinder (Ben, by Friday)"
    const cut = seg?.when !== undefined ? line : without(line, w);
    const sure = x.part === 'task';
    const d =
      seg?.who !== undefined
        ? {
            who: seg.who,
            text: cap(cut),
            strong: true,
            ...(seg.who.some((n) => this.names.guessed(n)) ? { unsure: true as const } : {}),
            about: undefined,
          }
        : (doerIn(cut, this.names, { sure }) ?? doerIn(line, this.names, { sure }));
    let text = d === undefined ? cut : without(d.text, this.when(d.text));
    // "Book it", "Check": the words before say what
    const first = text.split(/\s+/)[0]!.toLowerCase();
    const small = x.topic !== undefined && (text.split(/\s+/).length <= 1 || (x.lead === true && !VERB.test(first)));
    if (small && !x.topic!.toLowerCase().includes(text.toLowerCase()) && !text.toLowerCase().includes(x.topic!.toLowerCase()))
      text = `${cap(x.topic!)}: ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
    text = text.replace(/[\s.!]+$/, '');
    const pron = /\b(?:it|this|that|them|these|those|him|her(?!\s+\p{L})|one(?!\s+\p{L}))\b/iu.test(text) || text.split(/\s+/).length <= 1;
    const about =
      x.about ??
      d?.about ??
      (pron
        ? (x.before ?? x.topic)
        : x.lead === true && x.topic !== undefined && !text.toLowerCase().includes(x.topic.toLowerCase())
          ? x.topic
          : undefined);
    const who = d?.who ?? x.who ?? [];
    this.push({
      kind: 'task',
      text: tidy(text),
      ...(about !== undefined && about !== '' ? { about: tidy(about) } : {}),
      who,
      ...(w?.by !== undefined ? { by: w.by } : {}),
      ...(w?.words !== undefined ? { byWords: w.words } : {}),
      line: (this.src ?? r.text).slice(0, LIMITS.line),
      no: r.no,
      ...((x.ask ?? (d?.unsure === true && !sure ? 'who' : undefined)) !== undefined ? { ask: x.ask ?? ('who' as const) } : {}),
      ...(d !== undefined && 'will' in d && d.will === true ? { will: true as const } : {}),
      ...(r.box === 'x' ? { done: true as const } : {}),
      ...(x.part !== undefined ? { part: x.part } : {}),
    });
  }
  plain(
    kind: 'decision' | 'open',
    t: string,
    r: Row,
    x: {
      lead?: boolean | undefined;
      before?: string | undefined;
      part?: Part | undefined;
      topic?: string | undefined;
      ask?: Ask | undefined;
    },
  ): void {
    let s = kind === 'decision' ? t.replace(LEAD, '').replace(/^to\s+(?=\p{Ll}{2,}\s)/u, '') : t.replace(/\s*\?+$/, '?');
    if (kind === 'open' && x.before !== undefined && BARE_OPEN.test(s)) s = x.before;
    if (
      (x.lead === true || s.trim().split(/\s+/).length <= 2 || /^where\?$/i.test(s) || FACT.test(s) || /\b(?:it|they|this)\b/i.test(s)) &&
      x.topic !== undefined &&
      x.topic.split(/\s+/).length <= 5 &&
      !s.toLowerCase().includes(x.topic.toLowerCase())
    )
      s = `${cap(x.topic)}: ${s}`;
    const pron =
      /\b(?:it|this|that|them|these|those)\b/i.test(s) &&
      x.before !== undefined &&
      s !== x.before &&
      !s.toLowerCase().includes((x.topic ?? '\u0000').toLowerCase());
    this.push({
      kind,
      text: tidy(s),
      ...(pron ? { about: tidy(x.before!) } : {}),
      line: (this.src ?? r.text).slice(0, LIMITS.line),
      no: r.no,
      ...(x.ask !== undefined ? { ask: x.ask } : {}),
      ...(x.part !== undefined ? { part: x.part } : {}),
    });
  }
  /** Said as a thing that will be so, or with a day that is fixed: worth keeping, and nobody said that it was agreed. */
  weak(
    t: string,
    r: Row,
    x: { lead?: boolean | undefined; whole?: string | undefined; topic?: string | undefined; part?: Part | undefined },
  ): boolean {
    const w = this.when(t);
    const fixed = w?.by !== undefined && w.by > this.o.today && /\d|day\b/i.test(w.said) && !/^(?:to|yester)day$/i.test(w.said);
    const cue = FACT.exec(x.whole ?? t) ?? CHANGE.exec(t) ?? (fixed ? { index: w.at } : null);
    if (cue === null || t.split(/\s+/).length > 26 || TOLD_US.test(t.slice(0, Math.max(cue.index, 12)))) return false;
    this.plain('decision', x.lead === true ? (x.whole ?? t) : t, r, { ...x, ask: 'kind' });
    return true;
  }
  /** One sentence or clause, by where it stands and by what it says. */
  say(
    t: string,
    r: Row,
    x: {
      lead?: boolean | undefined;
      part?: Part | undefined;
      who?: readonly string[] | undefined;
      topic?: string | undefined;
      before?: string | undefined;
      whole?: string | undefined;
    },
  ): boolean {
    const part = x.part;
    if (NO_ITEM.test(t)) return true;
    const d = doerIn(without(t, this.when(t)), this.names, { sure: part === 'task' });
    const strong = d?.strong === true;
    // "check the alarm code … who?"
    const whom = /^(.{8,}?)[\s.…,;:–—(-]*\bwho\s*\?+\s*\)?$/i.exec(t);
    if (whom !== null && VERB.test(whom[1]!.split(/\s+/)[0]!)) {
      this.task(whom[1]!, r, x);
      return true;
    }
    const asks = /\?\s*$/.test(t);
    const maybe = MAYBE.test(t);
    const happened = HAPPENED.test(t) || DONE_MARK.test(t);
    if (part === 'done') {
      this.leave(r, 'done');
      return true;
    }
    if (part === 'task' || r.box !== undefined) {
      if (r.box === 'x' || (happened && !strong)) {
        this.leave(r, 'done');
        return true;
      }
      const all = d === undefined || d.who.every((w) => w === 'everyone');
      const loose = d === undefined && x.who === undefined && r.box === undefined;
      if (all && x.who === undefined && ((SETTLE.test(t) && LATER.test(t)) || asks)) this.plain('open', t, r, { part, topic: x.topic });
      else
        this.task(t, r, {
          ...x,
          ask: asks ? 'maybe' : loose && !VERB.test(t.split(/\s+/)[0]!) && !/^(?:someone|somebody|we)\b/i.test(t) ? 'kind' : undefined,
        });
      return true;
    }
    if (part === 'decision') {
      if (asks) this.plain('open', t, r, x);
      else if (BARE_OPEN.test(t) || /^postponed\b/i.test(t)) this.plain('open', t, r, { ...x, before: x.before ?? x.topic });
      else if (strong && !DECIDED.test(t.slice(0, 40)) && !AGAINST.test(t)) this.task(t, r, { ...x, ask: 'kind' });
      else this.plain('decision', t, r, x);
      return true;
    }
    if (part === 'open') {
      if (strong && !asks && !maybe && !OPEN.test(t)) this.task(t, r, x);
      else this.plain('open', t, r, x);
      return true;
    }
    if (part === 'people') return true;
    // nothing over it says what it is
    // "@Dilnoza – can you share the results?"
    if (
      asks &&
      strong &&
      d!.who[0] !== 'me' &&
      /^@?\p{L}[\p{L} .'-]{1,30}[\s,:–—-]+(?:please\s+)?(?:can|could|will|would)\s+you\b/iu.test(t)
    ) {
      this.task(t, r, x);
      return true;
    }
    if (DROPPED.test(t) && !asks) {
      this.plain('decision', x.whole ?? t, r, x);
      return true;
    }
    // "discussed the date and agreed on …", "proposed …, which everyone accepted": the later word counts
    const settled = [
      ...t.matchAll(/\b(?:agreed|decided|accepted|approved|resolved|settled(?: on)?|rejected|refused|turned down|chosen)\b/gi),
    ].at(-1);
    const late =
      settled !== undefined &&
      !BARE_OPEN.test(t) &&
      !/\b(?:not|no|yet|to be|nothing)\s*$/i.test(t.slice(0, settled.index)) &&
      settled.index > (MAYBE.exec(t)?.index ?? -1);
    if (/\bminutes\b.*\bapproved\b/i.test(t)) return true;
    if (
      (OPEN.test(t) || (LATER.test(t) && /\b(?:talk|discuss|look|decide|see|come back)\b/i.test(t))) &&
      !late &&
      !(happened && !asks) &&
      !strong
    ) {
      // "posters?? nobody has time" is one question
      if (
        !asks &&
        x.before !== undefined &&
        /\?\s*$/.test(x.before) &&
        this.items.at(-1)?.no === r.no &&
        this.items.at(-1)?.kind === 'open'
      )
        return true;
      this.plain('open', t, r, { ...x, ...(!asks && /\b(?:suggested|proposed)\b/i.test(t) ? { ask: 'maybe' as const } : {}) });
      return true;
    }
    // "someone needs to pick them up", "the neighbours must be told": a job, and nobody's yet
    if (
      !asks &&
      !strong &&
      (/^(?:some(?:one|body)|we)\s+(?:still\s+)?(?:needs?|has|have|must)\s+(?:to\s+)?\p{Ll}/iu.test(t) ||
        /^.{3,70}?\s(?:must|has to|have to|needs? to|to)\s+be\s+\p{Ll}+(?:ed|en|wn|nt|ne|ld|id|ut|pt|un|ught)\b/iu.test(t)) &&
      !/\bto be (?:decided|confirmed|discussed|clarified|found|agreed)\b/i.test(t)
    ) {
      this.task(t, r, { ...x, ask: 'kind' });
      return true;
    }
    if (strong && d!.who[0] !== 'me' && happened && !/\b(?:will|to)\b/.test(t)) return false;
    if (strong && !asks && !/\b(?:asked (?:if|whether)|suggested|proposed|wanted|wants)\b(?!.*\bwill\b)/i.test(t)) {
      this.task(t, r, { ...x, ...(maybe && !/\b(?:find out|check|look into|ask|see)\b/i.test(d!.text) ? { ask: 'maybe' as const } : {}) });
      return true;
    }
    if ((DECIDED.test(t) && (!maybe || /^if\b/i.test(t)) && !(happened && !late && !/\bwe\b/i.test(t))) || late) {
      this.plain('decision', t, r, x);
      return true;
    }
    const we =
      /^(?:(?:so|then|for now|instead|from now on|in future)[,]?\s+|[^,]{2,40},\s+)?we\s+(?:(?:also|only|now|then|all|still|just)\s+)?(\p{Ll}+)\b/iu.exec(
        t,
      );
    if (
      we !== null &&
      !maybe &&
      VERB.test(we[1]!) &&
      !/^(?:talk|discuss|look|see|review|have|need|think|start|begin|go through|learn|agree|wait)$/i.test(we[1]!)
    ) {
      this.plain('decision', t, r, x);
      return true;
    }
    if (LACKS.test(t) && !maybe && !strong && part !== 'talk') {
      this.plain('open', t, r, { ...x, ask: 'kind' });
      return true;
    }
    const please = /\bplease\s+(\p{Ll}+)\b(.*)$/iu.exec(t);
    if (please !== null && VERB.test(please[1]!)) {
      this.task(`${please[1]!}${please[2]!}`, r, { ...x, ask: 'who' });
      return true;
    }
    if (d !== undefined && !d.strong && CHANGE.test(d.text) && !happened) {
      this.plain('decision', d.text, r, { ...x, ask: 'kind' });
      return true;
    }
    if (d !== undefined && !happened) {
      this.task(t, r, { ...x, ask: 'kind' });
      return true;
    }
    if (maybe) return false;
    const does = part === undefined && VERB.test(t.split(/\s+/)[0]!) && !isThing(t) && t.split(/\s+/).length >= 2;
    if (
      part !== 'talk' &&
      !does &&
      !happened &&
      !(d !== undefined && !CHANGE.test(d.text) && !FACT.test(x.whole ?? t)) &&
      this.weak(t, r, x)
    )
      return true;
    if (part === undefined && (r.box !== undefined || (VERB.test(t.split(/\s+/)[0]!) && !isThing(t))) && t.split(/\s+/).length >= 2) {
      this.task(t, r, x);
      this.first.push(this.items.length - 1);
      return true;
    }
    return false;
  }
}
const SOUNDS =
  /\b(?:should|need(?:s|ed)?|must|has to|have to|had to|will|'ll|would|to do|todo|asap|urgent|due|deadline|by (?:mon|tue|wed|thu|fri|sat|sun|next|the end|tomorrow|end)\w*|missing|waiting|promised|offered|volunteered|remind|don't forget|chase|follow up)\b/i;

/** The name of the meeting and its day, from the first lines or from what was said with the notes. */
export function titleOf(rows: readonly Row[], o: ReadRules): { name?: string; day?: string; rows: number } {
  let name: string | undefined;
  let day: string | undefined;
  let used = 0;
  for (const [i, r] of rows.slice(0, 6).entries()) {
    if (r.cells !== undefined || (r.bullet && !r.head)) break;
    const t = r.text;
    const m = /^(?:date|day|when|meeting date)\s*:\s*(.+)$/i.exec(t);
    const w = whenIn(m?.[1] ?? t, o);
    const dated = w?.by !== undefined && /\d/.test(w.said) ? w.by : undefined;
    const rest = dated === undefined ? t : without(t, w);
    const called =
      /\b(?:meeting|minutes|notes|call|stand-?up|sync|review|retro(?:spective)?|planning|catch[- ]?up|check-?in|1:1|one[- ]on[- ]one|session|besprechung|workshop|kick-?off|action log|protocol|recap)\b/i.test(
        t,
      );
    if (i > 0 && !called && dated === undefined && !/^(?:date|day|time|location|where|title|subject|meeting)\s*:/i.test(t)) break;
    if (partOf(t) !== undefined && partOf(t) !== 'talk') break;
    if (!r.head && t.length > 90) break;
    if (/[.!?]$/.test(t) && t.split(/\s+/).length > 6) break;
    if (i > 0 && !called && dated !== undefined && m === null && rest.split(/\s+/).filter((x) => /\p{L}/u.test(x)).length > 2) break;
    const label = /^(?:date|day|time|location|where|title|subject|meeting|taken by|notes by|place)\s*:/i.test(t);
    // a line that names nothing is no title: it is the first thing said
    if (!called && dated === undefined && !label && r.head !== true) break;
    used = i + 1;
    if (day === undefined && dated !== undefined && Date.parse(dated) <= Date.parse(o.today) + 86_400_000) day = dated;
    if (day === undefined && dated === undefined && w?.by !== undefined && called) {
      const wd = /\b(mon|tues|wednes|thurs|fri|satur|sun)day\b/i.exec(t)?.[0];
      const next = wd === undefined ? undefined : oneDate(wd, o);
      if (next !== undefined) day = new Date(Date.parse(`${next}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    }
    if (name === undefined && (called || (i === 0 && dated !== undefined && title(rest, t.slice(0, w!.at))))) {
      const n = rest
        .replace(/^(?:hi|hey|hello|dear|ok(?:ay)?)\b[^,:]{0,30},\s*/i, '')
        .replace(/^(?:hey\s+|hi\s+)?(?:(?:can|could)\s+you\s+|please\s+)*(?:keep|save|sort)\s+(?:this|these|that)\s+(?:from|of)\s+/i, '')
        .replace(/^from\s+/i, '')
        .replace(
          /^(?:here (?:are|is|come)|these are|this is|attached|(?:can|could) you|please|keep|sort|turn|make|read|take)\b.*?\b(?:notes?|minutes|summary|recap|transcript|protocol|write-?up)\b\s*(?:of|from|for|on|to)?\s*/i,
          '',
        )
        .replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day['’]s\b|\b(?:yester|to)day['’]s\b|\bthis (?:morning|afternoon)['’]s\b/gi, '')
        .replace(/\binto\s+(?:a|an|my|our)\b.*$/i, '')
        .replace(/^\s*(?:the|our|my|a)\s+(?=\S)/i, '')
        .replace(/^(?:meeting|subject|title|topic)\s*:\s*/i, '')
        .replace(/\bheld on\b.*$/i, '')
        .replace(/\(.*?\)/g, ' ')
        .replace(/\b(?:w\/|with)\s.*$/i, '')
        .replace(
          /^(?:quick\s+|short\s+)?(?:(?:meeting|minutes?)\s+)?(?:notes?|minutes|summary|recap|action log|action items|protocol)\s*(?:of|from|for|on|[-–—:|])*\s*(?:the\s+|our\s+)?/i,
          '',
        )
        .replace(/\b(?:meeting\s+)?(?:notes?|minutes|summary|recap)$/i, '')
        .replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi, '')
        .replace(/\s*[-–—:|,/]+\s*$/, '')
        .replace(/^\s*[-–—:|,/]+\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (
        n.length >= 3 &&
        n.length <= 70 &&
        /\p{L}{3}/u.test(n) &&
        !/^(?:ai|auto\p{L}*|quick|short|full)?[- ]?(?:generated|quick|short|full|personal)$/iu.test(n)
      )
        name = n === n.toUpperCase() && n.length > 5 ? cap(n.toLowerCase()) : cap(n);
    }
  }
  return { ...(name !== undefined ? { name } : {}), ...(day !== undefined ? { day } : {}), rows: used };
}

/** "Club committee, 28 December": a few words and a day behind them, and nobody who does something. */
const title = (rest: string, before: string): boolean => {
  const w = rest.split(/\s+/).filter((x) => /\p{L}/u.test(x));
  return (
    /[,(|–—-]\s*(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s*)?$/i.test(before) &&
    w.length >= 1 &&
    w.length <= 5 &&
    !/[:?!]/.test(rest) &&
    !w.slice(1).some((x) => /s$/.test(x) && VERB.test(plainVerb(x))) &&
    !VERB.test(w[0]!)
  );
};
type Col = 'what' | 'who' | 'by' | 'status' | 'type' | 'topic' | 'no' | 'note' | 'decision';
const COL: readonly (readonly [Col, RegExp])[] = [
  ['no', /^(?:#|no\.?|nr\.?|id|number)$/i],
  ['decision', /^(?:decisions?(?: made| taken)?|agreed|outcome|resolution)$/i],
  [
    'what',
    /^(?:actions?(?: items?| points?| required)?|tasks?|to-?dos?|what|next steps?|items?|descriptions?|activity|follow-?ups?|deliverables?)$/i,
  ],
  ['who', /^(?:owners?|who|responsible|assignees?|assigned(?: to)?|person|leads?|by whom|name|dri|resp\.?)$/i],
  ['by', /^(?:due(?: date| by)?|deadline|by when|when|by|date|target(?: date)?|until|timeline|timing|eta)$/i],
  ['status', /^(?:status|state|done\??|progress)$/i],
  ['type', /^(?:types?|kind|category)$/i],
  ['topic', /^(?:topics?|agenda items?|subject|area|project|issue)$/i],
];
function table(rd: Reader, rows: readonly Row[], part: Part | undefined): void {
  const head = rows[0]!.cells!.map((c) => COL.find(([, re]) => re.test(c.trim()))?.[0] ?? 'note');
  const has = (c: Col): boolean => head.includes(c);
  const named = has('what') || has('decision') || has('who') || has('topic');
  const cols: Col[] = named ? head : rows[0]!.cells!.map((_c, i) => (i === 0 ? 'what' : 'note'));
  const get = (r: Row, c: Col): string => (r.cells![cols.indexOf(c)] ?? '').trim();
  for (const r of named ? rows.slice(1) : rows) {
    if (r.cells!.every((c) => c === '')) continue;
    const type = get(r, 'type');
    const kind = type !== '' ? (partOf(type) ?? partOf(`${type}s`)) : part;
    const out = has('decision') ? get(r, 'decision') : '';
    const mine = NONE.test(get(r, 'who')) ? undefined : rd.names.many(get(r, 'who'), true);
    // "Topic | Outcome | Who | Until"
    const job = !has('what') && mine !== undefined && VERB.test(out.split(/\s+/)[0]!) && !isThing(out);
    if (out !== '' && !NONE.test(out) && !job) {
      const none = /^no (?:agreement|decision|result)|^(?:postponed|open|unclear|not (?:yet )?(?:decided|clear))\b/i.test(out);
      const topic = get(r, 'topic') || undefined;
      const at = rd.items.length;
      rd.plain(none ? 'open' : 'decision', none && topic !== undefined ? topic : out, r, {
        part: none ? 'open' : 'decision',
        ...(none ? {} : { topic, lead: true }),
      });
      const w = whenIn(get(r, 'by'), rd.o);
      if (rd.items[at] !== undefined)
        rd.items[at] = { ...rd.items[at]!, ...(mine !== undefined ? { who: mine } : {}), ...(w?.by !== undefined ? { by: w.by } : {}) };
    }
    const what = get(r, 'what') || (has('what') ? '' : job ? out : has('decision') ? '' : get(r, 'topic'));
    if (what === '') continue;
    if (kind === 'decision' || (kind === undefined && !has('who') && !has('by') && !has('what'))) {
      rd.plain('decision', what, r, { part: 'decision' });
      continue;
    }
    if (kind === 'open' || /^(?:issue|risk|problem|question)s?$/i.test(type)) {
      rd.plain('open', what, r, { part: 'open' });
      continue;
    }
    const s = get(r, 'status');
    if (/^(?:done|completed?|closed|finished|yes|x|✓|✔|✅|100\s*%)$/iu.test(s)) {
      rd.leave(r, 'done');
      continue;
    }
    const who = get(r, 'who');
    const w = whenIn(get(r, 'by'), rd.o);
    const by: { readonly by?: string; readonly words?: string } | undefined = NONE.test(get(r, 'by'))
      ? undefined
      : (w ?? { words: get(r, 'by') });
    const people = NONE.test(who) ? [] : (rd.names.many(who, true) ?? [who.slice(0, 60)]);
    const before = rd.items.length;
    rd.task(what, r, { part: 'task', who: people });
    const it = rd.items[before];
    if (it !== undefined)
      rd.items[before] = {
        ...it,
        who: people.length > 0 ? people : it.who,
        text: people.length > 0 ? tidy(what) : it.text,
        ...(by?.by !== undefined ? { by: by.by } : {}),
        ...(by?.by === undefined && by?.words !== undefined ? { byWords: by.words } : {}),
      };
  }
}

/** Who the notes themselves show to be somebody: listed, spoken to with "@", or at work in two places. */
function gather(rows: readonly Row[], names: Names): void {
  const words = new Set(rows.flatMap((r) => r.text.match(/\b\p{Ll}[\p{L}'-]+/gu) ?? []));
  let part: Part | undefined;
  const count = new Map<string, number>();
  const lead = new Set<string>();
  const seen = (s: string | undefined, n: number): void => {
    for (const p of (s ?? '').split(/\s*(?:,|;|&|\+|\/|\band\b)\s*/i)) {
      const t = p.trim();
      if (!new RegExp(`^${NAME}$`, 'u').test(t) || t.split(/\s+/).some((w) => NOBODY.test(w) || VERB.test(w))) continue;
      const low = t.toLowerCase();
      if (!names.isGiven(t) && (words.has(low) || words.has(low.replace(/s$/, '')) || words.has(`${low}s`))) continue;
      count.set(t, (count.get(t) ?? 0) + n);
    }
  };
  for (const r of rows) {
    const inline = headed(r.text);
    if (r.head === true) part = partOf(r.text) ?? (part === 'people' ? undefined : part);
    const list = inline?.part === 'people' ? inline.rest : part === 'people' && r.head !== true ? r.text : undefined;
    if (list !== undefined && !/^(?:apolog|absent)/i.test(r.text)) {
      for (const p of list.replace(/\([^)]*\)/g, '').split(/\s*(?:,|;|&|\+|\band\b)\s*/i)) {
        const t = p
          .replace(/\s*[-–—:].*$/, '')
          .trim()
          .replace(/[.]$/, '');
        if (t !== '' && t.split(/\s+/).length <= 4 && !/\d/.test(t) && !NOBODY.test(t)) names.add(t, true);
      }
    }
    const w = /\b(?:w[/.]?|with|between)\s+([^:.()\d]+?)(?:\s+(?:re|about|on|regarding|for)\b.*|[\s,]*\d.*)?$/i.exec(r.text);
    if (w !== null && r.no <= rows[0]!.no + 2)
      for (const p of w[1]!.split(/\s*(?:,|&|\+|\band\b)\s*/i))
        if (names.one(p, true) !== undefined && !/^(?:the|our|a)\b/i.test(p)) names.add(p, true);
    const two = /^(?:1:1|one[- ]on[- ]one)\s*(?:with\s+|:\s*|[-–—]\s*)?(.+)$/i.exec(r.text);
    if (two !== null)
      for (const p of two[1]!.replace(/\d.*$/, '').split(/\s*(?:\/|,|&|\+|\band\b)\s*/i))
        if (names.one(p, true) !== undefined) names.add(p, true);
    for (const m of r.text.matchAll(/(?:^|\s)@([\p{L}][\p{L}\d._-]*)/gu)) if (!GROUP.test(m[1]!)) names.add(m[1]!);
    // "Shireen: finish the tender", "Paavo: visit two sites": two such lines show who is there
    const col = new RegExp(`^(${NAME})\\s*[:：]\\s+(?:please\\s+|still\\s+)?(\\p{Ll}+)`, 'u').exec(r.text);
    if (
      col !== null &&
      !NOBODY.test(col[1]!) &&
      !VERB.test(col[1]!) &&
      (VERB.test(col[2]!) || VERB.test(plainVerb(col[2]!)) || /ing$/.test(col[2]!)) &&
      !words.has(col[1]!.toLowerCase())
    )
      lead.add(col[1]!);
    for (const s of sentences(r.text))
      for (const m of s.matchAll(
        new RegExp(
          `(${NAME}(?:\\s*(?:,|&|and|/)\\s*${NAME})*)\\s+(?:will|to|is\\s+going\\s+to|has\\s+to|agreed\\s+to|offered\\s+to|volunteered\\s+to)\\s+\\p{Ll}`,
          'gu',
        ),
      ))
        seen(m[1], 2);
    if (part === 'task') {
      seen(new RegExp(`^(${NAME}(?:\\s*(?:,|&|and|/)\\s*${NAME})*)\\s*(?:[:：]|\\s[-–—]\\s)`, 'u').exec(r.text)?.[1], 1);
      if (r.head === true) seen(r.text, 1);
    }
    const bits = r.text.split(/\s+(?:-|–|—|→|->|=>|\|)\s+/);
    if (bits.length >= 3) for (const b of bits) if (b.split(/\s+/).length <= 6) seen(b, 1);
    seen(/[([]([^()[\]]{2,60})[)\]]\s*\.?$/.exec(r.text)?.[1]?.split(/,\s*(?:by|due|before|until)\b/i)[0], 1);
    seen(/\s[-–—|]\s*([^-–—|]{2,50})$/.exec(r.text)?.[1], 1);
    for (const m of r.text.matchAll(new RegExp(`(?:^|[.;,]\\s+)(${NAME})\\s+(\\p{Ll}+s)\\s`, 'gu')))
      if (VERB.test(plainVerb(m[2]!))) seen(m[1], names.isGiven(m[1]!) ? 2 : 1);
  }
  if (lead.size >= 2) for (const n of lead) names.add(n);
  names.letters();
  for (const [n, k] of count) if (k >= 2 || names.isGiven(n)) names.add(n);
}

const YES_ONLY =
  /^\p{L}[\p{L} .'-]{1,24}:\s*(?:(?:hello|hi|hey|yes|yeah|yep|no|nope|sure|ok(?:ay)?|good|great|fine|perfect|right|thanks|thank you|agreed|deal|will do|morning|bye)[\s,.!]*)+$/iu;
const CLOSER =
  /^(?:(?:do you )?(?:want|would you like|need) (?:me to|a version|this as)|would you like|(?:shall|should|can) i (?:turn|make|add|draft|put|send|create|write) (?:this|you|a|an|it|these)|let me know (?:if|whether|when)|shout if|feel free to|happy to (?:help|adjust|change|turn)|i can also|i hope this)\b.{0,200}$/i;
const GREETING =
  /^(?:hi|hello|hey|dear|thanks|thank you|best|best regards|regards|kind regards|cheers|see you|good (?:morning|afternoon|evening))\b[^.]{0,40}[,.!]?$/i;
export function readAgreed(text: string, o: ReadRules): Agreed {
  const src = text
    .slice(0, LIMITS.chars)
    .replace(
      /^\s*(?:hi[,!]?\s+)?(?:(?:can|could)\s+you\s+|please\s+)*(?:keep|save|note|remember|write\s+down|take\s+down|sort)\s+(?:this|these|that|it|down)\b[^:\n]{0,60}:\s*/i,
      '',
    );
  const names = new Names(o.people ?? []);
  const rows0 = rowsOf(src);
  const title = titleOf(rows0, o);
  const day = title.day ?? o.today;
  const rules = { ...o, today: day };
  const rd = new Reader(names, rules);
  const talk = isTalk(src);
  if (talk) talkIn(src, rd);
  else notes(rows0.slice(title.rows), rows0, rd, titled(rows0, title.rows));
  const listed = rd.items.some((x) => x.part === 'task' || x.part === 'decision' || x.part === 'open');
  // a line that begins with something to do is one, in a list of such lines; among others a person says
  const few = rd.first.length < Math.max(2, (rd.items.length + rd.left.length) * 0.6);
  const loose = rd.items.map((x, i): Rough => (!few && rd.first.includes(i) && x.ask === undefined ? { ...x, part: 'task' } : x));
  const items = doubtOf(once(loose), names, rules);
  return {
    ...(title.name !== undefined ? { name: title.name } : {}),
    ...(title.day !== undefined ? { day: title.day } : {}),
    ...(rd.next !== undefined ? { next: rd.next } : {}),
    people: names.there.slice(0, LIMITS.people),
    items: items.map(({ part: _p, will: _w, ...x }) => x),
    left: rd.left.map((l) => (l.why === 'talk' && SOUNDS.test(l.line) ? { ...l, why: 'look' as const } : l)).sort((a, b) => a.no - b.no),
    how: talk ? 'said' : listed ? 'listed' : 'loose',
  };
}
/** "Retrospective actions" over short lines says what they are; over sentences it is only a name. */
function titled(rows: readonly Row[], n: number): Part | undefined {
  if (n === 0) return undefined;
  const p = partIn(rows[n - 1]!.text.replace(/\(.*?\)/g, ' '));
  const rest = rows.slice(n);
  const long = rest.filter((r) => r.text.split(/\s+/).length > 14 || /[.!?]\s+\S/.test(r.text)).length;
  return (p === 'task' || p === 'decision' || p === 'open') && rest.length > 0 && long <= rest.length * 0.3 ? p : undefined;
}
function notes(rows: readonly Row[], all: readonly Row[], rd: Reader, first?: Part): void {
  const { names } = rd;
  gather(all, names);
  let part: Part | undefined = first;
  let level = 0;
  let owner: readonly string[] | undefined;
  let topic: string | undefined;
  let topicLevel = 0;
  let last: { depth: number; at: number } | undefined;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.cells !== undefined) {
      const group: Row[] = [];
      while (i < rows.length && rows[i]!.cells !== undefined) group.push(rows[i++]!);
      i -= 1;
      table(rd, group, part);
      continue;
    }
    if (r.head === true && (nextDay(r.text, undefined, rd) || headed(r.text)?.part === 'people')) continue;
    // a short line that looks like a heading and has nothing under it is a line
    const alone = (r.level ?? 9) >= 6 && r.text.split(/\s+/).length >= 3 && (i + 1 >= rows.length || rows[i + 1]!.head === true);
    if (r.head === true && !(alone && partIn(r.text) === undefined && !NEXT.test(r.text) && names.many(r.text, false) === undefined)) {
      const p = partIn(r.text);
      const lv = r.level ?? 9;
      if (NEXT.test(r.text)) {
        [part, topic, topicLevel] = [undefined, r.text, lv];
        continue;
      }
      if (p !== undefined) {
        [part, level, owner, topic] = [p, lv, undefined, lv > 6 && topic !== undefined && lv > topicLevel ? topic : undefined];
        continue;
      }
      const who = names.many(r.text.replace(/\s*\(.*\)$/, ''), part === 'task');
      if (
        who !== undefined &&
        (part === 'task' || who.every((w) => names.known(w) !== undefined || names.isGiven(w))) &&
        (part === 'task' || part === undefined)
      ) {
        [part, owner, topic] = ['task', who, undefined];
        level = Math.min(level === 0 ? lv : level, lv);
        continue;
      }
      if (part === 'task' && NONE.test(r.text)) {
        owner = undefined;
        continue;
      }
      if (part !== undefined && lv <= level) [part, owner] = [undefined, undefined];
      [topic, topicLevel] = [r.text, lv];
      continue;
    }
    // a name alone on its line, among what people do
    if (part === 'task' && !r.bullet && r.box === undefined && r.text.split(/\s+/).length <= 3) {
      if (NONE.test(r.text)) {
        owner = undefined;
        continue;
      }
      const who = names.many(r.text, true);
      if (who !== undefined && i + 1 < rows.length && rows[i + 1]!.text.split(/\s+/).length > 2) {
        owner = who;
        continue;
      }
    }
    if (GREETING.test(r.text)) continue;
    // "Mia: Sure.", and what an assistant ends with: "Want me to make this a spreadsheet?"
    if (YES_ONLY.test(r.text) || CLOSER.test(r.text)) {
      rd.leave(r, 'talk');
      continue;
    }
    const det = DETAIL.exec(r.text);
    if (det !== null && last !== undefined && (r.depth > last.depth || !r.bullet) && rd.items[last.at] !== undefined) {
      const it = rd.items[last.at]!;
      const [k, v] = [det[1]!.toLowerCase(), det[2]!];
      if (/^(?:own|who|assign|resp|lead|dri)/.test(k) && !NONE.test(v))
        rd.items[last.at] = { ...it, who: names.many(v.replace(/\s*\([^)]*\)\s*$/, ''), true) ?? it.who };
      else if (/^(?:due|dead|by|when|date|target)/.test(k) && !NONE.test(v)) {
        const w = rd.when(v) ?? { words: v.slice(0, 60) };
        rd.items[last.at] = { ...it, ...('by' in w && w.by !== undefined ? { by: w.by } : { byWords: w.words! }) };
      } else if (/^status/.test(k) && /^(?:done|completed?|closed)/i.test(v)) rd.items[last.at] = { ...it, done: true };
      continue;
    }
    const at = rd.items.length;
    one(r, rd, { part, who: owner, topic });
    if (rd.items.length > at) last = { depth: r.depth, at: rd.items.length - 1 };
  }
}
/** "Order vests - JH - Friday", "Obinna → negotiate the price → 15 Jan": what, who and when between lines or arrows, in any order. */
function segments(t: string, rd: Reader, sure: boolean): { text: string; who?: readonly string[]; when?: When } | undefined {
  const all = t.split(/\s+(?:-|–|—|→|->|=>|\|)\s+/).map((x) => x.trim());
  if (all.length < 2 || all.length > 5) return undefined;
  let who: readonly string[] | undefined;
  let when: When | undefined;
  const rest: string[] = [];
  for (const [i, s] of all.entries()) {
    const w = rd.when(s);
    if (when === undefined && i > 0 && w !== undefined && without(s, w).replace(/[^\p{L}\p{N}]+/gu, '') === '') {
      when = w;
      continue;
    }
    const n = who === undefined && s.split(/\s+/).length <= 6 ? rd.names.many(s, sure || all.length >= 3) : undefined;
    if (n !== undefined && (i > 0 || all.length >= 2)) {
      who = n;
      continue;
    }
    rest.push(s);
  }
  if ((who === undefined && when === undefined) || rest.length === 0 || (who === undefined && all.length < 3 && !sure)) return undefined;
  return { text: rest.join(' – '), ...(who !== undefined ? { who } : {}), ...(when !== undefined ? { when } : {}) };
}
/** "Next meeting 2 Feb at 7pm" is about the notes to come, and nothing that was agreed. */
function nextDay(t: string, topic: string | undefined, rd: Reader): boolean {
  const next =
    /^(?:the\s+)?(?:(?:date|day)\s+(?:of|for)\s+(?:the\s+)?)?next\s+(?:meeting|call|session|check(?:-in)?|sync|date|rehearsal|one|time|review|training)\b\s*(?:is|will be|on|:|[-–—])*\s*(.{0,60})$/i.exec(
      `${NEXT.test(topic ?? '') ? 'next meeting ' : ''}${t}`,
    );
  if (next === null || rd.next !== undefined) return false;
  const w = rd.when(next[1]!);
  if (w?.by === undefined) return false;
  rd.next = w.by;
  return true;
}
/** One line of the notes. */
function one(r: Row, rd: Reader, x: { part?: Part | undefined; who?: readonly string[] | undefined; topic?: string | undefined }): void {
  let t = r.text;
  let part = x.part;
  let topic = x.topic;
  let led = false;
  if (nextDay(t, topic, rd)) return;
  // "Got out of the team meeting: …", "I would like to confirm the following: …"
  const intro =
    /^[^:]{0,160}\b(?:meeting|call|talk|discussion|conversation|chat|following|summary|recap|agreed|points|below)(?:\s+with\s+[^:]{2,40})?\s*:\s+(?=\S)/i.exec(
      t,
    );
  if (intro !== null && intro[0].split(/\s+/).length > 5) t = t.slice(intro[0].length);
  const own = detailsIn(t, rd);
  t = own.text;
  // "Do we extend the pilot? Yes, until June": asked and answered
  const qa = /^(?:Q\s*[:.]\s*)?([^?]{6,140}\?)\s*(?:A\s*[:.]\s*|(?:→|->|=>|[-–—:])\s+)(\S.*)$/u.exec(t);
  if (qa !== null && part !== 'open') {
    const [q, a] = [qa[1]!, qa[2]!];
    const cut = clauses(a, rd.names);
    const not =
      OPEN.test(cut[0]!) || BARE_OPEN.test(cut[0]!) || /^(?:not (?:sure|yet|decided)|no idea|unclear|tb[cd]|depends)/i.test(cut[0]!);
    const own1 = doerIn(cut[0]!, rd.names)?.strong === true;
    if (not || own1) rd.plain('open', q, r, { part });
    else rd.plain('decision', `${q} ${cap(cut[0]!)}`, r, { part });
    for (const c of own1 ? cut : cut.slice(1)) rd.say(c, r, { part, before: q });
    return;
  }
  const inline = headed(t);
  if (inline !== undefined && inline.part === 'people') return;
  if (/^idea\s*[:–-]/i.test(t)) {
    rd.leave(r, 'maybe');
    return;
  }
  if (inline !== undefined && inline.part !== 'talk') [part, t] = [inline.part, inline.rest];
  const under = part;
  let label = false;
  for (let k = 0; k < 2; k++) {
    const l = LABELS.find(([, re]) => re.test(t));
    if (l === undefined) break;
    const rest = t.replace(l[1], '');
    if (rest.trim() === '') break;
    [part, t, label] = [l[0], rest, true];
  }
  // "You: …", "Us: …": sides, and no names
  const side = part === 'task' ? /^(you|us|we|they|them|client|customer)\s*[:：]\s+(\S.*)$/i.exec(t) : null;
  if (side !== null) {
    for (const s of side[2]!.split(/\s*;\s*/)) rd.task(s, r, { part, who: [], about: side[1]!, ask: 'who' });
    return;
  }
  // "Van: Emil makes an appointment", among what was agreed
  const said = part === 'decision' ? /^([^:：.!?]{2,40}?)\s*[:：]\s+(\S.*)$/.exec(t) : null;
  if (said !== null && doerIn(said[2]!, rd.names)?.strong === true && rd.names.many(said[1]!, false) === undefined)
    [topic, t, led] = [said[1]!, said[2]!, true];
  // "AP Ben: …" and "ACTION: SR to …" are somebody's; "Posters: …" says what it is about
  const lead = /^([^:：.!?(]{2,40}?)\s*(?:[:：]\s+|\s*(?:->|→|=>)\s*)(\S.*)$/.exec(t);
  if (
    lead !== null &&
    rd.names.many(lead[1]!, false) === undefined &&
    rd.names.many(lead[2]!, part === 'task' && /(?:->|→|=>)/.test(t)) === undefined &&
    (part !== 'task' || !isName(lead[1]!, rd.names) || within(lead[1]!, lead[2]!))
  ) {
    if (/\b(?:summary|notes?|recap|info|fyi)\b/i.test(lead[1]!) && lead[1]!.split(/\s+/).length > 1) t = lead[2]!;
    else if (part !== 'decision' && part !== 'open') {
      topic = lead[1]!;
      t = lead[2]!;
      led = true;
    }
  }
  const start = rd.items.length;
  const whole = topic !== undefined && t !== r.text ? `${cap(topic)}: ${t}` : t;
  let before: string | undefined;
  const all = sentences(t);
  for (const s0 of all) {
    rd.src = all.length > 1 ? s0 : undefined;
    // "Yesterday: … Today: … Blocker: …" in one line
    const h = before === undefined ? undefined : headed(s0);
    const s = h === undefined || h.part === 'people' || h.part === 'talk' ? s0 : h.rest;
    if (h !== undefined && s !== s0) part = h.part;
    if (
      /^(?:short\s+|quick\s+)?(?:notes?|summary|minutes|recap)\s+(?:from|of|about|on)\b/i.test(s) &&
      s.split(/\s+/).length <= 10 &&
      all.length > 1
    )
      continue;
    // under a heading that says what it is, one line is one thing
    const cut = part === 'open' || (part === 'decision' && doerIn(s, rd.names)?.strong !== true) ? [s] : clauses(s, rd.names);
    if (
      (part === 'task' || part === 'decision') &&
      before !== undefined &&
      doerIn(s, rd.names)?.strong !== true &&
      !VERB.test(s.split(/\s+/)[0]!)
    ) {
      rd.leave(r, 'talk', s);
      continue;
    }
    // "grinder: go with …, ben orders this week"
    const parts = cut.flatMap((c) => (part === 'task' ? [c] : part === 'decision' ? apart(c, rd, true) : apart(c, rd)));
    for (const c of parts) {
      if (parts.length > 1 && /^(?:[^:]{2,40}:\s*)?(?:yes|no|ok(?:ay)?|sure|fine|good)\W*$/i.test(c)) continue;
      const named = [...c.matchAll(new RegExp(`(?<![\\p{L}])(${NAME})(?![\\p{L}])`, 'gu'))]
        .map((m) => rd.names.known(m[1]!))
        .find((n) => n !== undefined);
      const got = rd.say(c, r, {
        part,
        who: x.who,
        topic,
        lead: led,
        before: before ?? (c === s ? undefined : parts[0] === c ? undefined : parts[0]),
        whole: all.length === 1 ? whole : undefined,
      });
      if (named !== undefined) rd.names.last = named;
      if (got || /^(?:yes|no|ok(?:ay)?|sure|none)\W*$/i.test(c)) continue;
      const alone = parts.length === 1 && all.length === 1 ? r.text : c;
      if (MAYBE.test(c)) rd.leave(r, 'maybe', alone);
      else rd.leave(r, HAPPENED.test(c) && !SOUNDS.test(c) ? 'done' : 'talk', alone);
    }
    before = s;
    // "Decision: …" is said of one sentence
    if (label && part !== under) part = under;
  }
  rd.src = undefined;
  if (own.who === undefined && own.by === undefined && own.words === undefined) return;
  const i = rd.items.findIndex((x, k) => k >= start && x.kind !== 'open');
  const it = rd.items[i < 0 ? start : i];
  if (it === undefined) return;
  const { ask, ...rest } = it;
  rd.items[i < 0 ? start : i] = {
    ...rest,
    ...(ask !== undefined && !(ask === 'kind' && own.who !== undefined) ? { ask } : {}),
    ...detailed(own),
  };
}
const NEXT = /^(?:the\s+)?next\s+(?:meeting|call|session|check(?:-in)?|sync|date|time|rehearsal|review)$/i;
interface Details {
  readonly who?: readonly string[];
  readonly by?: string;
  readonly words?: string;
}
const detailed = (d: Details): Partial<Found> => ({
  ...(d.who !== undefined ? { who: d.who } : {}),
  ...(d.by !== undefined ? { by: d.by } : d.words !== undefined ? { byWords: d.words } : {}),
});
/** "… Owner: Dalia. Deadline: 15 January." */
function detailsIn(t: string, rd: Reader): Details & { readonly text: string } {
  let text = t;
  let who: readonly string[] | undefined;
  let w: { by?: string; words?: string } | undefined;
  for (const m of [
    ...t.matchAll(
      /(?:^|(?<=[.;,|()[\]–—-]\s?|\s))(owners?|responsible|assigned to|assignees?|dri|due(?: date)?|deadline|by when)\s*[:：]\s*([^;|()[\]]+?)(?=\s*(?:[;|()[\]]|\.(?:\s|$)|,?\s+(?:owners?|responsible|assigned to|assignees?|due(?: date)?|deadline|by when)\s*[:：]|$))/gi,
    ),
  ].reverse()) {
    const v = m[2]!.trim();
    if (/^(?:due|dead|by)/i.test(m[1]!)) {
      if (!NONE.test(v)) w = rd.when(v) ?? { words: v.slice(0, 60) };
    } else {
      const p = NONE.test(v) ? [] : rd.names.many(v, true);
      if (p === undefined) continue;
      who = p;
    }
    text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
  }
  if (text === t) return { text: t };
  text = text
    .replace(/[([]\s*[)\]]/g, ' ')
    .replace(/(?:\s*[.,;|–—-])+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text === ''
    ? { text: t }
    : {
        text,
        ...(who !== undefined ? { who } : {}),
        ...(w?.by !== undefined ? { by: w.by } : {}),
        ...(w?.by === undefined && w?.words !== undefined ? { words: w.words } : {}),
      };
}
/** "sign outside -> carla asks landlord", "who pays – Ben to ask": two things in one line. */
function apart(c: string, rd: Reader, only = false): string[] {
  const p = /^(.{4,}?)\s*\((.+)\)\s*$/.exec(c);
  if (p !== null && doerIn(p[2]!, rd.names)?.strong === true && p[2]!.split(/\s+/).length > 1) return [p[1]!, p[2]!];
  if (only) return [c];
  const m = /^(.{4,}?)\s+(?:->|→|=>|–|—|-)\s+(.+)$/.exec(c);
  if (m === null) return [c];
  const d = doerIn(m[2]!, rd.names);
  return d?.strong === true ? (OPEN.test(m[1]!) || DECIDED.test(m[1]!) ? [m[1]!, m[2]!] : [`${m[2]!} (${m[1]!})`]) : [c];
}
const isName = (s: string, names: Names): boolean => names.many(s, true) !== undefined;
/** "Photographer: book a photographer" is no person. */
const within = (a: string, b: string): boolean => {
  const w = a.toLowerCase().replace(/s$/, '');
  return a.split(/\s+/).length === 1 && b.toLowerCase().includes(w.slice(0, Math.max(4, w.length - 2)));
};
export const stems = (s: string): string[] => [
  ...new Set(
    (s.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
      .filter((w) => w.length > 2 && !SMALL.has(w))
      .map((w) => w.replace(/(?:ies|ing|ed|es|s|e)$/, '') || w),
  ),
];
const SMALL = new Set(
  'the and for with that this from into our your their his her its all any are was were will has have had not but who what when where how out off per via one two can may to of in on at by be is it as an or we he she they them then than also new next week month day today friday monday tuesday wednesday thursday until before after end about up'.split(
    ' ',
  ),
);
/** The same thing said twice, in the summary and in the list, is one thing. */
function once(items: readonly Rough[]): Rough[] {
  const out: Rough[] = [];
  const rank = (x: Rough): number => (x.part === undefined || x.part === 'talk' ? 1 : 0);
  for (const x of [...items].sort((a, b) => rank(a) - rank(b))) {
    const a = stems(`${x.text} ${x.about ?? ''}`);
    const i = out.findIndex((y) => {
      if (y.kind !== x.kind || (y.no === x.no && y.line !== x.line)) return false;
      if (x.who.length > 0 && y.who.length > 0 && !x.who.some((w) => y.who.includes(w))) return false;
      const b = stems(`${y.text} ${y.about ?? ''}`);
      const both = a.filter((w) => b.includes(w)).length;
      const least = Math.min(a.length, b.length);
      return (
        y.no !== x.no &&
        least > 0 &&
        both >= Math.max(1, least * 0.6) &&
        (both >= 2 || (least === 1 && x.who.length > 0 && y.who.length > 0))
      );
    });
    if (i < 0) {
      out.push(x);
      continue;
    }
    const y = out[i]!;
    const more = x.text.length > y.text.length && x.text.length <= 120;
    out[i] = {
      ...y,
      ...(more && y.text.split(/\s+/).length <= 4 ? { text: x.text } : {}),
      who: y.who.length > 0 ? y.who : x.who,
      ...(y.by === undefined && x.by !== undefined ? { by: x.by } : {}),
      ...(y.done !== true && x.done === true ? { done: true as const } : {}),
    };
  }
  return out.sort((a, b) => a.no - b.no);
}
export { bare };
