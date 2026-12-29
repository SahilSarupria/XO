/**
 * ADR 0181 — what is asked of a pile: "what do people complain about?", "how many mention the parking?", "is it getting better?", "who was hurt?". Answered from what
 * was counted, with the voices behind it; and with how many of how many, never with a guess at why.
 */
import {
  CHANGE,
  COMPLAINS,
  EMPTY,
  EXTREME,
  FIRST,
  GOING,
  GRAVE,
  HAD_TO,
  MARKS,
  MOOD,
  PART,
  PRAISES,
  QUESTIONS,
  SUM,
  WHO,
  WISHES,
} from './lexicon/asked.js';
import { USUAL } from './lexicon/usual.js';
import type { Group, Read, Said, Tone, Voice } from './model.js';
import { aroundDay, average, countIn, dayOf, inGroup, lastTwo, newsOf, shiftOf, tallies, type Shift, type Tally } from './stand.js';
import { cap, stem, wordsOf, type Word } from './text.js';

export interface Answered {
  readonly kind: 'tone' | 'about' | 'serious' | 'change' | 'marks' | 'first' | 'all' | 'none';
  readonly say: string;
  readonly tone?: Tone;
  /** Groups it speaks of, the most said first. */
  readonly groups: readonly string[];
  /** Things said that are behind it. */
  readonly said: readonly string[];
  /** Only the voices of a time, or of a part of the people. */
  readonly only?: string;
}
export const TONE_SAY: Readonly<Record<Tone, readonly [string, string]>> = {
  bad: ['complains', 'complain'], good: ['praises it', 'praise it'], wish: ['wishes for something', 'wish for something'], ask: ['asks something', 'ask something'], plain: ['only mentions it', 'only mention it'],
}; // prettier-ignore
const low = (s: string): string => (/^\p{Lu}{2,}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const list = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)!}`);
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "What goes with low marks?" asks for what they have in common, and not only for theirs. */
const GOES = /\b(?:goes? with|behind|why|causes?|drives?|lowers?|pulls? down|reasons?)\b/i;
export interface Only {
  readonly voices: readonly Voice[];
  readonly words: string;
  /** What of the question it took. */
  readonly rest: string;
}
/** "In November", "since October", "from the harbour branch", "with one star". */
export function onlyThose(q: string, voices: readonly Voice[], today: string): Only | undefined {
  const month = (m: string): string => {
    const k = MONTHS.findIndex((x) => x.startsWith(m.toLowerCase().slice(0, 3)));
    const y = Number(today.slice(0, 4));
    return `${k + 1 > Number(today.slice(5, 7)) ? y - 1 : y}-${String(k + 1).padStart(2, '0')}`;
  };
  const back = (n: number): string =>
    new Date(Date.parse(`${today.slice(0, 7)}-15T00:00:00Z`) - n * 30.44 * 86_400_000).toISOString().slice(0, 7);
  const dated = voices.some((v) => dayOf(v) !== undefined);
  let v: readonly Voice[] | undefined;
  let words = '';
  let rest = q;
  const cut = (re: RegExp, f: (m: RegExpExecArray) => readonly Voice[], say: (m: RegExpExecArray) => string): void => {
    const m = re.exec(rest);
    if (m === null) return;
    const l = f(m);
    if (l.length === 0 && voices.length > 0 && v === undefined && !/month|week|year|since|in /i.test(m[0])) return;
    v = (v ?? voices).filter((x) => l.includes(x));
    words = [words, say(m)].filter((x) => x !== '').join(', ');
    rest = rest.replace(m[0], ' ');
  };
  if (dated) {
    cut(new RegExp(`\\bsince\\s+(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')})\\b`, 'i'), (m) => voices.filter((x) => (dayOf(x) ?? '') >= `${month(m[1]!)}-01`), (m) => `since ${m[1]!}`); // prettier-ignore
    cut(new RegExp(`\\b(?:in|during|from|for)\\s+(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')})\\b`, 'i'), (m) => voices.filter((x) => (dayOf(x) ?? '').startsWith(month(m[1]!))), (m) => `in ${m[1]!}`); // prettier-ignore
    if (!/\b(?:better|worse|than|compared|chang|new)\b/i.test(rest)) cut(/\b(this|last) (month|year)\b/i, (m) => voices.filter((x) => (dayOf(x) ?? '').startsWith(m[2]!.toLowerCase() === 'year' ? String(Number(today.slice(0, 4)) - (m[1]!.toLowerCase() === 'last' ? 1 : 0)) : m[1]!.toLowerCase() === 'last' ? back(1) : today.slice(0, 7))), (m) => m[0].toLowerCase()); // prettier-ignore
  }
  cut(/\b(?:with|gave|giving|left|the) (one|two|three|four|five|[1-5])[- ]stars?\b/i, (m) => { const n = { one: 1, two: 2, three: 3, four: 4, five: 5 }[m[1]!.toLowerCase()] ?? Number(m[1]); return voices.filter((x) => x.mark !== undefined && Math.round((x.mark.value / x.mark.of) * 5) === n); }, (m) => `with ${m[1]!} ${/^(?:one|1)$/i.test(m[1]!) ? 'star' : 'stars'}`); // prettier-ignore
  cut(/\b(one|two|three|four|five|[1-5])[- ]star\b/i, (m) => { const n = { one: 1, two: 2, three: 3, four: 4, five: 5 }[m[1]!.toLowerCase()] ?? Number(m[1]); return voices.filter((x) => x.mark !== undefined && Math.round((x.mark.value / x.mark.of) * 5) === n); }, (m) => `with ${m[1]!} ${/^(?:one|1)$/i.test(m[1]!) ? 'star' : 'stars'}`); // prettier-ignore
  if (!GOES.test(q)) cut(/\b(?:low|bad|poor) (?:stars?|ratings?|scores?|marks?)\b/i, () => voices.filter((x) => x.mark !== undefined && x.mark.value / x.mark.of <= 0.5), () => 'with a low mark'); // prettier-ignore
  // a value of a column: "North", "day ticket"
  const said = ` ${rest.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const vals = new Map<string, { k: string; n: string }>();
  for (const x of voices) for (const [k, n] of Object.entries(x.rest ?? {})) if (n.length >= 2 && !/^\d+$/.test(n)) vals.set(`${k}\u0000${n.toLowerCase()}`, { k, n }); // prettier-ignore
  for (const { k, n } of vals.values()) {
    const w = n.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // prettier-ignore
    if (w === '' || EMPTY.has(w) || !said.includes(` ${w} `)) continue;
    v = (v ?? voices).filter((x) => x.rest?.[k]?.toLowerCase() === n.toLowerCase());
    words = [words, n].filter((x) => x !== '').join(', ');
    rest = rest.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ');
    break;
  }
  return v === undefined ? undefined : { voices: v, words, rest };
}
/** The words of a question that name something. */
export const contentOf = (q: string): Word[] => wordsOf(q).filter((w) => !EMPTY.has(w.w.toLowerCase()) && w.w.length > 2 && ![COMPLAINS, PRAISES, WISHES, QUESTIONS].some((re) => re.test(w.w))); // prettier-ignore
/** Whether a question can be about these words at all: nothing in it names what nobody here speaks of. */
export function concerns(q: string, c: AskOf): boolean {
  const only = onlyThose(q, c.voices, c.today);
  const rest = only?.rest ?? q;
  return contentOf(rest).filter((w) => !CHANGE.test(w.w) && !FIRST.test(w.w) && !GRAVE.test(w.w) && !MARKS.test(w.w)).length === 0 || meantIn(rest, c.read, c.voices) !== undefined; // prettier-ignore
}
export interface Meant {
  /** What it is called in the answer. */
  readonly word: string;
  readonly groups: readonly Group[];
  readonly said: readonly Said[];
  /** Nobody says the word itself, and these are what it belongs to. */
  readonly wider: readonly Group[];
}
const ASKED_OF = new RegExp(
  `(?<=\\b(?:do|does|did|are|were|have|would|will|can) (?:the |our |their |your |most |some )?)${PART.source}`,
  'iu',
);
const LITTLE = ['and', 'too', 'that', 'the', 'or', 'to'];
/** The groups and the things said that a word of the question means: "the wait", "parking", "chairs". */
export function meantIn(q: string, r: Read, voices: readonly Voice[]): Meant | undefined {
  const by = new Map(voices.map((v) => [v.id, v]));
  // "what are parents worried about?": who is asked about, and not what
  const ws = contentOf(q.replace(ASKED_OF, ' '));
  const stems = ws.map((w) => stem(w.w));
  const text = ws.map((w) => w.w).join(' ');
  // "find us", "pick up": two words, neither of which says anything alone
  const twice = USUAL.filter((u) => [...q.matchAll(new RegExp(u.re.source, 'giu'))].some((m) => m[0].includes(' ')));
  if (ws.length === 0 && twice.length === 0) return undefined;
  const usual = USUAL.filter((u) => twice.includes(u) || new RegExp(u.re.source, 'iu').test(text));
  const textOf = (s: Said): string | undefined => by.get(s.voice)?.text.slice(s.from, s.to);
  const hasAll = (s: Said): boolean => {
    const t = textOf(s);
    if (t === undefined || stems.length === 0) return false;
    const has = new Set(wordsOf(t).map((w) => stem(w.w)));
    return stems.every((x) => has.has(x));
  };
  const nameStems = (g: Group): string[] => wordsOf(g.name).map((w) => stem(w.w)).filter((x) => !LITTLE.includes(x)); // prettier-ignore
  const own = r.groups.filter((g) => {
    const n = nameStems(g);
    const both = n.filter((x) => stems.includes(x)).length;
    return stems.some((s) => g.words.includes(s)) || (both > 0 && (n.length <= 2 || both >= 2 || stems.length === 1));
  });
  // "the queue" is the waiting; "pizza" is not all of the food
  const byUsual = r.groups.filter((g) =>
    usual.some((u) => (u.kind === 'how' || twice.includes(u)) && g.usual?.split('+').includes(u.key) === true),
  );
  const wider = r.groups.filter((g) => usual.some((u) => g.usual?.split('+').includes(u.key) === true));
  // "loan bikes": those that say both, and not all who speak of a bike
  const exact = stems.length < 2 ? [] : r.said.filter(hasAll);
  const covers = (g: Group): boolean => {
    const n = new Set([...g.words, ...nameStems(g)]);
    return stems.every((x) => n.has(x));
  };
  if (exact.length > 0 && !own.some(covers) && twice.length === 0) return { word: text, groups: [], said: exact, wider: own };
  const groups = own.length > 0 ? own : byUsual;
  // what is usual is found in other words too: "queue" for "the wait"
  const loose = groups.length > 0 ? [] : usual.filter((u) => twice.includes(u) || (u.kind === 'how' && stems.length <= 2));
  const alike = (s: Said): boolean => loose.some((u) => new RegExp(u.re.source, 'iu').test(textOf(s) ?? ''));
  const literal = r.said.filter((s) => by.has(s.voice) && hasAll(s));
  const said = r.said.filter((s) => by.has(s.voice) && (groups.some((g) => inGroup(s, g.id)) || hasAll(s) || alike(s)));
  if (groups.length === 0 && said.length === 0 && wider.length === 0) return undefined;
  const word = literal.length === 0 && loose.length > 0 ? low(loose[0]!.name) : text;
  return { word, groups, said, wider };
}
const VERDICT = { fewer: 'Yes, better', more: 'No, worse', same: 'About the same', unsure: 'Cannot tell yet: the difference is one that chance could make' } as const; // prettier-ignore
const dayName = (d: string): string => `${Number(d.slice(8))} ${monthName(d.slice(0, 7))}`;
const people = (l: readonly Said[]): number => new Set(l.map((s) => s.voice)).size;
export const shiftWords = (s: Shift, was = 'before', now = 'now'): string =>
  `${s.now.people} of ${s.now.of} ${now}, ${s.before.people} of ${s.before.of} ${was}`;
const monthName = (key: string): string => { const m = MONTHS[Number(key.slice(5, 7)) - 1]!; return m.charAt(0).toUpperCase() + m.slice(1); }; // prettier-ignore

export interface AskOf {
  readonly read: Read;
  readonly voices: readonly Voice[];
  readonly today: string;
}
export function answerVoices(q: string, c: AskOf): Answered {
  const only = onlyThose(q, c.voices, c.today);
  const voices = only?.voices ?? c.voices;
  const text = only?.rest ?? q;
  const ids = new Set(voices.map((v) => v.id));
  const said = c.read.said.filter((s) => ids.has(s.voice));
  const nameOf = (id: string): string => low(c.read.groups.find((g) => g.id === id)?.name ?? 'what is not sorted');
  const all = voices.length;
  const where = only === undefined ? '' : ` ${only.words.startsWith('in ') || only.words.startsWith('since ') || only.words.startsWith('with ') || /^(?:this|last)/.test(only.words) ? only.words : `(${only.words})`}`; // prettier-ignore
  const add = only === undefined ? {} : { only: only.words };
  if (all === 0) return { kind: 'none', say: `Nobody said anything${where}.`, groups: [], said: [], ...add };
  const tone: Tone | undefined = QUESTIONS.test(text) ? 'ask' : COMPLAINS.test(text) || (WHO.test(text) && HAD_TO.test(text)) ? 'bad' : WISHES.test(text) ? 'wish' : PRAISES.test(text) ? 'good' : undefined; // prettier-ignore
  const meant = meantIn(text, c.read, voices);

  // the harshest, or the kindest: to be read, and not to be counted
  const top1 = EXTREME.exec(text);
  if (top1 !== null) {
    const worst = !/^(?:best|nicest|kindest|most positive)$/i.test(top1[1]!);
    const m = new Map(voices.map((v) => [v.id, v.mark === undefined ? undefined : v.mark.value / v.mark.of]));
    const pull = (s: Said): number => (worst ? (s.serious === 'hurt' || s.serious === 'wronged' ? -2 : 0) + (m.get(s.voice) ?? 0.5) : -(m.get(s.voice) ?? 0.5));
    const l = said.filter((s) => s.tone === (worst ? 'bad' : 'good')).sort((x, y) => pull(x) - pull(y)).slice(0, 3);
    if (l.length > 0) return { kind: 'about', say: worst ? 'These are the harshest.' : 'These are the kindest.', tone: worst ? 'bad' : 'good', groups: [], said: l.map((s) => s.id), ...add };
  }
  // what must not wait
  if (GRAVE.test(text) || GOING.test(text)) {
    const l = said.filter((s) => s.serious !== undefined && (!GOING.test(text) || s.serious === 'leaving') && (GOING.test(text) || s.serious !== 'leaving'));
    const n = people(l);
    if (GOING.test(text)) return { kind: 'serious', say: n === 0 ? `XO found nobody who says so${where}.` : `${n === 1 ? 'One person speaks' : `${n} people speak`} of leaving${where}.`, groups: [], said: l.map((s) => s.id), ...add }; // prettier-ignore
    return { kind: 'serious', say: n === 0 ? `XO found nothing of that kind${where}. It looks for words such as hurt, ill, stolen or threatened.` : `${n === 1 ? 'One is' : `${n} are`} to be read first${where}.`, groups: [], said: l.map((s) => s.id), ...add }; // prettier-ignore
  }
  // then and now
  if (CHANGE.test(text) && !FIRST.test(text.replace(/\bimprov\w*/gi, ''))) {
    // something was done about it: from that day on is what counts
    const done = meant?.groups.find((g) => g.did !== undefined);
    const last = done?.did?.at(-1);
    if (done !== undefined && last !== undefined) {
      const s = aroundDay(c.read, voices, done.id, last.day);
      return { kind: 'change', say: `${VERDICT[s.moved]}. Not happy with ${low(done.name)}: ${s.now.people} of ${s.now.of} since ${dayName(last.day)}, ${s.before.people} of ${s.before.of} before.`, groups: [done.id], said: [], ...add }; // prettier-ignore
    }
    const two = lastTwo(voices);
    if (two === undefined)
      return { kind: 'change', say: 'There is only one time to look at so far. Add the next ones, and XO holds them against these.', groups: [], said: [], ...add }; // prettier-ignore
    const [a, b] = [monthName(two.names[0].key), monthName(two.names[1].key)];
    if (/\b(?:what(?:['’]s| is) new|anything new|new (?:topics?|complaints?|things?|groups?))\b/i.test(text)) {
      const l = newsOf(c.read, two.before, two.now).filter((n) => n.fresh === true || n.shift.moved === 'more');
      return { kind: 'change', say: l.length === 0 ? `Nothing new in ${b}: people speak of what they spoke of in ${a}.` : `${list(l.slice(0, 3).map((n) => `${low(n.group.name)} (${n.shift.now.people})`)).replace(/^./, (x) => x.toUpperCase())} ${l.length === 1 ? 'is' : 'are'} new or said more in ${b}.`, groups: l.map((n) => n.group.id), said: [], ...add }; // prettier-ignore
    }
    const g = meant?.groups[0];
    const s = shiftOf(countIn(c.read, two.before, g?.id), countIn(c.read, two.now, g?.id));
    const what = g === undefined ? 'something' : low(g.name);
    const verdict = VERDICT[s.moved];
    const marks = g === undefined ? [average(two.before), average(two.now)] : [];
    const news = g === undefined ? newsOf(c.read, two.before, two.now).slice(0, 3) : [];
    const more = news.map((n) => `${low(n.group.name)} ${n.fresh === true ? 'is new' : n.shift.moved === 'more' ? 'is said more' : 'is said less'}`);
    return { kind: 'change', say: `${verdict}. ${g === undefined ? 'Not happy' : `Not happy with ${what}`}: ${s.now.people} of ${s.now.of} in ${b}, ${s.before.people} of ${s.before.of} in ${a}.${marks[0] !== undefined && marks[1] !== undefined ? ` Marks: ${marks[1]} of 5, ${marks[0]} before.` : ''}${more.length > 0 ? ` ${list(more).replace(/^./, (x) => x.toUpperCase())}.` : ''}`, groups: g === undefined ? news.map((n) => n.group.id) : [g.id], said: [], ...add }; // prettier-ignore
  }
  // what goes with low marks: a comparison, and no reason
  if (MARKS.test(text) && voices.filter((v) => v.mark !== undefined).length >= 5) {
    const t = tallies(c.read, voices).filter((x) => x.mark !== undefined && x.group !== '-').sort((x, y) => x.mark! - y.mark!); // prettier-ignore
    const mean = average(voices);
    if (/\baverage\b/i.test(text) && meant === undefined) return { kind: 'marks', say: `${mean} of 5 on average, from ${voices.filter((v) => v.mark !== undefined).length} who gave a mark.`, groups: [], said: [], ...add }; // prettier-ignore
    if (t.length > 0)
      return { kind: 'marks', say: `Those who speak of ${list(t.slice(0, 2).map((x) => `${nameOf(x.group)} (${x.mark})`))} give the lowest marks. All give ${mean} of 5.`, groups: t.slice(0, 4).map((x) => x.group), said: [], ...add }; // prettier-ignore
  }
  if (meant !== undefined && !(FIRST.test(text) && meant.groups.length === 0)) {
    if (meant.said.length === 0 && meant.groups.length === 0 && meant.wider.length > 0) {
      const w = said.filter((s) => meant.wider.some((g) => inGroup(s, g.id)));
      return { kind: 'none', say: `Nobody says “${meant.word}”${where}. ${people(w)} of ${all} speak of ${low(meant.wider[0]!.name)}.`, groups: meant.wider.map((g) => g.id), said: w.map((s) => s.id), ...add }; // prettier-ignore
    }
    const all1 = tone === undefined ? meant.said : meant.said.filter((s) => s.tone === tone || (tone === 'bad' && s.tone === 'wish'));
    // "how many want parking?": whoever complains that there is none wants it too; and where nobody does what is asked, what they do say
    const rest = (tone === 'wish' && meant.said.some((s) => s.tone === 'bad')) || (tone !== undefined && all1.length === 0 && meant.said.length > 0);
    return aboutIt(rest ? undefined : tone, rest ? meant.said : all1, rest && tone !== 'wish');
  }
  function aboutIt(tone: Tone | undefined, l: readonly Said[], nobody: boolean): Answered {
    if (meant === undefined) throw new Error('nothing is meant');
    const n = people(l);
    const parts = tone === undefined ? (['bad', 'good', 'wish', 'ask'] as const).flatMap((t) => { const k = people(meant.said.filter((s) => s.tone === t)); return k === 0 ? [] : [`${k} ${TONE_SAY[t][k === 1 ? 0 : 1]}`]; }) : []; // prettier-ignore
    const name = meant.groups.length === 1 ? low(meant.groups[0]!.name) : meant.word;
    const verb = tone === 'bad' ? (n === 1 ? 'is not happy with' : 'are not happy with') : tone === 'good' ? (n === 1 ? 'praises' : 'praise') : tone === 'wish' ? (n === 1 ? 'wishes something about' : 'wish something about') : n === 1 ? 'speaks of' : 'speak of'; // prettier-ignore
    const names = WHO.test(text) && !nobody ? [...new Set(l.flatMap((s) => voices.find((v) => v.id === s.voice)?.who ?? []))] : [];
    return { kind: 'about', say: `${nobody ? 'Nobody does. ' : ''}${n} of ${all}${where} ${verb} ${name}${parts.length > 0 ? `: ${list(parts)}` : ''}.${names.length > 0 ? ` ${list(names.slice(0, 8))}${names.length > 8 ? ` and ${names.length - 8} more` : ''}.` : ''}`, ...(tone !== undefined ? { tone } : {}), groups: meant.groups.map((g) => g.id), said: l.map((s) => s.id), ...add }; // prettier-ignore
  }
  if (MOOD.test(text)) {
    const n = (l: readonly Tone[]): number => people(said.filter((s) => l.includes(s.tone)));
    const [good, bad, mean] = [n(['good']), n(['bad', 'wish']), average(voices)];
    const worst = tallies(c.read, voices).filter((x) => x.group !== '-' && x.bad > 0).sort((x, y) => y.bad - x.bad).slice(0, 2); // prettier-ignore
    return { kind: 'all', say: `Of ${all}${where}, ${good} ${good === 1 ? 'praises' : 'praise'} something and ${bad} ${bad === 1 ? 'is' : 'are'} not happy with something.${mean !== undefined ? ` The marks are ${mean} of 5 on average.` : ''}${worst.length > 0 ? ` Most complaints: ${list(worst.map((x) => `${nameOf(x.group)} (${x.bad})`))}.` : ''}`, groups: worst.map((x) => x.group), said: [], ...add }; // prettier-ignore
  }
  const words = wordsOf(text).filter((w) => !PART.test(w.w) && !EMPTY.has(w.w.toLowerCase()) && w.w.length > 2 && !FIRST.test(w.w) && !COMPLAINS.test(w.w) && !PRAISES.test(w.w) && !WISHES.test(w.w)); // prettier-ignore
  if (words.length > 0 && /\b(?:mention\w*|speak|talk|about|say of|said of|how many|anyone|anybody)\b/i.test(text) && tone === undefined)
    return { kind: 'none', say: `XO found nobody who speaks of ${words.map((w) => w.w).join(' ')}${where}.`, groups: [], said: [], ...add };
  const first = FIRST.test(text);
  // nothing here is about it: said so, before what they do speak of
  const strange = words.filter((w) => !SUM.test(w.w) && !PART.test(w.w));
  const part = PART.exec(text)?.[0];
  const unsaid = first || tone !== undefined || SUM.test(text) ? '' : part !== undefined && only === undefined ? `XO cannot tell who of them are ${/s$|children|men$/.test(part) ? part : `${part}s`}. ` : strange.length > 0 ? `XO found nobody who speaks of ${strange.map((w) => w.w).join(' ')}. ` : ''; // prettier-ignore
  const by = (t: Tally): number => (first ? t.bad + t.wish : tone === undefined ? t.people : tone === 'bad' ? t.bad : t[tone]);
  const t = tallies(c.read, voices).filter((x) => x.group !== '-' && by(x) > 0).sort((x, y) => by(y) - by(x) || (x.mark ?? 5) - (y.mark ?? 5)); // prettier-ignore
  const n = new Set(said.filter((s) => (first ? s.tone === 'bad' || s.tone === 'wish' : tone === undefined || s.tone === tone)).map((s) => s.voice)).size;
  const top = t.slice(0, 3).map((x) => `${nameOf(x.group)} (${by(x)})`);
  const lead = first ? 'Most ask for a change in' : tone === 'bad' ? 'Most complain about' : tone === 'good' ? 'Most praise' : tone === 'wish' ? 'Most wish for something about' : tone === 'ask' ? 'Most questions are about' : 'Most speak of'; // prettier-ignore
  const lead1 = where === '' ? lead : `${cap(where.trim().replace(/^\(|\)$/g, ''))}: ${low(lead)}`; // prettier-ignore
  const say = top.length === 0 ? (n === 0 ? `XO found nobody who does${where}.` : `${n} of ${all}${where}, and no two of them about the same thing.`) : where === '' ? `${lead}: ${list(top)}.${first ? grave(said) : ''}` : `${lead1} ${list(top)}.${first ? grave(said) : ''}`; // prettier-ignore
  if (unsaid !== '') return { kind: 'none', say: `${unsaid}${say}`, groups: t.slice(0, 8).map((x) => x.group), said: [], ...add };
  return { kind: first ? 'first' : tone === undefined ? 'all' : 'tone', say, ...(tone !== undefined && !first ? { tone } : {}), groups: t.slice(0, 8).map((x) => x.group), said: [], ...add }; // prettier-ignore
} // prettier-ignore
const grave = (said: readonly Said[]): string => {
  const n = people(said.filter((s) => s.serious === 'hurt' || s.serious === 'wronged'));
  return n === 0 ? '' : ` Before that, ${n === 1 ? 'one is' : `${n} are`} to be read: somebody was hurt or wronged.`;
};
