/** ADR 0160 — a sum in words and as pieces to look at: "134 tickets cover it, and £10 is over." The words are put together from what was worked out, and from nothing else. */
import { lineOf, quantityOf, type Expr, type Kind, type Line, type Quantity, type Sum } from './model.js';
import { stem } from './terms.js';
import { clean, worked, type Worked } from './work.js';

export function money(n: number, currency = '£'): string {
  const r = Math.round(Math.abs(n) * 100) / 100;
  const s = r.toLocaleString('en-GB', Number.isInteger(r) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 && r !== 0 ? '−' : ''}${/^[A-Z]{3}$/.test(currency) ? `${currency} ` : currency}${s}`;
}
export function number(n: number): string {
  const a = Math.abs(n);
  const at = a >= 100 ? 1 : a >= 1 ? 2 : 3;
  return clean(Number(n.toFixed(at)))
    .toLocaleString('en-GB', { maximumFractionDigits: 3 })
    .replace('-', '−');
}
const oneOf = (unit: string): string => {
  const w = unit.split(' ');
  return [...w.slice(0, -1), stem(w.at(-1)!) === 'person' ? 'person' : stem(w.at(-1)!)].join(' ');
};
export function withUnit(n: number, unit: string | undefined): string {
  if (unit === undefined || unit === '') return number(n);
  if (/^(?:g|kg|ml|cl|m|cm|mm|km|m²|lb|oz)$/.test(unit)) return `${number(n)} ${unit}`;
  return `${number(n)} ${Math.abs(n) === 1 ? oneOf(unit) : unit}`;
}
export const written = (n: number, x: { readonly kind: Kind; readonly unit?: string | undefined }, currency?: string): string =>
  x.kind === 'money' ? money(n, currency) : x.kind === 'percent' ? `${number(n)}%` : withUnit(n, x.unit);
const perWords = (per: string | undefined): string =>
  per === undefined
    ? ''
    : per === 'each'
      ? ' each'
      : /^(?:hour|day|week|month|year)$/.test(per)
        ? per === 'hour'
          ? ' an hour'
          : ` a ${per}`
        : ` per ${per}`;
export const quantityWords = (x: Quantity, currency?: string): string =>
  x.value === undefined ? 'open' : `${written(x.value, x, currency)}${perWords(x.per)}`;
export const lineWords = (l: Line, n: number, currency?: string): string => `${written(n, l, currency)}${perWords(l.per)}`;

export type Piece = { readonly q: string } | { readonly line: string } | { readonly n: string } | { readonly op: string };
const RANK: Readonly<Record<string, number>> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
/** A line as it is written on paper, with no more brackets than it needs. */
export function piecesOf(e: Expr, rank = 0, right = false): readonly Piece[] {
  if (typeof e === 'number') return [{ n: number(e) }];
  if ('q' in e) return [{ q: e.q }];
  if ('line' in e) return [{ line: e.line }];
  if ('share' in e) return piecesOf(e.share, rank);
  if ('up' in e) return piecesOf(e.up, rank, right);
  // "× (1 + 20%)" is said as "+ 20%"
  if (
    e.op === '*' &&
    typeof e.b === 'object' &&
    'op' in e.b &&
    (e.b.op === '+' || e.b.op === '-') &&
    e.b.a === 1 &&
    typeof e.b.b === 'object' &&
    'share' in e.b.b
  ) {
    const inside: Piece[] = [...piecesOf(e.a, 1.5), { op: e.b.op === '+' ? '+' : '−' }, ...piecesOf(e.b.b, 2)];
    return rank > 1 ? [{ op: '(' }, ...inside, { op: ')' }] : inside;
  }
  const mine = RANK[e.op]!;
  const sign = { '+': '+', '-': '−', '*': '×', '/': '÷', '^': '^' }[e.op];
  const out: Piece[] = [...piecesOf(e.a, mine), { op: sign }, ...piecesOf(e.b, mine, e.op === '-' || e.op === '/')];
  return mine < rank || (mine === rank && right) ? [{ op: '(' }, ...out, { op: ')' }] : out;
}

const low = (s: string): string => (/^\p{Lu}\p{Lu}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
/** The answer in one sentence. */
export function says(s: Sum, w: Worked = worked(s)): string {
  const cur = s.currency;
  if (w.open.length > 0) {
    const names = w.open.slice(0, 3).map((id) => low(quantityOf(s, id)?.name ?? ''));
    return `Still to say: ${names.length < 2 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`}.`;
  }
  if (s.free !== undefined) {
    const x = quantityOf(s, s.free)!;
    const goal = s.goal!;
    const line = lineOf(s, goal.line);
    if (w.never === true)
      return x.kind === 'money' ? 'No price does it.' : `However many it is, it is never enough: each one brings in no more than it costs.`;
    const n = w.values.get(s.free);
    if (n === undefined) return '';
    const v = w.values.get(goal.line);
    const said = `${written(n, x, cur)}${x.per !== undefined && /^(?:day|week|month|year)$/.test(x.per) ? ` a ${x.per}` : ''}`;
    const more = v === undefined ? 0 : v - goal.value;
    const wanted = s.quantities.find((y) => /^What you (?:want|need)/.test(y.name));
    if (line?.name === 'Still there') return `It lasts ${said}.`;
    if (line?.name === 'Ahead by') return `After ${said} it has paid for itself.`;
    if (line?.name === 'More than you need') return `It takes ${said}.`;
    if (x.kind === 'money') return `${x.name}: ${said}.`;
    if (line?.name === 'Difference') return `${said}, to be left with as much as before.`;
    const over = more > 0.004 && line?.kind === 'money' && x.whole === true ? `, with ${money(more, cur)} over` : '';
    return wanted !== undefined && line?.name === 'More than you want'
      ? `${said}, and you have the ${money(wanted.value ?? 0, cur)} you want${over}.`
      : goal.value !== 0 && line !== undefined
        ? line.name === 'Left over'
          ? `${said}, with ${written(v ?? 0, line, cur)} left over.`
          : `${said}, and ${low(line.name)} is ${written(v ?? 0, line, cur)}.`
        : `${said} cover it${over}.`.replace(/^(1 \S+(?: \S+)?) cover it/, '$1 covers it');
  }
  const l = lineOf(s, s.answer);
  const v = w.values.get(s.answer);
  if (l === undefined || v === undefined) return '';
  const said = lineWords(l, v, cur);
  if (/change by$/.test(l.name)) {
    const could = s.lines.find((x) => x.name === 'You could lose');
    const c = could === undefined ? undefined : w.values.get(could.id);
    const what = low(l.name.replace(/ change by$/, ''));
    const first =
      Math.abs(v) < 0.05 ? `${CAP(what)} stay about the same.` : `${CAP(what)} go ${v > 0 ? 'up' : 'down'} by ${number(Math.abs(v))}%.`;
    return c !== undefined && c > 0 ? `${first} You could lose ${number(c)}% of your customers before it is worse.` : first;
  }
  if (l.name === 'Difference' && s.lines.some((x) => x.name === 'Left now'))
    return Math.abs(v) < 0.005 ? 'It comes to the same.' : `${money(Math.abs(v), cur)} ${v > 0 ? 'more' : 'less'} than before.`;
  if (l.name === 'Difference' && s.lines.some((x) => x.name === 'The second'))
    return Math.abs(v) < 0.005 ? 'Both come to the same.' : `The ${v > 0 ? 'second' : 'first'} is ${money(Math.abs(v), cur)} less.`;
  if (/^Share \d+$/.test(l.name) || (s.quantities.some((x) => x.name === 'To share out') && s.lines.length > 1))
    return `${s.lines.map((x) => `${/^Share \d+$/.test(x.name) ? '' : `${x.name} `}${lineWords(x, w.values.get(x.id) ?? 0, cur)}`).reduce((a, b, i, all) => (i === 0 ? b : i === all.length - 1 ? `${a} and ${b}` : `${a}, ${b}`), '')}.`;
  if (l.name === 'Left over') return v < 0 ? `It does not cover the costs: ${money(-v, cur)} short.` : `${said} is left.`;
  if (l.name === 'Comes to' || l.name === 'Together') return `It comes to ${said}.`;
  if (l.name === 'Changes what is left by') return v < 0 ? `${lineWords(l, -v, cur)} less is left.` : `${said} more is left.`;
  return `${l.name}: ${said}.`;
}
const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** What a quantity is, for a small label: "Hall £1,200". */
export const called = (x: Quantity, currency?: string): string => `${x.name} ${quantityWords(x, currency)}`;
