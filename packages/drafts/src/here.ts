/** ADR 0137 — what is here to write from: who a name is, what is known of them, what a document says. */
import { figuresIn, isoOf, sentencesIn, stems } from '@xo/made-from';
import { monthName, stemsOf, type Column, type OurWord, type Table } from '@xo/pictures';
import { PERSON, stem } from '@xo/ways';
import type { Facts, From } from './page.js';
import { money } from './page.js';

export interface Doc {
  readonly name: string;
  readonly text: string;
}
export interface World {
  readonly tables: readonly Table[];
  readonly docs: readonly Doc[];
  readonly words: readonly OurWord[];
  /** Days since 1970. */
  readonly today: number;
  /** What the business is called. */
  readonly business?: string;
  /** What waits or is worth talking about, for an agenda. */
  readonly open?: readonly string[];
}

export const dayWords = (n: number): string => {
  const d = new Date(n * 86_400_000);
  return `${d.getUTCDate()} ${monthName(d.getUTCMonth())} ${d.getUTCFullYear()}`;
};
const WEEK = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
export const weekday = (n: number): string => WEEK[new Date(n * 86_400_000).getUTCDay()]!;
export const cap = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
export const low = (s: string): string => (/^\p{Lu}[\p{Ll}\s]/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
/** "repairs" → "repair", "Sales 2026" → "sale". */
export const oneOf = (t: Table): string =>
  t.name
    .toLowerCase()
    .replace(/\b(?:list|export|data|report|sheet|all|current|\d+)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ies$/, 'y')
    .replace(/([^su])s$/, '$1') || 'record';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const isMail = (c: Column): boolean => {
  const v = [...c.says.values()].slice(0, 40);
  return v.length > 0 && v.filter((x) => EMAIL.test(x.as)).length >= v.length / 2;
};
export const personly = (c: Column): boolean =>
  (c.kind === 'words' || c.kind === 'name') &&
  !isMail(c) &&
  stemsOf(c.name).some((w) => PERSON.has(stem(w)) || PERSON.has(w)) &&
  !/\b(?:id|no|number|code|phone|mobile|type|status)\b/i.test(c.name);
const at = (t: Table, c: Column) => t.columns.indexOf(c);
export const cell = (t: Table, c: Column, row: number): string => (t.cells[row]?.[at(t, c)] ?? '').replace(/\s+/g, ' ').trim();
/** A cell as it is written in a sentence: a day in words, money with its sign. */
export function shown(t: Table, c: Column, row: number): string {
  const n = c.values[row];
  if (n === undefined) return cell(t, c, row);
  if (c.kind === 'day') return dayWords(n);
  if (c.kind === 'money') return money(n, c.sign ?? '', t.grouping);
  return cell(t, c, row);
}
export const rowFrom = (t: Table, c: Column, row: number): Extract<From, { kind: 'row' }> => ({
  kind: 'row',
  table: t.id,
  source: t.source,
  row,
  column: c.name,
});
export const dayColumn = (t: Table): Column | undefined =>
  t.columns
    .filter((c) => c.kind === 'day')
    .sort((a, b) => b.values.filter((v) => v !== undefined).length - a.values.filter((v) => v !== undefined).length)[0];
/** The newest first. */
export const newest = (t: Table, rows: readonly number[]): number[] => {
  const d = dayColumn(t);
  return [...rows].sort((a, b) => (d === undefined ? b - a : (d.values[b] ?? -Infinity) - (d.values[a] ?? -Infinity) || b - a));
};
export const moneyColumn = (t: Table): Column | undefined =>
  t.columns.find((c) => c.kind === 'money') ??
  t.columns.find((c) => c.kind === 'number' && /\b(?:price|cost|fee|rate|amount|total|charge)\b/i.test(c.name));
/** What tells one row from another. */
export const idColumn = (t: Table): Column | undefined => {
  const good = t.columns.filter((c) => c.kind === 'name' && !isMail(c) && !personly(c) && c.says.size >= t.rows * 0.9);
  return good.find((c) => [...c.says.values()].slice(0, 10).every((v) => /\d/.test(v.as) && v.as.length <= 24)) ?? undefined;
};
const STATE = /\b(?:status|state|stage|progress|outcome|result|paid|done)\b/i;
export const stateColumn = (t: Table): Column | undefined => t.columns.find((c) => c.kind === 'words' && STATE.test(c.name));
/** What a row is of: "Full service", "Inner tube". */
export const kindColumn = (t: Table): Column | undefined =>
  t.columns
    .filter(
      (c) =>
        (c.kind === 'words' || c.kind === 'name') &&
        !isMail(c) &&
        !personly(c) &&
        c !== idColumn(t) &&
        c !== stateColumn(t) &&
        c.says.size >= 2,
    )
    .sort((a, b) => score(b, t) - score(a, t))[0];
/** Of two sorting columns, the one named like a thing that is done or sold says more than a place or a team. */
const THING =
  /\b(?:job|item|product|service|work|task|type|kind|course|class|room|treatment|description|title|what|subject|package|plan|project|case)\b/i;
const score = (c: Column, t: Table) =>
  (THING.test(c.name) ? 100 : 0) +
  (stemsOf(c.name).some((w) => t.stems.includes(w)) ? 50 : 0) +
  Math.min(c.says.size, 20) -
  t.columns.indexOf(c) / 10;

const inWords = (needle: string, hay: string): number => {
  const m = new RegExp(
    `(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`,
    'iu',
  ).exec(hay);
  return m === null ? -1 : m.index;
};
export interface Who {
  readonly name: string;
  readonly company: boolean;
  /** How they are greeted: their first name, their whole name, or nothing. */
  readonly greet?: string;
  readonly email?: string;
  readonly emailAt?: Extract<From, { kind: 'row' }>;
  readonly rows: readonly { readonly table: Table; readonly column: Column; readonly rows: readonly number[] }[];
}
const COMPANY = new Set(['supplier', 'vendor', 'company', 'busines', 'organisation', 'organization', 'firm', 'account', 'party'].map(stem));
const FIRM =
  /\b(?:ltd|limited|inc|llc|llp|plc|gmbh|pvt|co|company|group|services?|solutions|supplies|parts|traders?|rotary|club|society|trust|foundation|association|union|committee|board|team|shop|stores?|bakery|studios?|labs?|legal|dental|bank|theatre|museum|library|farm|care|industries|agency|associates|partners|school|council|hospital|clinic|church|hotel)\b\.?|&/i;
/** Whoever is named in the words: in full, or by a first name only one person here has. */
export function whoIn(text: string, tables: readonly Table[]): Who[] {
  const found = new Map<string, { name: string; at: number; rows: { table: Table; column: Column; rows: readonly number[] }[] }>();
  for (const t of tables)
    for (const c of t.columns.filter(personly)) {
      const firsts = new Map<string, string[]>();
      for (const [k, v] of c.says) {
        const f = v.as.split(' ')[0]!;
        if (v.as.includes(' ') && f.length > 2) firsts.set(f.toLowerCase(), [...(firsts.get(f.toLowerCase()) ?? []), k]);
      }
      for (const [k, v] of c.says) {
        if (v.as.length < 3) continue;
        let i = inWords(v.as, text);
        if (i < 0) {
          const f = v.as.split(' ')[0]!;
          if (!v.as.includes(' ') || firsts.get(f.toLowerCase())?.length !== 1) continue;
          i = new RegExp(`(?<![\\p{L}\\p{N}])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').exec(text)?.index ?? -1;
          // "Mark this …" at the beginning is a word, not somebody
          if (i <= 0) continue;
        }
        const x = found.get(k) ?? { name: v.as, at: i, rows: [] };
        x.rows.push({ table: t, column: c, rows: v.rows });
        found.set(k, x);
      }
    }
  const all = [...found.values()];
  return all
    .filter((x) => !all.some((y) => y !== x && y.name.length > x.name.length && y.name.toLowerCase().includes(x.name.toLowerCase())))
    .sort((a, b) => a.at - b.at)
    .map((x) => whole(x, tables));
}
export function whole(x: Pick<Who, 'name' | 'rows'>, _tables: readonly Table[]): Who {
  let email: string | undefined;
  let emailAt: Who['emailAt'];
  for (const r of x.rows) {
    const mails = r.table.columns.filter(isMail);
    const own = stemsOf(r.column.name);
    const m =
      mails.find((c) => stemsOf(c.name).some((w) => own.includes(w))) ??
      (r.table.columns.filter(personly).length <= 1 || mails.length === 1 ? mails[0] : undefined);
    const row = m === undefined ? undefined : newest(r.table, r.rows).find((i) => EMAIL.test(cell(r.table, m, i)));
    if (m !== undefined && row !== undefined) {
      [email, emailAt] = [cell(r.table, m, row), rowFrom(r.table, m, row)];
      break;
    }
  }
  const parts = x.name.split(' ');
  const local = email?.split('@')[0]!.toLowerCase();
  const company =
    x.rows.some((r) => stemsOf(r.column.name).some((w) => COMPANY.has(w) || COMPANY.has(stem(w)))) ||
    FIRM.test(x.name) ||
    (local !== undefined &&
      /^(?:orders?|sales|info|accounts?|office|hello|contact|support|admin|billing|enquir\w+)\b/.test(local) &&
      !parts.some((p) => p.length > 2 && local.includes(p.toLowerCase()))) ||
    // jobs@brightplumbing.example: the address is the name's, and the part before the @ is nobody's
    (email !== undefined &&
      parts.length > 1 &&
      email
        .split('@')[1]!
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase()
        .includes(x.name.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()) &&
      !parts.some((p) => p.length > 2 && local!.includes(p.toLowerCase())));
  const person = !company && parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^\p{Lu}[\p{L}.'’-]*$/u.test(p));
  return {
    name: x.name,
    company,
    ...(company ? {} : { greet: person ? (parts.find((p) => !/^(?:mr|mrs|ms|miss|dr|prof)\.?$/i.test(p)) ?? x.name) : x.name }),
    ...(email !== undefined ? { email } : {}),
    ...(emailAt !== undefined ? { emailAt } : {}),
    rows: x.rows,
  };
}

/** The things a table's columns say that are in the words, the longest first; each part of the words is used once. */
export interface Named {
  readonly column: Column;
  readonly as: string;
  readonly rows: readonly number[];
  readonly at: number;
}
export function namedIn(text: string, t: Table, columns: readonly Column[]): Named[] {
  const words = [...text.matchAll(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu)].map((m) => ({ s: stemsOf(m[0])[0] ?? '', at: m.index }));
  const out: (Named & { readonly to: number })[] = [];
  const all = columns
    .flatMap((c) => [...c.says.values()].map((v) => ({ c, v, s: stemsOf(v.as) })))
    .filter((x) => x.s.length > 0 && x.s.some((w) => w.length > 2));
  for (const x of all.sort((a, b) => b.s.length - a.s.length)) {
    const i = words.findIndex((_, k) => x.s.every((w, j) => words[k + j]?.s === w));
    if (i >= 0 && !out.some((o) => i < o.to && i + x.s.length > o.at))
      out.push({ column: x.c, as: x.v.as, rows: x.v.rows, at: i, to: i + x.s.length });
  }
  return out.map(({ to: _to, ...o }) => ({ ...o, at: words[o.at]!.at })).sort((a, b) => a.at - b.at);
}
/** "driver" and "driving" are about the same thing. */
export const alike = (a: string, b: string): boolean => {
  const [x, y] = a.length <= b.length ? [a, b] : [b, a];
  return x === y || (x.length >= 4 && y.startsWith(x) && y.length - x.length <= 2);
};
export const sharesWith = (a: Iterable<string>, b: Iterable<string>): boolean =>
  [...a].some((x) => [...b].some((y) => x.length > 2 && alike(x, y)));
/** Columns whose heading was said: "her next shift", "the fee". */
export const columnsIn = (text: string, t: Table): Column[] => {
  const said = stems(text);
  const own = (c: Column) => stems(c.name.replace(/\s*\([^)]*\)/, '')).filter((w) => w.length > 2);
  return t.columns.filter((c) => !isMail(c) && !personly(c) && own(c).length > 0 && own(c).every((w) => said.some((x) => alike(x, w))));
};
/** Something with a row of its own that is no person: an event, a course, a place. */
export function thingIn(
  text: string,
  tables: readonly Table[],
): { readonly table: Table; readonly row: number; readonly as: string; readonly column: Column } | undefined {
  const found = tables.flatMap((t) => {
    const k = kindColumn(t);
    const cols = t.columns.filter(
      (c) => (c === k || c === t.columns[0]) && (c.kind === 'words' || c.kind === 'name') && !personly(c) && !isMail(c),
    );
    // what several rows are is a sort of thing, not one of them
    return namedIn(text, t, cols)
      .filter((n) => n.rows.length === 1)
      .map((n) => ({ table: t, row: n.rows[0]!, as: n.as, column: n.column }));
  });
  return found.sort((a, b) => b.as.length - a.as.length)[0];
}
/** A record by the number it is known by. */
export function recordIn(
  text: string,
  tables: readonly Table[],
): { readonly table: Table; readonly column: Column; readonly row: number } | undefined {
  for (const t of tables) {
    const c = idColumn(t);
    if (c === undefined) continue;
    for (const v of c.says.values()) if (v.as.length >= 3 && inWords(v.as, text) >= 0) return { table: t, column: c, row: v.rows[0]! };
  }
  return undefined;
}

// ---- days ------------------------------------------------------------------------------------------------------------------------------

/** "on Friday" said with its day; every reader knows which one is meant. */
export function withDays(text: string, facts: Facts, today: number): string {
  if (figuresIn(text).some((f) => f.kind === 'date')) return text;
  return text
    .replace(
      /\b(?<!\b(?:every|each|last)\s)(next\s+)?(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b(?!s|['’]s|\s+\d)/i,
      (_m, next: string | undefined, d: string) => {
        const to = WEEK.findIndex((w) => w.toLowerCase() === d.toLowerCase());
        const wait = (to - new Date(today * 86_400_000).getUTCDay() + 7) % 7 || 7;
        const n = today + wait + (next !== undefined && wait < 3 ? 7 : 0);
        return `${WEEK[to]!} ${facts.add(WEEK[to]!, dayWords(n), { kind: 'day' })}`;
      },
    )
    .replace(/\btomorrow\b(?!['’])/i, () => `tomorrow, ${facts.add('Tomorrow', dayWords(today + 1), { kind: 'day' })}`);
}
export const soon = (today: number) => {
  const friday = today + ((5 - new Date(today * 86_400_000).getUTCDay() + 7) % 7 || 7);
  return [
    { say: `${weekday(today + 1)} ${dayWords(today + 1)}`, why: 'tomorrow', from: { kind: 'day' as const } },
    { say: `Friday ${dayWords(friday)}`, why: friday - today > 1 ? 'this Friday' : 'tomorrow', from: { kind: 'day' as const } },
    { say: `${weekday(today + 7)} ${dayWords(today + 7)}`, why: 'in a week', from: { kind: 'day' as const } },
    { say: dayWords(today + 14), why: 'in two weeks', from: { kind: 'day' as const } },
    { say: dayWords(today + 30), why: 'in 30 days', from: { kind: 'day' as const } },
  ].filter((x, i, a) => a.findIndex((y) => y.say === x.say) === i);
};
export const iso = isoOf;

// ---- documents -------------------------------------------------------------------------------------------------------------------------

export interface Line {
  readonly source: string;
  readonly heading: string;
  readonly text: string;
  /** Written as an item of a list. */
  readonly item: boolean;
}
export function linesOf(d: Doc): Line[] {
  const out: Line[] = [];
  let heading = '';
  const rows = d.text.split(/\n/);
  rows.forEach((raw, i) => {
    const s = raw.trim();
    if (s === '' || cellRow(s)) return;
    const h =
      /^#{1,6}\s+(.+?)\s*#*$/.exec(s)?.[1] ??
      (/^[^.!?:;]{3,60}$/.test(s) &&
      s.split(/\s+/).length <= 7 &&
      !/^[-*•\d]/.test(s) &&
      /^\p{Lu}/u.test(s) &&
      (rows[i + 1] ?? '').trim() === ''
        ? s
        : undefined);
    if (h !== undefined) {
      heading = h.replace(/[*_]/g, '');
      return;
    }
    const li = /^(?:[-*•‣◦☐□]|\d{1,2}[.)]|[a-z][.)])\s+(.+)$/i.exec(s);
    if (li !== null) out.push({ source: d.name, heading, text: li[1]!.replace(/\*\*|__/g, '').trim(), item: true });
    else
      for (const x of sentencesIn(s.replace(/\*\*|__/g, '')))
        if (x.trim().length > 3) out.push({ source: d.name, heading, text: x.trim(), item: false });
  });
  return out;
}
const cellRow = (s: string) => /^\|.*\|$/.test(s) || /^[-=|:\s]+$/.test(s);
export const nameStems = (name: string): string[] => stems(name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[_-]+/g, ' '));
/** The document that is named, by its own name. */
export const docIn = (text: string, docs: readonly Doc[]): Doc | undefined => {
  const said = new Set(stems(text));
  return docs
    .map((d) => ({ d, n: nameStems(d.name).filter((w) => w.length > 2 && !/^\d+$/.test(w)) }))
    .filter((x) => x.n.length > 0 && x.n.filter((w) => said.has(w)).length >= Math.max(1, Math.ceil(x.n.length / 2)))
    .sort((a, b) => b.n.filter((w) => said.has(w)).length - a.n.filter((w) => said.has(w)).length)[0]?.d;
};
/** Lines that are about just that: every word of it is in the line or stands over it. They are the document's own answer, not a guess. */
export function justAbout(text: string, docs: readonly Doc[], most: number): Line[] {
  const want = [...new Set(stems(text))].filter((w) => w.length > 2 || /\d/.test(w));
  if (want.length === 0) return [];
  const all = docs.flatMap(linesOf).slice(0, 4000);
  const has = (s: string, w: string) => stems(s).some((x) => alike(x, w));
  const own = all.filter((l) => want.every((w) => has(l.heading, w)));
  return (own.length > 0 ? own : all.filter((l) => want.every((w) => has(l.text, w) || has(l.heading, w)))).slice(0, most);
}
const ANSWERS: readonly (readonly [RegExp, RegExp])[] = [
  [/\b(?:hours?|opening|closing|times|when)\b/i, /\b\d{1,2}(?:[:.]\d\d)?\s?[ap]\.?m\b|\b\d{1,2}:\d\d\b/i],
  [/\b(?:pric\w+|costs?|fees?|charges?|how\s+much|rates?|pay)\b/i, /[₹$€£¥]\s?\d|\b\d[\d,.]*\s?%/],
  [/\b(?:call|reach|contact|address|phone|e-?mail)\b/i, /@|\+?\d[\d\s-]{8,}\d/],
];
const any = (s: ReadonlySet<string>, w: string) => s.has(w) || (w.length >= 4 && [...s].some((x) => alike(x, w)));
/** Sentences that say something about it, the closest first. A word that is in most of them says little. */
export function linesAbout(text: string, docs: readonly Doc[], most: number): Line[] {
  const want = [...new Set(stems(text))].filter((w) => w.length > 2);
  const all = docs
    .flatMap(linesOf)
    .slice(0, 4000)
    .map((l) => ({ l, s: new Set(stems(l.text)), h: new Set(stems(l.heading)) }));
  const often = new Map(want.map((w) => [w, all.filter((x) => any(x.s, w) || any(x.h, w)).length]));
  const worth = (w: string) => Math.log(1 + all.length / (1 + often.get(w)!));
  // "opening hours" is asked about with those words, and answered with a time
  const more = ANSWERS.filter(([ask]) => ask.test(text)).map(([, re]) => re);
  return all
    .map((x) => ({
      l: x.l,
      n: want.reduce(
        (n, w) => n + (any(x.s, w) ? worth(w) : any(x.h, w) ? worth(w) * 0.6 : 0),
        more.some((re) => re.test(x.l.text)) ? 2.5 : 0,
      ),
    }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .filter((x, _i, a) => x.n >= a[0]!.n * 0.5)
    .slice(0, most)
    .map((x) => x.l);
}
