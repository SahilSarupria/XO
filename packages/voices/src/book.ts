/** ADR 0181 — what a person puts right in the groups. It is kept as words, so the next pile is sorted the same way. */
import type { Book, Group, Read, Tone, Voice } from './model.js';
import { LIMITS } from './model.js';
import { nounsOf, sayOf } from './nouns.js';
import { keyOf } from './read.js';
import { cap, squash } from './text.js';

/** The groups as they are now become the ones that stay. */
export const kept = (r: Read, book: Book): Book => ({ often: book.often ?? r.often, groups: r.groups, put: book.put });
const fail = (why: string): never => {
  throw new Error(why);
};
const change = (b: Book, id: string, f: (g: Group) => Group): Book =>
  b.groups.some((g) => g.id === id) ? { ...b, groups: b.groups.map((g) => (g.id === id ? f(g) : g)) } : fail('no_group');
export const nameIt = (s: string): string => cap(squash(s.replace(/[<>\n]/g, ' '))).slice(0, LIMITS.name);
export function rename(b: Book, id: string, name: string): Book {
  const n = nameIt(name);
  if (n === '') return fail('no_name');
  if (b.groups.some((g) => g.id !== id && g.name.toLowerCase() === n.toLowerCase())) return fail('same_name');
  return change(b, id, (g) => ({ ...g, name: n, own: true }));
}
/** Two become one, under the name somebody gave one of them, and else under that of the larger. */
export function join(b: Book, id: string, other: string): Book {
  const o = b.groups.find((g) => g.id === other) ?? fail('no_group');
  if (id === other) return b;
  const j = change(b, id, (g) => ({
    ...g,
    name: g.own !== true && (o.own === true || (o.size ?? 1) > (g.size ?? 1)) ? o.name : g.name,
    words: [...new Set([...g.words, ...o.words])],
    ...(g.usual !== undefined || o.usual !== undefined ? { usual: [...new Set([...(g.usual ?? '').split('+'), ...(o.usual ?? '').split('+')])].filter((x) => x !== '').join('+') } : {}),
    size: (g.size ?? 1) + (o.size ?? 1),
    ...(g.did !== undefined || o.did !== undefined ? { did: [...(g.did ?? []), ...(o.did ?? [])].sort((x, y) => x.day.localeCompare(y.day)) } : {}),
    own: true,
  })); // prettier-ignore
  return { ...j, groups: j.groups.filter((g) => g.id !== other), put: j.put.map((p) => (p.group === other ? { ...p, group: id } : p)) };
}
/** A group of one's own, by the words that put something into it. */
export function add(b: Book, name: string, words: readonly string[], id: string): Book {
  const n = nameIt(name);
  if (n === '') return fail('no_name');
  if (b.groups.length >= LIMITS.groups) return fail('too_many');
  if (b.groups.some((g) => g.name.toLowerCase() === n.toLowerCase())) return fail('same_name');
  const stems = [...new Set((words.length > 0 ? words : [name]).flatMap((w) => nounsOf(w, new Set()).map((x) => x.stem)))];
  // the words are looked for in the new one first
  return { ...b, groups: [{ id, name: n, words: stems, size: LIMITS.voices, own: true }, ...b.groups.map((g) => ({ ...g, words: g.words.filter((w) => !stems.includes(w)) }))] }; // prettier-ignore
}
export function drop(b: Book, id: string): Book {
  if (!b.groups.some((g) => g.id === id)) return fail('no_group');
  return { ...b, groups: b.groups.filter((g) => g.id !== id), put: b.put.filter((p) => p.group !== id) };
}
/** One thing said goes somewhere else, and so does whoever says it in the same words. */
export function put(b: Book, text: string, group: string | null, tone?: Tone): Book {
  if (group !== null && !b.groups.some((g) => g.id === group)) return fail('no_group');
  const words = keyOf(text);
  const was = b.put.find((p) => p.words === words);
  const t = tone ?? was?.tone;
  return { ...b, put: [...b.put.filter((p) => p.words !== words), { words, group, ...(t !== undefined ? { tone: t } : {}) }].slice(-LIMITS.voices) }; // prettier-ignore
}
/** "Everything with 'lane' goes here." */
export function teach(b: Book, id: string, words: readonly string[]): Book {
  const stems = [...new Set(words.flatMap((w) => nounsOf(w, new Set()).map((x) => x.stem)))];
  if (stems.length === 0) return fail('no_words');
  const n = change(b, id, (g) => ({ ...g, words: [...new Set([...g.words, ...stems])], size: Math.max(g.size ?? 1, 50) }));
  return { ...n, groups: n.groups.map((g) => (g.id === id ? g : { ...g, words: g.words.filter((w) => !stems.includes(w)) })) };
}
/** Something was done about it on a day: from then on before and after can be held against each other. */
export const did = (b: Book, id: string, day: string, note?: string): Book =>
  change(b, id, (g) => ({ ...g, did: [...(g.did ?? []).filter((d) => d.day !== day), { day, ...(note !== undefined && note !== '' ? { note: squash(note).slice(0, 200) } : {}) }].sort((x, y) => x.day.localeCompare(y.day)) })); // prettier-ignore
export const undid = (b: Book, id: string, day: string): Book =>
  change(b, id, ({ did: d, ...g }) => {
    const l = (d ?? []).filter((x) => x.day !== day);
    return l.length === 0 ? g : { ...g, did: l };
  });
/** Words nobody's group has, that several of those left over use: what a new group could be called. */
export function ideasFor(r: Read, voices: readonly Voice[]): string[] {
  const by = new Map(voices.map((v) => [v.id, v]));
  const n = new Map<string, { forms: string[]; who: Set<string> }>();
  for (const s of r.said.filter((x) => x.group === undefined)) {
    const v = by.get(s.voice);
    if (v === undefined) continue;
    for (const x of nounsOf(v.text.slice(s.from, s.to), new Set())) {
      const e = n.get(x.stem) ?? { forms: [], who: new Set() };
      e.forms.push(x.word);
      e.who.add(v.id);
      n.set(x.stem, e);
    }
  }
  return [...n.values()].filter((e) => e.who.size >= 2).sort((a, b) => b.who.size - a.who.size).slice(0, 4).map((e) => sayOf(e.forms)); // prettier-ignore
}
