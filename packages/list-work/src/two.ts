/** ADR 0139 — two lists: which columns are the same, which row is which, and what is different between them. */
import { alignColumns, type ColumnFact } from '@xo/understanding';
import { columnsOf, type Col, type List } from './list.js';
import type { LikeColumn, Pair } from './steps.js';
import { fold, readDay, spaced, type Order } from './values.js';
import { keyOf, pairWith } from './work.js';
import { usualDay } from './look.js';

export interface Aligned {
  /** The other list's column and the one of the first that holds the same. */
  readonly map: readonly Pair[];
  /** Columns only the other list has. */
  readonly extra: readonly string[];
}
const factsOf = (cols: readonly Col[]): ColumnFact[] =>
  cols.map((c) => ({
    header: c.name,
    key: c.name,
    dominant: c.is === 'id' ? 'identifier' : 'text',
    distinct: c.distinct,
    filled: c.filled,
    email: c.is === 'email' ? 1 : 0,
    date: c.is === 'day' ? 1 : 0,
    number: c.is === 'amount' ? 1 : 0,
  })) as unknown as ColumnFact[];
const valuesOf = (l: List, c: Col): Set<string> =>
  new Set(
    l.rows
      .filter((r) => r.no === undefined)
      .map((r) => keyOf(c.is, r.cells[c.k] ?? ''))
      .filter((v) => v !== ''),
  );

/** Headings that say one thing in other words. */
const SAID: readonly (readonly [RegExp, string])[] = [
  [/^(?:first|given|fore|christian)\s*names?$|^forename$/, 'first name'],
  [/^(?:last|family|sur)\s*names?$|^surname$/, 'last name'],
  [/^(?:dob|d\s?o\s?b|birth\s*(?:date|day)|date\s+of\s+birth|born(?:\s+on)?)$/, 'date of birth'],
  [/^(?:post\s*code|zip(?:\s*code)?|postal\s+code|pin(?:\s*code)?)$/, 'postcode'],
  [/^(?:qty|quantity|units|count|how\s+many|number\s+of\s+units)$/, 'quantity'],
  [/^(?:unit\s+price|price(?:\s+each)?|rate|cost\s+each|price\s+per\s+unit)$/, 'unit price'],
  [/^(?:full\s+name|name|contact(?:\s+name)?|customer(?:\s+name)?|client(?:\s+name)?|party(?:\s+name)?)$/, 'name'],
  [/^(?:company|organi[sz]ation|business|firm)(?:\s+name)?$/, 'company'],
  [/^(?:address(?:\s+line)?\s*1?|street(?:\s+address)?)$/, 'address'],
];
const saidOf = (h: string): string | undefined => {
  const t = fold(h);
  return SAID.find(([re]) => re.test(t))?.[1];
};

/** By what they are called, by what kind of thing they hold where that is one column on each side, and by saying the same few things. */
export function alignLists(to: List, other: List): Aligned {
  const [a, b] = [columnsOf(to), columnsOf(other)];
  const named = alignColumns(factsOf(a), factsOf(b)).rename;
  const map = new Map<string, string>(Object.entries(named));
  // two columns of one kind that hold different kinds of things are not one, whatever they are called
  const kind = (cols: readonly Col[], n: string) => cols.find((c) => c.name === n)!.is;
  const clash = new Set(['email', 'phone', 'day', 'amount', 'person']);
  for (const [f, t] of [...map]) {
    const [x, y] = [kind(b, f), kind(a, t)];
    if (x !== y && clash.has(x) && clash.has(y) && !(x === 'amount' && y === 'phone') && !(x === 'phone' && y === 'amount')) map.delete(f);
  }
  const taken = () => new Set(map.values());
  for (const h of other.head) {
    const s = saidOf(h);
    if (s === undefined || map.has(h)) continue;
    const fits = to.head.filter((x) => saidOf(x) === s && !taken().has(x));
    if (fits.length === 1 && other.head.filter((x) => saidOf(x) === s && !map.has(x)).length === 1) map.set(h, fits[0]!);
  }
  for (const is of ['phone', 'person', 'email', 'day'] as const) {
    const [x, y] = [b.filter((c) => c.is === is && !map.has(c.name)), a.filter((c) => c.is === is && !taken().has(c.name))];
    if (x.length === 1 && y.length === 1 && b.filter((c) => c.is === is).length === 1 && a.filter((c) => c.is === is).length === 1)
      map.set(x[0]!.name, y[0]!.name);
  }
  for (const c of b.filter((x) => x.is === 'words' && !map.has(x.name))) {
    const vs = valuesOf(other, c);
    const fits = a
      .filter((x) => x.is === 'words' && !taken().has(x.name))
      .filter((x) => {
        const t = valuesOf(to, x);
        return vs.size > 0 && [...vs].filter((v) => t.has(v)).length >= vs.size * 0.7;
      });
    if (fits.length === 1) map.set(c.name, fits[0]!.name);
  }
  // a form with one or two lines filled in as an example: what stands there says which column is meant
  for (const c of a.filter((x) => (x.is === 'words' || x.is === 'text') && to.rows.length < 6 && !taken().has(x.name))) {
    const vs = valuesOf(to, { ...c, is: 'words' });
    const fits = b
      .filter((x) => x.is === 'words' && !map.has(x.name))
      .filter((x) => {
        const t = valuesOf(other, x);
        return vs.size > 0 && [...vs].every((v) => t.has(v));
      });
    if (fits.length === 1) map.set(fits[0]!.name, c.name);
  }
  // where most columns are known, the one amount left on each side is the same one: "Hours", "Hrs worked"
  const [x, y] = [b.filter((c) => c.is === 'amount' && !map.has(c.name)), a.filter((c) => c.is === 'amount' && !taken().has(c.name))];
  if (x.length === 1 && y.length === 1 && map.size >= (b.length - 1) * 0.6 && map.size > 0) map.set(x[0]!.name, y[0]!.name);
  return { map: [...map].map(([from, t]) => ({ from, to: t })), extra: other.head.filter((h) => !map.has(h)) };
}

pairWith(alignLists);

export interface KeyPair {
  readonly a: string;
  readonly b: string;
  readonly is: Col['is'];
  /** How many of the shorter list's keys are in the other. */
  readonly found: number;
}
const WEIGHT: Readonly<Partial<Record<Col['is'], number>>> = { id: 5, email: 4, phone: 3, person: 2, text: 1.5, words: 1 };
/** Columns the two could be held together by, the best first: a code or an address that is there once for each row and that both lists know. */
export function keysOf(a: List, b: List, o: { readonly there?: true } = {}): KeyPair[] {
  const [ca, cb] = [columnsOf(a), columnsOf(b)];
  const { map } = alignLists(a, b);
  const pairs = [...map.map((m) => [m.to, m.from] as const)];
  // a column of another name that says the same things
  for (const x of ca)
    for (const y of cb)
      if (
        x.is !== 'amount' &&
        x.is !== 'day' &&
        x.is !== 'nothing' &&
        (x.is === y.is ||
          (x.is !== 'phone' && y.is !== 'phone' && x.is !== 'email' && y.is !== 'email' && y.is !== 'amount' && y.is !== 'day')) &&
        !pairs.some((p) => p[0] === x.name && p[1] === y.name)
      )
        pairs.push([x.name, y.name]);
  return pairs
    .flatMap(([na, nb]) => {
      const [x, y] = [ca.find((c) => c.name === na)!, cb.find((c) => c.name === nb)!];
      if (x.is === 'amount' || x.is === 'day' || x.is === 'nothing') return [];
      const [va, vb] = [valuesOf(a, x), valuesOf(b, { ...y, is: x.is })];
      if (va.size === 0 || vb.size === 0 || (o.there === true && b.rows.length < 2)) return [];
      const found = [...va].filter((v) => vb.has(v)).length;
      const share = found / Math.min(va.size, vb.size);
      const once = y.distinct / Math.max(1, y.filled);
      const both = Math.min(once, o.there === true ? 1 : x.distinct / Math.max(1, x.filled));
      if (share < 0.3 || both < (o.there === true ? 0.7 : 0.85)) return [];
      return [
        {
          a: na,
          b: nb,
          is: x.is,
          found,
          score: share * 2 + both + (WEIGHT[x.is] ?? 0) / 2 + (map.some((m) => m.to === na && m.from === nb) ? 0.6 : 0),
        },
      ];
    })
    .sort((p, q) => q.score - p.score)
    .map(({ score: _s, ...k }) => k);
}

export interface Changed {
  readonly a: number;
  readonly b: number;
  readonly in: readonly { readonly column: string; readonly was: string; readonly now: string }[];
}
export interface Compared {
  readonly key?: KeyPair;
  /** Columns both have, as the first and the second call them. */
  readonly columns: readonly { readonly a: string; readonly b: string }[];
  /** Places in the rows of each list. */
  readonly onlyA: readonly number[];
  readonly onlyB: readonly number[];
  readonly same: readonly { readonly a: number; readonly b: number }[];
  readonly changed: readonly Changed[];
  /** Rows of either list whose key is there more than once: held against the first of them. */
  readonly twice: number;
  /** How many rows changed in each column, the most first. */
  readonly by: readonly { readonly column: string; readonly n: number }[];
}
export function compareLists(a: List, b: List, key?: { readonly a: string; readonly b: string }): Compared {
  const [ca, cb] = [columnsOf(a), columnsOf(b)];
  const { map } = alignLists(a, b);
  const k = key !== undefined ? { ...key, is: ca.find((c) => c.name === key.a)?.is ?? ('text' as const), found: 0 } : keysOf(a, b)[0];
  const columns = map.map((m) => ({ a: m.to, b: m.from }));
  const cols = columns.map((c) => ({ a: ca.find((x) => x.name === c.a)!, b: cb.find((x) => x.name === c.b)! }));
  const order = (c: Col): Order | undefined => (c.order === 'dmy' || c.order === 'mdy' ? c.order : undefined);
  const val = (l: List, i: number, c: Col, is: Col['is']) => keyOf(is, l.rows[i]!.cells[c.k] ?? '', order(c) ?? 'dmy');
  const live = (l: List) => l.rows.flatMap((r, i) => (r.no === undefined ? [i] : []));
  const keyFor = (l: List, i: number, side: 'a' | 'b'): string => {
    if (k === undefined) return cols.map((c) => val(l, i, c[side], c.a.is)).join('\u0000');
    const c = (side === 'a' ? ca : cb).find((x) => x.name === k[side])!;
    return val(l, i, c, k.is);
  };
  const there = new Map<string, number[]>();
  for (const i of live(b)) {
    const v = keyFor(b, i, 'b');
    if (v !== '') there.set(v, [...(there.get(v) ?? []), i]);
  }
  const used = new Set<number>();
  const onlyA: number[] = [];
  const same: { a: number; b: number }[] = [];
  const changed: Changed[] = [];
  const met = new Set<string>();
  let twice = 0;
  for (const i of live(a)) {
    const v = keyFor(a, i, 'a');
    const hit = v === '' ? undefined : there.get(v);
    if (hit === undefined) {
      onlyA.push(i);
      continue;
    }
    if (met.has(v)) twice++;
    met.add(v);
    const j = hit.find((x) => !used.has(x)) ?? hit[0]!;
    for (const x of k === undefined ? [j] : hit) used.add(x);
    const diff = cols.flatMap((c) =>
      val(a, i, c.a, c.a.is) === val(b, j, c.b, c.a.is)
        ? []
        : [{ column: c.a.name, was: spaced(a.rows[i]!.cells[c.a.k] ?? ''), now: spaced(b.rows[j]!.cells[c.b.k] ?? '') }],
    );
    if (diff.length === 0) same.push({ a: i, b: j });
    else changed.push({ a: i, b: j, in: diff });
  }
  const onlyB = live(b).filter((i) => !used.has(i));
  if (k !== undefined) twice += [...there.values()].reduce((n, x) => n + x.length - 1, 0);
  const by = new Map<string, number>();
  for (const c of changed) for (const d of c.in) by.set(d.column, (by.get(d.column) ?? 0) + 1);
  return {
    ...(k !== undefined ? { key: k } : {}),
    columns,
    onlyA,
    onlyB,
    same,
    changed,
    twice,
    by: [...by].map(([column, n]) => ({ column, n })).sort((x, y) => y.n - x.n),
  };
}

const FIRST = /\b(?:first|given|fore)[\s_-]*name\b/i;
const LAST = /\b(?:last|family|sur)[\s_-]*name\b|\bsurname\b/i;
/** The columns another file has, each filled from the column here that holds the same, with days written as they are there. */
export function likeColumns(
  like: List,
  here: List,
): { readonly columns: readonly LikeColumn[]; readonly empty: readonly string[]; readonly left: readonly string[] } {
  const { map } = alignLists(like, here);
  const [cl, ch] = [columnsOf(like), columnsOf(here)];
  const whole = ch.find((c) => c.is === 'person' && !FIRST.test(c.name) && !LAST.test(c.name));
  const [first, last] = [ch.find((c) => FIRST.test(c.name)), ch.find((c) => LAST.test(c.name))];
  const columns = like.head.map((to): LikeColumn => {
    const c = cl.find((x) => x.name === to)!;
    if (whole !== undefined && first === undefined && FIRST.test(to)) return { to, from: whole.name, part: 'first' };
    if (whole !== undefined && last === undefined && LAST.test(to)) return { to, from: whole.name, part: 'last' };
    if (whole === undefined && first !== undefined && last !== undefined && /\bname\b/i.test(to) && !FIRST.test(to) && !LAST.test(to))
      return { to, from: first.name, part: 'both', and: last.name };
    const from = map.find((m) => m.to === to)?.from;
    if (from === undefined) {
      // "Date" where this list has one column of days: that is the one
      const is = /\b(?:date|day)\b/i.test(to)
        ? 'day'
        : /\be-?mail\b/i.test(to)
          ? 'email'
          : /\b(?:phone|mobile|tel)/i.test(to)
            ? 'phone'
            : /\bname\b/i.test(to)
              ? 'person'
              : undefined;
      const one = is === undefined ? [] : ch.filter((x) => x.is === is && !map.some((m) => m.from === x.name));
      return one.length === 1 ? { to, from: one[0]!.name } : { to };
    }
    const day = c.is === 'day' && ch.find((x) => x.name === from)?.is === 'day';
    const cells = like.rows.map((r) => r.cells[c.k] ?? '').filter((v) => v.trim() !== '');
    return {
      to,
      from,
      ...(day && cells.some((v) => readDay(v) !== undefined) ? { form: usualDay(cells, c.order === 'mdy' ? 'mdy' : 'dmy') } : {}),
    };
  });
  const used = new Set(columns.flatMap((c) => [c.from, c.and]));
  return {
    columns,
    empty: columns.filter((c) => c.from === undefined).map((c) => c.to),
    left: here.head.filter((h) => !used.has(h) && ch.find((c) => c.name === h)!.is !== 'nothing'),
  };
}
/** Whether a file is one of the kind these columns came from: a later export, not another list. */
export function sameShape(head: readonly string[], l: List): boolean {
  const has = new Set(l.head.map(fold));
  const hit = head.filter((h) => has.has(fold(h))).length;
  return head.length > 0 && hit >= head.length * 0.8 && hit >= l.head.length * 0.6;
}
