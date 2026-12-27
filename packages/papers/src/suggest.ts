/**
 * ADR 0144 — the columns a pile of papers asks for by itself: what is on most of them and differs from one to the next. What everybody wants
 * to know (from whom, which number, what day, how much) goes by its own name, whatever each paper calls it; the rest by the word printed.
 */
import { CONCEPTS, COMPANY, HEADING, TITLES } from './lexicon/concepts.js';
import { candidates, readFrom, type Known } from './match.js';
import { cased, inLists } from './lines.js';
import { spotOf } from './page.js';
import type { Group } from './pile.js';
import { plain } from './values.js';
import { norm, wantOf, type Want } from './want.js';

/** What a paper is, by its own title; what is written large at its head counts before what stands further down. */
export function titleOf(k: Known): string {
  const { lines, tall } = k.laid;
  const head = lines.filter((l) => l.page === lines[0]?.page).slice(0, Math.max(8, Math.ceil(lines.length * 0.35)));
  const large = head.flatMap((l) => l.cells.filter((c) => c.tall > tall * 1.15 || HEADING.test(c.text)).map((c) => c.text)).join('\n');
  const first = head.map((l) => l.text).join('\n');
  const all = lines.map((l) => l.text).join('\n');
  for (const text of [large, first, all]) for (const [re, title] of TITLES) if (re.test(text)) return title;
  return 'Papers';
}
/** Kinds of paper where it matters who sent each one, also while all come from one place. */
const SENT = new Set(['Invoices', 'Bills', 'Receipts', 'Quotes', 'Delivery notes', 'Credit notes', 'Statements', 'Orders']);
const MAY: readonly string[] = [
  'sender',
  'person',
  'addressee',
  'number',
  'date',
  'due',
  'expires',
  'course',
  'net',
  'tax',
  'total',
  'email',
  'phone',
];

export function suggest(groups: readonly Group[], o: { readonly most?: number } = {}): Want[] {
  const all = groups.flatMap((g) => g.of.map((k) => ({ k, g })));
  if (all.length === 0) return [];
  const most = o.most ?? 8;
  const spots = all.map(() => new Set<string>());
  const picked: { w: Want; y: number; share: number }[] = [];
  const spotKey = (s: { page: number; x0: number; y0: number }) => `${s.page}|${s.x0}|${s.y0}`;
  const said = all.map(() => new Set<string>());
  const inside = all.map(({ k }) => inLists(k));
  for (const id of MAY) {
    const c = CONCEPTS.find((x) => x.id === id)!;
    const w: Want = { title: c.title, concept: id, own: [], kind: c.kind };
    const reads = all.map(({ k, g }) => readFrom(candidates(k, w, g.of.length > 1 ? g.still : undefined)));
    const good = reads.filter((r) => r !== undefined && r.score >= (id === 'sender' ? 0.6 : 0.68));
    if (good.length < Math.max(1, all.length * 0.55)) continue;
    const values = new Set(good.map((r) => plain(r!.value)));
    // the same on all of several papers says nothing, but for who sent them
    if (id !== 'sender' && all.length > 2 && values.size === 1) continue;
    if (id === 'sender' && all.length > 1 && values.size === 1 && !SENT.has(titleOf(all[0]!.k))) continue;
    let ys = 0;
    let used = 0;
    reads.forEach((r, i) => {
      if (r === undefined) return;
      if (spots[i]!.has(spotKey(r.spot))) used++;
      ys += r.spot.y0 + r.spot.page - 1;
    });
    // one place is one column: a due day is not the day of the paper as well
    if (used > good.length * 0.4) continue;
    reads.forEach((r, i) => {
      if (r === undefined || r.score < 0.6) return;
      spots[i]!.add(spotKey(r.spot));
      said[i]!.add(plain(r.value));
    });
    // called as these papers call it, where they all do
    const print = new Set(good.map((r) => norm(r!.label)));
    const own = good[0]!.label;
    const title =
      id !== 'sender' &&
      print.size === 1 &&
      own !== '' &&
      own.length <= 26 &&
      own.split(/\s+/).length <= 3 &&
      !/^(?:dear|has|have|is|was|this|that)\b/i.test(own)
        ? cased(own)
        : c.title;
    picked.push({ w: { ...w, title }, y: id === 'sender' ? -1 : ys / Math.max(1, good.length), share: good.length / all.length });
  }
  // printed names that are on most of the papers, each with something else beside it
  const names = new Map<string, { title: string; on: Set<string>; values: Set<string>; y: number; n: number; long: number }>();
  for (const [i, { k, g }] of all.entries())
    for (const f of k.facts) {
      if (f.how === 'said' || f.how === 'inside' || f.near < 0.8 || inside[i]!.has(f.line)) continue;
      const n = norm(f.label);
      if (
        n === '' ||
        n.length > 34 ||
        n.split(' ').length > 5 ||
        HEADING.test(f.label) ||
        COMPANY.test(f.label) ||
        /\d/.test(n) ||
        /^(?:has|have|is|was|this|we|you|i|it|that|who|which)\b/.test(n)
      )
        continue;
      if (f.text.split(/\s+/).length > 9 || (g.of.length > 1 && !g.still.has(plain(f.label)) && f.how !== 'colon')) continue;
      if (g.still.has(plain(f.text)) && !/\d/.test(f.text)) continue;
      if (spots[i]!.has(spotKey(spotOf(f.words, f.page)))) continue;
      const main = f.found.find((x) => x.to - x.from >= f.text.length * 0.6);
      if (said[i]!.has(plain(f.text)) || (main !== undefined && said[i]!.has(plain(main.value)))) continue;
      const e = names.get(n) ?? { title: f.label, on: new Set(), values: new Set(), y: 0, n: 0, long: 0 };
      if (e.on.has(k.id)) continue;
      e.on.add(k.id);
      e.values.add(plain(f.text));
      e.y += f.words[0]!.at.y0 + f.page - 1;
      e.n++;
      e.long += f.text.length;
      names.set(n, e);
    }
  for (const e of names.values()) {
    if (e.on.size < Math.max(1, all.length * 0.6)) continue;
    if (all.length > 1 && e.values.size < 2) continue;
    const w = wantOf(e.title);
    if (w === undefined || picked.some((p) => p.w.title.toLowerCase() === w.title.toLowerCase())) continue;
    picked.push({ w: { ...w, title: cased(e.title) }, y: e.y / e.n, share: e.on.size / all.length - 0.1 - (e.long / e.n > 40 ? 0.2 : 0) });
  }
  const keep = [...picked].sort((a, b) => b.share - a.share).slice(0, most);
  return picked
    .filter((p) => keep.includes(p))
    .sort((a, b) => a.y - b.y)
    .map((p) => p.w);
}
