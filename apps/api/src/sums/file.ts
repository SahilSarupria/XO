/**
 * ADR 0162 — the sum as an Excel file that goes on working it out: the numbers in cells of their own, and every line a formula made of those cells. What was
 * turned round is a formula too, so that another price in the sheet gives another number of tickets.
 */
import { excel, type CellFormula, type SheetOut } from '@xo/list-work';
import { lineOf, quantityOf, quantityWords, valueOf, worked, type Expr, type Kind, type Sum, worth } from '@xo/reckoning';

const money = (cur: string | undefined): string => `"${/^[A-Z]{3}$/.test(cur ?? '') ? `${cur!} ` : (cur ?? '£')}"#,##0.00`;
const form = (kind: Kind, cur: string | undefined): string => (kind === 'money' ? money(cur) : kind === 'percent' ? '0.##%' : '');
const num = (n: number): string => String(Number(n.toPrecision(15)));

/** Only whole ones that there are, rounded down, as a sum says it: minus the next whole one of minus it. */
function down(e: Expr): Expr | undefined {
  if (typeof e === 'number' || !('op' in e) || e.op !== '-' || e.b !== 0) return undefined;
  const a = e.a;
  if (typeof a === 'number' || !('op' in a) || a.op !== '*' || a.a !== -1 || typeof a.b === 'number' || !('up' in a.b)) return undefined;
  const x = a.b.up;
  return typeof x !== 'number' && 'op' in x && x.op === '*' && x.a === -1 ? x.b : undefined;
}
/** An expression as a formula. A percentage stands in its cell as Excel has it: 0.2, shown as 20%. */
function formula(e: Expr, s: Sum, ref: (id: string) => string, over0 = 0, right = false): string {
  const kindOf = (id: string): Kind | undefined => (quantityOf(s, id) ?? lineOf(s, id))?.kind;
  if (typeof e === 'number') return e < 0 ? `(${num(e)})` : num(e);
  if ('q' in e || 'line' in e) {
    const id = 'q' in e ? e.q : e.line;
    return kindOf(id) === 'percent' ? `(${ref(id)}*100)` : ref(id);
  }
  if ('share' in e) {
    const x = e.share;
    if (typeof x === 'object' && ('q' in x || 'line' in x) && kindOf('q' in x ? x.q : x.line) === 'percent')
      return ref('q' in x ? x.q : x.line);
    return `(${formula(x, s, ref)}/100)`;
  }
  if ('up' in e) {
    // ROUNDUP goes away from nothing: under it, the next whole one is the other way
    const v = worth(e.up, s, new Map());
    return v !== undefined && v < 0 ? `-INT(0.000000001-(${formula(e.up, s, ref)}))` : `ROUNDUP(${formula(e.up, s, ref)}-0.000000001,0)`;
  }
  const whole = down(e);
  if (whole !== undefined) return `INT(${formula(whole, s, ref)}+0.000000001)`;
  const rank = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 }[e.op];
  const out = `${formula(e.a, s, ref, rank)}${e.op}${formula(e.b, s, ref, rank, e.op === '-' || e.op === '/')}`;
  return rank < over0 || (rank === over0 && right) ? `(${out})` : out;
}
/** The same with one number put in for another, and what falls away left out. */
function put(e: Expr, s: Sum, id: string, v: number): Expr {
  if (typeof e === 'number') return e;
  if ('q' in e) return e.q === id ? v : e;
  if ('line' in e) return put(lineOf(s, e.line)!.expr, s, id, v);
  if ('share' in e) {
    const x = put(e.share, s, id, v);
    return typeof x === 'number' ? x / 100 : { share: x };
  }
  if ('up' in e) {
    const x = put(e.up, s, id, v);
    return typeof x === 'number' ? Math.ceil(x) : { up: x };
  }
  const [a, b] = [put(e.a, s, id, v), put(e.b, s, id, v)];
  if (typeof a === 'number' && typeof b === 'number')
    return e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : e.op === '/' ? a / b : a ** b;
  if (e.op === '+') return a === 0 ? b : b === 0 ? a : { op: '+', a, b };
  if (e.op === '-') return b === 0 ? a : { op: '-', a, b };
  if (e.op === '*') return a === 0 || b === 0 ? 0 : a === 1 ? b : b === 1 ? a : { op: '*', a, b };
  if (e.op === '/') return a === 0 ? 0 : b === 1 ? a : { op: '/', a, b };
  return { op: e.op, a, b };
}
/** What the number that is found is, as a formula: the goal line is straight in it, or straight in one divided by it. */
function foundBy(s: Sum, ref: (id: string) => string): string | undefined {
  const free = quantityOf(s, s.free!)!;
  const goal = s.goal!;
  const line: Expr = { line: goal.line };
  const w = worked(s);
  const at = (n: number): number | undefined => {
    const x = worked(
      {
        ...s,
        quantities: s.quantities.map((y) => (y.id === free.id ? { ...y, value: n } : y)),
        free: undefined,
        goal: undefined,
      } as unknown as Sum,
      new Map([[free.id, n]]),
    );
    return x.values.get(goal.line);
  };
  const [f1, f2, f7] = [at(1), at(2), at(7)];
  const exact = w.exact;
  if (f1 === undefined || f2 === undefined || f7 === undefined || exact === undefined) return undefined;
  const [g, one, two] = [
    num(goal.value),
    formula(put(line, s, free.id, 1), s, ref, 1, true),
    formula(put(line, s, free.id, 2), s, ref, 1, true),
  ];
  let f: string | undefined;
  if (Math.abs(f1 + (f2 - f1) * 6 - f7) <= 1e-7 * Math.max(1, Math.abs(f7))) f = `1+(${g}-${one})/(${two}-${one})`;
  else {
    const slope = (f1 - f2) / 0.5;
    if (Math.abs(f1 + slope * (1 / 7 - 1) - f7) <= 1e-7 * Math.max(1, Math.abs(f7))) f = `1/(1+(${g}-${one})/((${one}-${two})*2))`;
  }
  if (f === undefined) return undefined;
  if (free.whole !== true) return free.kind === 'percent' ? `(${f})/100` : f;
  // up to the next whole one, or down, whichever keeps the goal
  const v = w.values.get(free.id)!;
  return v >= exact - 1e-9 ? `MAX(0,ROUNDUP(${f}-0.000000001,0))` : `MAX(0,ROUNDDOWN(${f}+0.000000001,0))`;
}
export function sumFile(s: Sum): { readonly name: string; readonly bytes: Buffer } {
  const w = worked(s);
  const cur = s.currency;
  // the sheet's rows: the numbers, then the lines, both in column B
  const order = [...s.quantities.map((x) => x.id), ...s.lines.map((l) => l.id)];
  const ref = (id: string): string => `$B$${order.indexOf(id) + 2 + (s.lines.some((l) => l.id === id) ? 1 : 0)}`;
  const cells = new Map<string, CellFormula>();
  const rows: string[][] = [];
  const put1 = (row: number, c: CellFormula) => cells.set(`${row}:1`, c);
  for (const x of s.quantities) {
    const v = x.id === s.free ? w.values.get(x.id) : valueOf(x);
    const n = v === undefined ? undefined : x.kind === 'percent' ? v / 100 : v;
    const f = x.id === s.free ? foundBy(s, ref) : undefined;
    if (n !== undefined)
      put1(rows.length, { v: n, ...(f !== undefined ? { f } : {}), ...(form(x.kind, cur) !== '' ? { as: form(x.kind, cur) } : {}) });
    const words = v === undefined ? '' : quantityWords({ ...x, value: v }, cur).replace(/^[^\d−-]*[−-]?[\d.,]+%?\s*/, '');
    rows.push([
      x.name,
      '',
      words,
      x.id === s.free ? 'found' : x.off === true ? 'left out' : x.from !== undefined ? `from ${x.from.list}` : (x.guess ?? ''),
    ]);
  }
  rows.push(['', '', '', '']);
  for (const l of s.lines) {
    const v = w.values.get(l.id);
    const e = formula(l.expr, s, ref);
    if (v !== undefined)
      put1(rows.length, {
        v: l.kind === 'percent' ? v / 100 : v,
        f: l.kind === 'percent' ? `(${e})/100` : e,
        ...(form(l.kind, cur) !== '' ? { as: form(l.kind, cur) } : {}),
      });
    rows.push([
      l.name,
      '',
      [l.unit ?? '', l.per !== undefined ? `per ${l.per}` : ''].filter((y) => y !== '').join(' '),
      l.id === s.answer ? 'the answer' : '',
    ]);
  }
  const sheet: SheetOut = {
    name: 'Sum',
    head: ['What', 'Number', 'In', 'Note'],
    rows,
    formula: (r, k) => cells.get(`${r}:${k}`),
    marked: (r, k) => k === 1 && rows[r]![3] === 'the answer',
  };
  const called =
    s.name
      .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Sum';
  return { name: `${called}.xlsx`, bytes: excel([sheet]) };
}
