/** ADR 0137 — what every page is made with: its facts, its blanks, and the rows of whoever it is about. */
import { stems } from '@xo/made-from';
import { type Column, type Table } from '@xo/pictures';
import type { Asked } from './ask.js';
import {
  cap,
  cell,
  dayColumn,
  idColumn,
  isMail,
  kindColumn,
  linesOf,
  low,
  namedIn,
  newest,
  oneOf,
  personly,
  rowFrom,
  shown,
  soon,
  stateColumn,
  type Who,
  type World,
} from './here.js';
import { addUp, Facts, openIn, type Blank, type Page, type Say } from './page.js';

export interface Options {
  /** The row it is about, where the person chose another. */
  readonly row?: number;
  /** Who it is for, where the person chose one of the names. */
  readonly who?: string;
  /** Rows that were left out are put in. */
  readonly all?: boolean;
}
export const NO_MORE = /\b(?:cancel|void|refund|return|reject|withdr[ae]w|declin|no[- ]show|deleted|duplicate)/i;
export const end = (s: string) => (/[.?!:]$/.test(s) ? s : `${s}.`);
export const sentence = (s: string) => end(cap(s.trim()));

export class Making {
  readonly facts = new Facts();
  readonly blanks: Blank[] = [];
  constructor(
    readonly a: Asked,
    readonly w: World,
    readonly o: Options,
  ) {}
  blank(label: string, say: readonly Say[] = []): string {
    if (!this.blanks.some((b) => b.label === label)) this.blanks.push({ label, say });
    return `[${label}]`;
  }
  /** A sentence to choose may hold a day to choose in turn. */
  day(label = 'the day'): string {
    return this.blank(label, soon(this.w.today));
  }
  value(t: Table, c: Column, row: number): string {
    return this.facts.add(c.name, shown(t, c, row), rowFrom(t, c, row));
  }
  page(p: Omit<Page, 'called' | 'facts' | 'blanks'> & { readonly called?: string }): Page {
    const text = addUp(p.text, this.w.tables[0]?.grouping ?? 'western')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    // a blank that no sentence uses yet is kept: one of the sentences to choose may bring it in
    const open = openIn([text, ...this.blanks.flatMap((b) => b.say.map((s) => s.say))].join('\n'));
    for (const l of open) if (!this.blanks.some((b) => b.label === l)) this.blanks.push({ label: l, say: [] });
    return { called: this.a.called, ...p, text, facts: this.facts.all, blanks: this.blanks.filter((b) => open.includes(b.label)) };
  }
}

const NOT = /\b(?:not|never|no\s+longer|isn['’]?t|aren['’]?t|wasn['’]?t|hasn['’]?t)\s+(?:\p{L}+\s+)?$/iu;
/** The rows of somebody the request is about: the list its words name, or the one that says the newest. */
interface Mine {
  readonly table: Table;
  readonly rows: readonly number[];
  /** Something of that list was said: it is what the page is about. */
  readonly meant: boolean;
  /** What was said of it that a sorting column holds, and whether it was said not to be so. */
  readonly said: readonly { readonly column: Column; readonly as: string; readonly rows: readonly number[]; readonly no: boolean }[];
}
export function rowsFor(m: Making, who: Who, fit: (t: Table) => boolean = () => true): Mine | undefined {
  const said = new Set(stems(m.a.text.replace(who.name, ' ')));
  const scored = who.rows
    .filter((r) => fit(r.table))
    .map((r) => {
      const t = r.table;
      const holds = (n: Mine['said'][number], i: number) => n.no !== n.rows.includes(i);
      const own = namedIn(
        m.a.text,
        t,
        t.columns.filter((c) => (c.kind === 'words' || c === idColumn(t)) && !personly(c) && !isMail(c)),
      ).map((n) => ({ ...n, no: NOT.test(m.a.text.slice(Math.max(0, n.at - 24), n.at)) }));
      // "his repair is ready", where a repair is one sort of job as well: what fits together, or what says how it stands, or the first that fits
      const state = stateColumn(t);
      // the number a record is known by names it, whatever else is said of it
      const sure = (n: Mine['said'][number]) => (n.column === idColumn(t) ? 2 : n.column === state ? 1 : 0);
      const some =
        [own, ...own.map((n) => [n]).sort((a, b) => sure(b[0]!) - sure(a[0]!))]
          .map((ns) => (ns.length === 0 ? [] : r.rows.filter((i) => ns.every((n) => holds(n, i)))))
          .find((rows) => rows.length > 0) ?? [];
      const name = stems(t.name).filter((w) => said.has(w)).length + t.stems.filter((w) => said.has(w)).length;
      return {
        table: t,
        rows: newest(t, some.length > 0 ? some : r.rows),
        said: own,
        meant: name > 0 || (own.length > 0 && some.length > 0),
        n: name * 3 + (own.length > 0 && some.length > 0 ? 4 : 0) + (dayColumn(t) !== undefined ? 1 : 0),
      };
    })
    .sort((a, b) => b.n - a.n || b.rows.length - a.rows.length);
  return scored[0];
}
/** The row in a few words: what it is of, its number and its day, but for what was said already. */
export const lineOf = (m: Making, t: Table, row: number, but = ''): string =>
  [kindColumn(t), idColumn(t), dayColumn(t)]
    // the day somebody wrote a row down says nothing to whoever it is about
    .filter(
      (c): c is Column =>
        c !== undefined &&
        cell(t, c, row) !== '' &&
        !but.toLowerCase().includes(shown(t, c, row).toLowerCase()) &&
        !/^(?:added|created|entered|logged)\b/i.test(c.name),
    ) // prettier-ignore
    .map((c) => m.value(t, c, row))
    .join(', ');
/** "Your next shift is on 29 December 2026": what the person named of the row, said as a sentence. */
export const saysOf = (m: Making, t: Table, row: number, columns: readonly Column[]): string[] =>
  columns
    .filter((c) => cell(t, c, row) !== '')
    .slice(0, 3)
    .map((c) => `Your ${low(c.name.replace(/\s*\([^)]*\)/, ''))} is ${c.kind === 'day' ? 'on ' : ''}${m.value(t, c, row)}.`);
/** Days, places and words of a row, a line each; its numbers are one tap away. */
export function aboutThing(m: Making, t: Table, row: number, but: Column): string[] {
  // whose row it is stays out; who teaches or leads it is part of it
  const own = t.columns.some(isMail);
  const shows = (c: Column) => c !== but && !isMail(c) && !(own && personly(c)) && cell(t, c, row) !== '';
  for (const c of t.columns) if (shows(c)) m.value(t, c, row);
  return t.columns
    .filter((c) => shows(c) && (c.kind === 'day' || c.kind === 'words' || c.kind === 'name') && c !== idColumn(t) && c !== stateColumn(t))
    .slice(0, 5)
    .map((c) => `${c.name}: ${m.value(t, c, row)}`);
}
export function pickOf(t: Table, rows: readonly number[], on: number): Page['pick'] {
  if (rows.length < 2) return undefined;
  return {
    label: `Which ${oneOf(t)}?`,
    on: String(on),
    say: rows.slice(0, 6).map((i) => ({
      id: `row:${i}`,
      label: [kindColumn(t), idColumn(t), dayColumn(t), stateColumn(t)]
        .filter((c): c is Column => c !== undefined)
        .map((c) => shown(t, c, i))
        .filter((s) => s !== '')
        .join(', '),
    })),
  };
}
export const sign = (m: Making, words = 'Kind regards,') =>
  `${words}\n${m.w.business !== undefined ? m.facts.add('The business', m.w.business, { kind: 'name' }) : m.blank('Your name')}`;

/** People to choose from where nobody was named: those of the newest rows. */
export function someone(w: World): Say[] {
  for (const t of w.tables) {
    const c = t.columns.find(personly);
    if (c === undefined || t.columns.every((x) => !isMail(x))) continue;
    const names = [
      ...new Set(
        newest(
          t,
          Array.from({ length: t.rows }, (_, i) => i),
        ).map((i) => cell(t, c, i)),
      ),
    ].filter((s) => s !== '');
    return names.slice(0, 8).map((n) => ({ say: n, why: `for ${n}` }));
  }
  return [];
}
/** A number or an address the documents give to reach the business by. */
export function reach(w: World): Say[] {
  const out: Say[] = [];
  for (const l of w.docs.flatMap(linesOf).slice(0, 3000))
    for (const x of l.text.matchAll(
      /(?<![\w.])(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?){2,4}\d{2,4}(?![\w-]|\.\d)|[\w.+-]+@[\w-]+\.[\w.]+\w/g,
    ))
      if (x[0].replace(/\D/g, '').length >= 9 || x[0].includes('@'))
        out.push({ say: x[0].trim(), why: l.source, from: { kind: 'text', source: l.source, sentence: l.text } });
  return out.filter((s, i) => out.findIndex((y) => y.say === s.say) === i).slice(0, 4);
}
export const pickIf = (p: Page['pick']) => (p === undefined ? {} : { pick: p });
