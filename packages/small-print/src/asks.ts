/** ADR 0177 — what is asked of a paper: "when can we get out?", "what do we have to send them?", "who insures the machine?". Answered with its own words, or that it says nothing. */
import { rootsOf } from '@xo/roads';
import { TOPIC_WORDS } from './lexicon/words.js';
import type { Place, Point, Print, Topic, Turned } from './model.js';
import { standOf } from './stand.js';
import { plainly, seek, wantsOf } from './seek.js';
import { squash } from './text.js';
import { away, byThem, dayWords, outWords, pointWords, tileOf, toDo } from './words.js';

export interface Answered {
  readonly say: string;
  readonly points: readonly string[];
  readonly places: readonly Place[];
  readonly topic?: Topic;
  /** It has nothing on that. */
  readonly none?: true;
}
const TO_DO =
  /\bwhat\b.{0,30}\b(?:do|must|should|need|have)\b.{0,20}\b(?:we|i)\b.{0,20}\b(?:do|send|give|bring|pay|sign|return|provide)\b|\bwhat (?:do|does) (?:they|it|this|the \p{L}+) (?:want|need|ask|expect)|\b(?:to.?do|our (?:part|duties|obligations|side)|deadlines?|due dates?|by when|what(?:'s| is) due|dates?)\b/iu;
const THEY =
  /\bwhat\b.{0,24}\b(?:do|must|will|should|have)\b.{0,10}\b(?:they|the (?:other side|supplier|landlord|provider|company))\b.{0,12}\b(?:do|have|give|deliver|owe)\b|\btheir (?:part|duties|obligations|side)\b/i;
const WE_MAY = /^(?:so\s+)?(?:can|may|could|are) (?:we|i)\b(?: allowed(?: to)?)?|\ballowed\b/i;
const quote = (p: Print, a: Place): string => squash(p.blocks[a.b]!.text.slice(a.from, a.to));
export const topicOf = (q: string): Topic | undefined => TOPIC_WORDS.find(([, re]) => re.test(plainly(q)))?.[0];
/** What is asked is about giving something back or being gone: where no day stands beside it, it is the day it ends. */
/** Something is not done, or done too late. */
const UNDONE =
  /\b(?:late|miss\w*|not|n['’]t|fail\w*|nothing|ignor\w*|unpaid|default\w*|penalt\w*|otherwise|interest|overdue|break|breach)\b/i;
const AT_THE_END = /\b(?:back|return(?:ed)?|leave|move out|over|finish(?:ed)?|give up)\b/i;
export function answerOf(q: string, p: Print, turned: Turned, today: string): Answered {
  const s = standOf(p, turned, today);
  const at = (id: string): Point => p.points.find((x) => x.id === id)!;
  const say = (l: readonly string[]): string => l.slice(0, 3).map((id) => pointWords(at(id), p, today)).join('. '); // prettier-ignore
  const end = (t: string): string => (/[.!?…]$/.test(t) ? t : `${t}.`);
  const said = topicOf(q);
  // "until when can I pay" is about a day, and "what happens to the machine when it ends" about the machine
  const topic =
    (said === 'cost' && wantsOf(q) === 'day') || (said === 'late' && !UNDONE.test(q) && seek(p, q).words.length > 0) ? undefined : said;
  const found = seek(p, q, topic, today);
  // the best sentence, and those that are about as good
  const best = found.hits.filter((h) => h.v >= (found.hits[0]?.v ?? 0) * 0.8 && h.n >= Math.min(found.hits[0]!.n, 2)).slice(0, 3);
  // "what if we pay the rent late?": only what follows if something is not done answers that
  if (topic === 'late' && found.wants === 'if' && found.words.length > 0) {
    const own = found.hits.filter((h) => h.n > 0 && h.points.some((id) => p.topics.late.includes(id))).slice(0, 2);
    if (own.length === 0) return { say: 'XO found nothing on what happens then.', points: [], places: [], topic, none: true };
    return { say: `“${quote(p, own[0]!.at)}”`, points: own.flatMap((h) => h.points), places: own.map((h) => h.at), topic };
  }
  const exact = found.words.length > 0 && best.length > 0 && best[0]!.n > 0;
  // two things in one sentence: the one that shares more words with what was asked comes first
  const near = (id: string): number => {
    const own = new Set(rootsOf(at(id).what));
    return found.words.filter((w) => own.has(w)).length;
  };
  const lit = [...new Set(best.flatMap((h) => [...h.points].sort((a, b) => near(b) - near(a))))];
  if (TO_DO.test(q) && topic !== 'out' && found.wants !== 'money' && !THEY.test(q)) {
    const l = toDo(p);
    // "what do we have to send them?", "what do we have to do about the insurance?"
    const own = exact ? l.filter((x) => found.hits.some((h) => h.n > 0 && h.v >= found.hits[0]!.v * 0.7 && h.points.includes(x.id))) : [];
    const some = own.length > 0 ? own : l;
    if (some.length > 0) {
      const next = some.find((x) => x.when?.day !== undefined && x.when.day >= today);
      return { say: `${some.length === 1 ? 'One thing' : `${some.length} things`} for you${next !== undefined ? `, ${some.length === 1 ? '' : 'the next '}by ${dayWords(next.when!.day!, today)} (${away(next.when!.day!, today)})` : ''}.`, points: some.map((x) => x.id), places: [] }; // prettier-ignore
    }
    if (!exact) return { say: 'XO found nothing in it that you have to do.', points: [], places: [], none: true };
  }
  if (THEY.test(q)) {
    const l = byThem(p);
    if (l.length > 0)
      return { say: `${l.length === 1 ? 'One thing' : `${l.length} things`} on their side.`, points: l.map((x) => x.id), places: [] };
  }
  const about = (t: Topic): Answered => {
    const w = t === 'out' ? outWords(s, today) : undefined;
    const tile = tileOf(t, p, turned, today);
    const places =
      t === 'ends'
        ? [p.term.end?.at, p.term.length?.at, p.term.renews?.at].flatMap((x) => (x === undefined ? [] : [x]))
        : t === 'out'
          ? (p.term.notice ?? []).filter((n) => n.who !== 'them').map((n) => n.at)
          : [];
    if (w !== undefined) return { say: `${end(w.big)} ${w.small ?? ''}`.trim(), points: p.topics.out, places, topic: t };
    if (tile.silent !== true) return { say: t === 'ends' ? (s.end !== undefined && s.renews === undefined ? `${s.over === true ? 'It ended on' : 'It runs until'} ${dayWords(s.end, today)} (${away(s.end, today)}).` : end(`${/^\d|^\w{3} \d/.test(tile.big) ? `It runs until ${tile.big}` : tile.big}. ${tile.small ?? ''}`.trim())) : end(p.topics[t].length > 0 ? say(p.topics[t]) : tile.big), points: p.topics[t], places, topic: t }; // prettier-ignore
    return { say: `${t === 'ends' ? 'XO found nothing on when it ends' : t === 'out' ? 'XO found nothing on how it can be ended' : t === 'late' ? 'XO found nothing on what happens then' : t === 'cost' ? 'XO found no price in it' : 'XO found nothing on changing the price'}.`, points: [], places: [], topic: t, none: true }; // prettier-ignore
  };
  // how it ends and how to get out is worked out from several places; a sentence is quoted only where something else was asked for as well
  const whole = (topic === 'out' || topic === 'ends') && !['if', 'who', 'money'].includes(found.wants);
  const more = exact && (!whole || found.cover >= 0.6);
  if (topic !== undefined && !more && !(WE_MAY.test(q) && !whole)) return about(topic);
  if (exact || (found.wants === 'day' && best.some((h) => h.points.some((id) => at(id).when !== undefined)))) {
    if (found.wants === 'day') {
      const x = best.flatMap((h) => h.points.map(at)).find((y) => y.when?.day !== undefined);
      const r = best.flatMap((h) => h.points.map(at)).find((y) => y.when?.rule !== undefined);
      if (x === undefined && r === undefined && s.end !== undefined && AT_THE_END.test(q) && !/\b\d{1,2}(?:[.:]\d\d)? ?[ap]m\b/i.test(quote(p, best[0]!.at))) return about('ends'); // prettier-ignore
      if (x !== undefined) return { say: `${x.when!.by === true ? 'By' : 'On'} ${dayWords(x.when!.day!, today)}${x.when!.clock !== undefined ? `, ${x.when!.clock}` : ''} (${away(x.when!.day!, today)}).`, points: [x.id, ...lit.filter((y) => y !== x.id)], places: best.map((h) => h.at) }; // prettier-ignore
    }
    // what is allowed or not comes before what is only near
    const l = [...lit].sort((a, b) => Number(/may|not/.test(at(b).kind)) - Number(/may|not/.test(at(a).kind)));
    return {
      say: WE_MAY.test(q) && l.length > 0 && /may|not/.test(at(l[0]!).kind) ? end(say(l.slice(0, 1))) : `“${quote(p, best[0]!.at)}”`,
      points: lit,
      places: best.map((h) => h.at),
      ...(topic !== undefined ? { topic } : {}),
    };
  }
  if (found.wants === 'day' && s.end !== undefined && AT_THE_END.test(q)) return about('ends');
  return {
    say: 'XO found nothing on that in it.',
    points: [],
    places: [],
    none: true,
  };
}
/** What one might ask them before saying yes. */
export interface Open {
  readonly id: string;
  readonly ask: string;
  readonly why: string;
  readonly at?: Place;
}
export function opensOf(p: Print, turned: Turned, today: string): Open[] {
  const out: Open[] = [];
  const s = standOf(p, turned, today);
  const put = (ask: string, why: string, at?: Place): void => void (out.length < 12 && out.every((x) => x.ask !== ask) && out.push({ id: `q${out.length + 1}`, ask, why, ...(at !== undefined ? { at } : {}) }));
  for (const m of p.missing) put(`Could you send us ${/^(?:standard|general|full)?\s*terms|^house rules/i.test(m.value) ? 'the ' : ''}${/^[A-Z]\w+ (?:\d|[A-H]\b|[IVX])/.test(m.value) ? m.value : m.value.toLowerCase()}?`, `It counts on ${/^(?:Schedule|Appendix|Annex|Exhibit)/.test(m.value) ? m.value : m.value.toLowerCase()}, which is not here.`, m.at);
  if (p.kind === 'contract' || p.kind === 'terms') {
    if (p.term.startOpen !== undefined && turned.start === undefined) put('On which day does it start?', `It starts with “${squash(p.term.startOpen.value)}”.`, p.term.startOpen.at);
    if (s.end === undefined && s.any === undefined && p.term.length === undefined) put('How long does it run, and how can we end it?', 'XO found neither in it.');
    else if (s.any === undefined && s.out === undefined && p.topics.out.length === 0 && (p.term.notice ?? []).length === 0) put('How can we end it early?', 'XO found nothing on it.');
    const m = p.points.find((x) => p.topics.change.includes(x.id) && x.kind === 'may' && x.who === 'them' && !/%|£|\$|€|₹/.test(x.what));
    if (m !== undefined) put('By how much can the price go up at most?', 'They may change it, and no limit stands there.', m.at);
  }
  for (const x of p.points) if (x.vague !== undefined && x.kind !== 'cost') {
      const v = x.vague.toLowerCase();
      if (/reasonable|small fee|market|prevailing/.test(v)) put(`What do you mean by “${v}”?`, 'It does not say how much or how long.', x.at);
      else if (/to be|tb/.test(v)) put(`When will it be settled what is “${v}”?`, 'It is left open.', x.at);
      else if (/discretion/.test(v)) put('When would you decide so, and would you tell us first?', `“${squash(x.vague)}”`, x.at);
      else if (/charges|costs|fees/.test(v)) put('Which other charges can there be, and how much?', `“${squash(x.vague)}”`, x.at);
      else if (/soon|promptly|delay|due course/.test(v)) put(`How many days is “${v}”?`, 'It names no number of days.', x.at);
    }
  for (const x of p.points) if (x.kind === 'do' && x.who === 'open' && p.kind === 'contract') put(`Who has to do this: “${x.what}”?`, 'It does not say who.', x.at);
  return out;
} // prettier-ignore
