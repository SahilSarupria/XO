/** ADR 0139 — the steps done to a list, each cell remembering what stood there and each row where it went. */
import type { Cond } from '@xo/ways';
import { columnsOf, namesKnown, badCase, type Col, type List } from './list.js';
import { needs, type Pair, type Step } from './steps.js';
import {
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

export interface Cell {
  readonly now: string;
  /** What stood there, where something was done to it. */
  readonly was?: string;
  /** The step that did it, by its place. */
  readonly by?: number;
}
export interface OutRow {
  /** The rows it is made from: which list (0 is the first) and its number there. */
  readonly from: readonly { readonly list: number; readonly at: number }[];
  readonly cells: readonly Cell[];
}
export interface Sample {
  readonly at: number;
  readonly column: string;
  readonly was: string;
  readonly now: string;
}
export interface Did {
  readonly step: number;
  readonly cells: number;
  readonly out: number;
  readonly in: number;
  readonly samples: readonly Sample[];
  /** What the step could not settle, in rows: a day that is two days, two answers in the other list. */
  readonly open: readonly {
    readonly at: number;
    readonly why: 'two_days' | 'two_answers' | 'none' | 'differ' | 'no_number';
    readonly says?: string;
  }[];
  /** A column it needs is not there. */
  readonly missing?: readonly string[];
}
export interface Gone {
  readonly list: number;
  readonly at: number;
  readonly step: number;
  /** The row it is in now, where two became one. */
  readonly into?: number;
}
export interface Done {
  readonly head: readonly string[];
  readonly rows: readonly OutRow[];
  readonly did: readonly Did[];
  readonly gone: readonly Gone[];
  /** One sheet for each value of this column. */
  readonly sheets?: { readonly column: string; readonly names: readonly string[]; readonly of: readonly number[] };
  /** Every row that came in, and what became of it. */
  readonly count: { readonly came: number; readonly added: number; readonly gone: number; readonly joined: number; readonly are: number };
}

interface W {
  from: { list: number; at: number }[];
  cells: string[];
  was: string[];
  by: (number | undefined)[];
  no?: 'total' | 'head';
}
const SAMPLES = 8;
/** Amounts written in lakhs and crores: 1,67,850. */
export const commaIn = (cells: readonly string[]): boolean =>
  cells.filter((v) => readAmount(v)?.comma === true).length > cells.length * 0.4;
export const indianIn = (cells: readonly string[]): boolean =>
  cells.some((v) => v.includes('₹') || /(?<![\d,])\d{1,2}(?:,\d{2})+,\d{3}(?![\d,])/.test(v));

export const dayIn = (s: string, order?: Order): number | undefined => {
  const d = readDay(s, order);
  return d !== undefined ? (d.or !== undefined ? undefined : d.n) : serialDay(s);
};
/** A cell as what it is, so that two ways to write one thing are the same. */
export function keyOf(is: Col['is'], s: string, order?: Order): string {
  const t = spaced(s);
  if (t === '' || /^(?:-|—|n\/?a|none|null|nil)$/i.test(t)) return '';
  if (is === 'email') return t.toLowerCase();
  if (is === 'phone') return readPhone(t)?.own ?? t.replace(/\D/g, '');
  if (is === 'day') return String(dayIn(t, order) ?? fold(t));
  if (is === 'amount') return String(readAmount(t)?.n ?? fold(t));
  return is === 'text' ? fold(t) : tight(t);
}

export function holds(c: Cond, get: (column: string) => string, today: number, order: (column: string) => Order | undefined): boolean {
  const v = spaced(get(c.column));
  const none = v === '' || /^(?:-|—|n\/a|none|null|nil)$/i.test(v);
  const num = readAmount(v)?.n;
  const other =
    c.than !== undefined ? readAmount(get(c.than))?.n : typeof c.value === 'number' ? c.value : readAmount(String(c.value ?? ''))?.n;
  const day = dayIn(v, order(c.column));
  const on = typeof c.value === 'string' ? readDay(c.value)?.n : undefined;
  switch (c.test) {
    case 'empty':
      return none;
    case 'not_empty':
      return !none;
    case 'equals':
    case 'not_equals': {
      const same =
        typeof c.value === 'number'
          ? num === c.value
          : (c.or ?? [String(c.value ?? '')]).some((x) => fold(x) === fold(v)) || fold(String(c.value ?? '')) === fold(v);
      return c.test === 'equals' ? same : !same;
    }
    case 'contains':
      return fold(v).includes(fold(String(c.value ?? '')));
    case 'above':
      return num !== undefined && other !== undefined && num > other;
    case 'below':
      return num !== undefined && other !== undefined && num < other;
    case 'at_least':
      return num !== undefined && other !== undefined && num >= other;
    case 'at_most':
      // nothing written is nothing paid
      return (num !== undefined && other !== undefined && num <= other) || (none && other === 0);
    case 'date_past':
      return day !== undefined && day < today;
    case 'date_within':
      return day !== undefined && day >= today && day <= today + (c.days ?? 0);
    case 'date_older_than':
      return day !== undefined && day < today - (c.days ?? 0);
    case 'date_before':
      return day !== undefined && on !== undefined && day < on;
    case 'date_after':
      return day !== undefined && on !== undefined && day > on;
  }
}

const PARTS = new Set('de da di del della der den van von la le du des dos das bin binti al el ibn st'.split(' '));
/** "Ana de la Cruz": Ana, de la Cruz. "Reid, Isla": Isla, Reid. */
export function partsOfName(s: string): [string, string] {
  const t = spaced(s);
  const c = /^([^,]+),\s*(.+)$/.exec(t);
  if (c !== null) return [c[2]!, c[1]!];
  const w = t.split(' ');
  if (w.length === 1) return [t, ''];
  let i = w.length - 1;
  while (i > 1 && PARTS.has(w[i - 1]!.toLowerCase())) i--;
  return [w.slice(0, i).join(' '), w.slice(i).join(' ')];
}
const compare = (is: Col['is'], order: Order | undefined) => {
  const words = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const val = (s: string): number | undefined => (is === 'day' ? dayIn(s, order) : is === 'amount' ? readAmount(s)?.n : undefined);
  return (a: string, b: string, down: boolean): number => {
    // what is not there or cannot be read stands last, whichever way it goes
    if (is === 'day' || is === 'amount') {
      const [x, y] = [val(a), val(b)];
      if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
      return down ? y - x : x - y;
    }
    const [x, y] = [spaced(a), spaced(b)];
    if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1;
    return down ? words.compare(y, x) : words.compare(x, y);
  };
};

/** Which columns of another list hold the same: given by `two.ts`, which reads lists in pairs. */
let pairsOf: (to: List, other: List) => { readonly map: readonly Pair[] } = () => ({ map: [] });
export const pairWith = (f: typeof pairsOf): void => {
  pairsOf = f;
};

export function work(
  list: List,
  steps: readonly Step[],
  others: ReadonlyMap<string, List> = new Map(),
  o: { readonly today?: number; readonly orders?: ReadonlyMap<string, Order> } = {},
): Done {
  const today = o.today ?? Math.floor(Date.now() / 86_400_000);
  let head = [...list.head];
  let rows: W[] = list.rows.map((r) => ({
    from: [{ list: 0, at: r.at }],
    cells: [...r.cells],
    was: [...r.cells],
    by: r.cells.map(() => undefined),
    ...(r.no !== undefined ? { no: r.no } : {}),
  }));
  const did: Did[] = [];
  const gone: Gone[] = [];
  const orders = new Map<string, Order>([...(o.orders ?? [])].map(([k, v]) => [fold(k), v]));
  let added = 0;
  let sheetBy: string | undefined;
  const keys = [list.key, ...[...others.keys()].filter((k) => k !== list.key)];
  const listNo = (key: string) => Math.max(0, keys.indexOf(key));
  // what each column is now, worked out again only when the columns or the rows change
  let known: Col[] | undefined;
  const cols = (): Col[] =>
    (known ??= columnsOf({
      ...list,
      head,
      rows: rows.map((r) => ({ at: r.from[0]!.at, cells: r.cells, ...(r.no !== undefined ? { no: r.no } : {}) })),
    }));
  const at = (name: string): number => {
    const i = head.findIndex((h) => h === name);
    return i >= 0 ? i : head.findIndex((h) => fold(h) === fold(name));
  };
  const orderOf = (name: string): Order | undefined => {
    const own = orders.get(fold(name));
    if (own !== undefined) return own;
    const c = cols().find((x) => x.k === at(name))?.order;
    return c === 'dmy' || c === 'mdy' ? c : undefined;
  };

  steps.forEach((s, i) => {
    let [cells, out, into] = [0, 0, 0];
    const samples: Sample[] = [];
    const open: Did['open'][number][] = [];
    const lost = needs(s).filter((c) => at(c) < 0);
    if (lost.length > 0 || ((s.do === 'bring' || s.do === 'under' || s.do === 'like') && !others.has(s.list))) {
      did.push({ step: i, cells: 0, out: 0, in: 0, samples, open, missing: lost });
      return;
    }
    const put = (r: W, k: number, v: string) => {
      if (r.cells[k] === v) return;
      cells++;
      if (samples.length < SAMPLES && !samples.some((x) => x.was === r.cells[k] && x.now === v))
        samples.push({ at: r.from[0]!.at, column: head[k]!, was: r.cells[k]!, now: v });
      r.cells[k] = v;
      r.by[k] = i;
    };
    const real = () => rows.filter((r) => r.no === undefined);
    const drop = (gonerows: ReadonlySet<W>, to?: ReadonlyMap<W, W>) => {
      if (gonerows.size === 0) return;
      for (const r of rows)
        if (gonerows.has(r)) {
          out++;
          const t = to?.get(r);
          for (const f of r.from) gone.push({ ...f, step: i, ...(t !== undefined ? { into: t.from[0]!.at } : {}) });
        }
      rows = rows.filter((r) => !gonerows.has(r));
      known = undefined;
    };
    const setHead = (h: string[], of: readonly (number | undefined)[]) => {
      head = h;
      for (const r of rows) {
        r.cells = of.map((k) => (k === undefined ? '' : r.cells[k]!));
        r.was = of.map((k) => (k === undefined ? '' : r.was[k]!));
        r.by = of.map((k) => (k === undefined ? undefined : r.by[k]));
      }
      known = undefined;
    };
    /** A new column beside another, filled in by what a row holds. */
    const addColumn = (name: string, after: number, v: (r: W) => string | undefined, why: Did['open'][number]['why'] = 'none') => {
      const made = new Map(rows.map((r) => [r, r.no === undefined ? v(r) : '']));
      const k = after + 1;
      head = [...head.slice(0, k), free(name), ...head.slice(k)];
      for (const r of rows) {
        const x = made.get(r);
        if (x === undefined) open.push({ at: r.from[0]!.at, why });
        r.cells.splice(k, 0, x ?? '');
        r.was.splice(k, 0, '');
        r.by.splice(k, 0, x !== undefined && x !== '' ? i : undefined);
        if (x !== undefined && x !== '') cells++;
      }
      known = undefined;
    };
    const free = (name: string): string => {
      let n = name;
      for (let x = 2; at(n) >= 0; x++) n = `${name} (${x})`;
      return n;
    };

    switch (s.do) {
      case 'empty':
        out = list.empty.length;
        break;
      case 'heads':
        drop(new Set(rows.filter((r) => r.no === 'head')));
        break;
      case 'totals':
        drop(new Set(rows.filter((r) => r.no === 'total')));
        break;
      case 'spaces':
        for (const r of real()) r.cells.forEach((c, k) => put(r, k, spaced(c)));
        break;
      case 'names': {
        const k = at(s.column);
        const right = namesKnown({ ...list, head, rows: rows.map((r) => ({ at: 0, cells: r.cells })) }, k);
        for (const r of real()) if (badCase(r.cells[k]!)) put(r, k, asName(r.cells[k]!, right));
        break;
      }
      case 'case': {
        const k = at(s.column);
        const title = (t: string) =>
          t.toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (_, a: string, b: string) => `${a}${b.toUpperCase()}`);
        for (const r of real()) {
          const c = r.cells[k]!;
          put(
            r,
            k,
            s.as === 'lower'
              ? c.toLowerCase()
              : s.as === 'upper'
                ? c.toUpperCase()
                : s.as === 'title'
                  ? title(c)
                  : `${c.charAt(0).toUpperCase()}${c.slice(1).toLowerCase()}`,
          );
        }
        break;
      }
      case 'days': {
        const k = at(s.column);
        const order = s.order ?? orderOf(s.column);
        for (const r of real()) {
          const c = r.cells[k]!;
          const d = readDay(c, order);
          const n = d?.n ?? serialDay(c);
          if (d?.or !== undefined) open.push({ at: r.from[0]!.at, why: 'two_days', says: c });
          else if (n !== undefined) put(r, k, writeDay(n, s.as));
        }
        orders.set(fold(s.column), /^mm/.test(s.as) ? 'mdy' : 'dmy');
        known = undefined;
        break;
      }
      case 'amounts': {
        const k = at(s.column);
        for (const r of real()) {
          const a = readAmount(r.cells[k]!);
          // another currency is no other way to write this one
          if (a === undefined || (a.sign !== undefined && s.sign !== undefined && a.sign !== s.sign)) continue;
          put(
            r,
            k,
            s.plain === true
              ? String(a.n)
              : writeAmount(a.n, {
                  ...(s.sign !== undefined ? { sign: s.sign } : {}),
                  cents: s.cents === true,
                  indian: s.indian === true,
                  comma: s.comma === true,
                  percent: a.percent === true,
                }),
          );
        }
        break;
      }
      case 'phones': {
        const k = at(s.column);
        for (const r of real()) {
          const p = phoneAs(r.cells[k]!, s);
          if (p !== undefined) put(r, k, p);
        }
        known = undefined;
        break;
      }
      case 'one_way': {
        const k = at(s.column);
        const to = new Map<string, string>();
        for (const w of s.known) if (!to.has(tight(w))) to.set(tight(w), w);
        for (const p of s.map) to.set(tight(p.from), p.to);
        for (const r of real()) {
          const c = r.cells[k]!;
          const t = c.trim() === '' ? undefined : to.get(tight(c));
          if (t !== undefined) put(r, k, t);
        }
        break;
      }
      case 'doubles': {
        const groups = doublesIn(real(), cols(), s.by, at, orderOf);
        const day = s.day !== undefined ? at(s.day) : -1;
        const when = (r: W) => (day < 0 ? undefined : dayIn(r.cells[day]!, orderOf(s.day!)));
        const drops = new Set<W>();
        const to = new Map<W, W>();
        for (const g of groups) {
          if (g.differ && (s.differ === 'ask' || s.differ === 'keep')) {
            if (s.differ === 'ask') for (const r of g.rows) open.push({ at: r.from[0]!.at, why: 'differ' });
            continue;
          }
          const best = !g.differ
            ? g.rows[0]!
            : s.differ === 'last'
              ? g.rows[g.rows.length - 1]!
              : s.differ === 'newest'
                ? g.rows.reduce((a, b) => ((when(b) ?? -1e9) > (when(a) ?? -1e9) ? b : a))
                : g.rows[0]!;
          for (const r of g.rows) {
            if (r === best) continue;
            // nothing is lost: what the one that stays has not got is taken from the other
            r.cells.forEach((c, k) => {
              if (best.cells[k]!.trim() === '' && c.trim() !== '') put(best, k, c);
            });
            drops.add(r);
            to.set(r, best);
          }
        }
        drop(drops, to);
        break;
      }
      case 'keep':
      case 'leave': {
        const test = (r: W) => s.where.every((c) => holds(c, (n) => r.cells[at(n)] ?? '', today, orderOf));
        drop(new Set(real().filter((r) => test(r) !== (s.do === 'keep'))));
        break;
      }
      case 'only': {
        const ks = s.columns.map(at);
        setHead(
          ks.map((k) => head[k]!),
          ks,
        );
        break;
      }
      case 'without': {
        const no = new Set(s.columns.map(at));
        const ks = head.map((_, k) => k).filter((k) => !no.has(k));
        setHead(
          ks.map((k) => head[k]!),
          ks,
        );
        break;
      }
      case 'rename':
        head = head.map((h, k) => (k === at(s.column) ? s.to : h));
        known = undefined;
        break;
      case 'place': {
        const k = at(s.column);
        const rest = head.map((_, x) => x).filter((x) => x !== k);
        const p = s.at === 'first' ? 0 : s.at === 'last' ? rest.length : rest.indexOf(at(s.of ?? '')) + (s.at === 'after' ? 1 : 0);
        const ks = [...rest.slice(0, p), k, ...rest.slice(p)];
        setHead(
          ks.map((x) => head[x]!),
          ks,
        );
        break;
      }
      case 'split': {
        const k = at(s.column);
        const cut = (c: string): readonly string[] => {
          if (s.by === 'name') return partsOfName(c);
          const p = c.split(s.by === ' ' ? /\s+/ : s.by).map((x) => x.trim());
          return p.length <= s.into.length ? p : [...p.slice(0, s.into.length - 1), p.slice(s.into.length - 1).join(s.by)];
        };
        const parts = new Map(rows.map((r) => [r, r.no === undefined ? cut(r.cells[k]!) : []]));
        const same = s.into.map((n) => fold(n) === fold(head[k]!));
        s.into.forEach((n, x) => addColumn(same[x] === true ? `${n} ` : n, k + x, (r) => parts.get(r)![x] ?? ''));
        const ks = head.map((_, x) => x).filter((x) => x !== k);
        setHead(
          ks.map((x) => head[x]!.trim()),
          ks,
        );
        break;
      }
      case 'join': {
        const ks = s.columns.map(at);
        addColumn(s.to, Math.min(...ks) - 1, (r) =>
          ks
            .map((k) => spaced(r.cells[k]!))
            .filter((x) => x !== '')
            .join(s.with),
        );
        const no = new Set(ks.map((k) => k + 1));
        const keep = head.map((_, x) => x).filter((x) => !no.has(x));
        setHead(
          keep.map((x) => head[x]!),
          keep,
        );
        break;
      }
      case 'work_out': {
        const [a, b] = [at(s.a), typeof s.b === 'string' ? at(s.b) : -1];
        const isDay = s.op === 'days' || s.op === 'late';
        const [ca, cb] = [cols()[a]!, cols()[Math.max(0, b)]!];
        const signs = [a, b]
          .flatMap((k) => (k < 0 ? [] : [rows.map((r) => readAmount(r.cells[k]!)?.sign).find((x) => x !== undefined)]))
          .filter((x): x is string => x !== undefined);
        const cents = [a, b].some((k) => k >= 0 && real().some((r) => /[.,]\d{1,2}\s*\D?$/.test(r.cells[k]!)));
        const sign = signs[0];
        const comma = [a, b].some((k) => k >= 0 && commaIn(real().map((r) => r.cells[k]!)));
        const indian = [a, b].some((k) => k >= 0 && indianIn(real().map((r) => r.cells[k]!)));
        const same = sign !== undefined && s.op !== 'share' && !(s.op === 'over' && signs.length === 2);
        const last = Math.max(a, b);
        addColumn(
          s.to,
          last,
          (r) => {
            if (isDay) {
              const [x, y] = [dayIn(r.cells[a]!, orderOf(ca.name)), typeof s.b === 'string' ? dayIn(r.cells[b]!, orderOf(cb.name)) : today];
              return x === undefined || y === undefined ? undefined : String(s.op === 'late' ? Math.max(0, y - x) : Math.abs(y - x));
            }
            const x = readAmount(r.cells[a]!)?.n;
            const y = typeof s.b === 'number' ? s.b : readAmount(r.cells[b]!)?.n;
            if (x === undefined || y === undefined) return undefined;
            const v = {
              times: x * y,
              plus: x + y,
              minus: x - y,
              over: y === 0 ? NaN : x / y,
              share: y === 0 ? NaN : (x / y) * 100,
              more: x * (1 + y / 100),
              less: x * (1 - y / 100),
              days: 0,
              late: 0,
            }[s.op];
            if (!Number.isFinite(v)) return undefined;
            const n = Math.round(v * 100) / 100;
            return s.op === 'share'
              ? `${Math.round(v * 10) / 10}%`
              : same
                ? writeAmount(n, { sign, cents: cents || !Number.isInteger(n), indian, comma })
                : comma
                  ? writeAmount(n, { cents: true, comma })
                  : cents
                    ? n.toFixed(2)
                    : String(n);
          },
          'no_number',
        );
        break;
      }
      case 'blank':
        addColumn(s.to, head.length - 1, () => '');
        break;
      case 'fill': {
        const k = at(s.column);
        let last = '';
        for (const r of real()) {
          if (!/^\s*(?:-|—|n\/?a)?\s*$/i.test(r.cells[k]!)) last = r.cells[k]!;
          else if (s.say !== undefined || last !== '') put(r, k, s.say ?? last);
        }
        break;
      }
      case 'replace': {
        const ks = s.column !== undefined ? [at(s.column)] : head.map((_, k) => k);
        for (const r of real()) for (const k of ks) if (fold(r.cells[k]!) === fold(s.of) && r.cells[k]!.trim() !== '') put(r, k, s.say);
        break;
      }
      case 'bring': {
        const from = others.get(s.list)!;
        const there = columnsOf(from);
        const kt = from.head.findIndex((h) => fold(h) === fold(s.there));
        const kh = at(s.here);
        const is = there[kt]?.is ?? 'text';
        const own = there[kt]?.order;
        const by = new Map<string, List['rows'][number][]>();
        for (const r of from.rows) {
          if (r.no !== undefined) continue;
          const key = keyOf(is, r.cells[kt] ?? '', own === 'mdy' ? 'mdy' : 'dmy');
          if (key !== '') by.set(key, [...(by.get(key) ?? []), r]);
        }
        const asked = new Map<W, string>(real().map((r) => [r, keyOf(is, r.cells[kh]!, orderOf(s.here) ?? 'dmy')]));
        let after = head.length - 1;
        s.columns.forEach((c, x) => {
          const kc = from.head.findIndex((h) => fold(h) === fold(c.from));
          addColumn(c.to, after, (r) => {
            const hits = by.get(asked.get(r) ?? '') ?? [];
            const says = [...new Set(hits.map((h) => spaced(h.cells[kc] ?? '')).filter((v) => v !== ''))];
            if (x === 0 && hits.length > 0 && says.length > 1)
              open.push({ at: r.from[0]!.at, why: 'two_answers', says: says.slice(0, 3).join(' / ') });
            return says.length > 1 ? '' : (says[0] ?? (hits.length > 0 || asked.get(r) === '' ? '' : undefined));
          });
          after++;
        });
        if (s.all === true) {
          // rows only the other list has stand below, with what the two share filled in
          const met = new Set(asked.values());
          const { map } = pairsOf({ ...list, head, rows: rows.map((r) => ({ at: 0, cells: r.cells })) }, from);
          for (const [key, hits] of by) {
            if (met.has(key)) continue;
            for (const h of hits) {
              const c = head.map((name) => {
                const b =
                  s.columns.find((x) => fold(x.to) === fold(name))?.from ??
                  map.find((m) => fold(m.to) === fold(name))?.from ??
                  (fold(name) === fold(s.here) ? s.there : undefined);
                const k = b === undefined ? -1 : from.head.indexOf(b);
                return k < 0 ? '' : (h.cells[k] ?? '');
              });
              rows.push({ from: [{ list: listNo(s.list), at: h.at }], cells: c, was: [...c], by: c.map(() => undefined) });
              into++;
            }
          }
          added += into;
          known = undefined;
        }
        // a row with nothing on the other side is said once, not once for each column
        const once = new Set<string>();
        const kept = open.filter((x) => (once.has(`${x.why}${x.at}`) ? false : (once.add(`${x.why}${x.at}`), true)));
        open.splice(0, open.length, ...kept);
        break;
      }
      case 'under': {
        const from = others.get(s.list)!;
        const map = new Map(s.columns.map((c) => [at(c.to), from.head.findIndex((h) => fold(h) === fold(c.from))]));
        const taken = new Set(map.values());
        const extra = from.head.map((h, k) => ({ h, k })).filter((x) => !taken.has(x.k));
        for (const x of extra) {
          addColumn(x.h, head.length - 1, () => '');
          cells = 0;
          map.set(head.length - 1, x.k);
        }
        const no = listNo(s.list);
        for (const r of from.rows) {
          if (r.no !== undefined) continue;
          const c = head.map((_, k) => (map.has(k) && map.get(k)! >= 0 ? (r.cells[map.get(k)!] ?? '') : ''));
          rows.push({ from: [{ list: no, at: r.at }], cells: c, was: [...c], by: c.map(() => undefined) });
          into++;
        }
        added += into;
        if (s.mark !== undefined) {
          const names = [list.name, ...[...others.values()].map((x) => x.name)];
          addColumn(s.mark, head.length - 1, (r) => names[r.from[0]!.list] ?? '');
          cells = 0;
        }
        known = undefined;
        break;
      }
      case 'like': {
        const made = s.columns.map((c) => (c.from === undefined ? undefined : at(c.from)));
        const ands = s.columns.map((c) => (c.and === undefined ? undefined : at(c.and)));
        const orderAt = s.columns.map((c) => (c.from === undefined ? undefined : orderOf(c.from)));
        head = s.columns.map((c) => c.to);
        for (const r of rows) {
          const next: { c: string; w: string; b: number | undefined }[] = s.columns.map((c, x) => {
            const k = made[x];
            if (k === undefined) return { c: '', w: '', b: undefined };
            const v = r.cells[k]!;
            let now =
              c.part === 'first'
                ? partsOfName(v)[0]
                : c.part === 'last'
                  ? partsOfName(v)[1]
                  : c.part === 'both'
                    ? spaced(`${v} ${r.cells[ands[x]!] ?? ''}`)
                    : v;
            if (c.form !== undefined) {
              const d = readDay(v, orderAt[x]);
              const n = d?.or !== undefined ? undefined : (d?.n ?? serialDay(v));
              if (d?.or !== undefined) open.push({ at: r.from[0]!.at, why: 'two_days', says: v });
              if (n !== undefined) now = writeDay(n, c.form);
            }
            // half a name in a column of its own was moved, not changed
            const changed = now !== v && c.part === undefined;
            if (changed) {
              cells++;
              if (samples.length < SAMPLES) samples.push({ at: r.from[0]!.at, column: c.to, was: v, now });
            }
            return { c: now, w: r.was[k]!, b: changed ? i : r.by[k] };
          });
          r.cells = next.map((x) => x.c);
          r.was = next.map((x) => x.w);
          r.by = next.map((x) => x.b);
        }
        s.columns.forEach((c) => {
          if (c.form !== undefined) orders.set(fold(c.to), /^mm/.test(c.form) ? 'mdy' : 'dmy');
        });
        known = undefined;
        break;
      }
      case 'order': {
        const cs = s.by.map((b) => ({
          k: at(b.column),
          last: b.part === 'last',
          first: new Map((b.first ?? []).map((v, i) => [tight(v), i])),
          down: b.down === true,
          f: compare(cols()[at(b.column)]!.is, orderOf(b.column)),
        }));
        const last = rows.filter((r) => r.no !== undefined);
        rows = [
          ...real().sort((a, b) => {
            for (const c of cs) {
              const say = (r: W) => (c.last ? partsOfName(r.cells[c.k]!).reverse().join(' ') : r.cells[c.k]!);
              if (c.first.size > 0) {
                const [x, y] = [c.first.get(tight(a.cells[c.k]!)) ?? 99, c.first.get(tight(b.cells[c.k]!)) ?? 99];
                if (x !== y) return x - y;
                continue;
              }
              const d = c.f(say(a), say(b), c.down);
              if (d !== 0) return d;
            }
            return 0;
          }),
          ...last,
        ];
        break;
      }
      case 'top':
        drop(new Set(real().slice(s.n)));
        break;
      case 'sheets':
        sheetBy = s.by;
        break;
      case 'sum_up': {
        const by = s.by.map(at);
        const groups = new Map<string, W[]>();
        for (const r of real()) {
          const key = by.map((k) => fold(r.cells[k]!)).join('\u0000');
          groups.set(key, [...(groups.get(key) ?? []), r]);
        }
        const names = [...by.map((k) => head[k]!), ...s.of.map((x) => x.to)];
        const signs = s.of.map((x) =>
          x.column === undefined
            ? undefined
            : real()
                .map((r) => readAmount(r.cells[at(x.column!)]!)?.sign)
                .find((v) => v !== undefined),
        );
        const comma = s.of.map((x) => x.column !== undefined && commaIn(real().map((r) => r.cells[at(x.column!)]!)));
        const indian = s.of.map((x) => x.column !== undefined && indianIn(real().map((r) => r.cells[at(x.column!)]!)));
        const cents = s.of.map((x) => x.column !== undefined && real().some((r) => readAmount(r.cells[at(x.column!)]!)?.cents === true));
        const made = [...groups.values()].map((g): W => {
          const c = [
            ...by.map((k) => g[0]!.cells[k]!),
            ...s.of.map((x, y) => {
              if (x.as === 'count') return String(g.length);
              const ns = g.map((r) => readAmount(r.cells[at(x.column!)]!)?.n).filter((n): n is number => n !== undefined);
              if (ns.length === 0) return '';
              const v =
                x.as === 'sum'
                  ? ns.reduce((a, b) => a + b, 0)
                  : x.as === 'average'
                    ? ns.reduce((a, b) => a + b, 0) / ns.length
                    : x.as === 'most'
                      ? Math.max(...ns)
                      : Math.min(...ns);
              return writeAmount(Math.round(v * 100) / 100, {
                ...(signs[y] !== undefined ? { sign: signs[y] } : {}),
                cents: cents[y] === true || x.as === 'average',
                indian: indian[y] === true,
                comma: comma[y] === true,
              });
            }),
          ];
          return {
            from: g.flatMap((r) => r.from),
            cells: c,
            was: c.map((v, k) => (k < by.length ? v : '')),
            by: c.map((_, k) => (k < by.length ? undefined : i)),
          };
        });
        rows = made;
        head = names;
        known = undefined;
        break;
      }
    }
    did.push({ step: i, cells, out, in: into, samples, open });
  });

  // one sheet for each value of a column, of the rows as they are in the end
  const sheets = sheetBy === undefined || at(sheetBy) < 0 ? undefined : sheetsBy(rows, head, at(sheetBy));
  const came = list.rows.length + list.empty.length;
  const joined = gone.filter((g) => g.into !== undefined).length;
  return {
    head,
    rows: rows.map((r) => ({
      from: r.from,
      cells: r.cells.map((now, k) => ({ now, ...(r.by[k] !== undefined ? { was: r.was[k]!, by: r.by[k]! } : {}) })),
    })),
    did,
    gone,
    ...(sheets !== undefined ? { sheets } : {}),
    count: { came, added, gone: came + added - rows.length, joined, are: rows.length },
  };
}

function sheetsBy(rows: readonly W[], head: readonly string[], k: number): NonNullable<Done['sheets']> {
  const names: string[] = [];
  const by = new Map<string, number>();
  const of = rows.map((r) => {
    const v = spaced(r.cells[k]!) === '' ? 'None' : spaced(r.cells[k]!);
    if (!by.has(fold(v))) {
      by.set(fold(v), names.length);
      names.push(v);
    }
    return by.get(fold(v))!;
  });
  return { column: head[k]!, names, of };
}

export interface Group<R> {
  readonly rows: readonly R[];
  /** They do not say the same in every column that both fill in. */
  readonly differ: boolean;
  /** The columns they differ in. */
  readonly in: readonly string[];
}
/**
 * Rows that are the same thing twice. Without columns to go by: those with the same address, number or code, where that column tells rows
 * apart at all, and no code says otherwise; and rows that are the same all through.
 */
export function doublesIn<R extends { readonly cells: readonly string[] }>(
  rows: readonly R[],
  cols: readonly Col[],
  by: readonly string[],
  at: (name: string) => number,
  orderOf: (name: string) => Order | undefined,
): Group<R>[] {
  const col = (k: number) => cols.find((c) => c.k === k)!;
  const named = by.map(at).filter((k) => k >= 0);
  const keyed = rows.map((r) => cols.map((c) => keyOf(c.is, r.cells[c.k] ?? '', orderOf(c.name))));
  const parent = rows.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const strong = named.length > 0 ? [] : strongIn(cols);
  const ids =
    named.length > 0
      ? []
      : cols.filter((c) => c.is === 'id' && c.distinct >= c.filled * 0.8 && c.filled >= rows.length * 0.5).map((c) => c.k);
  const link = (keys: readonly string[]) => {
    const first = new Map<string, number>();
    keys.forEach((key, i) => {
      if (key === '') return;
      const f = first.get(key);
      if (f === undefined) first.set(key, i);
      else if (!ids.some((k) => keyed[f]![k] !== '' && keyed[i]![k] !== '' && keyed[f]![k] !== keyed[i]![k]))
        parent[Math.max(root(i), root(f))] = Math.min(root(i), root(f));
    });
  };
  if (named.length > 0) link(keyed.map((x) => (named.every((k) => x[k] !== '') ? named.map((k) => x[k]).join('\u0000') : '')));
  else {
    for (const k of strong) link(keyed.map((x) => x[k]!));
    link(keyed.map((x) => (x.filter((v) => v !== '').length >= 2 ? x.join('\u0000') : '')));
  }
  const groups = new Map<number, number[]>();
  rows.forEach((_, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]));
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => {
      const diff = cols.filter((c) => new Set(g.map((i) => keyed[i]![c.k]!).filter((v) => v !== '')).size > 1).map((c) => col(c.k).name);
      return { rows: g.map((i) => rows[i]!), differ: diff.length > 0, in: diff };
    });
}
/** Columns that tell one row from another: an address, a phone number or a code that hardly ever comes twice. */
export const strongIn = (cols: readonly Col[]): number[] =>
  cols
    .filter((c) => (c.is === 'email' || c.is === 'phone' || c.is === 'id') && c.filled >= 3 && c.distinct >= c.filled * 0.8)
    .map((c) => c.k);
export { EMAIL, type DayForm };
/** A number of a phone as the step writes them. */
export const phoneAs = (v: string, s: Step): string | undefined => {
  if (s.do !== 'phones') return undefined;
  const p = readPhone(v);
  if (p === undefined) return undefined;
  const code = p.code ?? s.code;
  if (s.as === 'abroad') return code === undefined ? undefined : `+${code}${p.own}`;
  if (p.code !== undefined && p.code !== s.code) return `+${p.code}${p.own}`;
  const d = `${s.nought === true ? '0' : ''}${p.own}`;
  if (s.groups === undefined || s.groups.reduce((a, b) => a + b, 0) !== d.length) return d;
  let k = 0;
  return s.groups.map((n) => d.slice(k, (k += n))).join(' ');
};
