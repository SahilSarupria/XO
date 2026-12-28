/**
 * ADR 0161 — formulas as people paste them: "Total = (hours × rate + materials) × 1.2", with a line for each number. An assistant that worked something out hands
 * it over like this too. The names are the business's; the working out is done here.
 */
import {
  LIMITS,
  ln,
  minus,
  over,
  plus,
  power,
  q,
  share,
  times,
  type Expr,
  type Kind,
  type Line,
  type Quantity,
  type Sum,
} from './model.js';
import { measureOf } from './terms.js';
import { worked } from './work.js';

const BULLET = /^\s*(?:[-*•·▪◦–—]|\d{1,2}[.)])\s+/;
const tidy = (s: string): string =>
  s
    .replace(/\*\*|__|`/g, '')
    .replace(/\\(?:times|cdot)/g, '×')
    .replace(/\\(?:div)/g, '÷')
    .replace(/\\(?:text|mathrm)\{([^}]*)\}/g, '$1')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$/g, ' ')
    .trim();
const VALUE =
  /^(?:about |approx\.? |~\s?)?([£$€₹])?\s?(-?\d[\d,]*(?:\.\d+)?)\s?(k|m(?![\p{L}²2]))?\s?(%|percent\b|[£$€₹])?\s*(?:(?:\/|per\s+|an?\s+|each\s+)?([\p{L}²]+(?:\s+[\p{L}²]+)?))?\s*(?:\(.*\))?$/iu;
interface Value {
  readonly value: number;
  readonly kind: Kind;
  readonly unit?: string;
  readonly per?: string;
  readonly currency?: string;
}
function valueIn(s: string): Value | undefined {
  const m = VALUE.exec(s.trim());
  if (m === null) return undefined;
  // "4.2 m" is a length, "£4.2m" is millions
  if (/^m$/i.test(m[3] ?? '') && m[1] === undefined) return { value: Number(m[2]!.replace(/,/g, '')), kind: 'number', unit: 'm' };
  const v = Number(m[2]!.replace(/,/g, '')) * (m[3] === undefined ? 1 : /k/i.test(m[3]) ? 1e3 : 1e6);
  if (!Number.isFinite(v)) return undefined;
  const cur = m[1] ?? (/^[£$€₹]$/.test(m[4] ?? '') ? m[4] : undefined);
  const word = m[5]?.trim();
  const paid = /(?:\/|\bper\s|\ban?\s)/i.test(s.slice(s.indexOf(m[2]!) + m[2]!.length));
  const kind: Kind = cur !== undefined ? 'money' : /%|percent/i.test(m[4] ?? '') ? 'percent' : 'number';
  return {
    value: v,
    kind,
    ...(word !== undefined && kind === 'number' && !paid ? { unit: measureOf(word)?.shown ?? word } : {}),
    ...(word !== undefined && paid ? { per: word.toLowerCase() } : {}),
    ...(cur !== undefined ? { currency: cur } : {}),
  };
}
type Token =
  | { readonly t: 'n'; readonly v: number; readonly pct?: true }
  | { readonly t: 'name'; readonly s: string }
  | { readonly t: 'op'; readonly s: string };
function tokens(s: string): readonly Token[] | undefined {
  const out: Token[] = [];
  let at = 0;
  while (at < s.length) {
    const rest = s.slice(at);
    const space = /^\s+/.exec(rest);
    if (space !== null) {
      at += space[0].length;
      continue;
    }
    const n = /^[£$€₹]?\s?(\d[\d,]*(?:\.\d+)?|\.\d+)\s?(%)?/.exec(rest);
    if (n !== null) {
      out.push({ t: 'n', v: Number(n[1]!.replace(/,/g, '')), ...(n[2] !== undefined ? { pct: true as const } : {}) });
      at += n[0].length;
      continue;
    }
    const op = /^(?:×|\*|÷|\/|\+|−|–|-|\^|\(|\)|x(?=\s))/i.exec(rest);
    if (op !== null) {
      const k = { '×': '*', x: '*', X: '*', '÷': '/', '−': '-', '–': '-' }[op[0]] ?? op[0];
      out.push({ t: 'op', s: k });
      at += op[0].length;
      continue;
    }
    const w = /^[\p{L}][\p{L}\d'’&.²]*(?:[ _-](?!x\s)[\p{L}\d][\p{L}\d'’&.²]*)*/iu.exec(rest);
    if (w === null) return undefined;
    // "price times tickets", "rent plus wages"
    const said = /^(.*?)\s+(times|plus|minus|divided by|over|less)\s+/i.exec(`${w[0]} `);
    if (said !== null && said[1]!.trim() !== '') {
      out.push({ t: 'name', s: said[1]!.trim() });
      out.push({
        t: 'op',
        s: { times: '*', plus: '+', minus: '-', less: '-', over: '/', 'divided by': '/' }[said[2]!.toLowerCase() as 'times'],
      });
      at += said[0].length;
      continue;
    }
    out.push({ t: 'name', s: w[0].trim() });
    at += w[0].length;
  }
  return out;
}
/** Sums and products in the order of the school. */
function parse(ts: readonly Token[], nameOf: (s: string) => Expr): Expr | undefined {
  let at = 0;
  const op = (...s: string[]): string | undefined => {
    const t = ts[at];
    if (t?.t === 'op' && s.includes(t.s)) {
      at += 1;
      return t.s;
    }
    return undefined;
  };
  const atom = (): Expr | undefined => {
    const t = ts[at];
    if (t === undefined) return undefined;
    if (op('(') !== undefined) {
      const e = sum();
      return e !== undefined && op(')') !== undefined ? e : undefined;
    }
    if (op('-') !== undefined) {
      const e = atom();
      return e === undefined ? undefined : minus(0, e);
    }
    if (t.t === 'op') return undefined;
    at += 1;
    return t.t === 'n' ? (t.pct === true ? share(t.v) : t.v) : nameOf(t.s);
  };
  const high = (): Expr | undefined => {
    const a = atom();
    if (a === undefined || op('^') === undefined) return a;
    const b = high();
    return b === undefined ? undefined : power(a, b);
  };
  const product = (): Expr | undefined => {
    let a = high();
    for (;;) {
      const o = a === undefined ? undefined : op('*', '/');
      if (o === undefined) return a;
      const b = high();
      if (b === undefined) return undefined;
      a = o === '*' ? times(a!, b) : over(a!, b);
    }
  };
  const sum = (): Expr | undefined => {
    let a = product();
    for (;;) {
      const o = a === undefined ? undefined : op('+', '-');
      if (o === undefined) return a;
      const b = product();
      if (b === undefined) return undefined;
      // "+ 20%" is 20% of what stands before it
      const pct = typeof b === 'object' && 'share' in b;
      a = pct ? times(a!, o === '+' ? plus(1, b) : minus(1, b)) : o === '+' ? plus(a!, b) : minus(a!, b);
    }
  };
  const e = sum();
  return at === ts.length ? e : undefined;
}
const keyOf = (s: string): string =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .replace(/\b(?:the|a|an|of|number|no|total number|your|our|my)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(\p{L}{3,})s\b/gu, '$1');
const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Formulas and the numbers that go into them, out of a text. One formula at least, or it is something else. */
export function readFormulas(text: string): Sum | undefined {
  if (text.length > LIMITS.text || !/[=]/.test(text)) return undefined;
  const values: { name: string; v: Value; said: string }[] = [];
  const rules: { name: string; tokens: readonly Token[]; said: string }[] = [];
  let title: string | undefined;
  for (const raw of text.split('\n')) {
    const l = tidy(raw.replace(BULLET, ''));
    if (l === '' || /^\|?[\s|:-]+\|?$/.test(l)) continue;
    const cells = /^\|(.+)\|$/
      .exec(l)?.[1]
      ?.split('|')
      .map((c) => c.trim());
    const m =
      cells !== undefined && cells.length >= 2
        ? [l, cells[0]!, cells[1]!]
        : (/^([^=:]{1,60}?)\s*[=:]\s*(.+)$/.exec(l) as readonly string[] | null);
    if (m === null) {
      if (title === undefined && l.length <= 60 && rules.length + values.length === 0 && !/[?]$/.test(l)) title = l.replace(/[:.]$/, '');
      continue;
    }
    const name = m[1]!.replace(/\(([^)]*)\)$/, '').trim();
    if (name === '' || /[£$€₹]|^\d/.test(name) || name.split(' ').length > 7) continue;
    // "Profit = 80 × £15 − £800 = £400": what it came to there is worked out here again
    const right = m[2]!.split('=')[0]!.trim().replace(/[.;]$/, '');
    const v = valueIn(right);
    if (v !== undefined) values.push({ name, v, said: l });
    else {
      const ts = tokens(right);
      if (ts !== undefined && ts.some((t) => t.t === 'op') && ts.length >= 3) rules.push({ name, tokens: ts, said: l });
    }
  }
  if (rules.length === 0 || rules.length > LIMITS.lines) return undefined;
  const ids = new Map<string, Expr>();
  const quantities: Quantity[] = [];
  const lines: Line[] = [];
  rules.forEach((r, i) => ids.set(keyOf(r.name), ln(`l${i + 1}`)));
  let currency: string | undefined;
  for (const x of values) {
    const k = keyOf(x.name);
    if (ids.has(k) || quantities.length >= LIMITS.quantities) continue;
    const id = `q${quantities.length + 1}`;
    const { currency: c, ...v } = x.v;
    currency ??= c;
    ids.set(k, q(id));
    quantities.push({ id, name: CAP(x.name).slice(0, LIMITS.name), ...v, said: x.said.slice(0, LIMITS.said) });
  }
  const nameOf = (s: string): Expr => {
    const k = keyOf(s);
    const hit =
      ids.get(k) ?? [...ids].find(([n]) => n !== '' && (n.endsWith(` ${k}`) || k.endsWith(` ${n}`) || n.startsWith(`${k} `)))?.[1];
    if (hit !== undefined) return hit;
    const id = `q${quantities.length + 1}`;
    quantities.push({ id, name: CAP(s).slice(0, LIMITS.name), kind: 'number' });
    ids.set(k, q(id));
    return q(id);
  };
  for (const [i, r] of rules.entries()) {
    const e = parse(r.tokens, nameOf);
    if (e === undefined || quantities.length > LIMITS.quantities) return undefined;
    lines.push({ id: `l${i + 1}`, name: CAP(r.name).slice(0, LIMITS.name), kind: 'number', expr: e });
  }
  // what a line is in: money where money goes into it, and percent where it is called so
  const uses = (e: Expr, seen: ReadonlySet<string> = new Set()): readonly string[] =>
    typeof e === 'number'
      ? []
      : 'q' in e
        ? [e.q]
        : 'line' in e
          ? seen.has(e.line)
            ? ['loop']
            : [`#${e.line}`, ...uses(lines.find((l) => l.id === e.line)!.expr, new Set([...seen, e.line]))]
          : 'share' in e
            ? uses(e.share, seen)
            : 'up' in e
              ? uses(e.up, seen)
              : [...uses(e.a, seen), ...uses(e.b, seen)];
  if (lines.some((l) => uses(l.expr, new Set([l.id])).includes('loop'))) return undefined;
  const kindOf = (e: Expr): Kind => {
    if (typeof e === 'number' || 'share' in e) return 'number';
    if ('q' in e) return quantities.find((x) => x.id === e.q)!.kind === 'money' ? 'money' : 'number';
    if ('line' in e) return kindOf(lines.find((l) => l.id === e.line)!.expr);
    if ('up' in e) return 'number';
    const [a, b] = [kindOf(e.a), kindOf(e.b)];
    if (e.op === '/') return a === 'money' && b !== 'money' ? 'money' : 'number';
    return a === 'money' || b === 'money' ? 'money' : 'number';
  };
  const typed = lines.map((l) => ({ ...l, kind: /%|\bpercent|\bmargin %/i.test(l.name) ? ('percent' as const) : kindOf(l.expr) }));
  const used = new Set(
    typed.flatMap((l) =>
      uses(l.expr)
        .filter((x) => x.startsWith('#'))
        .map((x) => x.slice(1)),
    ),
  );
  const answer = [...typed].reverse().find((l) => !used.has(l.id)) ?? typed.at(-1)!;
  const sum: Sum = {
    name: title ?? answer.name,
    ...(currency !== undefined ? { currency } : {}),
    quantities,
    lines: typed,
    answer: answer.id,
  };
  const w = worked(sum);
  return w.open.length === 0 && w.values.get(sum.answer) === undefined ? undefined : sum;
}
