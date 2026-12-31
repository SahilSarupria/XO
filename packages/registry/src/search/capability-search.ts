/**
 * X19 (SPECIFICATION §9) — finding XOs by what they can do, ranked by relevance × trust × fit with the host's model.
 *
 * Relevance is read from what an XO is built from, not from what it says about itself: its declared capabilities, its domain,
 * scope and tags, the questions its decisions answer, the concepts its knowledge holds, the tasks its tests cover and its workflows
 * (`profileOf`). Its free-text description counts too, but for at most a fifth of the relevance, so repeating words in it cannot
 * lift an XO past one whose structure does the work (§9: "to resist search-result gaming via keyword stuffing").
 *
 * The scoring is BM25F over those fields: each field weighted, each term counted once per distinct item (a phrase repeated in a
 * list counts once) and at most three times per field, saturated, and weighted by how rare the term is among the XOs searched.
 * Words that say "I need someone" rather than what for ("expert", "help", "need") are dropped from the query; words are reduced
 * to a simple stem, so "acquisitions" finds "acquisition".
 *
 * Trust and fit come from the caller (the registry knows whose signatures it holds and what model the host runs); each is a
 * number from 0 to 1 with the reasons behind it, and the result keeps all three so a person sees why an XO ranks where it does.
 * No embedding model is used: a vector engine can be added behind the same ranking when it measurably does better.
 */

/** Where in an XO a word was found. */
export type SearchField =
  | 'name'
  | 'domain'
  | 'scope'
  | 'tags'
  | 'capability'
  | 'capabilityDescription'
  | 'decision'
  | 'knowledge'
  | 'test'
  | 'workflow'
  | 'description';

/** How much a match in each field says about what the XO can do. */
export const FIELD_WEIGHTS: Readonly<Record<SearchField, number>> = {
  name: 2.5,
  domain: 3,
  scope: 2.5,
  tags: 2,
  capability: 3,
  capabilityDescription: 1.5,
  decision: 2,
  knowledge: 2,
  test: 1.5,
  workflow: 2,
  description: 1,
};

const STRUCTURED: readonly SearchField[] = (Object.keys(FIELD_WEIGHTS) as SearchField[]).filter((f) => f !== 'description');
/** The most of an XO's relevance its own description can carry. */
export const DESCRIPTION_SHARE = 0.2;
const K1 = 1.2;
const B = 0.75;
const MAX_ITEM_COUNT = 3;
const MAX_ITEMS = 2_000;
const MAX_ITEM_CHARS = 300;

/** The words an XO is found by, field by field (each item a phrase as the XO states it). */
export interface SearchProfile {
  readonly name: string;
  readonly creatorDid?: string;
  readonly fields: Readonly<Partial<Record<SearchField, readonly string[]>>>;
}

export interface SearchCandidate {
  readonly id: string;
  readonly profile: SearchProfile;
  /** 0 to 1: how far the XO can be trusted here, and why. */
  readonly trust: { readonly score: number; readonly because: readonly string[] };
  /** 0 to 1: how much of the XO the host's model can use, and why. */
  readonly fit: { readonly score: number; readonly because: readonly string[] };
}

export interface SearchMatch {
  readonly term: string;
  readonly field: SearchField;
  /** The phrase of the XO it was found in (cut to 120 characters). */
  readonly in: string;
}

export interface RankedXo {
  readonly id: string;
  /** relevance × trust × fit. */
  readonly score: number;
  readonly relevance: number;
  readonly trust: SearchCandidate['trust'];
  readonly fit: SearchCandidate['fit'];
  /** The query's words that matched, each with where (the most telling place first). */
  readonly matched: readonly SearchMatch[];
  /** True when the query names the XO itself (its name or its author's DID). */
  readonly byName: boolean;
}

const STOPWORDS = new Set(
  (
    'a an the of to is are be by for in on or and if with that this any each than at as it its from not may must shall will how what which who whom into over under their there ' +
    // words that say someone is wanted, not what for
    'i me my we our us you your need needs needed want wants looking look find get someone somebody something anyone help helps helping expert experts expertise specialist specialists xo xos pack packs package packages can could would should do does please knows know about'
  ).split(/\s+/),
);

/** A word reduced to a simple stem: plurals, -ing and -ed, possessives. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s$/, '');
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed') && !w.endsWith('eed')) w = w.slice(0, -2);
  return w;
}

/** The words of a text, stemmed, without stop words. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((t) => !STOPWORDS.has(t))
    .map(stem)
    .filter((t) => t.length > 1);
}

/** The distinct words a query searches for. */
export function queryTerms(query: string): string[] {
  return [...new Set(words(query))];
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

interface Indexed {
  readonly c: SearchCandidate;
  /** Per field: each item's distinct words, and the item itself. */
  readonly items: Readonly<Partial<Record<SearchField, readonly { readonly text: string; readonly words: ReadonlySet<string> }[]>>>;
  readonly length: Readonly<Partial<Record<SearchField, number>>>;
}

function index(c: SearchCandidate): Indexed {
  const items: Partial<Record<SearchField, { text: string; words: Set<string> }[]>> = {};
  const length: Partial<Record<SearchField, number>> = {};
  for (const field of Object.keys(FIELD_WEIGHTS) as SearchField[]) {
    const seen = new Set<string>();
    const list: { text: string; words: Set<string> }[] = [];
    for (const raw of c.profile.fields[field] ?? []) {
      if (list.length >= MAX_ITEMS) break;
      const text = String(raw).slice(0, MAX_ITEM_CHARS).trim();
      const key = text.toLowerCase();
      if (text === '' || seen.has(key)) continue; // a phrase repeated counts once
      seen.add(key);
      list.push({ text, words: new Set(words(text)) });
    }
    items[field] = list;
    length[field] = list.reduce((n, i) => n + i.words.size, 0);
  }
  return { c, items, length };
}

/**
 * Ranks `candidates` for `query`. XOs with no relevance are left out; the rest come highest score first (then the more relevant,
 * then by id, so the order is the same every time).
 */
export function rankByCapability(
  query: string,
  candidates: readonly SearchCandidate[],
  options: { readonly limit?: number; readonly minRelevance?: number } = {},
): RankedXo[] {
  const terms = queryTerms(query);
  const needle = query.trim().toLowerCase();
  const docs = candidates.map(index);
  const n = docs.length;
  const avg: Partial<Record<SearchField, number>> = {};
  for (const f of Object.keys(FIELD_WEIGHTS) as SearchField[])
    avg[f] = n === 0 ? 0 : docs.reduce((s, d) => s + (d.length[f] ?? 0), 0) / n || 1;
  const df = new Map<string, number>();
  for (const t of terms) df.set(t, docs.filter((d) => Object.values(d.items).some((list) => list?.some((i) => i.words.has(t)))).length);
  const idf = (t: string) => Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
  const ideal = terms.reduce((s, t) => s + idf(t), 0);

  const ranked: RankedXo[] = [];
  for (const d of docs) {
    const part = (fields: readonly SearchField[]) => {
      let score = 0;
      const matched: SearchMatch[] = [];
      for (const t of terms) {
        let wtf = 0;
        let best: { field: SearchField; weight: number; text: string } | undefined;
        for (const f of fields) {
          const hits = (d.items[f] ?? []).filter((i) => i.words.has(t));
          if (hits.length === 0) continue;
          const tf = Math.min(MAX_ITEM_COUNT, hits.length);
          const norm = 1 - B + (B * (d.length[f] ?? 0)) / (avg[f] ?? 1);
          wtf += (FIELD_WEIGHTS[f] * tf) / Math.max(norm, 0.25);
          if (best === undefined || FIELD_WEIGHTS[f] > best.weight) best = { field: f, weight: FIELD_WEIGHTS[f], text: hits[0]!.text };
        }
        if (wtf > 0) {
          score += (idf(t) * wtf) / (K1 + wtf);
          matched.push({ term: t, field: best!.field, in: best!.text.slice(0, 120) });
        }
      }
      return { score: ideal > 0 ? score / ideal : 0, matched };
    };
    const structured = part(STRUCTURED);
    const described = part(['description']);
    let relevance = (1 - DESCRIPTION_SHARE) * structured.score + DESCRIPTION_SHARE * described.score;
    const name = d.c.profile.name.toLowerCase();
    const byName =
      needle.length >= 2 && (name === needle || name.includes(needle) || (d.c.profile.creatorDid ?? '').toLowerCase().includes(needle));
    if (byName) relevance = Math.max(relevance, name === needle ? 1 : 0.9);
    relevance = clamp01(relevance);
    if (relevance < (options.minRelevance ?? 0.05)) continue;
    const matched = [...structured.matched];
    for (const m of described.matched) if (!matched.some((x) => x.term === m.term)) matched.push(m);
    const trust = { score: clamp01(d.c.trust.score), because: d.c.trust.because };
    const fit = { score: clamp01(d.c.fit.score), because: d.c.fit.because };
    ranked.push({
      id: d.c.id,
      score: Number((relevance * trust.score * fit.score).toFixed(6)),
      relevance: Number(relevance.toFixed(6)),
      trust,
      fit,
      matched,
      byName,
    });
  }
  ranked.sort((a, b) => b.score - a.score || b.relevance - a.relevance || a.id.localeCompare(b.id));
  return options.limit !== undefined ? ranked.slice(0, options.limit) : ranked;
}
