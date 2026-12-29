/**
 * ADR 0180 — a pile read: every voice taken apart into things said, each put into one group. Groups of the book come first, so what was kept stays as it was; what
 * none of them takes makes new ones, by the thing most of them speak of. The same pile with the same book gives the same result, whoever asks and whenever.
 */
import { BY_KEY, USUAL, WHOLE, type Usual } from './lexicon/usual.js';
import { EMPTY_BOOK, LIMITS, type Book, type Group, type Read, type Said, type Tone, type Voice } from './model.js';
import { namesIn, nounsOf, sayOf, type Noun } from './nouns.js';
import { cap, piecesOf, squash, type Piece } from './text.js';
import { seriousOf, toneOf } from './tone.js';

interface Hit {
  readonly u: Usual;
  readonly from: number;
  readonly to: number;
  readonly word: string;
}
interface Part {
  voice: Voice;
  from: number;
  to: number;
  text: string;
  hits: readonly Hit[];
  nouns: readonly Noun[];
  tone: Tone;
  by: number;
}
const hitsIn = (t: string): Hit[] =>
  USUAL.flatMap((u) => {
    const m = u.re.exec(t);
    return m === null ? [] : [{ u, from: m.index, to: m.index + m[0].length, word: m[0] }];
  });
/** The words by which a person's own hand is found again. */
export const keyOf = (s: string): string => squash(s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')).slice(0, 200);

function partsOf(v: Voice, names: ReadonlySet<string>, often: ReadonlySet<string>): Part[] {
  const text = v.text;
  const make = (p: Pick<Piece, 'from' | 'to'>): Part => {
    const t = text.slice(p.from, p.to);
    const hits = hitsIn(t);
    const w = toneOf(
      t,
      hits.map((h) => h.u),
      v.mark,
      v.leans?.find((l) => p.from >= l.from && p.from < l.to)?.tone,
    ); // prettier-ignore // prettier-ignore
    return { voice: v, from: p.from, to: p.to, text: t, hits, nouns: nounsOf(t, names), tone: w.tone, by: w.by };
  };
  const out: Part[] = [];
  for (const p of piecesOf(text)) {
    const x = make(p);
    const last = out.at(-1);
    const aspect = x.hits.length > 0 || x.nouns.length > 0;
    if (last === undefined) {
      out.push(x);
      continue;
    }
    const lastAspect = last.hits.length > 0 || last.nouns.length > 0;
    const shared = x.hits.some((h) => last.hits.some((g) => g.u === h.u)) || x.nouns.some((n) => last.nouns.some((m) => m.stem === n.stem));
    const known = (y: Part): boolean => y.hits.length > 0 || y.nouns.some((n) => often.has(n.stem));
    const sure = (y: Part): boolean => y.by > 0 && y.tone !== 'plain';
    const flips = sure(x) && sure(last) && (x.tone === 'good') !== (last.tone === 'good');
    const apart =
      p.by === 'stop'
        ? // a sentence of its own that names something and says how it was
          aspect && lastAspect && (sure(x) || known(x)) && !(shared && !flips)
        : p.by === 'but'
          ? aspect && (flips || (known(x) && known(last) && !shared && sure(x)))
          : known(x) && lastAspect && !shared && sure(x) && (known(last) || sure(last));
    if (apart) out.push(x);
    else {
      const j = make({ from: last.from, to: x.to });
      // "It hurt. Not ok.": what stands alone says how the one before was meant
      if (!sure(x) && sure(last)) [j.tone, j.by] = [last.tone, last.by];
      else if (!aspect && sure(x) && (!sure(last) || p.by === 'stop') && last.tone !== 'wish') [j.tone, j.by] = [sure(last) && last.tone === 'bad' ? 'bad' : x.tone, x.by]; // prettier-ignore
      out[out.length - 1] = j;
    }
  }
  return out;
}

/** What a part could be about, each with how much speaks for it: 1 where it is what the words are about, little where it only stands beside. */
interface May {
  readonly key: string;
  readonly at: { readonly from: number; readonly to: number };
  readonly p: number;
  readonly u?: Usual | undefined;
  readonly word: string;
}
const UNDER =
  /\b(?:when|if|because|since|until|while|before|after|that|which|where|who|so that|as|than|for|with|by|from|about|instead of|to|near|next to)\b/i;
const MAIN = 0.55;
function mayBe(p: Part): May[] {
  const t = p.text;
  const inside = (n: Noun, h: Hit): boolean => n.from < h.to && h.from < n.to;
  const says = (h: Hit): boolean => (h.u.bad !== undefined && new RegExp(`^(?:${h.u.bad.source})$`, 'iu').test(h.word)) || (h.u.good !== undefined && new RegExp(`^(?:${h.u.good.source})$`, 'iu').test(h.word)); // prettier-ignore
  // things: what is named; the first of them is what the sentence is about
  const things = [
    ...p.hits.filter((h) => h.u.kind === 'thing' || !says(h)).map((h) => ({ key: `u:${h.u.key}`, at: h, u: h.u as Usual | undefined, word: h.word })),
    ...p.nouns.filter((n) => !p.hits.some((h) => inside(n, h))).map((n) => ({ key: `w:${n.stem}`, at: n, u: undefined, word: n.word })),
  ].sort((a, b) => a.at.from - b.at.from);
  // "CSV export", "cinnamon buns": of words that stand together the last one is meant
  const joined = (k: number): boolean => things[k + 1] !== undefined && /^[ -]$/.test(t.slice(things[k]!.at.to, things[k + 1]!.at.from)) && things[k]!.u === undefined; // prettier-ignore
  const opens = /^(?:since|when|after|if|because|while|before|although|though|until)\b/i.test(t);
  const under = UNDER.exec(t.slice(1))?.index;
  const hows = p.hits.filter((h) => h.u.kind === 'how' && says(h));
  const slow = hows.some((h) => h.u.key === 'wait');
  let first = true;
  const out: May[] = [];
  things.forEach((x, k) => {
    if (joined(k)) {
      out.push({ ...x, at: { from: p.from + x.at.from, to: p.from + x.at.to }, p: 0.5 });
      return;
    }
    const beside = opens ? k === 0 && (things.length > 1 || hows.length > 0) : under !== undefined && x.at.from > under + 1 && (hows.some((h) => h.from <= under + 1) || !first); // prettier-ignore
    const mine = x.u?.key === 'people' && /\bmy (?:whole |entire )?$/i.test(t.slice(0, x.at.from));
    // "too crowded at lunch" says when, and nothing about the food
    const when = /^(?:lunch|breakfast|dinner|tea)$/i.test(x.word) && /\b(?:at|during|over|around|before|after|by|from|until) $/i.test(t.slice(0, x.at.from));
    const whole = WHOLE.test(x.word) || (slow && x.u?.key === 'people' && /^(?:service|staff)$/i.test(x.word));
    // "they kept my bike": the thing of whoever speaks; "my room was cold" is about the room all the same
    const theirs = x.u === undefined && x.at.from > 3 && /(?:^|\s)(?:my|our) (?:\p{L}+ )?$/iu.test(t.slice(0, x.at.from)) && !/^(?:so |and |but |then )?(?:my|our) (?:\p{L}+ )?$/iu.test(t.slice(0, x.at.from));
    out.push({ ...x, at: { from: p.from + x.at.from, to: p.from + x.at.to }, p: mine || when ? 0.2 : theirs ? 0.4 : beside || !first ? 0.35 : whole ? 0.6 : x.u === undefined ? 0.95 : 1 }); // prettier-ignore
    if (!beside && !mine && !when && !theirs) first = false;
  });
  const lead = things.find((x) => out.some((o) => o.key === x.key && o.p >= 0.9));
  for (const h of hows) out.push({ key: `u:${h.u.key}`, at: { from: p.from + h.from, to: p.from + h.to }, u: h.u, word: h.word, p: lead === undefined ? 1 : h.from < lead.at.from ? 0.9 : 0.78 });
  // said of the whole of it: only where nothing else is meant; and what is part of something larger may stand there
  for (const x of [...out]) if (x.u?.key === 'all') out[out.indexOf(x)] = { ...x, p: 0.6 };
  for (const x of [...out]) if (x.u?.in !== undefined && !out.some((o) => o.key === `u:${x.u!.in}` && o.p >= x.p * 0.8)) out.push({ ...x, key: `u:${x.u.in}`, u: BY_KEY.get(x.u.in), p: x.p * 0.8 });
  return out;
} // prettier-ignore
const weigh = (p: number, size: number): number => p * (1 + 0.15 * Math.log2(Math.max(1, size)));

const leastOf = (n: number): number => (n <= 60 ? 2 : Math.max(3, Math.round(n * 0.02)));
interface Found {
  readonly g: Group;
  readonly at: { readonly from: number; readonly to: number };
}
/** The group a part goes to: what it is about before what stands beside it, a group that was there before one that came later, then what most speaks for. */
function placeOf(p: Part, l: readonly May[], groups: readonly Group[]): Found | undefined {
  const mine = p.voice.gen ?? Number.MAX_SAFE_INTEGER;
  const gens = [...new Set(groups.map((g) => g.gen ?? 0))].sort((a, b) => a - b);
  // what was read before a group came up stays where it was put then, also where it only stands beside
  const turns = [gens.filter((g) => g <= mine), gens.filter((g) => g > mine)].flatMap((l) => [MAIN, 0.3].flatMap((floor) => l.map((gen) => ({ floor, gen })))); // prettier-ignore
  for (const { floor, gen } of turns) {
    let best: Found | undefined;
    let v = 0;
    for (const g of groups) {
      if ((g.gen ?? 0) !== gen) continue;
      const usual = g.usual?.split('+') ?? [];
      for (const x of l) {
        if (x.p < floor) continue;
        const size = g.size ?? 2;
        // a word inside what is usual, "coffee", where a group of its own was made of it
        const own = x.key.startsWith('w:') ? undefined : p.nouns.find((n) => g.words.includes(n.stem) && p.from + n.from >= x.at.from && p.from + n.to <= x.at.to); // prettier-ignore
        const hit = own !== undefined ? 0.3 + weigh(x.p, size) : (x.key.startsWith('w:') ? g.words.includes(x.key.slice(2)) : usual.includes(x.key.slice(2))) ? weigh(x.p, size) : 0; // prettier-ignore
        if (hit > v) [best, v] = [{ g, at: own !== undefined ? { from: p.from + own.from, to: p.from + own.to } : x.at }, hit];
      }
    }
    if (best !== undefined) return best;
  }
  return undefined;
}
/** Groups for what none takes yet: a thing or a way of being that several speak of. What too few speak of is let go, the smallest first. */
function discover(parts: readonly Part[], may: readonly (readonly May[])[], left: readonly number[], groups: readonly Group[], least: number, voices: number): Group[] {
  const known = new Set(groups.flatMap((g) => [...g.words.map((w) => `w:${w}`), ...(g.usual ?? '').split('+').map((k) => `u:${k}`)]));
  const need = (k: string): number => (k.startsWith('w:') ? least : 2);
  const sizeBy = (l: ReadonlyMap<number, May>): Map<string, number> => {
    const by = new Map<string, Set<string>>();
    for (const [i, x] of l) by.set(x.key, (by.get(x.key) ?? new Set()).add(parts[i]!.voice.id));
    return new Map([...by].map(([k, s]) => [k, s.size]));
  };
  const round = (floor: number): Map<number, May> => {
    const by = new Map<string, Set<string>>();
    for (const i of left) for (const x of may[i]!) if (x.p >= floor && !known.has(x.key)) by.set(x.key, (by.get(x.key) ?? new Set()).add(parts[i]!.voice.id));
    const dead = new Set([...by].filter(([k, s]) => s.size < need(k)).map(([k]) => k));
    for (;;) {
      const l = new Map<number, May>();
      for (const i of left) {
        let [best, v]: [May | undefined, number] = [undefined, 0];
        for (const x of may[i]!) {
          if (x.p < floor || dead.has(x.key) || known.has(x.key)) continue;
          const n = weigh(x.p, by.get(x.key)?.size ?? 0);
          if (n > v) [best, v] = [x, n];
        }
        if (best !== undefined) l.set(i, best);
      }
      const small = [...sizeBy(l)].filter(([k, n]) => n < need(k)).sort((a, b) => a[1] - b[1] || b[0].localeCompare(a[0]))[0];
      if (small === undefined) return l;
      dead.add(small[0]);
    }
  };
  let chosen = round(MAIN);
  if (chosen.size === 0) chosen = round(0.3);
  if (chosen.size === 0) return [];
  const final = new Map<number, string>([...chosen].map(([i, x]) => [i, x.key]));
  // many of one group speak of the same thing in it: "coffee" among food and drink
  const many = Math.max(4, Math.round(voices * 0.08));
  for (const key of new Set([...chosen.values()].filter((x) => x.u?.kind === 'thing').map((x) => x.key))) {
    const mine = [...chosen].filter(([, x]) => x.key === key).map(([i]) => i);
    const stems = new Map<string, number[]>();
    for (const i of mine) for (const n of parts[i]!.nouns) if (n.from + parts[i]!.from >= chosen.get(i)!.at.from && n.to + parts[i]!.from <= chosen.get(i)!.at.to) stems.set(n.stem, [...(stems.get(n.stem) ?? []), i]);
    for (const [s, l] of [...stems].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
      if (new Set(l.map((i) => parts[i]!.voice.id)).size < many || mine.length - l.length < 2) continue;
      for (const i of l) final.set(i, `w:${s}`);
    }
  }
  return [...new Set(final.values())]
    .map((k): Group => {
      const mine = [...final].filter(([, x]) => x === k).map(([i]) => i);
      const forms = mine.map((i) => (k.startsWith('w:') ? (parts[i]!.nouns.find((n) => n.stem === k.slice(2))?.word ?? k.slice(2)) : chosen.get(i)!.word));
      const size = new Set(mine.map((i) => parts[i]!.voice.id)).size;
      const u = k.startsWith('u:') ? BY_KEY.get(k.slice(2)) : undefined;
      return u === undefined ? { id: k, name: sayOf(forms), words: [k.slice(2)], size } : { id: k, name: nameOf(u, forms), usual: u.key, words: [], size };
    })
    .sort((a, b) => b.size! - a.size! || a.id.localeCompare(b.id));
} // prettier-ignore
function oftenIn(voices: readonly Voice[], names: ReadonlySet<string>): string[] {
  const seen = new Map<string, number>();
  for (const v of voices) for (const n of new Set(nounsOf(v.text, names).map((x) => x.stem))) seen.set(n, (seen.get(n) ?? 0) + 1);
  return [...seen].filter(([, n]) => n >= 2).map(([w]) => w);
}
export function readVoices(voices: readonly Voice[], book: Book = EMPTY_BOOK): Read {
  const names = namesIn(voices.map((v) => v.text));
  const often = new Set(book.often ?? oftenIn(voices, names));
  const parts = voices.flatMap((v) => partsOf(v, names, often));
  const may = parts.map(mayBe);
  const put = new Map(book.put.map((p) => [p.words, p]));
  const group: (Group | undefined)[] = parts.map(() => undefined);
  const how: ('words' | 'hand' | 'model' | undefined)[] = parts.map(() => undefined);
  const lit: ({ from: number; to: number } | undefined)[] = parts.map(() => undefined);
  const settled = parts.map((p, i) => {
    const h = put.get(keyOf(p.text));
    if (h === undefined) return false;
    group[i] = h.group === null ? undefined : book.groups.find((g) => g.id === h.group);
    how[i] = h.by ?? 'hand';
    if (h.tone !== undefined) p.tone = h.tone;
    return true;
  });
  const least = leastOf(voices.length);
  const first = book.groups.length === 0;
  const gen = first ? 0 : Math.max(0, ...book.groups.map((g) => g.gen ?? 0)) + 1;
  let groups: readonly Group[] = book.groups;
  // each part goes where most speaks for it; what is left makes new groups, until nothing more comes of it. So the same words with this book come out the same.
  for (let k = 0; ; k++) {
    parts.forEach((p, i) => {
      if (settled[i] === true) return;
      const best = placeOf(p, may[i]!, groups);
      [group[i], how[i], lit[i]] = best === undefined ? [undefined, undefined, undefined] : [best.g, 'words', best.at];
    });
    const left = parts.flatMap((_p, i) => (settled[i] !== true && group[i] === undefined ? [i] : []));
    const room = LIMITS.groups - groups.length;
    const found = k >= 6 || room <= 0 ? [] : discover(parts, may, left, groups, least, voices.length).slice(0, room);
    if (found.length === 0) break;
    groups = [...groups, ...found.map((g) => (gen === 0 ? g : { ...g, gen }))];
  }
  const said: Said[] = parts.map((p, i) => {
    const serious = seriousOf(p.text);
    const g = group[i]?.id;
    return {
      id: `${p.voice.id}.${p.from}`,
      voice: p.voice.id,
      from: p.from,
      to: p.to,
      tone: serious !== undefined && p.tone !== 'wish' && p.tone !== 'good' ? 'bad' : p.tone,
      ...(g !== undefined ? { group: g } : {}),
      ...(g !== undefined && lit[i] !== undefined ? { lit: lit[i] } : {}),
      ...(how[i] !== undefined ? { how: how[i]! } : {}),
      ...(serious !== undefined ? { serious } : {}),
    };
  });
  return { said, groups, often: [...often] };
}
/** "Wifi" where nearly all say wifi, "Getting an answer" where each says it in another way. */
function nameOf(u: Usual, forms: readonly string[]): string {
  if (u.kind !== 'thing') return u.name;
  const n = new Map<string, string[]>();
  for (const f of forms.filter((x) => !x.includes(' ')))
    n.set(f.toLowerCase().replace(/s$/, ''), [...(n.get(f.toLowerCase().replace(/s$/, '')) ?? []), f]);
  const top = [...n.values()].sort((a, b) => b.length - a.length)[0];
  return top !== undefined && top.length >= 2 && top.length >= forms.length * 0.6 && !/(?:ed|ly)$/.test(top[0]!) ? cap(sayOf(top)) : u.name;
}
