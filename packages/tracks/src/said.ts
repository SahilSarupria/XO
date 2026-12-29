/**
 * ADR 0173 — what is said of things that are kept track of: a new line, one that got somewhere, a day that moved, a note, a column more. A line that is not found is
 * not guessed; where two fit alike, both are given back and a person points.
 */
import { dayNo, isoOf } from '@xo/roads';
import { asksTrack, type TrackShape } from './shape.js';
import { askIn, type TrackAsk } from './asks.js';
import { Lines, type Hit } from './find.js';
import { LENDS, lentIn, partsOf, readLine, type LineRead } from './line.js';
import type { State } from './lexicon/words.js';
import { dueField, isOpen, titleField, type Line, type Track } from './model.js';
import { cap, rootsOf, singular, squash } from './names.js';
import { isCode, rowsFor, tableIn } from './bring.js';
import { AHEAD, stageIn, stagesOf, type StageSaid } from './stage.js';
import { dayIn, figure, isDay, valueFor } from './values.js';

export interface Turn {
  readonly stage?: string;
  readonly values?: Readonly<Record<string, string>>;
  readonly note?: string;
  readonly off?: true;
  readonly still?: true;
}
export type Said =
  | { readonly kind: 'undo' | 'link' | 'file' | 'end' }
  | { readonly kind: 'ask'; readonly ask: TrackAsk; readonly sure: boolean }
  | { readonly kind: 'add'; readonly lines: readonly LineRead[]; readonly sure: boolean }
  /** Something about a line that is there. */
  | { readonly kind: 'turn'; readonly line: string; readonly turn: Turn; readonly sure: boolean }
  /** Two or more fit alike. */
  | { readonly kind: 'which'; readonly lines: readonly string[]; readonly turn: Turn }
  /** It got somewhere, and no stage here is called so. */
  | { readonly kind: 'where'; readonly line: string; readonly said: string }
  | { readonly kind: 'shape'; readonly shape: TrackShape };
const LEADS =
  /^(?:(?:please|now|ok(?:ay)?|and|so|hi|hey|can\s+you|could\s+you|xo|also|btw|by the way|fyi|good news[,:!]?|bad news[,:!]?|update[,:!]?|just so you know)\b[,:!]?\s+)+/i;
const ADDS = /^(?:add|put|log|note(?: down)?|record|enter|register|track|save|write down|create|open|start|new|another|one more|next)\b/i;
const IT = /\b(?:it|this|that|this one|that one|he|she|they|them|him|her)\b/i;
/** What stands before the thing itself: "add a new lead:", "log a complaint –", "new repair from". */
function addLead(s: string, t: Track): { readonly rest: string; readonly named: boolean } | undefined {
  if (!ADDS.test(s)) return undefined;
  const one = [t.one, t.name].flatMap((x) => [x, x.replace(/s$/i, ''), x.split(' ').at(-1)!]).map((x) => x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); // prettier-ignore
  const own = new RegExp(`^(?:(?:add|put|log|note(?: down)?|record|enter|register|track|save|write down|create|open|start)\\s+)?(?:(?:an?|the|another|one(?: more)?|this|these|next)\\s+)?(?:new\\s+|another\\s+|next\\s+|one more\\s+)?(?:${[...new Set(one)].join('|')})(?:s|es)?\\b\\s*(?:(?:for|from|by|about|called|named|with)\\s+(?=\\S)|[:,–—-]\\s*)?`, 'i'); // prettier-ignore
  const m = own.exec(s);
  if (m !== null && m[0].trim() !== '' && s.length > m[0].length) return { rest: s.slice(m[0].length), named: true };
  const plain =
    /^(?:(?:add|put|log|note(?: down)?|record|enter|register|save|write down)\s+(?:(?:an?|the|another|this|these|new)\s+)*(?:(?:one|line|entry|item)s?\b\s*[:,–—-]?\s*)?|(?:new|another|one more|next)(?: one)?\s*[:,–—-]\s*)/i.exec(
      s,
    );
  return plain === null || s.length <= plain[0].length ? undefined : { rest: s.slice(plain[0].length), named: false };
}
const offList = (s: string, t: Track): string =>
  s.replace(new RegExp(`\\s+(?:to|on|in|into|onto)\\s+(?:the\\s+|our\\s+|my\\s+)?(?:(?:${[t.name, t.one].map((x) => x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:\\s+(?:list|board|tracker|log))?|list|board|tracker|log|register)\\s*[.!]*$`, 'i'), ''); // prettier-ignore
const NOTE = /^(?:(?:add (?:a )?)?note|comment|remark|write|remember)\s+(?:for|to|on|about)\s+(.{2,60}?)\s*(?:[:,–—-]|that)\s+(.+)$/is;
const TAKE_OFF =
  /^(?:(?:please\s+)?(?:remove|delete|take|cross|drop|scratch|strike)\b.*?\b(?:off(?: the (?:list|board))?|out|from the (?:list|board))?|forget (?:about )?.+)$/i;
const STILL =
  /\b(?:still (?:true|there|the case|valid|on|open|the same|has it|have it|waiting|wants?)|no (?:change|news)|nothing (?:new|has changed)|unchanged)\b/i;
export interface SaidWhere {
  readonly today: string;
  /** Said to this tracker: in its conversation, or on its card. */
  readonly own?: boolean;
  /** The line that was shown last. */
  readonly last?: string;
}
export function readSaid(text: string, t: Track, lines: readonly Line[], o: SaidWhere): Said | undefined {
  const all = text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (all === '' || all.length > 20_000) return undefined;
  const s = squash(all).replace(LEADS, '');
  // news said in another conversation is a sentence, not a page
  if (o.own !== true && (s.length > 220 || (all.includes('\n') && !ADDS.test(s)))) return undefined;
  const short = s.replace(/[.!\s]+$/, '');
  if (o.own === true) {
    if (/^(?:undo(?:\s+(?:that|it|this))?|(?:go\s+)?back|take (?:that|it) back|never\s*mind)$/i.test(short)) return { kind: 'undo' };
    if (/\b(?:link|qr|square|code to scan|form|page)\b/i.test(short) && /^(?:give|send|show|get|share|make|create|where|the|a|i need|open|can i)\b/i.test(short) && short.split(' ').length <= 12) return { kind: 'link' }; // prettier-ignore
    if (/^(?:(?:give|send|get|export|download)\b.*\b(?:excel|spreadsheet|csv|file|xlsx)|(?:as|to) (?:an? )?(?:excel|spreadsheet)(?: file)?|export(?: it| this)?|download(?: it| this)?)$/i.test(short)) return { kind: 'file' }; // prettier-ignore
    if (/^(?:stop|end|close)\s+(?:this|the)\s+(?:list|tracker|board)$/i.test(short)) return { kind: 'end' };
  }
  const here = lines.filter((l) => l.off !== true);
  const find = new Lines(t, here);
  if (o.own === true) {
    const shape = asksTrack(all, t);
    if (shape !== undefined) return { kind: 'shape', shape };
  }
  // rows with their headings; a page's code, and a table about something else, are no lines of this one
  if (all.includes('\n')) {
    const table = isCode(all) ? undefined : tableIn(all);
    const own = table === undefined ? undefined : rowsFor(table, t, o.today);
    if (own !== undefined) return { kind: 'add', lines: own.lines, sure: true };
    if (isCode(all) || /^\s*\|?\s*:?-{2,}:?\s*\|/m.test(all)) return undefined;
  }
  const q = all.includes('\n') ? undefined : askIn(s, t, lines, o);
  if (q !== undefined && (o.own === true || q.sure)) return { kind: 'ask', ask: q.ask, sure: q.sure };
  if (/\?\s*$/.test(s)) return undefined;
  // several lines at once, each one of them
  const rows = all
    .split('\n')
    .map((x) => x.replace(/^\s*(?:[-–*•]|\d+[.)])\s+/, '').trim())
    .filter((x) => x !== '');
  const n = NOTE.exec(short);
  if (n !== null && rows.length === 1) {
    const h = find.in(n[1]!);
    if (h.length > 0) return turn(h, { note: cap(squash(n[2]!)) }, true);
  }
  const lead = addLead(
    s.replace(
      /^((?:add|put|enter|write)\s+.{2,60}?)\s+(?:on|to|in|into|onto)\s+(?:the|our|my)\s+(?:list|board|tracker|log|waiting list|register)\s*(?:for|with|:|,)\s*/i,
      '$1, ',
    ),
    t,
  );
  if (rows.length > 1) {
    const from = lead !== undefined && /[:]\s*$/.test(rows[0]!) ? 1 : 0;
    const body = rows.slice(from).map((x) => addLead(x, t)?.rest ?? x);
    const labels = body.filter(
      (x) => /^[^:]{2,40}:\s*\S/.test(x) && t.fields.some((f) => rootsOf(f.name).join() === rootsOf(x.split(':')[0]!).join()),
    ).length;
    if (labels >= Math.max(2, body.length * 0.6))
      return { kind: 'add', lines: [readLine(body.join('; '), t, o)], sure: o.own === true || lead?.named === true };
    if (o.own === true || lead?.named === true) return { kind: 'add', lines: body.slice(0, 200).map((x) => readLine(x, t, o)), sure: true };
    return undefined;
  }
  if (lead !== undefined && (lead.named || o.own === true)) {
    const body = offList(lead.rest, t);
    return { kind: 'add', lines: [readLine(body, t, o)], sure: true };
  }
  const hits = find.in(s);
  // "send the lamps back" is asked of somebody, and no news
  if (hits.length > 0 && /^(?:send|call|phone|write|e-?mail|remind|ask|tell|order|buy|print|book|pay)\s+(?!(?:sent|is|was)\b)/i.test(s) && !/\b(?:instead|until|on \w+day|tomorrow|next week)\b/i.test(s)) return undefined; // prettier-ignore
  const last = here.find((l) => l.id === o.last);
  // of two pieces of news, the one that has the line in it
  const clauses = hits.length === 0 ? [] : s.split(/[,;]\s|\s(?:but|so)\s|[.!]\s/i);
  const told = clauses.length < 2 ? [] : clauses.filter((x) => rootsOf(x).some((w) => hits[0]!.by.includes(w))).flatMap((x) => stageIn(t, x) ?? []); // prettier-ignore
  const first = wonIn(t, s, hits) ?? told.find((x) => x.state !== 'contact' && x.state !== 'talk') ?? told[0] ?? stageIn(t, s);
  // "paid and gone", where paid is where it was already
  const then = first?.stage !== undefined && hits.length === 1 && hits[0]!.line.stage === first.stage ? /\band\s+(.+)$/i.exec(s.slice(s.indexOf(first.said) + first.said.length))?.[1] : undefined; // prettier-ignore
  const on = then === undefined ? undefined : (stageIn(t, then) ?? stageIn(t, `is ${then}`));
  const got = on?.stage !== undefined && on.stage !== first?.stage ? on : first;
  if (TAKE_OFF.test(short) && hits.length > 0 && hits[0]!.v >= 0.6 && (o.own === true || /\b(?:list|board|tracker)\b/i.test(short)))
    return turn(hits, { off: true }, true);
  // "I lent the projector to Tom until Friday": one more, though Tom has something already
  if (LENDS(t) && lentIn(s, o.today) && got?.state === 'out') {
    const r = readLine(s, t, o);
    const what = t.fields.find((f) => f.kind === 'text');
    const who = t.fields.find((f) => f.kind === 'person');
    const like = (h: Hit, f: { readonly id: string } | undefined): boolean =>
      f !== undefined && rootsOf(h.line.values[f.id] ?? '').join() === rootsOf(r.values[f.id] ?? '').join();
    // the same thing with the same one is the line that is there; with somebody else it is another
    const mine = hits.filter((h) => isOpen(t, h.line) && like(h, what) && like(h, who));
    if (mine.length === 0) return { kind: 'add', lines: [r], sure: true };
  }
  const refused = /\b(?:won't|not|never|no)\b/i.test(t.stages.find((x) => x.id === got?.stage)?.name ?? '');
  const later = got !== undefined && got.said.length < 60 && !refused && ahead(s, got.said);
  // "Mrs Kay called" is news of the repair, and no step of it
  const step = got !== undefined && (got.stage !== undefined || !TALK.has(got.state ?? 'done'));
  // "the clutch has arrived" is news of the car, and no step of it
  const part = got?.state !== undefined && PARTS.has(got.state) && hits.length > 0 && !namesIt(t, hits[0]!, clauseOf(s, got.said));
  const move = got !== undefined && !later && step && !part ? got : undefined;
  // "light bulb broken in flat 5, Bruno": three things said, and the first is no line that is there
  const parts = partsOf(s);
  const title = titleField(t);
  const fresh = parts.length >= 3 && !hits.some((h) => rootsOf(h.line.values[title?.id ?? ''] ?? '').some((w) => rootsOf(parts[0]!).includes(w))); // prettier-ignore
  if (
    hits.length > 0 &&
    !(fresh && move?.stage === undefined) &&
    (o.own === true || meant(t, hits[0]!, got?.state, s)) &&
    (hits[0]!.v >= 0.6 || (o.own === true && hits[0]!.v >= 0.35))
  ) {
    // of those that fit alike, the ones it could be news of
    const news = (l: readonly Hit[]): readonly Hit[] => {
      const open = l.filter((h) => isOpen(t, h.line));
      const can = open.length > 0 ? open : l;
      const moved = move?.stage === undefined ? can : can.filter((h) => h.line.stage !== move.stage);
      return moved.length > 0 ? moved : can;
    };
    const l = news(hits);
    if (move !== undefined && move.stage === undefined)
      return l.length === 1
        ? { kind: 'where', line: l[0]!.line.id, said: move.said }
        : { kind: 'which', lines: l.map((h) => h.line.id), turn: {} };
    const values = valuesIn(s, t, l[0]!.line, o.today, move !== undefined);
    // a day alone, said in another conversation, moves a line only where nearly nothing else was said
    const known = rootsOf(s).filter((w) => l[0]!.by.includes(w)).length;
    const alone = o.own === true || move?.stage !== undefined || known >= 2 || rootsOf(s).length - known <= 2;
    if ((move?.stage !== undefined || Object.keys(values).length > 0) && alone) {
      const more = extra(s, t, l[0]!, move?.said);
      return turn(
        l,
        {
          ...(move?.stage !== undefined ? { stage: move.stage } : {}),
          ...(Object.keys(values).length > 0 ? { values } : {}),
          ...(more !== undefined ? { note: more } : {}),
        },
        hits[0]!.v >= 0.6,
      );
    }
    if (STILL.test(s)) return turn(l, { still: true }, true);
    if (o.own === true) {
      // most of what was said is what the line is called: that one is meant, and the rest is news of it
      const words = rootsOf(s);
      const known = words.filter((w) => l[0]!.by.includes(w)).length;
      if (known === words.length) return { kind: 'ask', ask: { kind: 'line', lines: l.map((h) => h.line.id) }, sure: true };
      if (parts.length < 3 && (SENTENCE.test(s) || (known >= words.length * 0.5 && parts.length < 2)))
        return turn(l, { note: cap(short) }, true);
    }
  }
  // "it is back", said of the one that was shown last
  if (last !== undefined && IT.test(s) && s.split(' ').length <= 12) {
    if (move?.stage !== undefined) return { kind: 'turn', line: last.id, turn: { stage: move.stage }, sure: true };
    if (move !== undefined) return { kind: 'where', line: last.id, said: move.said };
    const values = valuesIn(s, t, last, o.today, false);
    if (Object.keys(values).length > 0) return { kind: 'turn', line: last.id, turn: { values }, sure: true };
    if (STILL.test(s)) return { kind: 'turn', line: last.id, turn: { still: true }, sure: true };
  }
  if (o.own !== true) return undefined;
  // "we had to order a part": a sentence about something, and no new line
  if (parts.length < 2 && /^(?:we|i|it|they|he|she|that|this|there)\b/i.test(s) && r0(s, t, o) < 2) return undefined;
  const r = readLine(offList(s, t), t, o);
  return Object.keys(r.values).length === 0
    ? undefined
    : { kind: 'add', lines: [r], sure: partsOf(s).length > 1 || Object.keys(r.values).length > 1 };
}
const r0 = (s: string, t: Track, o: SaidWhere): number => Object.keys(readLine(s, t, o).values).length;
/** Something is said of somebody or something, and not only named. */
const SENTENCE =
  /\b(?:is|are|was|were|isn't|aren't|says?|said|has|have|had|hasn't|haven't|will|won't|wants?|wanted|called|asked|needs?|needed|can|can't|cannot|could|likes?|gets?|got|comes?|came|takes?|took|lost|found|forgot|works?|does|did|didn't|doesn't|went|goes|looks?|offered|told|we|they|he|she|it)\b/i;
/** What happens to a thing that is sent for as well as to the line it is for. */
const PARTS: ReadonlySet<State> = new Set(['arrived', 'coming', 'ordered', 'sent', 'back']);
/** Was the line called by what it is or whose it is, and not only by something that is known of it? */
const clauseOf = (s: string, said: string): readonly string[] =>
  rootsOf(s.split(/[,;:]\s|\s(?:but|and|so|because)\s|[.!]\s/i).find((x) => x.toLowerCase().includes(said.toLowerCase())) ?? s);
const namesIt = (t: Track, h: Hit, words: readonly string[]): boolean =>
  t.fields.some((f) => (f === titleField(t) || f.kind === 'person') && rootsOf(h.line.values[f.id] ?? '').some((w) => words.includes(w)));
/** "We got Harbour Road!" */
function wonIn(t: Track, s: string, hits: readonly Hit[]): StageSaid | undefined {
  const m = /\bwe(?:'ve| have)? (?:got|won)\s+(?:the\s+)?([\p{L}\d]+)/iu.exec(s);
  if (m === null || hits.length === 0 || !rootsOf(m[1]!).some((w) => hits[0]!.by.includes(w))) return undefined;
  const stage = stagesOf(t, 'yes');
  return { state: 'yes', said: m[0], ...(stage !== undefined ? { stage: stage.id } : {}) };
}
const TALK: ReadonlySet<State> = new Set(['contact', 'talk', 'offer', 'sent', 'out', 'yes', 'no', 'ordered']);
/** What stands before a thing and tells it from no other. */
const ANY_THING =
  /^(?:(?:the|a|an|our|my|old|new|big|small|little|large|red|blue|green|black|white|first|second|last|good|bad|broken|two|three|four|five|\d+)\s+)+/i;
/** In another conversation "Tom is back" may be about his holiday: the thing itself has to be named, or the whole name of whoever a line is. */
function meant(t: Track, h: Hit, state: State | undefined, s: string): boolean {
  if (h.v < 0.6) return false;
  const f = titleField(t);
  const own = rootsOf(h.line.values[f?.id ?? ''] ?? '').filter((w) => !/\d/.test(w) || /^\p{L}+\d|^\d+\p{L}/u.test(w));
  const words = own.filter((w) => h.by.includes(w));
  // "Mr Petersen's brakes": whose it is, and something that is known of it
  const parts = t.fields.filter((x) => x.kind !== 'date' && rootsOf(h.line.values[x.id] ?? '').some((w) => h.by.includes(w)));
  if (parts.length > 1 && parts.some((x) => x.kind === 'person')) return true;
  if (words.length === 0) return false;
  // "the lamp" is the standing lamp and "the toaster" the one that does not heat; something old is not Old Mill Lane, unless a flat is spoken of
  const lead = /[\p{L}]+/u.exec((h.line.values[f?.id ?? ''] ?? '').replace(ANY_THING, ''))?.[0].toLowerCase();
  const led = lead !== undefined && (s.toLowerCase().match(/[\p{L}]+/gu) ?? []).some((w) => singular(w) === singular(lead));
  if (
    f?.kind === 'text' &&
    own.length > 1 &&
    !led &&
    !words.includes(own.at(-1)!) &&
    words.length <= own.length / 2 &&
    !rootsOf(s).some((w) => rootsOf(t.one).includes(w))
  )
    return false;
  if (f?.kind === 'person' && words.length < Math.min(2, own.length + 1) && (state === undefined || !TALK.has(state))) return false;
  return true;
}
const turn = (l: readonly Hit[], x: Turn, sure: boolean): Said =>
  l.length === 1
    ? { kind: 'turn', line: l[0]!.line.id, turn: x, sure }
    : { kind: 'which', lines: l.slice(0, 6).map((h) => h.line.id), turn: x };
/** "will be ready on Friday" and "is not back yet" are no arrival. */
function ahead(s: string, said: string): boolean {
  const at = s.toLowerCase().indexOf(said.toLowerCase());
  const before = s.slice(0, at < 0 ? s.length : at + said.length);
  const after = at < 0 ? '' : s.slice(at + said.length);
  return AHEAD.test(before.replace(/\b(?:not interested|did ?n[o']t (?:get|want)|does ?n[o']t want|do ?n[o']t want|won'?t (?:be )?(?:com|need|tak|join)\p{L}*|waiting (?:for|on|until).*|can'?t (?:go on|continue)|has to wait|have to wait|needs? (?:a )?(?:new )?parts?)\b/giu, ' ')) || /^\s*(?:yet\?|by\b|only (?:on|when)|if\b|when\b|as soon as\b)/i.test(after); // prettier-ignore
}
const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/** Days that moved, and values said with the name of their field: "phone is 0171 …", "urgent now", "until Tuesday". */
function valuesIn(s: string, t: Track, l: Line, today: string, moves: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of t.fields) {
    const name = f.name.replace(/\?$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(
      `(?:^|[\\s,(])(?:the\\s+|new\\s+|his\\s+|her\\s+|their\\s+)*${name}\\s*(?:is(?: now)?|=|:|are|to|now|changed to|will be)\\s+(.+?)\\s*(?:$|[;.]\\s|[.!]*$)`,
      'iu',
    ).exec(s);
    if (m === null || f.kind === 'date') continue;
    const v = valueFor(f, m[1]!, today);
    if ('value' in v && v.value !== '' && v.value !== l.values[f.id]) out[f.id] = v.value;
  }
  for (const f of t.fields) {
    if (f.kind !== 'choice' || out[f.id] !== undefined || f.choices === undefined) continue;
    const c = f.choices.find((x) => new RegExp(`(?<![\\p{L}\\d])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(s)) ?? (/^(?:priority|urgency)$/i.test(f.name) && /(?<!\bnot (?:that |so |very )?)\b(?:urgent|important|asap)\b/i.test(s) ? f.choices.at(-1) : undefined); // prettier-ignore
    if (c !== undefined && c !== l.values[f.id] && (/^(?:priority|urgency)$/i.test(f.name) || new RegExp(`\\b${f.name}\\b`, 'i').test(s)))
      out[f.id] = c;
  }
  // "make it low", "set it to high", "is low now"
  for (const f of t.fields) {
    if (f.kind !== 'choice' || out[f.id] !== undefined || f.choices === undefined) continue;
    const c = f.choices.find((x) => new RegExp(`\\b(?:make|set|change|put|mark|rate|is|are|now)\\b(?:\\s+(?:it|them|that|this|to|as|on|now|only|just|the|its|down|up)){0,4}\\s+${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(s)); // prettier-ignore
    if (c !== undefined && c !== l.values[f.id] && !l.values[titleField(t)?.id ?? '']?.toLowerCase().includes(c.toLowerCase()))
      out[f.id] = c;
  }
  // "Ines takes over the door lock", "give the lock to Ines"
  const doer = t.fields.find((f) => f.kind === 'person' && f !== titleField(t) && /\b(?:who (?:does|works|fixes|repairs|is on|handles|answers|will)|owner|assign|responsible|in charge|by whom)\b|^(?:who|by)$/i.test(f.name)); // prettier-ignore
  const who = /^(\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+)?) (?:now )?(?:takes over|takes care of|will do|does|looks after|takes)\b/u.exec(s)?.[1] ?? /\b(?:assign|give|hand|pass)\b.*\bto (\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+)?)[.!\s]*$/u.exec(s)?.[1]; // prettier-ignore
  if (doer !== undefined && who !== undefined && who !== l.values[doer.id]) out[doer.id] = who;
  // "1500 cups instead of 1000", "make it 300"
  const fig = s.replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (w) =>
    String(WORDS.indexOf(w.toLowerCase()) + 1),
  );
  const swap = /(-?\d[\d.,]*)(?:\s+[\p{L}-]+){0,4},?\s+(?:instead of|(?:and )?not)\s+(-?\d[\d.,]*)/iu.exec(fig);
  const numbers = t.fields.filter((f) => f.kind === 'number' && out[f.id] === undefined);
  if (swap !== null) {
    const [to, from] = [figure(swap[1]!.replace(/[.,]$/, '')), figure(swap[2]!.replace(/[.,]$/, ''))];
    const f = numbers.find((x) => from !== undefined && Number(l.values[x.id]) === from);
    if (f !== undefined && to !== undefined) out[f.id] = String(to);
  } else if (numbers.length === 1) {
    const m = /\b(?:make (?:it|that|them)|change (?:it )?to|now only|needs only|only wants?)\s+(-?\d[\d.,]*)(?!\s*(?:days?|weeks?|months?|january|february|march|april|may|june|july|august|september|october|november|december|\/|:|am|pm))/i.exec(s); // prettier-ignore
    const v = m === null ? undefined : figure(m[1]!.replace(/[.,]$/, ''));
    if (v !== undefined) out[numbers[0]!.id] = String(v);
  }
  // "one day longer", "postponed by two weeks"
  const by = dueField(t);
  const until = by === undefined ? '' : (l.values[by.id] ?? '');
  const more = /\b(\d{1,3}|an?|another|one|two|three|four|five|six)\s+(?:more\s+)?(day|week|month)s?\s+(longer|later|more|extra|earlier)\b|\b(?:postponed|extended|delayed|pushed back|moved back|put off)\s+(?:by|for)?\s*(\d{1,3}|an?|another|one|two|three|four|five|six)\s+(day|week|month)s?\b/i.exec(s); // prettier-ignore
  if (more !== null && by !== undefined && isDay(until)) {
    const w = (more[1] ?? more[4])!.toLowerCase();
    const n = Number(w) || ({ two: 2, three: 3, four: 4, five: 5, six: 6 }[w] ?? 1);
    const k = { day: 1, week: 7, month: 30 }[(more[2] ?? more[5])!.toLowerCase()]!;
    out[by.id] = isoOf(dayNo(until) + n * k * (/earlier/i.test(more[3] ?? '') ? -1 : 1));
    return out;
  }
  const d = dayIn(s, today);
  if (d !== undefined && d.day >= today && !(moves && d.day === today)) {
    const dates = t.fields.filter((f) => f.kind === 'date');
    const own =
      dates.find((f) => rootsOf(f.name).some((w) => rootsOf(s).includes(w) && !/^(?:next|day|date)$/.test(w))) ??
      dates.find((f) => f.due === true);
    const cue =
      /\b(?:until|till|by|on|for|instead|moved|postponed|later|now|extended|longer|keeps?|needs?|call|back|ready|next|again|not before|from|is|comes?|in)\b/i.test(
        s,
      );
    if (own !== undefined && cue && l.values[own.id] !== d.day) out[own.id] = d.day;
  }
  return out;
}
/** What was said beside where it got to: "… but the case is broken". */
function extra(s: string, t: Track, h: Hit, _said?: string): string | undefined {
  const m =
    /(?:,|;|\bbut\b|\band\b|\bbecause\b|–|—|\s-\s|\(|\.\s|\bwith (?=an? |no |some |the wrong ))\s*(?!and\b|but\b)(.{6,}?)\)?[.!\s]*$/i.exec(
      s,
    );
  if (m === null) return undefined;
  const words = rootsOf(m[1]!).filter((w) => !h.by.includes(w));
  if (words.length < 2 || dayIn(m[1]!, '2000-01-01')?.said.length === m[1]!.trim().length) return undefined;
  return stageIn(t, m[1]!) !== undefined && words.length < 3 ? undefined : cap(m[1]!.trim());
}
