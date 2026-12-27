/**
 * ADR 0144 — the lines a paper lists: what was bought, what was paid, each with its figures. A table with a head gives its own columns; one
 * without a head (a till receipt) is lines that each end in an amount. What stands under them (a total) is no line.
 */
import { UNDER_A_LIST } from './lexicon/called.js';
import { labelLike } from './facts.js';
import { says, type Known, type Read } from './match.js';
import type { Row } from './pile.js';
import { norm, wantOf, type Want } from './want.js';
import { spotOf, type Cell, type Line, type Placed, type Spot } from './page.js';
import { foundIn, type Kind } from './values.js';

export interface LineCell {
  readonly text: string;
  readonly value: string | number;
  readonly kind: Kind;
  readonly spot: Spot;
  readonly blurred?: true;
}
export interface Listed {
  readonly columns: readonly { readonly title: string; readonly kind: Kind | 'any' }[];
  readonly rows: readonly (readonly (LineCell | undefined)[])[];
}
const UNDER = UNDER_A_LIST;
const NUMBER = new Set<Kind>(['money', 'number', 'percent']);

const cellOf = (words: readonly Placed[], page: number, picture: boolean): LineCell => {
  const text = words.map((w) => w.text).join(' ');
  const f = foundIn(text, { picture }).filter((x) => x.kind !== 'name' && x.kind !== 'code');
  const main = f.find((x) => x.to - x.from >= text.length * 0.7);
  return {
    text,
    value: main?.value ?? text,
    kind: main?.kind ?? 'text',
    spot: spotOf(words, page),
    ...(words.some((w) => w.sure < 0.6 || w.mended === true) ? { blurred: true as const } : {}),
  };
};
const middleOf = (c: { l: number; r: number }) => (c.l + c.r) / 2;

const aligned = (c: Cell, h: Cell, tall: number) =>
  Math.min(Math.abs(c.l - h.l), Math.abs(c.r - h.r), Math.abs(middleOf(c) - middleOf(h))) < tall * 1.6 ||
  (c.l > h.l - tall && c.r < h.r + tall);
/** A thing, how many of it, the price of one, and what they come to: the sum itself says that this is a line of a list. */
function provenBy(line: Line, picture: boolean): { readonly many: number; readonly each: number } | undefined {
  const n = line.cells.map((c) => {
    const f = foundIn(c.text, { picture }).find((x) => (x.kind === 'money' || x.kind === 'number') && x.to - x.from >= c.text.length * 0.6);
    return f === undefined ? undefined : Number(f.value);
  });
  const all = n.at(-1);
  if (all === undefined || n[0] !== undefined) return undefined;
  for (let i = 1; i < n.length - 1; i++)
    for (let j = 1; j < n.length - 1; j++)
      if (
        i !== j &&
        n[i] !== undefined &&
        n[j] !== undefined &&
        Number.isInteger(n[i]) &&
        n[i]! > 0 &&
        Math.abs(n[i]! * n[j]! - all) < 0.011
      )
        // "1 at 16.50": either could be how many, and the price stands nearer the amount
        if (i < j || !Number.isInteger(n[j])) return { many: i, each: j };
  return undefined;
}
/** "3 × 4.20" on a line of its own: how many of the thing above it. */
const TIMES = /^(\d{1,4})\s*[x×*@]\s*\D{0,3}[\d.,]+/iu;
interface Shape {
  readonly heads: readonly Cell[] | undefined;
  readonly body: readonly Line[];
  readonly more: ReadonlyMap<Line, readonly Line[]>;
}
/** Which cell of a line stands in which column: the column whose left, right or middle it shares, and never two in one. */
function placed(line: Line, cols: readonly { l: number; r: number }[], tall: number): (Cell | undefined)[] {
  const out: (Cell | undefined)[] = cols.map(() => undefined);
  const pairs = line.cells.flatMap((c) =>
    cols.map((k, i) => {
      const inside = Math.min(c.r, k.r) - Math.max(c.l, k.l);
      const off = Math.min(Math.abs(c.l - k.l), Math.abs(c.r - k.r), Math.abs(middleOf(c) - middleOf(k)));
      return { c, i, d: inside > 0 ? off * 0.5 : off + tall };
    }),
  );
  const used = new Set<Cell>();
  for (const p of pairs.sort((a, b) => a.d - b.d)) {
    if (used.has(p.c) || out[p.i] !== undefined || p.d > tall * 9) continue;
    out[p.i] = p.c;
    used.add(p.c);
  }
  return out;
}

function shapes(k: Known): Shape[] {
  const { lines, tall } = k.laid;
  const picture = k.laid.from === 'picture';
  const out: Shape[] = [];
  const figures = (l: Line) =>
    l.cells.filter((c) => foundIn(c.text, { picture }).some((f) => NUMBER.has(f.kind) || f.kind === 'date' || f.kind === 'code')).length;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const under = lines[i + 1];
    // a head: names only, over lines with about as many cells that hold figures
    if (
      line.cells.length >= 2 &&
      under !== undefined &&
      under.page === line.page &&
      line.cells.every((c) => labelLike(c.text, { picture }) || /^[#№%]$|^(?:qty|no\.?|code)$/i.test(c.text)) &&
      under.t - line.b < tall * 2.4
    ) {
      const body: Line[] = [];
      const more = new Map<Line, Line[]>();
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j]!;
        const before = body.at(-1) ?? line;
        if (l.page !== line.page || l.t - before.b > tall * 3) break;
        if (UNDER.test(l.cells[0]!.text)) break;
        if (l.cells.length >= Math.max(2, line.cells.length - 1) && figures(l) > 0) body.push(l);
        else if (body.length > 0 && l.cells.length === 1 && l.cells[0]!.r < line.cells.at(-1)!.l && l.t - before.b < tall * 0.9)
          more.set(before, [...(more.get(before) ?? []), l]);
        else if (
          body.length > 0 &&
          l.cells.length >= 2 &&
          figures(l) > 0 &&
          l.cells.every((c) => line.cells.some((h) => aligned(c, h, tall)))
        )
          body.push(l);
        else break;
      }
      if (body.length >= 1 && line.cells.length >= 3 && (body.length >= 2 || figures(body[0]!) >= 2)) {
        out.push({ heads: line.cells, body, more });
        i = lines.indexOf(body.at(-1)!) + 1;
        continue;
      }
    }
    // no head: something, then an amount at the same right edge, several times
    const last = line.cells.at(-1)!;
    const amount = (c: Cell) =>
      foundIn(c.text, { picture }).some((f) => (f.kind === 'money' || f.kind === 'number') && f.to - f.from >= c.text.length * 0.6);
    if (line.cells.length >= 2 && amount(last) && !UNDER.test(line.cells[0]!.text)) {
      const body: Line[] = [line];
      const more = new Map<Line, Line[]>();
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j]!;
        const before = body.at(-1)!;
        const c = l.cells.at(-1)!;
        const near = [...(more.get(before) ?? [])].at(-1) ?? before;
        if (l.page !== line.page || l.t - near.b > tall * 2.2 || UNDER.test(l.cells[0]!.text)) break;
        if (l.cells.length === line.cells.length && amount(c) && Math.abs(c.r - last.r) < tall * 1.5) body.push(l);
        else if (l.cells.length === 1 && l.t - near.b < tall * 0.9) more.set(before, [...(more.get(before) ?? []), l]);
        else break;
      }
      // names each with one figure ("Income tax 210.00") are a list only where they are many, and no more are named by the paper as such
      const times = [...more.values()].flat().some((l) => TIMES.test(l.cells[0]!.text));
      if ((body.length >= 2 && (line.cells.length >= 3 || body.length >= 3)) || times || provenBy(line, picture) !== undefined) {
        out.push({ heads: undefined, body, more });
        i = lines.indexOf(body.at(-1)!) + 1;
        continue;
      }
    }
    i++;
  }
  return out;
}

const NAMES: Partial<Record<Kind, string>> = {
  date: 'Date',
  money: 'Amount',
  number: 'Number',
  percent: 'Rate',
  code: 'Code',
  text: 'What',
};
/** The lines of the paper that belong to a list on it: their words are no names of anything about the paper itself. */
export const inLists = (k: Known): ReadonlySet<number> =>
  new Set(shapes(k).flatMap((s) => (s.body.length > 1 ? s.body.flatMap((l) => l.cells.map((c) => c.line)) : [])));
export function linesOf(k: Known): Listed | undefined {
  const picture = k.laid.from === 'picture';
  const all = shapes(k);
  // the longest list is the one that is meant; a head makes it surer
  const weight = (s: Shape) =>
    s.body.length * (s.heads !== undefined ? 1.5 : 1) +
    (s.body.some((l) => foundIn(l.cells.at(-1)!.text, { picture }).some((f) => f.kind === 'money')) ? 1 : 0);
  const best = all.filter((s) => s.body.length > 1 || s.more.size > 0 || all.length === 1).sort((a, b) => weight(b) - weight(a))[0];
  if (best === undefined) return undefined;
  const { tall } = k.laid;
  // a list that goes on over the page has the same head again, or none
  if (best.heads !== undefined) {
    const parts = all.filter(
      (s) =>
        s.heads !== undefined &&
        s.heads.length === best.heads!.length &&
        s.heads.map((c) => c.text).join('|') === best.heads!.map((c) => c.text).join('|'),
    );
    parts.sort((a, b) => a.body[0]!.cells[0]!.line - b.body[0]!.cells[0]!.line);
    const rows = parts.flatMap((s) =>
      s.body.map((l) => {
        const at = placed(l, s.heads!, tall);
        const extra = s.more.get(l)?.flatMap((x) => x.cells.flatMap((c) => c.words)) ?? [];
        return at.map((c, i) => {
          if (c === undefined) return undefined;
          return cellOf([...c.words, ...(i === textColumn(s) ? extra : [])], c.page, picture);
        });
      }),
    );
    return { columns: best.heads.map((c, i) => ({ title: c.text.replace(/[:：]$/, ''), kind: kindOf(rows.map((r) => r[i])) })), rows };
  }
  // figures of two sorts under each other ("units used 287", "charge 12.40"): the amounts are the list
  const money = best.body.filter((l) => foundIn(l.cells.at(-1)!.text, { picture }).some((f) => f.kind === 'money'));
  const body = money.length >= 2 ? money : best.body;
  const cols = body.reduce(
    (a, l) => l.cells.map((c, i) => ({ l: Math.min(a[i]?.l ?? c.l, c.l), r: Math.max(a[i]?.r ?? c.r, c.r) })),
    [] as { l: number; r: number }[],
  );
  const rows = body.map((l) => l.cells.map((c) => cellOf(c.words, c.page, picture)));
  let columns = cols.map((_, i) => ({ title: '', kind: kindOf(rows.map((r) => r[i])) }));
  columns = columns.map((c) => ({ ...c, title: NAMES[c.kind as Kind] ?? 'What' }));
  // of two amounts on a line the last is what it comes to, and the one before it is the price of one
  const [a, b] = columns.flatMap((c, i) => (c.kind === 'money' ? [i] : [])).slice(-2);
  if (b !== undefined) columns[a!] = { ...columns[a!]!, title: 'Price each' };
  const proofs = body.flatMap((l) => provenBy(l, picture) ?? []);
  if (proofs.length >= body.length * 0.6) {
    const p = proofs[0]!;
    if (columns[p.many]?.kind !== 'text') columns[p.many] = { ...columns[p.many]!, title: 'Quantity' };
    columns[p.each] = { ...columns[p.each]!, title: 'Price each' };
  }
  // "2 Oat latte", or "3 × 4.20" on the line under it: how many
  const many = body.map((l) => {
    const front = /^(\d{1,3})\s+(?:x\s+)?(?=\p{L})/u.exec(l.cells[0]!.text);
    const below = (best.more.get(l) ?? []).flatMap((x) => {
      const m = TIMES.exec(x.cells[0]!.text);
      return m === null ? [] : [{ n: Number(m[1]), c: x.cells[0]! }];
    })[0];
    return front !== null
      ? { n: Number(front[1]), words: l.cells[0]!.words.slice(0, 1), page: l.page, cut: front[0].length }
      : below !== undefined
        ? { n: below.n, words: below.c.words.slice(0, 1), page: l.page, cut: 0 }
        : undefined;
  });
  if (many.filter((m) => m !== undefined).length >= rows.length * 0.6 && columns[0]?.kind === 'text') {
    const with_ = rows.map((r, i) => {
      const m = many[i];
      const [first, ...rest] = r;
      const what =
        m !== undefined && m.cut > 0 && first !== undefined
          ? { ...first, text: first.text.slice(m.cut), value: first.text.slice(m.cut) }
          : first;
      return [
        what,
        m === undefined ? undefined : { text: String(m.n), value: m.n, kind: 'number' as const, spot: spotOf(m.words, m.page) },
        ...rest,
      ];
    });
    return { columns: [columns[0]!, { title: 'Quantity', kind: 'number' }, ...columns.slice(1)], rows: with_ };
  }
  return { columns, rows };
}
const textColumn = (s: Shape): number => {
  const i = (s.heads ?? []).findIndex((c) => /descr|item|detail|product|article|what|service|particulars|name/i.test(c.text));
  return i < 0 ? 0 : i;
};
function kindOf(cells: readonly (LineCell | undefined)[]): Kind | 'any' {
  const n = new Map<Kind, number>();
  for (const c of cells) if (c !== undefined) n.set(c.kind, (n.get(c.kind) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'any';
}

export interface ListedAll {
  readonly columns: readonly { readonly title: string; readonly kind: Kind | 'any'; readonly want?: Want }[];
  readonly rows: readonly { readonly id: string; readonly line: number; readonly cells: readonly (LineCell | Read | undefined)[] }[];
}
const role = (title: string, kind: Kind | 'any', last: boolean): string => {
  const n = norm(title);
  if (/^(?:qty|quantity|hours qty|units|count|how many)$/.test(n)) return 'quantity';
  if (kind === 'money' && /\b(?:price|rate|each|unit)\b/.test(n)) return 'price';
  if (kind === 'money' && last) return 'amount';
  if (kind === 'text' && /^(?:item|items|description|details?|product|article|what|service|particulars|name|goods)$/.test(n)) return 'what';
  if (kind === 'date' && /^(?:date|day)$/.test(n)) return 'date';
  return n;
};
const ROLE_ASKED: Readonly<Record<string, RegExp>> = {
  quantity: /\b(?:quantit(?:y|ies)|qty|how many|number of|count|units?)\b/,
  price: /\b(?:unit price|price each|rate|price|cost each)\b/,
  amount: /\b(?:amounts?|totals?|costs?|prices?|values?|how much|sum)\b/,
  what: /\b(?:items?|what|descriptions?|products?|names?|it was|things?)\b/,
  date: /\b(?:dates?|when|day)\b/,
};
/** The lines of all the papers in one table; where there are several papers, each line says whose it is. */
export function listAll(known: readonly Known[], wants: readonly Want[], heads: (wants: readonly Want[]) => readonly Row[]): ListedAll {
  const lists = known.map((k) => ({ k, l: linesOf(k) }));
  const cols: { key: string; title: string; kind: Kind | 'any'; n: number }[] = [];
  const at = lists.map(({ l }) =>
    (l?.columns ?? []).map((c, i, all) => {
      const key = role(c.title, c.kind, !all.slice(i + 1).some((x) => x.kind === 'money'));
      const have = cols.find((x) => x.key === key);
      if (have === undefined) cols.push({ key, title: c.title, kind: c.kind, n: 1 });
      else have.n++;
      return key;
    }),
  );
  // a column that hardly any line has is a slip of one paper's layout
  const all = lists.reduce((n, { l }) => n + (l?.rows.length ?? 0), 0);
  const filled = new Map(
    cols.map((c) => [
      c.key,
      lists.reduce((n, { l }, p) => n + (l?.rows.filter((r) => r[at[p]!.indexOf(c.key)] !== undefined).length ?? 0), 0),
    ]),
  );
  let keep = lists.length > 1 ? cols.filter((c) => filled.get(c.key)! >= Math.max(2, all * 0.12)) : cols;
  const said = (w: Want, c: (typeof cols)[number]) => Math.max(says(w, c.title), ROLE_ASKED[c.key]?.test(norm(w.title)) === true ? 0.8 : 0);
  const paperWants: Want[] = [];
  if (wants.length > 0) {
    const chosen = new Set<string>();
    for (const w of wants) {
      const best = [...cols].filter((c) => !chosen.has(c.key)).sort((a, b) => said(w, b) - said(w, a))[0];
      if (best !== undefined && said(w, best) >= 0.5) chosen.add(best.key);
      else if (w.concept !== undefined) paperWants.push(w);
    }
    const what = cols.find((c) => c.key === 'what') ?? cols.find((c) => c.kind === 'text');
    keep = cols.filter((c) => chosen.has(c.key) || c === what);
  }
  // whose line it is matters as soon as there are two papers
  if (known.length > 1)
    for (const say of ['date', 'who sent it']) {
      const w = wantOf(say)!;
      if (!paperWants.some((x) => x.concept === w.concept) && !keep.some((c) => c.key === 'date' && w.concept === 'date'))
        paperWants.unshift(w);
    }
  const head = paperWants.length > 0 ? new Map(heads(paperWants).map((r) => [r.id, r.values])) : new Map<string, Row['values']>();
  return {
    columns: [
      ...paperWants.map((w) => ({ title: w.title, kind: w.kind, want: w })),
      ...keep.map((c) => ({ title: cased(c.title), kind: c.kind })),
    ],
    rows: lists.flatMap(({ k, l }, p) =>
      (l?.rows ?? []).map((r, line) => ({
        id: k.id,
        line,
        cells: [...paperWants.map((_, i) => head.get(k.id)?.[i]), ...keep.map((c) => r[at[p]!.indexOf(c.key)])],
      })),
    ),
  };
}
/** "DATE OF BIRTH" is written for a form, not for the head of a column. */
export const cased = (s: string): string => {
  const t = s.replace(/[\s:：.#]+$/, '').replace(/\s+/g, ' ');
  return (t === t.toUpperCase() && t.length > 3 ? t.toLowerCase() : t).replace(/^./, (x) => x.toUpperCase());
};
