/**
 * ADR 0165 — meetings that follow each other. What one of them agreed is still there in the next: done, moved, decided differently, or carried along once more.
 * New notes are laid against what is open, and nothing is closed by a guess that is not shown.
 */
import { rootsOf } from '@xo/roads';
import { HAPPENED } from './lexicon/words.js';
import type { Agreed, Ask, Found, Kind, Left } from './model.js';
import { stems } from './read.js';

export interface Item {
  readonly id: string;
  readonly kind: Kind;
  readonly text: string;
  readonly about?: string;
  readonly who: readonly string[];
  readonly by?: string;
  readonly byWords?: string;
  readonly line: string;
  /** A person has not said yet whether it counts. */
  readonly ask?: Ask;
  /** The meeting it comes from, and the later ones where it was spoken of again. */
  readonly from: number;
  readonly again?: readonly number[];
  readonly done?: string;
  readonly doneIn?: number;
  readonly off?: true;
  readonly stuck?: string;
  /** Days it had before, the first one first. */
  readonly was?: readonly string[];
  /** The last word on it, and whose. */
  readonly heard?: { readonly at: string; readonly by: string };
  /** A decision that took the place of this one; an answer to this question. */
  readonly now?: string;
  /** Taken from somewhere else than the notes. */
  readonly added?: true;
}
export interface Session {
  readonly no: number;
  readonly day: string;
  readonly people: readonly string[];
  readonly left: readonly Left[];
}
/** A match the program saw between the new notes and what was open. */
export interface Match {
  readonly what: 'done' | 'moved' | 'again' | 'instead' | 'answer';
  readonly item: string;
  /** The new decision, where one takes the place of an old one or answers a question. */
  readonly by?: string;
  readonly from?: string;
  readonly to?: string;
}
export interface Joined {
  readonly items: readonly Item[];
  readonly matches: readonly Match[];
  readonly left: readonly Left[];
}
export const isOpen = (x: Item): boolean => x.off !== true && x.done === undefined && x.now === undefined;
const words = (s: string): string[] =>
  [...new Set([...rootsOf(s), ...stems(s)].map((w) => w.toLowerCase()))].filter((w) => w.length > 2 && !WEAK.has(w));
const WEAK = new Set(
  'new old get make send write check ask call finish prepare find look take need want will also meet next list plan date start done still back open team all one two for the and with about'.split(
    ' ',
  ),
);
/** How much two things speak of the same: the share of the words of the shorter one that the other has too. */
export function same(a: string, b: string): number {
  const [x, y] = [words(a), words(b)];
  const both = x.filter((w) => y.includes(w)).length;
  const least = Math.min(x.length, y.length);
  return least === 0 ? 0 : (both / least) * (both >= 2 || least === 1 ? 1 : 0.55);
}
const full = (x: { text: string; about?: string }): string => `${x.text} ${x.about ?? ''}`;
const best = <T extends { text: string; about?: string }>(all: readonly T[], t: string, least: number): T | undefined => {
  const hits = all
    .map((x) => ({ x, v: Math.max(same(x.text, t), same(full(x), t) * 0.95) }))
    .filter((h) => h.v >= least)
    .sort((a, b) => b.v - a.v);
  // two that fit alike say nothing
  return hits.length > 1 && hits[0]!.v - hits[1]!.v < 0.05 ? undefined : hits[0]?.x;
};
const itemOf = (x: Found, id: string, no: number): Item => ({
  id,
  kind: x.kind,
  text: x.text,
  ...(x.about !== undefined ? { about: x.about } : {}),
  who: x.who,
  ...(x.by !== undefined ? { by: x.by } : {}),
  ...(x.byWords !== undefined ? { byWords: x.byWords } : {}),
  line: x.line,
  ...(x.ask !== undefined ? { ask: x.ask } : {}),
  from: no,
});
export function nextId(items: readonly Pick<Item, 'id'>[]): (kind: Kind) => string {
  let n = Math.max(0, ...items.map((x) => Number(x.id.slice(1)) || 0));
  return () => `i${++n}`;
}
/** The first notes of a meeting, or the next ones laid against what is still open. */
export function join(items: readonly Item[], read: Agreed, no: number, day: string): Joined {
  const id = nextId(items);
  const out = new Map(items.map((x) => [x.id, x]));
  const matches: Match[] = [];
  const open = (k: Kind): Item[] => [...out.values()].filter((x) => x.kind === k && isOpen(x) && x.ask === undefined && x.from !== no);
  const again = (x: Item): Item => ({ ...x, again: [...(x.again ?? []), no] });
  for (const f of read.items) {
    if (f.kind === 'task') {
      const hit = best(
        open('task').filter((x) => f.who.length === 0 || x.who.length === 0 || f.who.some((w) => x.who.includes(w))),
        full(f),
        0.6,
      );
      if (hit !== undefined && f.ask !== 'maybe') {
        if (f.done === true) {
          out.set(hit.id, { ...again(hit), done: day, doneIn: no });
          matches.push({ what: 'done', item: hit.id });
          continue;
        }
        const moved = f.by !== undefined && f.by !== hit.by;
        out.set(hit.id, {
          ...again(hit),
          who: f.who.length > 0 ? f.who : hit.who,
          ...(moved ? { by: f.by!, ...(hit.by !== undefined ? { was: [...(hit.was ?? []), hit.by] } : {}) } : {}),
        });
        matches.push(
          moved && hit.by !== undefined ? { what: 'moved', item: hit.id, from: hit.by, to: f.by! } : { what: 'again', item: hit.id },
        );
        continue;
      }
      // "Grinder is ordered" among what is to do says that it was done
      if (f.done === true) continue;
    }
    const x = itemOf(f, id(f.kind), no);
    if (f.kind === 'open') {
      const hit = best(open('open'), full(f), 0.6);
      if (hit !== undefined) {
        out.set(hit.id, again(hit));
        matches.push({ what: 'again', item: hit.id });
        continue;
      }
    }
    if (f.kind === 'decision') {
      const hit = best(open('decision'), full(f), 0.6);
      if (hit !== undefined && same(hit.text, f.text) === 1 && !differs(hit.text, f.text)) {
        out.set(hit.id, again(hit));
        matches.push({ what: 'again', item: hit.id });
        continue;
      }
      out.set(x.id, x);
      if (hit !== undefined && f.ask === undefined) {
        out.set(hit.id, { ...hit, now: x.id });
        matches.push({ what: 'instead', item: hit.id, by: x.id });
      }
      const q = f.ask === undefined ? best(open('open'), full(f), 0.5) : undefined;
      if (q !== undefined) {
        out.set(q.id, { ...q, now: x.id });
        matches.push({ what: 'answer', item: q.id, by: x.id });
      }
      continue;
    }
    out.set(x.id, x);
    const q =
      f.ask === undefined && f.who.length > 0
        ? best(
            open('open').filter((y) => /^who\b/i.test(y.text)),
            full(f),
            0.6,
          )
        : undefined;
    if (q !== undefined) {
      out.set(q.id, { ...q, now: x.id });
      matches.push({ what: 'answer', item: q.id, by: x.id });
    }
  }
  // "The grinder has been ordered", under "done" or among the talk
  const left = read.left.filter((l) => {
    if (l.why !== 'done' && !HAPPENED.test(l.line)) return true;
    if (/\b(?:not|n't|never|still|yet)\b/i.test(l.line)) return true;
    const hit = best(open('task'), l.line, 0.6);
    if (hit === undefined) return true;
    out.set(hit.id, { ...again(hit), done: day, doneIn: no });
    matches.push({ what: 'done', item: hit.id });
    return false;
  });
  return { items: [...out.values()], matches, left };
}
const NOT = /\b(?:no|not|never|without|n't|against|cancel\p{L}*|instead)\b/iu;
/** A line that was asked about counts now: does it answer a question, or take the place of a decision? */
export function settled(items: readonly Item[], id: string): Match | undefined {
  const x = items.find((y) => y.id === id);
  if (x === undefined || x.ask !== undefined || x.kind === 'open') return undefined;
  const open = items.filter(
    (y) => y.kind === 'open' && isOpen(y) && y.ask === undefined && y.from !== x.from && (x.kind === 'decision' || /^who\b/i.test(y.text)),
  );
  const q = best(open, full(x), 0.5);
  if (q !== undefined) return { what: 'answer', item: q.id, by: x.id };
  if (x.kind !== 'decision') return undefined;
  const old = best(
    items.filter((y) => y.kind === 'decision' && isOpen(y) && y.ask === undefined && y.from !== x.from && y.id !== x.id),
    full(x),
    0.6,
  );
  return old === undefined ? undefined : { what: 'instead', item: old.id, by: x.id };
}
/** Numbers, days or a "not" that one has and the other has not. */
const differs = (a: string, b: string): boolean => {
  const n = (s: string): string => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).sort().join(' ');
  return (
    n(a) !== n(b) ||
    NOT.test(a) !== NOT.test(b) ||
    /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/i.exec(a)?.[0].toLowerCase() !==
      /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/i.exec(b)?.[0].toLowerCase()
  );
};
/** A match that was no match: the old one is as it was, and the new line stands for itself. */
export function apartAgain(items: readonly Item[], m: Match, f: Found | undefined, no: number): Item[] {
  const id = nextId(items);
  const back = items.map((x): Item => {
    if (x.id !== m.item) return x;
    const { done, doneIn, now, ...rest } = x;
    const again = (rest.again ?? []).filter((n) => n !== no);
    const was = m.what === 'moved' ? (rest.was ?? []).slice(0, -1) : rest.was;
    const y = { ...rest, again, ...(m.what === 'moved' ? { by: m.from! } : {}), was } as Item;
    return Object.fromEntries(
      Object.entries(y).filter(([k, v]) => v !== undefined && !((k === 'again' || k === 'was') && (v as readonly unknown[]).length === 0)),
    ) as unknown as Item;
  });
  return f === undefined || m.what === 'instead' || m.what === 'answer' ? back : [...back, itemOf(f, id(f.kind), no)];
}

/** In how many meetings it has been open by now. */
export const carried = (x: Item, sessions: readonly Session[]): number => sessions.filter((s) => s.no >= x.from).length;
export type Stand = 'done' | 'late' | 'stuck' | 'today' | 'soon' | 'ahead' | 'none';
export function standOf(x: Item, today: string): Stand {
  if (x.done !== undefined) return 'done';
  if (x.stuck !== undefined) return 'stuck';
  if (x.by === undefined) return 'none';
  if (x.by < today) return 'late';
  if (x.by === today) return 'today';
  return (Date.parse(x.by) - Date.parse(today)) / 86_400_000 <= 3 ? 'soon' : 'ahead';
}
/** Which of two notes go together: the same people, or a good part of what is open is spoken of again. */
export function follows(
  a: { readonly name: string; readonly people: readonly string[]; readonly items: readonly Item[] },
  read: Agreed,
): number {
  const names = (l: readonly string[]): Set<string> =>
    new Set(l.map((p) => p.split(/\s+/)[0]!.toLowerCase()).filter((p) => p !== 'me' && p !== 'everyone'));
  const [p, q] = [names([...a.people, ...a.items.flatMap((x) => x.who)]), names([...read.people, ...read.items.flatMap((x) => x.who)])];
  const both = [...q].filter((x) => p.has(x)).length;
  const who = Math.min(p.size, q.size) === 0 ? 0 : both / Math.min(p.size, q.size);
  const title = read.name === undefined ? 0 : same(a.name.replace(/\b(?:meeting|weekly|notes)\b/gi, 'meeting'), read.name);
  const j = join(a.items, read, Number.MAX_SAFE_INTEGER, '2000-01-01').matches.length;
  return (
    (read.name !== undefined && a.name.toLowerCase() === read.name.toLowerCase() ? 3 : title >= 0.9 ? 1.5 : 0) +
    (both >= 2 ? who * 1.5 : who * 0.5) +
    Math.min(j, 3) * 0.8
  );
}
