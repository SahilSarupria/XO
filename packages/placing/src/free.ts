/**
 * ADR 0149 — what a list already says about when somebody can: "Mon, Tue", "weekdays", "not Fridays", "mornings", a day or two of holiday. A
 * cell that cannot be read is not guessed at: whoever it is of is shown, and nothing is taken from it.
 */
import type { ColumnFact } from '@xo/understanding';
import { DAY_RE, spanIn, weekdaysIn } from './when.js';
import type { Free } from './model.js';

const ANY =
  /^(?:any(?:\s*(?:time|day|days|shift|shifts))?|all(?:\s+(?:days|week|shifts|ok))?|always|every\s*day|flexible|yes|y|full(?:[\s-]*time)?|whenever|no\s+(?:preference|limits?|restrictions?))$/i;
const NO = /^(?:none|no|n|never|nothing|-|—|n\/a|0|nil)$/i;
const PART = /\b(early|earlies|late|lates|mornings?|afternoons?|evenings?|nights?|day\s*times?)\b/gi;
export const partName = (w: string): string =>
  ({ earlies: 'early', lates: 'late' })[w.toLowerCase()] ??
  w
    .toLowerCase()
    .replace(/\s*times?$/, '')
    .replace(/s$/, '');

export interface CellFree {
  /** Anybody's guess: whatever day. */
  readonly any?: true;
  readonly none?: true;
  readonly days?: readonly number[];
  readonly parts?: readonly string[];
  readonly spans?: readonly { readonly from: string; readonly to: string }[];
}
export function cellFree(cell: string, today: string): CellFree | undefined {
  const t = cell
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;]+$/, '');
  if (t === '') return {};
  if (ANY.test(t)) return { any: true };
  if (NO.test(t)) return { none: true };
  const not =
    /^(?:(?:any(?:\s*(?:day|time))?|all(?:\s+days)?|every\s*day)\s*,?\s*)?(?:not|except|but(?:\s+not)?|no|apart\s+from|excluding|other\s+than)\s+(.+)$/i.exec(
      t,
    );
  const body = not?.[1] ?? t;
  const parts = [...new Set([...body.matchAll(PART)].map((m) => partName(m[1]!)))];
  const left = body
    .replace(PART, ' ')
    .replace(/\b(?:only|just|mostly|shifts?|and|or|on|the)\b/gi, ' ')
    .replace(/[\s,;/&+|-]+/g, ' ')
    .trim();
  if (parts.length > 0 && left === '') return not === null ? { parts } : undefined;
  if (parts.length > 0) return undefined;
  const days = [
    ...body.matchAll(
      new RegExp(`\\b(${DAY_RE})\\s*(?:-|–|to|until)\\s*(${DAY_RE})\\b|\\bweek\\s?days?\\b|\\bweek-?ends?\\b|\\b${DAY_RE}\\b`, 'gi'),
    ),
  ].flatMap((m) => weekdaysIn(m[0])?.days ?? []);
  const words = body
    .replace(new RegExp(`\\b${DAY_RE}\\b|\\bweek\\s?days?\\b|\\bweek-?ends?\\b`, 'gi'), ' ')
    .replace(/\b(?:only|just|and|or|on|to|until|the|all\s+day)\b/gi, ' ')
    .replace(/[\s,;/&+|–-]+/g, ' ')
    .trim();
  if (days.length > 0 && words === '') {
    const d = [...new Set(days)];
    return { days: not === null ? d : [0, 1, 2, 3, 4, 5, 6].filter((x) => !d.includes(x)) };
  }
  if (not !== null) return undefined;
  const spans = body
    .split(/\s*[,;]\s*|\s+and\s+/i)
    .map((x) => spanIn(x, today) ?? (/^\d{4}-\d{2}-\d{2}$/.test(x) ? { from: x, to: x } : undefined));
  return spans.length > 0 && spans.every((x) => x !== undefined) ? { spans: spans.map((x) => ({ from: x!.from, to: x!.to })) } : undefined;
}

export type FreeHow = 'can' | 'off' | 'most' | 'least' | 'from' | 'until';
export interface FreeColumn {
  readonly column: string;
  readonly how: FreeHow;
  /** The column that holds for whoever has nothing in this one yet: what the list said before anybody was asked. */
  readonly else?: string;
}
const OFF =
  /\b(?:off|not|un-?avail\w*|away|absent|absences?|holidays?|leave|vacations?|can'?t|cannot|exclude\w*|busy|blocked|days?\s+off)\b/i;
const CAN = /\b(?:avail\w*|can\s+(?:work|come|do|make)|free|works?(?:ing)?(?:\s+days?)?|days?|when|shifts?|prefer\w*|possible)\b/i;
const MOST = /\b(?:max(?:imum)?|most|limit|up\s*to|at\s+most|shifts?(?:\s+(?:a|per)\s+week)?|contract(?:ed)?\s+(?:days|shifts))\b/i;
const LEAST = /\b(?:min(?:imum)?|least)\b/i;
/** The columns of a list that say when its people can, by what stands in them; the heading only says which way round it is meant. */
export function freeColumns(
  facts: readonly ColumnFact[],
  rows: readonly Readonly<Record<string, string>>[],
  today: string,
): readonly FreeColumn[] {
  const out: FreeColumn[] = [];
  for (const f of facts) {
    const cells = rows.map((r) => (r[f.header] ?? '').trim()).filter((v) => v !== '');
    if (cells.length === 0) continue;
    if (f.number >= 0.6) {
      const small = cells.every((v) => /^\d{1,2}$/.test(v));
      if (small && LEAST.test(f.header) && /shift|day|time|turn/i.test(f.header)) out.push({ column: f.header, how: 'least' });
      else if (small && MOST.test(f.header) && !/\b(?:hours?|age|years?|id|no\.?)\b/i.test(f.header))
        out.push({ column: f.header, how: 'most' });
      continue;
    }
    const read = cells.map((v) => cellFree(v, today));
    const good = read.filter(
      (x) =>
        x !== undefined && (x.days !== undefined || x.parts !== undefined || x.any === true || x.none === true || x.spans !== undefined),
    );
    const says = read.some((x) => x?.days !== undefined || x?.parts !== undefined || x?.spans !== undefined);
    if (good.length < cells.length * 0.6 || !says) continue;
    const dates = read.every((x) => x === undefined || x.spans !== undefined || x.none === true || x.any === true);
    if (dates) {
      if (OFF.test(f.header) && /\b(?:from|start\w*|begin\w*|first)\b/i.test(f.header)) out.push({ column: f.header, how: 'from' });
      else if (OFF.test(f.header) && /\b(?:to|until|till|end\w*|last|back)\b/i.test(f.header)) out.push({ column: f.header, how: 'until' });
      else if (OFF.test(f.header)) out.push({ column: f.header, how: 'off' });
      else if (/avail|can\s+(?:work|come|do|make)|free/i.test(f.header)) out.push({ column: f.header, how: 'can' });
      continue;
    }
    if (OFF.test(f.header)) out.push({ column: f.header, how: 'off' });
    else if (CAN.test(f.header) || good.length >= cells.length * 0.9) out.push({ column: f.header, how: 'can' });
  }
  const only = (how: FreeHow) => out.filter((x) => x.how === how).slice(0, 1);
  const spans = only('from').length + only('until').length === 2 ? [...only('from'), ...only('until')] : [];
  return [...only('can'), ...only('off'), ...only('most'), ...only('least'), ...spans];
}

export interface RowFree {
  readonly free?: Free;
  readonly most?: number;
  readonly least?: number;
  /** A cell of this column could not be read. */
  readonly odd?: string;
  /** Nobody said when they can. */
  readonly unsaid?: true;
}
/** What one row says, with the names the plan has for the parts of a day. */
export function rowFree(
  values: Readonly<Record<string, string>>,
  cols: readonly FreeColumn[],
  rowNames: readonly string[],
  today: string,
): RowFree {
  let days: readonly number[] | undefined;
  let dates: string[] | undefined;
  let rows: readonly string[] | undefined;
  const off: { from: string; to: string }[] = [];
  let odd: string | undefined;
  let unsaid = false;
  let most: number | undefined;
  let least: number | undefined;
  const all = [0, 1, 2, 3, 4, 5, 6];
  const named = (parts: readonly string[]) => rowNames.filter((r) => parts.some((p) => alike(p, r)));
  for (const c of cols) {
    const v = (values[c.column] ?? '').trim() || (values[c.else ?? ''] ?? '').trim();
    if (c.how === 'most' || c.how === 'least') {
      if (/^\d{1,2}$/.test(v)) [most, least] = c.how === 'most' ? [Number(v), least] : [most, Number(v)];
      continue;
    }
    if (c.how === 'from') {
      const until = cols.find((x) => x.how === 'until')!;
      const [a, b] = [spanIn(v, today)?.from ?? iso(v), spanIn(values[until.column] ?? '', today)?.to ?? iso(values[until.column] ?? '')];
      if (a !== undefined) off.push({ from: a, to: b ?? a });
      continue;
    }
    if (c.how === 'until') continue;
    const x = cellFree(v, today);
    if (x === undefined) {
      odd = c.column;
      continue;
    }
    if (c.how === 'can') {
      if (v === '') unsaid = true;
      if (x.none === true) days = [];
      if (x.days !== undefined) days = x.days;
      if (x.parts !== undefined) {
        const r = named(x.parts);
        if (rowNames.length > 0) rows = r;
      }
      if (x.spans !== undefined) dates = x.spans.flatMap((s) => between(s.from, s.to));
    } else {
      if (x.days !== undefined) days = (days ?? all).filter((d) => !x.days!.includes(d));
      if (x.parts !== undefined && rowNames.length > 0) rows = (rows ?? rowNames).filter((r) => !named(x.parts!).includes(r));
      if (x.spans !== undefined) off.push(...x.spans);
      if (x.any === true) days = [];
    }
  }
  const free: Free = {
    ...(days !== undefined ? { days } : {}),
    ...(dates !== undefined ? { dates } : {}),
    ...(rows !== undefined ? { rows } : {}),
    ...(off.length > 0 ? { off } : {}),
  };
  return {
    ...(Object.keys(free).length > 0 ? { free } : {}),
    ...(most !== undefined ? { most } : {}),
    ...(least !== undefined ? { least } : {}),
    ...(odd !== undefined ? { odd } : {}),
    ...(unsaid ? { unsaid: true as const } : {}),
  };
}
const iso = (v: string): string | undefined => (/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : undefined);
function between(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to) && out.length < 100; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
const EARLY = ['early', 'morning', 'opening', 'breakfast', 'am', 'first'];
const LATE = ['late', 'evening', 'closing', 'dinner', 'pm', 'last', 'afternoon'];
/** "Mornings" are the early ones where the plan has an early and a late. */
export function alike(part: string, row: string): boolean {
  const [p, r] = [partName(part), row.toLowerCase().trim()];
  if (r === p || r.startsWith(p) || (r.length > 2 && p.startsWith(r))) return true;
  const word = r.split(/[^a-z]+/)[0] ?? '';
  return (EARLY.includes(p) && EARLY.includes(word)) || (LATE.includes(p) && LATE.includes(word));
}
