/**
 * ADR 0172 — a tracker somebody has already: a table that is pasted, a spreadsheet, or the page an assistant made, out of whose code the list is read. Nothing in
 * such a page is run: only lists of plain values are taken from it.
 */
import { DUE_NAME, ENDS, ORDER, STATE_NAME } from './lexicon/words.js';
import { LIMITS, type Field, type Found, type Stage, type Track } from './model.js';
import { cap, plural, rootsOf, singular, squash } from './names.js';
import { fieldFrom, SECRET, stagesFrom, stateOf, trackFrom, usualFor } from './read.js';
import { dayIn, EMAIL, figure, isDay, money, PHONE, valueFor } from './values.js';

export interface Rows {
  readonly name?: string;
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The stages a page named in the order it shows them. */
  readonly order?: readonly string[];
  /** Values a page works out as it runs: nothing is run, so they are missing. */
  readonly unread?: number;
  /** It stood as a table in the markup, and in no list of the code. */
  readonly markup?: true;
}
export interface Brought {
  readonly read: Found;
  readonly lines: readonly { readonly values: Readonly<Record<string, string>>; readonly stage?: string }[];
  /** Cells that could not be read as what their column is; they are kept as they were written. */
  readonly odd: number;
}
const tidy = (s: string): string => squash(s.replace(/\*\*|__|`/g, '').replace(/<br\s*\/?>/gi, ' '));
/** A table that stands in the text: Markdown, or cells with tabs, semicolons or commas between them. */
export function tableIn(text: string): (Rows & { readonly before: string }) | undefined {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const at = lines.findIndex(
    (l, i) => /^\s*\|?.*\|.*$/.test(l) && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1] ?? ''),
  );
  const cells = (l: string): string[] =>
    l
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split(/(?<!\\)\|/)
      .map((c) => tidy(c.replace(/\\\|/g, '|')));
  if (at >= 0) {
    const rows: string[][] = [];
    for (const l of lines.slice(at + 2)) {
      if (!l.includes('|')) break;
      rows.push(cells(l));
    }
    const title = lines.slice(0, at).reverse().find((l) => /^\s*#{1,4}\s+\S|^\s*\*\*.+\*\*\s*$/.test(l)); // prettier-ignore
    return { before: lines.slice(0, at).join('\n').trim(), head: cells(lines[at]!), rows, ...(title !== undefined ? { name: tidy(title.replace(/^\s*#+\s*/, '')) } : {}) }; // prettier-ignore
  }
  for (const sep of ['\t', ';', ',']) {
    const n = (l: string): number => split(l, sep).length;
    const i = lines.findIndex(
      (l, k) => n(l) >= 2 && n(lines[k + 1] ?? '') === n(l) && (sep === '\t' || n(lines[k + 2] ?? lines[k + 1]!) === n(l)),
    );
    if (i < 0) continue;
    const width = n(lines[i]!);
    const rows: string[][] = [];
    for (const l of lines.slice(i + 1)) {
      if (l.trim() === '') break;
      if (Math.abs(n(l) - width) > (sep === '\t' ? width : 0)) return undefined;
      rows.push(split(l, sep).map(tidy));
    }
    const head = split(lines[i]!, sep).map(tidy);
    // a sentence with commas is no table
    if (head.some((h) => h.split(' ').length > 5 || /[.!?]$/.test(h)) || (sep === ',' && (rows.length < 2 || width < 3))) continue;
    return { before: lines.slice(0, i).join('\n').trim(), head, rows };
  }
  return undefined;
}
function split(l: string, sep: string): string[] {
  const out: string[] = [];
  let [cur, open] = ['', false];
  for (let i = 0; i < l.length; i++) {
    const c = l[i]!;
    if (c === '"' && (open || cur.trim() === '')) {
      if (open && l[i + 1] === '"') {
        cur += '"';
        i++;
      } else open = !open;
    } else if (c === sep && !open) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  return [...out, cur];
}

// ---- out of a page's code --------------------------------------------------------------------------------------------------------------------

/** What stands for a value a page works out as it runs. */
const UNREAD = '\u0000';
type Plain = string | number | boolean | null | readonly Plain[] | { readonly [k: string]: Plain };
/** Reads a list or an object of plain values as JavaScript writes them. Anything else in it (a call, a name, a sum) ends the reading. */
class Literal {
  constructor(
    private readonly s: string,
    public i: number,
  ) {}
  /** A call, a name or a sum: passed over up to the next value, and counted. */
  private other(): Plain | undefined {
    let depth = 0;
    const from = this.i;
    for (; this.i < this.s.length && this.i - from < 400; this.i++) {
      const c = this.s[this.i]!;
      if (depth === 0 && (c === ',' || c === '}' || c === ']')) return this.i > from ? UNREAD : undefined;
      if (c === '"' || c === "'" || c === '`') {
        if (this.text() === undefined) return undefined;
        this.i--;
      } else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
      else if (c === ';' || (c === '=' && this.s[this.i + 1] === '>')) return undefined;
    }
    return undefined;
  }
  private skip(): void {
    for (;;) {
      const m = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(this.s.slice(this.i, this.i + 4_000));
      if (m === null) return;
      this.i += m[0].length;
    }
  }
  value(depth = 0): Plain | undefined {
    this.skip();
    const c = this.s[this.i];
    if (depth > 6 || c === undefined) return undefined;
    if (c === '[') {
      const out: Plain[] = [];
      this.i++;
      for (;;) {
        this.skip();
        if (this.s[this.i] === ']') return (this.i++, out);
        const v = this.value(depth + 1);
        if (v === undefined || out.length > 5_000) return undefined;
        out.push(v);
        this.skip();
        if (this.s[this.i] === ',') this.i++;
        else if (this.s[this.i] !== ']') return undefined;
      }
    }
    if (c === '{') {
      const out: Record<string, Plain> = Object.create(null) as Record<string, Plain>;
      this.i++;
      for (;;) {
        this.skip();
        if (this.s[this.i] === '}') return (this.i++, out);
        const q = this.s[this.i];
        let key: string | undefined;
        if (q === '"' || q === "'" || q === '`') key = this.text();
        else {
          const m = /^[\p{L}_$][\p{L}\p{N}_$]*|^\d+/u.exec(this.s.slice(this.i, this.i + 80));
          key = m?.[0];
          this.i += key?.length ?? 0;
        }
        this.skip();
        if (key === undefined || this.s[this.i] !== ':' || Object.keys(out).length > 60) return undefined;
        this.i++;
        const at = this.i;
        let v = this.value(depth + 1);
        if (v === undefined || !/^\s*(?:\/\/[^\n]*\n\s*)?[,}]/.test(this.s.slice(this.i, this.i + 200))) {
          this.i = at;
          v = this.other();
        }
        if (v === undefined) return undefined;
        out[key] = v;
        this.skip();
        if (this.s[this.i] === ',') this.i++;
        else if (this.s[this.i] !== '}') return undefined;
      }
    }
    if (c === '"' || c === "'" || c === '`') return this.text();
    const m = /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null|undefined|True|False|None)(?![\w$.(])/.exec(
      this.s.slice(this.i, this.i + 40),
    );
    if (m === null) return undefined;
    this.i += m[0].length;
    return /^true$/i.test(m[0]) ? true : /^false$/i.test(m[0]) ? false : /^[nu]/i.test(m[0]) ? null : Number(m[0]);
  }
  private text(): string | undefined {
    const q = this.s[this.i++]!;
    let out = '';
    for (; this.i < this.s.length; this.i++) {
      const c = this.s[this.i]!;
      if (c === q) return (this.i++, out);
      if (q === '`' && c === '$' && this.s[this.i + 1] === '{') return undefined;
      if (c === '\n' && q !== '`') return undefined;
      if (c === '\\') {
        const n = this.s[++this.i]!;
        if (n === 'u') {
          const h = /^\{?([0-9a-f]{4,6})\}?/i.exec(this.s.slice(this.i + 1, this.i + 9));
          if (h === null) return undefined;
          out += String.fromCodePoint(Math.min(0x10ffff, parseInt(h[1]!, 16)));
          this.i += h[0].length;
        } else out += ({ n: '\n', t: '\t', r: '' } as Record<string, string>)[n] ?? n;
      } else out += c;
      if (out.length > 20_000) return undefined;
    }
    return undefined;
  }
}
export const isCode = (text: string): boolean =>
  /<(?:!doctype html|html|script|body|div)\b/i.test(text) ||
  /\b(?:const|let|var|function|import|export)\s+[\w${]/.test(text) ||
  /^\s*[[{]\s*["{[]/.test(text) ||
  /^\s*[\w.]+\s*=\s*[[{]\s*[\n[{"']/m.test(text);
const NAME_OF: Readonly<Record<string, string>> = { desc: 'Description', qty: 'Quantity', assignee: 'Assigned to', dueDate: 'Due date', due: 'Due', createdAt: 'Created', updatedAt: 'Updated' }; // prettier-ignore
const spoken = (k: string): string => NAME_OF[k] ?? cap(k.replace(/[_-]+/g, ' ').replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').toLowerCase().trim()); // prettier-ignore
/** What a page calls its list where it has no name for it. */
const BARE = /^(?:|columns?|boards?|states?|items?|seeds?|rows?|cards?|records?|entries|entry|values?|list|lists|array|result|store|db)$/i;
/** The list a page keeps: the longest list of things that have the same few words written about each. */
export function listInCode(text: string): Rows | undefined {
  if (text.length > LIMITS.chars * 5) return undefined;
  const lists: { rows: Readonly<Record<string, Plain>>[]; key?: string; whole?: true }[] = [];
  const names: string[][] = [];
  const keyed = new Map<string, string>();
  const seen = new Set<number>();
  const visit = (v: Plain, key?: string): void => {
    // columns that hold their cards: which one a card is in is where it stands
    const groups = columnsOf(v);
    if (groups !== undefined) {
      names.push(groups.map((g) => g.name));
      lists.push({
        rows: groups.flatMap((g) => g.rows.map((x) => ({ ...x, Status: g.name }))),
        whole: true,
        ...(key !== undefined ? { key } : {}),
      });
      return;
    }
    if (Array.isArray(v)) {
      const o = v.filter((x): x is Readonly<Record<string, Plain>> => typeof x === 'object' && x !== null && !Array.isArray(x));
      if (o.length >= 1 && o.length === v.length) lists.push({ rows: o, ...(key !== undefined ? { key } : {}) });
      if (v.length >= 2 && v.every((x) => typeof x === 'string' && x.length <= 40)) names.push(v as string[]);
      // the names of the stages, as a list of { id, title }
      const t = o.map((x) => x['title'] ?? x['label'] ?? x['name']);
      if (
        o.length >= 2 &&
        o.length <= LIMITS.stages &&
        t.every((x) => typeof x === 'string') &&
        t.filter((x) => stateOf(x as string) !== undefined).length >= t.length * 0.6
      ) {
        names.push(t as string[]);
        o.forEach((x, i) => (['id', 'key', 'value'] as const).forEach((k) => typeof x[k] === 'string' && keyed.set(x[k], t[i] as string)));
      }
      o.forEach((x) => Object.entries(x).forEach(([k, y]) => typeof y === 'object' && y !== null && visit(y, k)));
    } else if (typeof v === 'object' && v !== null) {
      // { new: "New", quoted: "Quote sent" }: how the stages are called
      const l = Object.entries(v).filter((x): x is [string, string] => typeof x[1] === 'string' && x[1].length <= 40);
      if (
        l.length >= 3 &&
        l.length === Object.keys(v).length &&
        l.length <= LIMITS.stages &&
        l.filter((x) => stateOf(x[1]) !== undefined).length >= l.length * 0.6
      ) {
        names.push(l.map((x) => x[1]));
        l.forEach(([k, x]) => keyed.set(k, x));
      }
      for (const [k, y] of Object.entries(v)) if (typeof y === 'object' && y !== null) visit(y, k);
    }
  };
  const re = /[[{]/g;
  let steps = 0;
  for (let m = re.exec(text); m !== null && steps < 20_000; m = re.exec(text)) {
    steps++;
    if (seen.has(m.index) || !/^[[{]\s*(?:[[{"'`\]]|\/[/*]|[\p{L}_$][\p{L}\p{N}_$]*\s*:|\d)/u.test(text.slice(m.index, m.index + 200)))
      continue;
    const l = new Literal(text, m.index);
    const v = l.value();
    if (v === undefined) continue;
    const before =
      /(?:const|let|var)\s+\[?\s*([\w$]+)[^=]*=\s*(?:(?:React\.)?useState\s*(?:<[^>]*>)?\s*\(\s*(?:\(\)\s*=>\s*)?)?(?:\(?\s*)?$/.exec(
        text.slice(Math.max(0, m.index - 120), m.index),
      );
    visit(v, before?.[1]);
    re.lastIndex = l.i;
  }
  const size = (l: (typeof lists)[number]): number => {
    const keys = Object.keys(l.rows[0]!).filter((k) => typeof l.rows[0]![k] !== 'object');
    // what draws the page is a list too: colours, icons, tabs
    const plain = keys.filter(
      (k) => !/^(?:id|key|color|colour|icon|bg|class(?:Name)?|href|path|emoji|width|height|x|y|component|onClick|label|value)$/i.test(k),
    );
    const told = l.rows.reduce(
      (n, x) => n + plain.filter((k) => x[k] !== null && x[k] !== undefined && x[k] !== '' && x[k] !== UNREAD).length,
      0,
    );
    return plain.length < 2 || told < l.rows.length ? 0 : told * (l.whole === true ? 2 : 1);
  };
  const best = lists.filter((l) => size(l) > 0).sort((a, b) => size(b) - size(a))[0];
  if (best === undefined) return tableInMarkup(text);
  const keys = [...new Set(best.rows.flatMap((r) => Object.keys(r)))]
    .filter((k) => !/^(?:id|key|_id|uuid|color|colour|icon|avatar|image|img|photo|emoji|class(?:Name)?)$/i.test(k))
    .slice(0, LIMITS.fields + 2);
  const plainWords = (s: string): string =>
    /^[a-z]+(?:[_-][a-z]+)+$/i.test(s) ? s.replace(/[_-]+/g, ' ') : /^todo$/i.test(s) ? 'To do' : s;
  const show = (v: Plain | undefined): string =>
    v === undefined || v === null || v === UNREAD ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.filter((x) => typeof x !== 'object').join(', ') : typeof v === 'object' ? show(within(v as Readonly<Record<string, Plain>>)) : String(v); // prettier-ignore
  const unread = best.rows.reduce((n, x) => n + keys.filter((k) => x[k] === UNREAD).length, 0);
  const status = keys.find((k) => STATE_NAME.test(spoken(k)));
  const rows = best.rows.map((r) => keys.map((k) => (k === status ? (keyed.get(show(r[k])) ?? plainWords(show(r[k]))) : show(r[k]))));
  const used = new Set(status === undefined ? [] : rows.map((r) => r[keys.indexOf(status)]!.toLowerCase()));
  const order = names.filter((n) => n.filter((x) => used.has(x.toLowerCase())).length >= Math.max(1, used.size * 0.6) && n.length <= LIMITS.stages && n.length >= 2).sort((a, b) => b.length - a.length)[0]; // prettier-ignore
  const title = /<title>\s*([^<]{2,60}?)\s*<\/title>/i.exec(text)?.[1] ?? /<h1[^>]*>\s*([^<{]{2,60}?)\s*<\/h1>/i.exec(text)?.[1];
  return { head: keys.map(spoken), rows, ...(title !== undefined ? { name: named(title) } : best.key !== undefined && !BARE.test(named(spoken(best.key))) ? { name: named(spoken(best.key)) } : {}), ...(order !== undefined ? { order } : {}), ...(unread > 0 ? { unread } : {}) }; // prettier-ignore
}
/** What a thing in a thing is called: { name: "Kim" }. */
const within = (o: Readonly<Record<string, Plain>>): Plain | undefined => o['name'] ?? o['title'] ?? o['label'] ?? o['email'];
/** { todo: { title, cards: [] }, … }, [{ name, items: [] }, …] and { "To do": [], Doing: [] }. */
function columnsOf(v: Plain): { readonly name: string; readonly rows: Readonly<Record<string, Plain>>[] }[] | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const cards = (x: Plain | undefined): Readonly<Record<string, Plain>>[] | undefined =>
    Array.isArray(x) && x.every((y) => typeof y === 'object' && y !== null && !Array.isArray(y)) ? (x as Readonly<Record<string, Plain>>[]) : undefined; // prettier-ignore
  const all: [string, Plain][] = Array.isArray(v) ? v.map((x, i) => [String(i), x as Plain]) : Object.entries(v);
  if (all.length < 2 || all.length > LIMITS.stages) return undefined;
  const out = all.flatMap(([k, x]) => {
    const own = Array.isArray(v) ? undefined : cards(x);
    if (own !== undefined) return [{ name: cap(k.replace(/([\p{Ll}])(\p{Lu})/gu, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()), rows: own }]; // prettier-ignore
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return [];
    const o = x as Readonly<Record<string, Plain>>;
    const held = Object.values(o).filter((y) => cards(y) !== undefined);
    const name = [o['title'], o['name'], o['label']].find((y) => typeof y === 'string') as string | undefined;
    return held.length === 1 && name !== undefined ? [{ name: cap(name), rows: cards(held[0])! }] : [];
  });
  const known = out.filter((g) => stateOf(g.name) !== undefined).length;
  return out.length === all.length && out.some((g) => g.rows.length > 0) && known >= out.length * 0.5 ? out : undefined;
}
/** A table that stands in a page's markup. */
function tableInMarkup(text: string): Rows | undefined {
  const plain = (x: string): string => tidy(x.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')); // prettier-ignore
  let best: Rows | undefined;
  for (const m of text.slice(0, LIMITS.chars * 5).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...m[1]!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((x) => [...x[1]!.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((y) => plain(y[1]!))); // prettier-ignore
    const head = rows[0];
    if (head === undefined || head.length < 2 || rows.length < 2 || rows.flat().some((x) => /[{}]/.test(x))) continue;
    if (best === undefined || rows.length - 1 > best.rows.length) best = { head, rows: rows.slice(1) };
  }
  const title = /<title>\s*([^<]{2,60}?)\s*<\/title>/i.exec(text)?.[1] ?? /<h1[^>]*>\s*([^<{]{2,60}?)\s*<\/h1>/i.exec(text)?.[1];
  return best === undefined ? undefined : { ...best, markup: true, ...(title !== undefined ? { name: named(title) } : {}) };
}
const named = (s: string): string =>
  cap(tidy(s).replace(/&amp;/g, '&').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '').replace(/^(?:initial|default|sample|my|the|our)\s+/i, '').replace(/\s*(?:[-–|:]\s*)?\b(?:tracker|board|dashboard|manager|app|log|tracking|kanban|data|list)$/i, '').trim()); // prettier-ignore

// ---- rows into lines -------------------------------------------------------------------------------------------------------------------------

const share = (l: readonly string[], f: (v: string) => boolean): number => (l.length === 0 ? 0 : l.filter(f).length / l.length);
/** What a column is: by its name, and by what stands in it. */
function columnOf(name: string, cells: readonly string[], today: string): Omit<Field, 'id'> {
  const f = fieldFrom(name === '' ? 'Column' : name);
  const { stages: _s, added: _a, ...rest } = f ?? { name: cap(name), kind: 'text' as const, stages: undefined, added: undefined };
  const own: Omit<Field, 'id'> = rest;
  const v = cells.filter((c) => c !== '');
  if (v.length === 0) return own;
  const num = (c: string): boolean => figure(c) !== undefined || (money(c) !== undefined && c.length < 16);
  if (share(v, (c) => isDay(c) || (c.length <= 24 && !num(c) && dayIn(c, today) !== undefined)) >= 0.8)
    return own.kind === 'date' ? own : { name: own.name, kind: 'date' };
  if (share(v, num) >= 0.9 && !/\b(?:phone|number|no|id|code|zip|post ?code)\b/i.test(name)) {
    const sign = v.map((c) => /[£$€₹]/.exec(c)?.[0]).find((x) => x !== undefined);
    return { name: own.name, kind: 'number', ...(own.unit !== undefined ? { unit: own.unit } : sign !== undefined ? { unit: sign } : {}) };
  }
  if (share(v, (c) => EMAIL.test(c) || PHONE.test(c)) >= 0.8) return { name: own.name, kind: 'contact' };
  if (share(v, (c) => /^(?:yes|no|true|false|y|n|✓|✗|x|✅|❌)$/i.test(c)) >= 0.95) return { name: own.name, kind: 'yes_no' };
  // "Contact" with a name in it is who
  if (own.kind === 'contact') return share(v, (c) => EMAIL.test(c) || PHONE.test(c)) >= 0.4 ? own : { name: own.name, kind: 'person' };
  // by its name a figure or a day, and it is not one
  const fits =
    own.kind === 'number'
      ? share(v, num)
      : own.kind === 'date'
        ? share(v, (c) => dayIn(c, today) !== undefined)
        : own.kind === 'yes_no'
          ? 0
          : 1;
  if (fits < 0.6) return { name: own.name, kind: 'text' };
  const kinds = [...new Set(v.map((c) => c.toLowerCase()))];
  if (own.kind === 'text' && v.length >= 5 && kinds.length <= Math.min(8, v.length / 2) && v.every((c) => c.length <= 30)) return { name: own.name, kind: 'choice', choices: [...new Set(v)].slice(0, LIMITS.choices) }; // prettier-ignore
  if (own.kind === 'choice') return { ...own, choices: [...new Set([...(own.choices ?? []).filter((c) => kinds.includes(c.toLowerCase()) || kinds.every((k) => own.choices!.some((x) => x.toLowerCase() === k))), ...v])].slice(0, LIMITS.choices) }; // prettier-ignore
  return own;
}
/** The rows of a table for a tracker that is there already, where at least half of its columns are known by their names. */
export function rowsFor(
  r: Rows,
  t: Track,
  today: string,
): { readonly lines: Brought['lines']; readonly left: readonly string[] } | undefined {
  const roots = (s: string): string => rootsOf(s).join(' ');
  const at = t.stages.length === 0 ? -1 : r.head.findIndex((h) => STATE_NAME.test(squash(h)));
  const used = new Set<string>();
  const to = r.head.map((h, i) => {
    if (i === at) return undefined;
    const f = t.fields.find((x) => !used.has(x.id) && x.name.toLowerCase() === squash(h).toLowerCase()) ?? t.fields.find((x) => !used.has(x.id) && roots(h) !== '' && roots(x.name) === roots(h)); // prettier-ignore
    if (f !== undefined) used.add(f.id);
    return f;
  });
  if (used.size === 0 || used.size + (at >= 0 ? 1 : 0) < r.head.length / 2) return undefined;
  const lines = r.rows.flatMap((x) => {
    const values: Record<string, string> = {};
    to.forEach((f, i) => {
      const c = tidy(x[i] ?? '');
      const v = f === undefined || c === '' ? undefined : valueFor(f, c, today);
      if (v !== undefined && 'value' in v) values[f!.id] = v.value;
    });
    const said = at < 0 ? '' : tidy(x[at] ?? '');
    const s = t.stages.find((y) => y.name.toLowerCase() === said.toLowerCase()) ?? (stateOf(said) === undefined ? undefined : t.stages.find((y) => stateOf(y.name) === stateOf(said))); // prettier-ignore
    return Object.keys(values).length === 0 ? [] : [{ values, ...(s !== undefined ? { stage: s.id } : {}) }];
  });
  return lines.length === 0 ? undefined : { lines, left: r.head.filter((h, i) => i !== at && to[i] === undefined && h !== '') };
}
/** The rows of a list as a tracker with its lines. */
export function bringIn(r: Rows, today: string, name?: string): Brought | undefined {
  const width = r.head.length;
  const rows = r.rows.map((x) => Array.from({ length: width }, (_y, i) => tidy(x[i] ?? ''))).filter((x) => x.some((c) => c !== ''));
  if (width === 0 || rows.length === 0) return undefined;
  const column = (i: number): string[] => rows.map((x) => x[i]!);
  // the column that says where each has got to
  const at = r.head.findIndex((h, i) => {
    const v = [...new Set(column(i).filter((c) => c !== '').map((c) => c.toLowerCase()))]; // prettier-ignore
    return (
      v.length >= 1 &&
      v.length <= LIMITS.stages &&
      (STATE_NAME.test(squash(h)) ||
        (v.length >= 2 &&
          share(v, (c) => stateOf(c) !== undefined) >= 0.75 &&
          !/\?$/.test(h) &&
          share(v, (c) => /^(?:yes|no|in|out|low|high)$/i.test(c)) < 0.5))
    );
  });
  const keep = r.head.map((_h, i) => i).filter((i) => i !== at && (r.head[i] !== '' || column(i).some((c) => c !== '')) && !/^(?:#|no\.?|nr\.?|id|row)$/i.test(r.head[i]!) && !SECRET.test(r.head[i]!)).slice(0, LIMITS.fields); // prettier-ignore
  // two columns called alike stay two
  const taken = new Map<string, number>();
  const base = keep.map((i) => {
    const f = columnOf(r.head[i]!, column(i), today);
    const n = (taken.get(f.name.toLowerCase()) ?? 0) + 1;
    taken.set(f.name.toLowerCase(), n);
    return n === 1 ? f : { ...f, name: `${f.name} ${n}` };
  });
  const seen = new Map<string, string>();
  if (at >= 0) for (const c of column(at)) if (c !== '' && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  const known = [...seen.values()];
  const place = (s: string): number => {
    const i = ORDER.indexOf(stateOf(s) ?? 'doing');
    return i < 0 ? 9 : i;
  };
  const inOrder = r.order !== undefined ? [...r.order, ...known.filter((k) => !r.order!.some((o) => o.toLowerCase() === k.toLowerCase()))] : [...known].sort((a, b) => place(a) - place(b)); // prettier-ignore
  const ends = (s: string): boolean => ENDS.has(stateOf(s) ?? 'doing');
  const stages: Stage[] =
    at < 0
      ? []
      : stagesFrom(
          inOrder.map((s) => (r.order === undefined && ends(s) && !inOrder.slice(inOrder.indexOf(s)).some((x) => !ends(x)) ? `${s}.` : s)),
        );
  // "Lead tracker" holds leads
  const lead = squash(r.head[0] ?? '');
  const given =
    name ??
    r.name ??
    (lead.split(' ').length < 3 &&
    usualFor(lead).id !== 'plain' &&
    !r.head.slice(1).some((h) => /^(?:item|product|article|service|problem|what|issue|order)s?$/i.test(squash(h)))
      ? plural(singular(lead))
      : undefined);
  const lastWord = given?.split(' ').at(-1) ?? '';
  const title = given !== undefined && usualFor(given).id !== 'plain' && !/^(?:lending|borrowing)$/i.test(lastWord) && singular(lastWord) === lastWord.toLowerCase() && !/^(?:pipeline|calendar|schedule|plan|diary|care|stock|inventory|equipment|maintenance|content|hiring|spending|search|insurance)$/i.test(lastWord) ? plural(given) : given; // prettier-ignore
  const usual = usualFor(`${title ?? ''} ${r.head.join(' ')}`);
  const read = trackFrom({
    ...(title !== undefined && title !== '' ? { name: title } : {}),
    fields: base,
    stages,
    usual: usualFor(title ?? '').id === 'plain' ? usual : usualFor(title!),
  });
  // "Date", and nearly all of them are over: when it was, and not by when
  const due = read.fields.findIndex((f) => f.due === true);
  if (due >= 0 && !DUE_NAME.test(read.fields[due]!.name)) {
    const v = column(keep[due - (read.fields.length - base.length)] ?? 0)
      .map((x) => dayIn(x, today)?.day ?? (isDay(x) ? x : ''))
      .filter((x) => x !== '');
    if (v.filter((x) => x < today).length > v.length / 2) {
      const { due: _d, ...f } = read.fields[due]!;
      return bringLines({ ...read, fields: read.fields.map((x, i) => (i === due ? f : x)) });
    }
  }
  return bringLines(read);
  function bringLines(read: Found): Brought {
    // the first column may have been put before it
    const shift = read.fields.length - base.length;
    let odd = 0;
    const lines = rows.map((x) => {
      const values: Record<string, string> = {};
      keep.forEach((i, k) => {
        const f = read.fields[k + shift];
        const c = x[i]!;
        if (f === undefined || c === '') return;
        const v = valueFor(f, c, today);
        if ('value' in v) values[f.id] = v.value;
        else odd++;
      });
      const s = at < 0 ? undefined : read.stages.find((y) => y.name.toLowerCase() === cap(x[at]!).toLowerCase());
      const stage = s ?? (x[at] === '' || at < 0 ? read.stages[0] : undefined);
      return { values, ...(stage !== undefined ? { stage: stage.id } : {}) };
    });
    return { read, lines, odd: odd + (r.unread ?? 0) };
  }
}
