/**
 * ADR 0161 — where a sentence was read wrongly, or not at all: its numbers as chips a person puts where they belong. What comes in, what goes out, how many,
 * so many percent; each once, or times whatever is counted. From there the sum is put together by the same rules as ever, with nothing guessed.
 */
import { nameOf, roleOf } from './build.js';
import { SPENT } from './lexicon/words.js';
import {
  allOf,
  less,
  ln,
  minus,
  more,
  over,
  plus,
  q,
  share,
  times,
  LIMITS,
  type Expr,
  type Kind,
  type Line,
  type Quantity,
  type Sum,
} from './model.js';
import { measureOf, stem, termsIn, type Term } from './terms.js';

export type Place = 'in' | 'out' | 'many' | 'want' | 'top' | 'off' | 'share' | 'none';
export const PLACES: Readonly<Record<Kind, readonly Place[]>> = {
  money: ['in', 'out', 'want', 'none'],
  number: ['many', 'none'],
  percent: ['top', 'off', 'share', 'none'],
};
export type Find = 'total' | 'left' | 'many' | 'price';
export const FINDS: readonly Find[] = ['total', 'left', 'many', 'price'];
/** However many are looked for: stands among the chips something is times of. */
export const OPEN = 'x';
export interface Chip {
  readonly id: string;
  readonly name: string;
  readonly said: string;
  readonly kind: Kind;
  readonly value: number;
  readonly unit?: string;
  readonly place: Place;
  /** What it is times of: 25 kids, 3 nights, or however many are looked for. Nothing is once. */
  readonly by?: readonly string[];
}
export interface Board {
  readonly chips: readonly Chip[];
  readonly find: Find;
  /** For the price: one of what. */
  readonly over?: string;
  readonly currency?: string;
}
const INCOME =
  /\b(?:sell|sells|selling|sold|charge|charging|entry|entrance|tickets?|admission|comes in|came in|takings|sales|income|earn)\b/i;
const placeOf = (x: Term, asked: string): Place => {
  if (x.kind === 'number') return 'many';
  if (x.kind === 'percent') {
    const r = roleOf(x);
    return ['off', 'cut', 'lose'].includes(r) ? 'off' : r === 'share' || r === 'keep' ? 'share' : 'top';
  }
  const near = `${x.before.slice(-40)} ${x.after.slice(0, 24)}`;
  if (/\b(?:want|like to (?:have|make|earn)|to keep)\b[^,;.]*$/i.test(x.before) && !INCOME.test(x.before)) return 'want';
  if (/\bcame in\b|\bcomes in\b|\btake in\b/.test(asked)) return 'in';
  return INCOME.test(near) && !(SPENT.test(x.before.slice(-24)) && !/\bcharge|\bsell/i.test(x.before)) ? 'in' : 'out';
};
/** The numbers of a text, each with the place it most likely has. */
export function boardOf(text: string, rules: { readonly currency?: string } = {}): Board | undefined {
  const terms = termsIn(text, rules).slice(0, 12);
  if (terms.length === 0) return undefined;
  const asked = text.toLowerCase();
  const seen = new Map<string, number>();
  const counts = terms.filter((x) => x.kind === 'number');
  const idOf = (x: Term): string => `c${terms.indexOf(x) + 1}`;
  const first = terms.map((x): Chip => {
    const n = nameOf(x);
    const k = (seen.get(n) ?? 0) + 1;
    seen.set(n, k);
    const place = placeOf(x, asked);
    const per = Object.keys(x.dim).filter((d) => x.dim[d]! < 0);
    const own = per.flatMap((d) => counts.filter((c) => c !== x && (c.dim[d] ?? 0) > 0).map(idOf));
    // "€9 breakfast per person per day", "3 nights in a double room at €128"
    const clause = /^[^.;?!,]{0,60}/.exec(text.slice(x.to))![0].split(/\b(?:plus|and|for)\b|[£$€₹\d]/i)[0]!;
    const told =
      x.kind !== 'money'
        ? []
        : [...clause.matchAll(/\b(?:per|an?|each|every)\s+(\p{L}+)/giu)].flatMap((m) =>
            counts.filter((c) => c.noun !== undefined && (measureOf(m[1]!)?.base ?? stem(m[1]!)) === c.noun).map(idOf),
          );
    const prev = terms[x.i - 1];
    const each =
      x.kind === 'money' &&
      told.length === 0 &&
      prev?.kind === 'number' &&
      prev.per === undefined &&
      prev.sentence === x.sentence &&
      /\bat\s*$/i.test(x.before) &&
      x.before.length < 40
        ? [idOf(prev)]
        : [];
    const by =
      x.kind !== 'money' || per.length === 0
        ? [...new Set([...told, ...each])]
        : own.length > 0
          ? own
          : per.some((d) => d !== '?') || counts.length === 0
            ? [OPEN]
            : counts.map(idOf);
    return {
      id: idOf(x),
      name: (k === 1 ? n : `${n} ${k}`).slice(0, LIMITS.name),
      said: x.said.slice(0, LIMITS.said),
      kind: x.kind,
      value: x.v,
      ...(x.kind === 'number' && x.thing !== undefined ? { unit: x.thing } : {}),
      place,
      ...(by.length > 0 ? { by } : {}),
    };
  });
  const many = first.filter((c) => c.place === 'many');
  const find: Find = /\bhow many\b|\bbreak[- ]?even\b/.test(asked)
    ? 'many'
    : /\b(?:charge|what price|must .* cost|price per|how much each)\b/.test(asked) &&
        many.length > 0 &&
        !first.some((c) => c.place === 'in')
      ? 'price'
      : /\b(?:left|profit|make|earn|over)\b/.test(asked) && first.some((c) => c.place === 'in')
        ? 'left'
        : 'total';
  // what is looked for only stands where it is looked for; else what is paid for each is times what there is
  const chips = first.map((c): Chip => {
    if (c.by === undefined || find === 'many') {
      const all = c.by !== undefined && c.by.includes(OPEN) ? [...new Set([...many.map((x) => x.id), OPEN])] : c.by;
      return all === undefined ? c : { ...c, by: all };
    }
    const { by, ...rest } = c;
    const real = by.includes(OPEN) ? many.map((x) => x.id) : by;
    return real.length > 0 ? { ...rest, by: real } : rest;
  });
  const currency = terms.find((x) => x.currency !== undefined)?.currency ?? rules.currency;
  return {
    chips,
    find,
    ...(find === 'price' && many.length > 0 ? { over: many.at(-1)!.id } : {}),
    ...(currency !== undefined ? { currency } : {}),
  };
}
/** The sum the chips make as they lie, or what is missing for it. */
export function sumOf(b: Board): { readonly sum: Sum } | { readonly missing: string } {
  const used = b.chips.filter((c) => c.place !== 'none' && PLACES[c.kind].includes(c.place));
  const at = (p: Place) => used.filter((c) => c.place === p);
  const name = (c: Pick<Chip, 'id'>): string => `q${c.id.slice(1)}`;
  const quantities: Quantity[] = [];
  const id = (c: Chip): Expr => {
    if (!quantities.some((x) => x.id === name(c)))
      quantities.push({
        id: name(c),
        name: c.name,
        kind: c.kind,
        value: c.value,
        said: c.said,
        ...(c.unit !== undefined ? { unit: c.unit } : {}),
        ...(c.by !== undefined && c.by.length > 0 ? { per: 'each' } : {}),
        ...(c.kind === 'number' && Number.isInteger(c.value) && c.unit !== undefined ? { whole: true as const } : {}),
      });
    return q(name(c));
  };
  const lines: Line[] = [];
  const line = (title: string, expr: Expr): Expr => {
    lines.push({ id: `l${lines.length + 1}`, name: title, kind: 'money', expr });
    return ln(`l${lines.length}`);
  };
  /** A sum of money with whatever it is times of. */
  const worthOf = (c: Chip): Expr =>
    (c.by ?? []).reduce<Expr>(
      (e, k) =>
        k === OPEN
          ? b.find === 'many'
            ? times(e, q('q90'))
            : e
          : used.some((x) => x.id === k && x.place === 'many')
            ? times(e, id(used.find((x) => x.id === k)!))
            : e,
      id(c),
    );
  const all = (p: Place): Expr => allOf(at(p).map(worthOf), plus);
  const end = (o: Partial<Sum> = {}): { readonly sum: Sum } => {
    const rest = b.chips.filter((c) => c.place !== 'none' && !quantities.some((x) => x.id === name(c))).map((c) => c.said);
    return {
      sum: {
        name: '',
        ...(b.currency !== undefined ? { currency: b.currency } : {}),
        quantities,
        lines,
        answer: lines.at(-1)!.id,
        ...(rest.length > 0 ? { unused: rest } : {}),
        ...o,
      },
    };
  };
  const adjust = (e: Expr): Expr =>
    used.reduce(
      (x, c) =>
        c.place === 'top' ? more(x, id(c)) : c.place === 'off' ? less(x, id(c)) : c.place === 'share' ? times(x, share(id(c))) : x,
      e,
    );
  const percents = used.some((c) => c.kind === 'percent');
  if (b.find === 'many') {
    if (!at('in').some((c) => c.by?.includes(OPEN) === true)) return { missing: 'Say what each one brings in.' };
    if (at('out').length + at('want').length === 0) return { missing: 'Say what has to be covered.' };
    quantities.push({ id: 'q90', name: 'How many', kind: 'number', whole: true });
    const comes = line('Comes in', adjust(all('in')));
    const goes = line('Goes out', all('out'));
    const left = line('Left over', minus(comes, goes));
    if (at('want').length > 0) line('More than you want', minus(left, all('want')));
    return end({ answer: 'q90', free: 'q90', goal: { line: lines.at(-1)!.id, op: 'least', value: 0 }, adds: { line: 'l2', each: 'q90' } });
  }
  if (b.find === 'price') {
    const n = used.find((c) => c.id === b.over && c.place === 'many') ?? at('many').at(-1);
    if (n === undefined) return { missing: 'Say over how many it is shared out.' };
    const money = [...at('out'), ...at('in'), ...at('want')];
    if (money.length === 0) return { missing: 'Say what it costs.' };
    const together = line('Together', allOf(money.map(worthOf), plus));
    const one = over(together, id(n));
    line(
      'Price for one',
      percents
        ? used.reduce<Expr>(
            (e, c) =>
              c.place === 'top'
                ? more(e, id(c))
                : c.place === 'off'
                  ? over(e, minus(1, share(id(c))))
                  : c.place === 'share'
                    ? times(e, share(id(c)))
                    : e,
            one,
          )
        : one,
    );
    return end({ adds: { line: 'l1', each: name(n) } });
  }
  if (b.find === 'left') {
    if (at('in').length === 0) return { missing: 'Say what comes in.' };
    const comes = line('Comes in', adjust(all('in')));
    const goes = line('Goes out', allOf([...at('out'), ...at('want')].map(worthOf), plus));
    line('Left over', minus(comes, goes));
    return end({ adds: { line: 'l2' } });
  }
  const parts = [...at('in'), ...at('out'), ...at('want')].map(worthOf);
  if (parts.length === 0) {
    // "40% of the 260 guests"
    const n = at('many');
    if (n.length === 0) return { missing: 'Say what is added up.' };
    lines.push({
      id: 'l1',
      name: 'Comes to',
      kind: 'number',
      ...(n[0]!.unit !== undefined ? { unit: n[0]!.unit } : {}),
      expr: adjust(n.map(id).reduce((x, y) => times(x, y))),
    });
    return end();
  }
  if (!percents) line('Comes to', allOf(parts, plus));
  else line('Comes to', adjust(line('Together', allOf(parts, plus))));
  return end({ adds: { line: 'l1' } });
}
