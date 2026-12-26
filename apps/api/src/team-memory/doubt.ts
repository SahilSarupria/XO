/**
 * ADR 0126 — lines a person should look at again, and why. A memory is written once and read for years; an assistant repeats what it says
 * whether or not it still holds. XO changes no line: it asks, and until somebody answers, whoever is told the line is told of the doubt.
 *
 *   newer      a document that came after the line says something else about the same thing
 *   other      another line here does
 *   passed     the day it speaks of has gone by
 *   for_now    it was said for the time being, a while ago
 *   long       nobody has said it again for a long time
 */
import { datesFrom, datesIn } from '@xo/document-fields';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { allPassages } from '../inside/passages.js';
import { here } from '../know-how/service.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { terms } from './lines.js';
import { against, figuresOf, rowAgainst, sentencesOf } from './otherwise.js';
import { listFacts, type Fact, type Where } from './service.js';

export type Doubt =
  | { readonly why: 'newer'; readonly source: string; readonly asOf: string; readonly says: string }
  | { readonly why: 'other'; readonly factId: string; readonly says: string }
  | { readonly why: 'passed'; readonly day: string }
  | { readonly why: 'for_now'; readonly since: string }
  | { readonly why: 'long'; readonly since: string };
/** Asked at once, today; the rest a few at a time. */
export const PRESSING: ReadonlySet<Doubt['why']> = new Set(['newer', 'other', 'passed']);
const DAY = 86_400_000;
export const LONG = { figures: 180, words: 365, left: 0.5 } as const;
const last = (f: Fact) => f.holds ?? f.at;

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]{0,6}';
const DAYS = new RegExp(
  `\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+\\d{4})?|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+\\d{4})?)\\b`,
  'gi',
);
const ENDS = /\b(?:until|till|through|thru|up to|valid|expir\w*|ends?|ending|deadline|runs? to|by|before|no later than)\b[^.;]{0,50}$/i;
const AHEAD = /\b(?:will|going to|plans? to|planned|upcoming|scheduled|launch(?:es|ing)?|starts|begins|opens|moves|is due|are due)\b/i;
/** The day a line stops holding, by its own words: "until 31 March 2027", "closed till 3 Feb", "we will move in June 2026". */
export function endsOn(text: string, said: string): string | undefined {
  const days: { day: string; at: number; to: number }[] = [];
  const from = said.slice(0, 10);
  // each stretch that reads as a day, with where it stands
  for (const m of text.matchAll(DAYS)) {
    const d = datesIn(m[0])[0] ?? datesFrom(m[0], from)[0];
    if (d !== undefined) days.push({ day: d, at: m.index, to: m.index + m[0].length });
  }
  for (const m of text.matchAll(new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{4})\\b`, 'gi')))
    if (!days.some((d) => m.index < d.to && m.index + m[0].length > d.at))
      days.push({
        day: new Date(Date.UTC(Number(m[2]), MONTHS.indexOf(m[1]!.toLowerCase()) + 1, 0)).toISOString().slice(0, 10),
        at: m.index,
        to: m.index + m[0].length,
      });
  const ends = days.filter((d) => ENDS.test(text.slice(0, d.at)));
  // two days with "to" between them are a stretch: the second ends it
  const stretch = days.length === 2 && /\b(?:to|and|[-–])\s*$/.test(text.slice(days[0]!.at, days[1]!.at)) ? [days[1]!] : [];
  const it = ends.at(-1) ?? stretch[0] ?? (AHEAD.test(text) && days.length > 0 ? days.at(-1) : undefined);
  return it?.day;
}
const FOR_NOW: readonly (readonly [RegExp, number])[] = [
  [/\b(?:today|tomorrow|tonight|this week|next week)\b/i, 14],
  [/\b(?:this|next) month\b/i, 45],
  [/\b(?:this|next) quarter\b/i, 120],
  [
    /\b(?:currently|at the moment|for now|for the time being|right now|temporar(?:y|ily)|these days|until further notice|soon|shortly)\b/i,
    90,
  ],
  [/\b(?:this|next) year\b/i, 365],
];

function bySaying(f: Fact, now: Date, stillHere: boolean): Doubt | undefined {
  const age = (now.getTime() - Date.parse(last(f))) / DAY;
  const ends = endsOn(f.text, last(f));
  if (ends !== undefined && ends < now.toISOString().slice(0, 10) && ends >= '2000-01-01') return { why: 'passed', day: ends };
  const brief = FOR_NOW.find(([re]) => re.test(f.text));
  if (brief !== undefined && age > brief[1]) return { why: 'for_now', since: last(f) };
  const limit = (figuresOf(f.text).length > 0 ? LONG.figures : LONG.words) * (stillHere ? 1 : LONG.left);
  return age > limit ? { why: 'long', since: last(f) } : undefined;
}

export interface Said {
  readonly source: string;
  readonly asOf: string;
  readonly text: string;
  readonly row: boolean;
}
/** What the documents say, found by the words it uses. */
export class Library {
  private readonly by = new Map<string, number[]>();
  constructor(private readonly all: readonly Said[]) {
    all.forEach((s, i) => {
      for (const t of new Set(terms(s.text))) {
        const at = this.by.get(t);
        if (at === undefined) this.by.set(t, [i]);
        else at.push(i);
      }
    });
  }
  /** What shares most of a line's words, looked for by its rarest ones. */
  near(line: string): Said[] {
    const ts = [...new Set(terms(line))].sort((a, b) => (this.by.get(a)?.length ?? 0) - (this.by.get(b)?.length ?? 0));
    const n = new Map<number, number>();
    for (const t of ts) {
      const at = this.by.get(t) ?? [];
      if (at.length <= 2000 || n.size === 0) for (const i of at.slice(-2000)) n.set(i, (n.get(i) ?? 0) + 1);
    }
    return [...n].flatMap(([i, k]) => (k >= Math.max(2, Math.floor(ts.length * 0.5)) ? [this.all[i]!] : []));
  }
}
/** By documents: the newest one that speaks of it, if it came after the line was last said. */
function byDocuments(f: Fact, lib: Library): { doubt?: Doubt; saysSame?: string } {
  let newest: { s: Said; is: 'same' | 'otherwise' } | undefined;
  for (const s of lib.near(f.text)) {
    if (s.asOf <= last(f) || (newest !== undefined && s.asOf < newest.s.asOf)) continue;
    const is = s.row ? rowAgainst(f.text, s.text) : against(f.text, s.text);
    // of two in the same document, one of which says the same, the line holds
    if (is !== undefined && (newest === undefined || s.asOf > newest.s.asOf || is === 'same')) newest = { s, is };
  }
  if (newest === undefined) return {};
  return newest.is === 'same'
    ? { saysSame: newest.s.asOf }
    : { doubt: { why: 'newer', source: newest.s.source, asOf: newest.s.asOf, says: newest.s.text.slice(0, 400) } };
}

export function doubtsIn(facts: readonly Fact[], lib: Library, now: Date, stillHere: (id: string) => boolean): Map<string, Doubt> {
  const out = new Map<string, Doubt>();
  const mine = new Library(facts.map((f) => ({ source: f.factId, asOf: last(f), text: f.text, row: false })));
  const byId = new Map(facts.map((f) => [f.factId, f]));
  for (const f of facts) {
    const d = byDocuments(f, lib);
    if (d.doubt !== undefined) {
      out.set(f.factId, d.doubt);
      continue;
    }
    // the older of two is the one asked about
    const other = mine
      .near(f.text)
      .map((s) => byId.get(s.source)!)
      .find(
        (g) => g !== f && (last(g) > last(f) || (last(g) === last(f) && g.factId > f.factId)) && against(f.text, g.text) === 'otherwise',
      );
    if (other !== undefined) {
      out.set(f.factId, { why: 'other', factId: other.factId, says: other.text });
      continue;
    }
    const s = bySaying(d.saysSame !== undefined ? { ...f, holds: d.saysSame } : f, now, stillHere(f.by));
    if (s !== undefined) out.set(f.factId, s);
  }
  return out;
}

/** Read again only when a line, a document or the day changed. */
const kept = new Map<string, { readonly key: string; readonly of: Promise<Map<string, Doubt>> }>();
export async function doubtsOf(c: Where, now = new Date()): Promise<Map<string, Doubt>> {
  const facts = await listFacts(c);
  if (facts.length === 0) return new Map();
  const listed = await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).list();
  const key = JSON.stringify([
    now.toISOString().slice(0, 10),
    facts.map((f) => [f.factId, last(f)]),
    listed.ok ? listed.value.map((r) => [r.sourceId, r.digestSha256, r.retired !== undefined]) : [],
  ]);
  const have = kept.get(c.workspace.workspaceId);
  if (have !== undefined && have.key === key) return have.of;
  const of = (async () => {
    // only what came after the oldest line can say otherwise
    const since = facts.reduce((m, f) => (last(f) < m ? last(f) : m), last(facts[0]!));
    const said = (await allPassages(c, since)).flatMap((d) =>
      d.passages.flatMap((p): Said[] =>
        p.row
          ? [{ source: d.source, asOf: d.asOf, text: p.text, row: true }]
          : sentencesOf(p.text).map((text) => ({ source: d.source, asOf: d.asOf, text, row: false })),
      ),
    );
    const people = here(c.workspace);
    return doubtsIn(facts, new Library(said), now, (id) => people.has(id));
  })();
  kept.set(c.workspace.workspaceId, { key, of });
  if (kept.size > 50) kept.delete(kept.keys().next().value!);
  of.catch(() => kept.delete(c.workspace.workspaceId));
  return of;
}
/** Said beside a line wherever it is given out. No brackets: the reader of it cuts at them. */
export function doubtInWords(d: Doubt): string {
  const plain = (s: string) => s.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  switch (d.why) {
    case 'newer':
      return `IN DOUBT, nobody has settled it yet: a newer document, “${plain(d.source)}” of ${d.asOf.slice(0, 10)}, says “${plain(d.says).slice(0, 240)}”`;
    case 'other':
      return `IN DOUBT, nobody has settled it yet: another line says “${plain(d.says).slice(0, 240)}”`;
    case 'passed':
      return `IN DOUBT: the day it speaks of, ${d.day}, has passed`;
    case 'for_now':
      return `said for the time being on ${d.since.slice(0, 10)}, and not confirmed since`;
    case 'long':
      return `not confirmed since ${d.since.slice(0, 10)}`;
  }
}
/** How many lines something here speaks against, or whose day has passed. */
export const pressing = async (c: Where, now = new Date()): Promise<number> =>
  [...(await doubtsOf(c, now)).values()].filter((d) => PRESSING.has(d.why)).length;
