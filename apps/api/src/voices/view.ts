/** ADR 0180, 0181 — a pile as a screen shows it: every person a dot in the group of what they spoke of, then and now, and what must not be overlooked. */
import { aroundDay, average, dayOf, ideasFor, inGroup, lastTwo, newsOf, NONE, readVoices, shiftOf as shiftWith, spansOf, tallies, type Group, type Read, type Said, type Shift, type Tone, type Voice } from '@xo/voices'; // prettier-ignore
import type { KeptPile } from './store.js';

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const dayWords = (d: string, today: string): string =>
  `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]!}${d.slice(0, 4) === today.slice(0, 4) ? '' : ` ${d.slice(0, 4)}`}`;
export const monthWords = (k: string, today: string): string => `${MONTHS[Number(k.slice(5, 7)) - 1]!}${k.slice(0, 4) === today.slice(0, 4) ? '' : ` ’${k.slice(2, 4)}`}`; // prettier-ignore
export const todayOf = (r: Pick<KeptPile, 'timezone'>, now = new Date()): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: r.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
};
/** What was read of a pile, once for each state it was in. */
const read = new Map<string, Read>();
export function readPile(r: KeptPile): Read {
  // words in it may have been rewritten because somebody asked to be left out: then every place in them is another
  const k = `${r.pileId}/${r.changed}/${r.voices.length}/${r.voices.reduce((n, v) => n + v.text.length, 0)}/${r.book.put.length}/${r.book.groups.length}`;
  const have = read.get(k);
  if (have !== undefined) return have;
  const out = readVoices(r.voices, r.book);
  read.set(k, out);
  if (read.size > 40) read.delete(read.keys().next().value!);
  return out;
}
export interface SaidShown {
  readonly id: string;
  readonly voice: string;
  /** All this person wrote, and where in it this thing stands. */
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly lit?: { readonly from: number; readonly to: number };
  readonly tone: Tone;
  readonly group?: string;
  readonly who?: string;
  readonly day?: string;
  readonly mark?: number;
  readonly rest?: readonly string[];
  readonly serious?: Said['serious'];
  readonly seen?: true;
  readonly answered?: true;
  readonly byModel?: true;
}
export function saidShown(s: Said, r: KeptPile, by: ReadonlyMap<string, Voice>, today: string): SaidShown {
  const v = by.get(s.voice)!;
  return {
    id: s.id, voice: v.id, text: v.text, from: s.from, to: s.to, tone: s.tone,
    ...(s.lit !== undefined ? { lit: s.lit } : {}), ...(s.group !== undefined ? { group: s.group } : {}), ...(v.who !== undefined ? { who: v.who } : {}),
    ...(dayOf(v) !== undefined ? { day: dayWords(dayOf(v)!, today) } : {}), ...(v.mark !== undefined ? { mark: Math.round((v.mark.value / v.mark.of) * 50) / 10 } : {}),
    ...(v.rest !== undefined ? { rest: Object.values(v.rest).slice(0, 3) } : {}), ...(s.serious !== undefined ? { serious: s.serious } : {}),
    ...(r.seen[v.id] !== undefined ? { seen: true as const } : {}), ...(r.answered[v.id] !== undefined ? { answered: true as const } : {}), ...(s.how === 'model' ? { byModel: true as const } : {}),
  };
} // prettier-ignore
export const voicesBy = (r: KeptPile): ReadonlyMap<string, Voice> => new Map(r.voices.map((v) => [v.id, v]));

export interface GroupShown {
  readonly id: string;
  readonly name: string;
  readonly people: number;
  readonly good: number;
  readonly bad: number;
  readonly wish: number;
  readonly ask: number;
  readonly plain: number;
  readonly mark?: number;
  /** A letter for each person: how they meant it; a capital where it must not be overlooked. */
  readonly dots: string;
  /** The last two months held against each other. */
  readonly shift?: Shift;
  readonly fresh?: true;
  readonly did?: readonly { readonly day: string; readonly words: string; readonly note?: string; readonly shift: Shift }[];
  readonly byModel?: true;
}
export interface PileShown {
  readonly pileId: string;
  readonly name: string;
  readonly today: string;
  readonly kept: boolean;
  readonly ended?: true;
  readonly handed?: string;
  readonly people: number;
  readonly mark?: number;
  readonly from?: string;
  readonly to?: string;
  readonly counts: Readonly<Record<'good' | 'bad' | 'wish' | 'ask', number>>;
  readonly groups: readonly GroupShown[];
  /** Said once, or in words XO found no group for. */
  readonly alone: { readonly people: number; readonly dots: string };
  readonly serious: readonly SaidShown[];
  readonly months: readonly {
    readonly key: string;
    readonly words: string;
    readonly people: number;
    readonly good: number;
    readonly unhappy: number;
    readonly mark?: number;
  }[];
  /** The two months that are held against each other. */
  readonly between?: readonly [string, string];
  /** Of all who spoke, how many were not happy with something: then and now. */
  readonly overall?: Shift & { readonly marks?: readonly [number, number] };
  readonly ideas: readonly string[];
  readonly byModel?: number;
  readonly mails: number;
  readonly came: number;
  readonly sum: string;
}
const ORDER: Readonly<Record<Tone, number>> = { bad: 0, wish: 1, ask: 2, plain: 3, good: 4 };
const letter = (t: Tone, serious: boolean): string => { const l = { good: 'g', bad: 'b', wish: 'w', ask: 'a', plain: 'p' }[t]; return serious ? l.toUpperCase() : l; }; // prettier-ignore
/** One letter for each person of a group: the least happy thing they say of it. */
export function dotsOf(l: readonly Said[]): string {
  const by = new Map<string, Said>();
  for (const s of l) {
    const x = by.get(s.voice);
    if (x === undefined || ORDER[s.tone] < ORDER[x.tone]) by.set(s.voice, x?.serious !== undefined && s.serious === undefined ? { ...s, serious: x.serious } : s);
  }
  return [...by.values()].sort((a, b) => ORDER[a.tone] - ORDER[b.tone]).map((s) => letter(s.tone, s.serious !== undefined && s.serious !== 'leaving')).join('');
} // prettier-ignore
export function pileShown(r: KeptPile, now = new Date()): PileShown {
  const today = todayOf(r, now);
  const w = readPile(r);
  const by = voicesBy(r);
  const t = tallies(w, r.voices);
  const two = lastTwo(r.voices);
  const news = two === undefined || two.before.length < 5 || two.now.length < 5 ? [] : newsOf(w, two.before, two.now);
  const group = (id: string): Group | undefined => w.groups.find((g) => g.id === id);
  const mark = average(r.voices);
  const days = r.voices.flatMap((v) => v.day ?? []).sort();
  const people = (tone: Tone): number => new Set(w.said.filter((s) => s.tone === tone).map((s) => s.voice)).size;
  const serious = w.said.filter((s) => s.serious !== undefined && s.serious !== 'leaving').sort((a, b) => Number(r.seen[a.voice] !== undefined) - Number(r.seen[b.voice] !== undefined)); // prettier-ignore
  const months = spansOf(r.voices).slice(-24).map((s) => {
    const v = r.voices.filter((x) => dayOf(x)?.slice(0, 7) === s.key);
    const ids = new Set(v.map((x) => x.id));
    const n = (tones: readonly Tone[]): number => new Set(w.said.filter((x) => ids.has(x.voice) && tones.includes(x.tone)).map((x) => x.voice)).size;
    const m = average(v);
    return { key: s.key, words: monthWords(s.key, today), people: s.people, good: n(['good']), unhappy: n(['bad', 'wish']), ...(m !== undefined ? { mark: m } : {}) };
  }); // prettier-ignore
  const shift = two === undefined ? undefined : overallOf(w, two.before, two.now);
  const groups = t.filter((x) => x.group !== NONE).map((x): GroupShown => {
    const g = group(x.group)!;
    const n = news.find((y) => y.group.id === g.id);
    return {
      id: g.id, name: g.name, people: x.people, good: x.good, bad: x.bad, wish: x.wish, ask: x.ask, plain: x.plain, ...(x.mark !== undefined ? { mark: x.mark } : {}),
      dots: dotsOf(w.said.filter((s) => inGroup(s, g.id))), ...(n !== undefined ? { shift: n.shift, ...(n.fresh === true ? { fresh: true as const } : {}) } : {}),
      ...(g.did !== undefined ? { did: g.did.map((d) => ({ day: d.day, words: dayWords(d.day, today), ...(d.note !== undefined ? { note: d.note } : {}), shift: aroundDay(w, r.voices, g.id, d.day) })) } : {}),
      ...(g.byModel === true ? { byModel: true as const } : {}),
    };
  }); // prettier-ignore
  const alone = t.find((x) => x.group === NONE);
  return {
    pileId: r.pileId, name: r.name, today, kept: r.kept !== undefined, ...(r.ended !== undefined ? { ended: true as const } : {}), ...(r.handed !== undefined ? { handed: r.handed } : {}),
    people: r.voices.length, ...(mark !== undefined ? { mark } : {}), ...(days.length > 0 ? { from: dayWords(days[0]!, today), to: dayWords(days.at(-1)!, today) } : {}),
    counts: { good: people('good'), bad: people('bad'), wish: people('wish'), ask: people('ask') },
    groups, alone: { people: alone?.people ?? 0, dots: dotsOf(w.said.filter((s) => s.group === undefined)) },
    serious: serious.slice(0, 20).map((s) => saidShown(s, r, by, today)), months,
    ...(two !== undefined ? { between: [monthWords(two.names[0].key, today), monthWords(two.names[1].key, today)] as const } : {}), ...(shift !== undefined ? { overall: shift } : {}),
    ideas: ideasFor(w, r.voices), ...(r.byModel !== undefined && r.byModel > 0 ? { byModel: r.byModel } : {}),
    mails: r.voices.filter((v) => v.mail !== undefined).length, came: r.came.length, sum: sumOf(r),
  };
} // prettier-ignore
function overallOf(w: Read, before: readonly Voice[], now: readonly Voice[]): PileShown['overall'] {
  const n = (v: readonly Voice[]) => { const ids = new Set(v.map((x) => x.id)); return { people: new Set(w.said.filter((s) => ids.has(s.voice) && (s.tone === 'bad' || s.tone === 'wish')).map((s) => s.voice)).size, of: v.length }; }; // prettier-ignore
  const [a, b] = [average(before), average(now)];
  return { ...shiftWith(n(before), n(now)), ...(a !== undefined && b !== undefined ? { marks: [a, b] as const } : {}) };
}
const low = (s: string): string => (/^\p{Lu}{2,}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
export function sumOf(r: KeptPile): string {
  const w = readPile(r);
  const t = tallies(w, r.voices).filter((x) => x.group !== NONE);
  const top = [...t].sort((a, b) => b.bad + b.wish - (a.bad + a.wish))[0];
  const best = [...t].sort((a, b) => b.good - a.good)[0];
  const name = (id: string): string => low(w.groups.find((g) => g.id === id)?.name ?? '');
  const parts = [...(top !== undefined && top.bad + top.wish > 0 ? [`to improve: ${name(top.group)} (${top.bad + top.wish})`] : []), ...(best !== undefined && best.good > 0 ? [`liked: ${name(best.group)} (${best.good})`] : [])]; // prettier-ignore
  return `${r.voices.length} ${r.voices.length === 1 ? 'person' : 'people'}${parts.length > 0 ? `, ${parts.join(', ')}` : ''}`;
}
export interface PileLine {
  readonly pileId: string;
  readonly name: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly people: number;
  readonly sum: string;
  /** Not read by anybody yet although it must not be overlooked. */
  readonly serious: number;
  readonly counts: PileShown['counts'];
  /** What is worth a look: said more, said less, new. */
  readonly news: readonly string[];
}
export function pileLine(r: KeptPile): PileLine {
  const w = readPile(r);
  const people = (tone: Tone): number => new Set(w.said.filter((s) => s.tone === tone).map((s) => s.voice)).size;
  const two = lastTwo(r.voices);
  const news = two === undefined || two.before.length < 5 || two.now.length < 5 ? [] : newsOf(w, two.before, two.now).slice(0, 2);
  return {
    pileId: r.pileId, name: r.name, kept: r.kept !== undefined && r.ended === undefined, ...(r.handed !== undefined && r.kept === undefined ? { handed: r.handed } : {}),
    people: r.voices.length, sum: sumOf(r), counts: { good: people('good'), bad: people('bad'), wish: people('wish'), ask: people('ask') },
    serious: new Set(w.said.filter((s) => (s.serious === 'hurt' || s.serious === 'wronged') && r.seen[s.voice] === undefined).map((s) => s.voice)).size,
    news: news.map((n) => `${n.group.name}: ${n.fresh === true ? 'new' : n.shift.moved === 'more' ? 'said more' : 'said less'}`),
  };
} // prettier-ignore
