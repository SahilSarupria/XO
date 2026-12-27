/**
 * ADR 0139 — what a list needs: each thing with the step that puts it right, how many cells it is about and a few of them. What is certain
 * is offered as done; what only a person can know (which way round a day goes, whether two spellings are one place, which of two rows
 * that say different things is right) is one question each. What is missing or odd is said and left alone.
 */
import { badCase, columnsOf, isGroup, namesKnown, type Col, type List } from './list.js';
import type { Job, Tidy } from './ask.js';
import { STEPS, type Differ, type Pair, type Step } from './steps.js';
import {
  apart,
  asName,
  EMAIL,
  fold,
  readAmount,
  readDay,
  readPhone,
  serialDay,
  spaced,
  tight,
  writeAmount,
  writeDay,
  type DayForm,
  type Order,
} from './values.js';
import { dayIn, doublesIn, phoneAs } from './work.js';

export type About = 'empty' | 'heads' | 'totals' | 'spaces' | 'names' | 'case' | 'days' | 'amounts' | 'phones' | 'one_way' | 'doubles';
export interface Show {
  readonly at: number;
  readonly was: string;
  readonly now: string;
}
export interface Finding {
  readonly about: About;
  readonly column?: string;
  /** Cells it is about, or rows. */
  readonly n: number;
  readonly step: Step;
  readonly shows: readonly Show[];
}
export type Question =
  /** "04/09/2026": the fourth of September, or April the ninth? */
  | {
      readonly id: string;
      readonly ask: 'order';
      readonly column: string;
      readonly n: number;
      readonly says: string;
      readonly say: readonly { readonly id: Order; readonly day: string }[];
    }
  /** Is "Edinburg" Edinburgh? */
  | {
      readonly id: string;
      readonly ask: 'alike';
      readonly column: string;
      readonly from: string;
      readonly to: string;
      readonly n: number;
      readonly of: number;
    }
  /** The same person or thing twice, with different things said: which one holds? */
  | {
      readonly id: string;
      readonly ask: 'differ';
      readonly n: number;
      readonly say: readonly Differ[];
      readonly in: readonly string[];
      readonly rows: readonly (readonly { readonly at: number; readonly says: string }[])[];
    }
  /** Rows that are the same all through, in a list with nothing to tell rows apart. */
  | { readonly id: string; readonly ask: 'same'; readonly n: number; readonly says: string };
/** Said, and left as it is. */
export interface Note {
  readonly is: 'missing' | 'unread' | 'far' | 'signs';
  readonly column: string;
  readonly n: number;
  readonly says: readonly string[];
  readonly at: readonly number[];
}
export interface Looked {
  readonly findings: readonly Finding[];
  readonly questions: readonly Question[];
  readonly notes: readonly Note[];
  readonly columns: readonly Col[];
}

/** The same cell written two ways is not two things. */
export const plainKey = (s: string) => tight(s);
const SHOWS = 6;
const most = <T>(xs: readonly T[]): T | undefined => {
  const n = new Map<T, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
};
export const usualDay = (cells: readonly string[], order?: Order): DayForm => {
  const f = most(
    cells.flatMap((c) => {
      const d = readDay(c, order);
      return d === undefined || d.form === 'serial' ? [] : [d.form];
    }),
  );
  return f ?? 'yyyy-mm-dd';
};

export function look(l: List, o: { readonly order?: Order } = {}): Looked {
  const cols = columnsOf(l);
  const rows = l.rows.filter((r) => r.no === undefined);
  const findings: Finding[] = [];
  const questions: Question[] = [];
  const notes: Note[] = [];
  const add = (about: About, step: Step, shows: readonly Show[], n: number, column?: string) => {
    if (n > 0) findings.push({ about, ...(column !== undefined ? { column } : {}), n, step, shows: shows.slice(0, SHOWS) });
  };
  if (l.empty.length > 0) add('empty', { do: 'empty' }, [], l.empty.length);
  add('heads', { do: 'heads' }, [], l.rows.filter((r) => r.no === 'head').length);
  add('totals', { do: 'totals' }, [], l.rows.filter((r) => r.no === 'total').length);

  const orders = new Map<string, Order>();
  // a column that says which way round days go speaks for the others
  const said = most(cols.flatMap((c) => (c.order === 'dmy' || c.order === 'mdy' ? [c.order] : [])));
  const cell = (r: List['rows'][number], c: Col) => r.cells[c.k] ?? '';
  const shows = (c: Col, now: (s: string) => string | undefined): Show[] => {
    const out: Show[] = [];
    for (const r of rows) {
      const was = cell(r, c);
      const n = now(was);
      if (n !== undefined && n !== was) out.push({ at: r.at, was, now: n });
    }
    return out;
  };
  const varied = (s: readonly Show[]): Show[] => {
    const seen = new Set<string>();
    return s.filter((x) => (seen.has(x.was) ? false : (seen.add(x.was), true)));
  };

  let spacesN = 0;
  const spaces: Show[] = [];
  for (const c of cols) {
    const s = shows(c, (v) => spaced(v));
    spacesN += s.length;
    spaces.push(...s);
  }

  for (const c of cols) {
    const cells = rows.map((r) => cell(r, c)).filter((v) => v.trim() !== '');
    if (c.is === 'person') {
      const right = namesKnown(l, c.k);
      const s = shows(c, (v) => (badCase(v) ? asName(v, right) : undefined));
      // a list that writes every name in capitals does so on purpose
      if (s.length < cells.length * 0.9) add('names', { do: 'names', column: c.name }, varied(s), s.length, c.name);
    } else if (c.is === 'email') {
      const s = shows(c, (v) => (spaced(v) !== '' && spaced(v) !== spaced(v).toLowerCase() ? spaced(v).toLowerCase() : undefined));
      add('case', { do: 'case', column: c.name, as: 'lower' }, varied(s), s.length, c.name);
      unread(c, (v) => EMAIL.test(spaced(v)));
    } else if (c.is === 'day') {
      const order =
        c.order === 'dmy' || c.order === 'mdy'
          ? c.order
          : c.order === 'unknown'
            ? (said ?? o.order)
            : c.order === undefined
              ? (said ?? 'dmy')
              : undefined;
      const known = c.order === 'dmy' || c.order === 'mdy' || c.order === undefined || said !== undefined;
      if (order !== undefined) orders.set(c.name, order);
      const as = usualDay(cells, order);
      const s = shows(c, (v) => {
        const d = readDay(v, order);
        const n = d?.or !== undefined ? undefined : (d?.n ?? serialDay(v));
        return n === undefined ? undefined : writeDay(n, as);
      });
      const open = cells.filter((v) => readDay(v)?.or !== undefined);
      // days written one way all through need nothing: only which way round they go may still be asked, where something is done with them
      if (s.length > 0) {
        add('days', { do: 'days', column: c.name, as, ...(order !== undefined ? { order } : {}) }, varied(s), s.length, c.name);
        if (!known && open.length > 0) questions.push(orderQuestion(c, open));
      } else if (c.order === 'both' && open.length > 0) {
        add('days', { do: 'days', column: c.name, as }, [], open.length, c.name);
        questions.push(orderQuestion(c, open));
      }
      unread(c, (v) => readDay(v) !== undefined || serialDay(v) !== undefined);
      far(
        c,
        cells.map((v) => dayIn(v, order)),
        'day',
      );
    } else if (c.is === 'amount') {
      const reads = cells.map((v) => readAmount(v));
      const signs = [...new Set(reads.flatMap((r) => (r?.sign !== undefined ? [r.sign] : [])))];
      if (signs.length > 1)
        notes.push({
          is: 'signs',
          column: c.name,
          n: reads.filter((r) => r?.sign !== undefined && r.sign !== signs[0]).length,
          says: signs,
          at: [],
        });
      const inHead = /[₹$€£¥]|\b(?:inr|usd|eur|gbp|rs)\b/i.test(c.name);
      const sign = signs.length === 1 && !inHead ? signs[0] : undefined;
      const cents = reads.some((r) => r?.cents === true);
      const comma = reads.filter((r) => r?.comma === true).length > reads.filter((r) => r?.cents === true && r.comma !== true).length;
      const indian = signs.includes('₹') || cells.some((v) => /(?<![\d,])\d{1,2}(?:,\d{2})+,\d{3}(?![\d,])/.test(v));
      const forms = new Set(cells.map((v) => v.trim().replace(/\d+/g, '9').replace(/^-/, '')));
      const plain = cells.every((v) => /^-?\d+(?:\.\d+)?$/.test(v.trim()));
      if (!plain && forms.size > 1) {
        const step: Step = {
          do: 'amounts',
          column: c.name,
          ...(sign !== undefined ? { sign } : {}),
          ...(cents ? { cents: true as const } : {}),
          ...(indian ? { indian: true as const } : {}),
          ...(comma ? { comma: true as const } : {}),
        };
        const s = shows(c, (v) => {
          const a = readAmount(v);
          return a === undefined ||
            (a.sign !== undefined && sign !== undefined && a.sign !== sign) ||
            (signs.length > 1 && a.sign !== undefined)
            ? undefined
            : writeAmount(a.n, { ...(sign !== undefined ? { sign } : {}), cents, indian, comma, percent: a.percent === true });
        });
        if (signs.length <= 1) add('amounts', step, varied(s), s.length, c.name);
      }
      unread(c, (v) => readAmount(v) !== undefined);
      far(
        c,
        reads.map((r) => r?.n),
        'amount',
      );
    } else if (c.is === 'phone') {
      const reads = cells.map((v) => readPhone(v));
      const codes = [...new Set(reads.flatMap((r) => (r?.code !== undefined ? [r.code] : [])))];
      const home = reads.filter((r) => r !== undefined && r.code === undefined);
      const nought = home.filter((r) => r!.nought).length >= Math.max(1, home.length * 0.5);
      const abroad = codes.length > 1 || home.length < reads.length * 0.5;
      const code = codes.length === 1 ? codes[0] : undefined;
      // the way most numbers here are spaced
      const spacing = new Map<string, number>();
      for (const v of cells) {
        const t = spaced(v);
        if (!abroad && /^\d+(?: \d+)+$/.test(t))
          spacing.set(
            t.replace(/\d+/g, (d) => String(d.length)),
            (spacing.get(t.replace(/\d+/g, (d) => String(d.length))) ?? 0) + 1,
          );
      }
      const often = [...spacing].sort((a, b) => b[1] - a[1])[0];
      const close = cells.filter((v) => /^\d+$/.test(spaced(v))).length;
      const groups = often !== undefined && often[1] >= close ? often[0].split(' ').map(Number) : undefined;
      // numbers of several countries can only be told apart with their codes
      const step: Step = {
        do: 'phones',
        column: c.name,
        as: abroad ? 'abroad' : 'home',
        ...(code !== undefined ? { code } : {}),
        ...(nought ? { nought: true as const } : {}),
        ...(groups !== undefined ? { groups } : {}),
      };
      const s = shows(c, (v) => phoneAs(v, step));
      add('phones', step, varied(s), s.length, c.name);
      unread(c, (v) => readPhone(v) !== undefined);
    } else if (c.is === 'words') {
      const w = waysOf(cells);
      // "Y" beside "Yes" needs no question
      const sure = w.near.filter((p) => plainKey(p.from).length === 1);
      const step: Step = { do: 'one_way', column: c.name, known: w.known, map: sure.map((p) => ({ from: p.from, to: p.to })) };
      const to = new Map([...w.known.map((k) => [plainKey(k), k] as const), ...sure.map((p) => [plainKey(p.from), p.to] as const)]);
      const s = shows(c, (v) => (spaced(v) === '' ? undefined : to.get(plainKey(v))));
      if (s.length > 0 || w.near.length > 0)
        findings.push({ about: 'one_way', column: c.name, n: s.length, step, shows: varied(s).slice(0, SHOWS) });
      for (const p of w.near.filter((x) => !sure.includes(x)).slice(0, 40))
        questions.push({ id: `alike:${c.name}:${p.from}`, ask: 'alike', column: c.name, from: p.from, to: p.to, n: p.n, of: p.of });
    }
    if (
      c.filled < rows.length &&
      c.filled >= rows.length * 0.6 &&
      !/\b(?:notes?|comments?|remarks?|optional|other|middle|line ?2)\b/i.test(c.name)
    ) {
      const at = rows.filter((r) => spaced(cell(r, c)) === '').map((r) => r.at);
      if (at.length > 0) notes.push({ is: 'missing', column: c.name, n: at.length, says: [], at: at.slice(0, 200) });
    }
  }
  // spaces nobody sees are put right with the rest; on their own they are worth saying
  if (spacesN > 0) findings.push({ about: 'spaces', n: spacesN, step: { do: 'spaces' }, shows: varied(spaces).slice(0, SHOWS) });

  const at = (name: string) => l.head.indexOf(name);
  const groups = doublesIn(rows, cols, [], at, (n) => orders.get(n));
  const strong = cols.some((c) => (c.is === 'email' || c.is === 'phone' || c.is === 'id') && c.filled >= 3 && c.distinct >= c.filled * 0.8);
  const same = groups.filter((g) => !g.differ);
  const differ = groups.filter((g) => g.differ);
  const line = (r: List['rows'][number]) =>
    r.cells
      .map(spaced)
      .filter((v) => v !== '')
      .slice(0, 5)
      .join(' · ');
  const name = cols.find((c) => c.is === 'person') ?? cols.find((c) => c.is === 'id') ?? cols[0];
  const day = cols.find((c) => c.is === 'day');
  if (strong && groups.length > 0) {
    const out = same.reduce((a, g) => a + g.rows.length - 1, 0);
    findings.push({
      about: 'doubles',
      n: out,
      step: { do: 'doubles', by: [], differ: 'ask', ...(day !== undefined ? { day: day.name } : {}) },
      shows: same.slice(0, SHOWS).map((g) => ({
        at: g.rows[1]!.at,
        was: `${name !== undefined ? spaced(cell(g.rows[0]!, name)) : line(g.rows[0]!)}`,
        now: `${g.rows.length} rows`,
      })),
    });
    if (differ.length > 0)
      questions.push({
        id: 'differ',
        ask: 'differ',
        n: differ.length,
        say: [
          ...(day !== undefined && differ.some((g) => g.in.includes(day.name)) ? (['newest'] as const) : (['last'] as const)),
          'first',
          'keep',
        ],
        in: [...new Set(differ.flatMap((g) => g.in))],
        rows: differ.slice(0, 3).map((g) =>
          g.rows.slice(0, 3).map((r) => ({
            at: r.at,
            says: [name, ...g.in.map((n) => cols.find((c) => c.name === n)!)]
              .filter((c, i, a): c is Col => c !== undefined && a.indexOf(c) === i)
              .map((c) => spaced(cell(r, c)))
              .join(' · '),
          })),
        ),
      });
  } else if (same.length > 0) {
    questions.push({ id: 'same', ask: 'same', n: same.reduce((a, g) => a + g.rows.length - 1, 0), says: line(same[0]!.rows[0]!) });
  }
  return { findings, questions, notes: notes.sort((a, b) => b.n - a.n), columns: cols };

  function unread(c: Col, ok: (s: string) => boolean): void {
    const bad = rows.filter(
      (r) => spaced(cell(r, c)) !== '' && !/^(?:-|—|n\/?a|none|null|nil)$/i.test(spaced(cell(r, c))) && !ok(cell(r, c)),
    );
    if (bad.length > 0)
      notes.push({
        is: 'unread',
        column: c.name,
        n: bad.length,
        says: [...new Set(bad.map((r) => spaced(cell(r, c))))].slice(0, 4),
        at: bad.slice(0, 200).map((r) => r.at),
      });
  }
  /** One that stands far away from all the others: a year typed wrong, a nought too many. */
  function far(c: Col, ns: readonly (number | undefined)[], is: 'day' | 'amount'): void {
    const xs = ns.filter((n): n is number => n !== undefined).sort((a, b) => a - b);
    if (xs.length < 15) return;
    const q = (p: number) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;
    const [a, b] = [q(0.1), q(0.9)];
    const room = is === 'day' ? Math.max(400, (b - a) * 4) : Math.max(Math.abs(b) * 9, (b - a) * 9);
    const out = rows.filter((r) => {
      const n = is === 'day' ? dayIn(cell(r, c), orders.get(c.name)) : readAmount(cell(r, c))?.n;
      return n !== undefined && (n > b + room || n < a - room);
    });
    if (out.length > 0 && out.length <= Math.max(2, xs.length * 0.03))
      notes.push({
        is: 'far',
        column: c.name,
        n: out.length,
        says: out.slice(0, 4).map((r) => spaced(cell(r, c))),
        at: out.map((r) => r.at),
      });
  }
}
/** Which way round do days in this column go? */
export function orderQuestion(c: Col, open: readonly string[]): Question {
  const s = open[0]!;
  return {
    id: `order:${c.name}`,
    ask: 'order',
    column: c.name,
    n: open.length,
    says: spaced(s),
    say: (['dmy', 'mdy'] as const).map((x) => ({ id: x, day: writeDay(readDay(s, x)!.n, 'd mmmm yyyy') })),
  };
}

const SHORT: Readonly<Record<string, string>> = {
  st: 'street',
  rd: 'road',
  ave: 'avenue',
  av: 'avenue',
  dept: 'department',
  mgr: 'manager',
  intl: 'international',
  assoc: 'associates',
  univ: 'university',
  govt: 'government',
  hosp: 'hospital',
  ctr: 'centre',
  center: 'centre',
  bldg: 'building',
  apt: 'apartment',
};
/** "Main St" as "main street". */
const long = (s: string): string =>
  fold(s)
    .split(' ')
    .map((w, i) => (i > 0 ? (SHORT[w] ?? w) : w))
    .join(' ');

/** The ways each thing is written: the one most rows use for each, and the rare ones that are a letter or two away from a common one. */
export function waysOf(cells: readonly string[]): {
  readonly known: readonly string[];
  readonly near: readonly (Pair & { readonly n: number; readonly of: number })[];
} {
  const by = new Map<string, Map<string, number>>();
  for (const c of cells) {
    const v = spaced(c);
    if (v === '') continue;
    const k = plainKey(v);
    if (k === '') continue;
    const m = by.get(k) ?? new Map<string, number>();
    m.set(v, (m.get(v) ?? 0) + 1);
    by.set(k, m);
  }
  const good = (s: string) => (s !== s.toUpperCase() && s !== s.toLowerCase() ? 1 : 0);
  // where most begin with a capital, the way that does is the right one, however few write it
  const full = cells.filter((c) => /\p{L}/u.test(c));
  const capitals = full.filter((c) => /^[^\p{L}]*\p{Lu}/u.test(c)).length >= full.length * 0.55;
  const big = (s: string) => (capitals && /^[^\p{L}]*\p{Lu}/u.test(s) ? 1 : 0);
  // "POOR" beside "Poor" is shouted, unless the column shouts all through
  const loud = (s: string) => /\p{L}{3}/u.test(s) && s === s.toUpperCase();
  const shouts = full.filter(loud).length >= full.length * 0.5;
  const calm = (s: string) => (!shouts && loud(s) ? 0 : 1);
  const ways = [...by].map(([k, m]) => ({
    k,
    // the way most write it; a tie goes to the one with capitals where they belong
    as: [...m].sort(
      (a, b) => big(b[0]) - big(a[0]) || calm(b[0]) - calm(a[0]) || b[1] - a[1] || good(b[0]) - good(a[0]) || a[0].localeCompare(b[0]),
    )[0]![0],
    n: [...m.values()].reduce((a, b) => a + b, 0),
  }));
  // "Y" beside "Yes", "N" beside "No"
  const yesNo = ways.every((x) => /^(?:y|yes|n|no|true|false)$/.test(x.k));
  const all = yesNo ? ways.map((x) => (x.k.length > 1 ? { ...x, as: `${x.k.charAt(0).toUpperCase()}${x.k.slice(1)}` } : x)) : ways;
  const says = new Set(all.map((x) => x.k));
  const near: (Pair & { n: number; of: number })[] = [];
  for (const x of all) {
    if (yesNo && x.k.length === 1) {
      const to = all.find((y) => y.k === (x.k === 'y' ? 'yes' : 'no'));
      if (to !== undefined) near.push({ from: x.as, to: to.as, n: x.n, of: to.n });
      continue;
    }
    // "Oka" beside many "Oak", "Yok" beside "York": a short word needs many of the other one
    if (x.k.length === 3 && !/\d/.test(x.k) && says.size <= 400) {
      const many = all
        .filter((y) => y !== x && y.n >= Math.max(5, x.n * 8) && !/\d/.test(y.k) && y.k[0] === x.k[0] && apart(x.k, y.k, 1) === 1)
        .filter((y) => (y.k.length === 3 ? y.k[1] === x.k[2] && y.k[2] === x.k[1] : y.k.length === 4))
        .sort((a, b) => b.n - a.n)[0];
      if (many !== undefined) near.push({ from: x.as, to: many.as, n: x.n, of: many.n });
      continue;
    }
    if (/\d/.test(x.k) || x.k.length < 4 || says.size > 400) continue;
    const to = all
      .filter((y) => y !== x && y.n >= Math.max(2, x.n * 3) && !/\d/.test(y.k) && y.k.length >= 4)
      .filter((y) => {
        const d = apart(x.k, y.k, 2);
        if (long(x.as) === long(y.as)) return true;
        // "Alder" and "Alder Ltd" may be one too
        const longer = x.k.length > y.k.length ? x.k : y.k;
        const shorter = longer === x.k ? y.k : x.k;
        return (
          (d === 1 && Math.min(x.k.length, y.k.length) >= 4) ||
          (d === 2 && Math.min(x.k.length, y.k.length) >= 8) ||
          (longer.startsWith(shorter) && /^(?:ltd|inc|co|llp|llc|plc|pvtltd|gmbh)$/.test(longer.slice(shorter.length)))
        );
      })
      .sort((a, b) => b.n - a.n)[0];
    if (to !== undefined) near.push({ from: x.as, to: to.as, n: x.n, of: to.n });
  }
  return { known: all.filter((x) => !near.some((p) => p.from === x.as)).map((x) => x.as), near };
}
export { fold, isGroup };

/** The steps of what was asked to be put right: everything the list needs, or the kinds and columns that were named. */
export function tidySteps(l: List, asked: readonly Tidy[], looked: Looked = look(l)): Step[] {
  const out: Step[] = [];
  for (const f of inOrder(looked.findings)) {
    const t = asked.find(
      (a) =>
        (a.about === undefined || a.about.includes(f.about)) &&
        (a.columns === undefined || a.columns.length === 0 || f.column === undefined || a.columns.includes(f.column)),
    );
    if (t === undefined && f.about !== 'empty') continue;
    if (f.step.do === 'doubles' && t?.differ !== undefined) out.push({ ...f.step, differ: t.differ });
    else if (f.step.do === 'one_way' && t?.alike === true)
      out.push({
        ...f.step,
        map: [
          ...f.step.map,
          ...looked.questions.flatMap((q) => (q.ask === 'alike' && q.column === f.column ? [{ from: q.from, to: q.to }] : [])),
        ],
      });
    else out.push(f.step);
  }
  // asked for by name, they are looked for by the best there is to tell rows apart, although much of it comes twice
  const twice = asked.find((a) => a.about?.includes('doubles') === true);
  if (twice !== undefined && !out.some((s) => s.do === 'doubles')) {
    const known = (is: string) => looked.columns.find((x) => x.is === is && x.filled >= l.rows.length * 0.6);
    // a number, an address, or whatever hardly ever comes twice; a name only where nothing else tells rows apart
    const c =
      known('id') ??
      known('email') ??
      known('phone') ??
      looked.columns.find(
        (x) => (x.is === 'text' || x.is === 'words') && x.filled >= l.rows.length * 0.9 && x.distinct >= x.filled * 0.9,
      ) ??
      known('person');
    const day = looked.columns.find((x) => x.is === 'day');
    out.push({
      do: 'doubles',
      by: c === undefined ? [] : [c.name],
      differ: twice.differ ?? 'ask',
      ...(day !== undefined ? { day: day.name } : {}),
    });
  }
  return out;
}
const MOVES: ReadonlySet<Step['do']> = new Set([
  'keep',
  'leave',
  'order',
  'top',
  'sheets',
  'sum_up',
  'under',
  'bring',
  'like',
  'doubles',
  'work_out',
  'split',
  'join',
]);
const RANK: readonly About[] = ['empty', 'heads', 'totals', 'spaces', 'names', 'case', 'phones', 'days', 'amounts', 'one_way', 'doubles'];
const inOrder = (fs: readonly Finding[]): Finding[] => [...fs].sort((a, b) => RANK.indexOf(a.about) - RANK.indexOf(b.about));
/** All that is done for a request, in the order it is done: what it needs first, so that "leeds" gets no sheet beside "Leeds". */
export function stepsFor(l: List, job: Pick<Job, 'tidy' | 'steps'>, looked: Looked = look(l)): Step[] {
  // what is sorted, added up or looked for by a word needs that word written one way
  const by = [
    ...new Set(
      job.steps.flatMap((s) =>
        s.do === 'sheets'
          ? [s.by]
          : s.do === 'sum_up'
            ? s.by
            : s.do === 'keep' || s.do === 'leave'
              ? s.where.filter((c) => c.test === 'equals' || c.test === 'not_equals').map((c) => c.column)
              : [],
      ),
    ),
  ];
  // a line that added the rows up is wrong once they are others, or in another order
  const other = job.steps.some((s) => MOVES.has(s.do)) || job.tidy.some((t) => t.about?.includes('doubles'));
  const help: Tidy[] = [
    ...(by.length > 0 ? [{ about: ['one_way' as const], columns: by }] : []),
    ...(other ? [{ about: ['heads' as const, 'totals' as const] }] : []),
  ];
  // two ways to say the same thing are one step
  const own = new Set(
    job.steps.flatMap((s) =>
      s.do === 'days' || s.do === 'case' || s.do === 'names' || s.do === 'doubles' ? [`${s.do}${s.do === 'doubles' ? '' : s.column}`] : [],
    ),
  );
  const first: readonly Step[] = tidySteps(l, [...job.tidy, ...help], looked).filter(
    (s) => !own.has(`${s.do}${'column' in s ? s.column : ''}`),
  );
  // doubles are looked for once the lists are together
  const twice: readonly Step[] = job.steps.some((s) => s.do === 'under') ? first.filter((s) => s.do === 'doubles') : [];
  const under = job.steps.filter((s) => s.do === 'under');
  return [...first.filter((s) => !twice.includes(s)), ...under, ...twice, ...job.steps.filter((s) => s.do !== 'under')].slice(0, STEPS);
}
