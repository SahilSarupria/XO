/**
 * ADR 0130 — an app's answer to a look-up, as rows where it has rows and as words where it has not. Read by shape: JSON with a list of
 * things in it, a table or a CSV in a text. It says when the app holds more than it gave, because half a list looks like a whole one.
 */
import { GRID_LIMITS, gridsIn } from '@xo/side-by-side';
import type { Field, Json } from './fields.js';

export interface Rows {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}
export type Answer = (
  | ({ readonly kind: 'rows' } & Rows)
  | { readonly kind: 'words'; readonly text: string }
  /** It holds nothing: an empty list, or no words. */
  | { readonly kind: 'nothing' }
) & {
  /** The app says there is more than this. */
  readonly more: boolean;
  /** What to ask with for the rest, where it says so. */
  readonly next?: string;
};
type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (t: string): unknown => {
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return undefined;
  }
};
const NEXT = /^(?:next_?(?:page_?)?(?:cursor|token|page)?|(?:end|next)_?cursor|continuation_?token)$/i;
/** How many there are in all, as apps say it; a bare "total" may be a sum of money. */
const IN_ALL = /^total_?(?:count|results|items|records|hits|rows|size)$/i;
const MORE = /^(?:has_?(?:more|next_?page)|is_?truncated|truncated|incomplete_results)$/i;

/** One value in a cell. A small thing inside a thing says itself by its name; a list by its items. */
function say(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v))
    return v
      .map((x) => say(x, depth + 1))
      .filter((x) => x !== '')
      .join('; ');
  const o = v as Rec;
  for (const k of ['name', 'title', 'label', 'display_name', 'displayName', 'full_name', 'value', 'text', 'email', 'id'])
    if (typeof o[k] === 'string' || typeof o[k] === 'number') return String(o[k]);
  return depth > 1 ? '' : JSON.stringify(v);
}
const HOLDS = /^(?:fields|properties|attributes|values)$/i;
const isScalar = (v: unknown) => v === null || typeof v !== 'object';
/** A thing as columns: what is one level down is named after where it is ("customer name"). */
function flat(o: Rec): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(o)) {
    // where an app keeps what a thing says of itself apart from the thing, that is what a person means by its columns
    if (isRec(v) && HOLDS.test(k)) {
      for (const [j, x] of Object.entries(v)) out.set(j in o || out.has(j) ? `${k} ${j}` : j, say(x));
      continue;
    }
    if (isRec(v) && Object.keys(v).length > 0 && Object.keys(v).length <= 12) {
      const inner = Object.entries(v);
      if (inner.every(([, x]) => isScalar(x)) && inner.length > 1) {
        for (const [j, x] of inner) out.set(`${k} ${j}`, say(x));
        continue;
      }
    }
    out.set(k, say(v));
  }
  return out;
}
const words = (h: string) =>
  h
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\s]+/g, ' ')
    .trim();
export function rowsOf(list: readonly unknown[]): Rows | undefined {
  const things = list.filter(isRec).map(flat);
  if (things.length === 0) {
    const plain = list.filter((x) => isScalar(x) && x !== null).map(String);
    return plain.length > 0 ? { headers: ['value'], rows: plain.slice(0, GRID_LIMITS.rows).map((x) => [x]) } : undefined;
  }
  const seen = new Map<string, number>();
  for (const t of things) for (const [k, v] of t) if (v !== '') seen.set(k, (seen.get(k) ?? 0) + 1);
  // where there are more than fit, those most rows have; in the order the app gives them
  const keep = new Set(
    [...seen]
      .sort((a, b) => b[1] - a[1])
      .slice(0, GRID_LIMITS.columns)
      .map(([k]) => k),
  );
  const keys = [...new Set(things.flatMap((t) => [...t.keys()]))].filter((k) => keep.has(k));
  if (keys.length === 0) return undefined;
  const heads = keys.map(words);
  return {
    headers: heads.map((h, i) => (heads.indexOf(h) === i ? h : keys[i]!)),
    rows: things
      .slice(0, GRID_LIMITS.rows)
      .map((t) => keys.map((k) => (t.get(k) ?? '').replace(/\s+/g, ' ').trim().slice(0, GRID_LIMITS.cell))),
  };
}
/** The list an answer is about: the longest list of things in it that is not inside another list. */
function listIn(v: unknown, depth = 0): readonly unknown[] | undefined {
  if (Array.isArray(v)) return v;
  if (!isRec(v) || depth > 4) return undefined;
  const all = Object.values(v)
    .map((x) => listIn(x, depth + 1))
    .filter((x): x is readonly unknown[] => x !== undefined);
  const score = (l: readonly unknown[]) => (l.some(isRec) ? 1_000_000 : 0) + l.length;
  return all.sort((a, b) => score(b) - score(a))[0];
}
function moreIn(v: unknown, depth = 0): { more: boolean; next?: string } {
  if (!isRec(v) || depth > 3) return { more: false };
  let more = false;
  let next: string | undefined;
  for (const [k, x] of Object.entries(v)) {
    if (MORE.test(k) && x === true) more = true;
    if (NEXT.test(k) && ((typeof x === 'string' && x !== '') || (typeof x === 'number' && x > 0))) [more, next] = [true, String(x)];
    if (isRec(x)) {
      const inner = moreIn(x, depth + 1);
      more ||= inner.more;
      next ??= inner.next;
    }
  }
  // it says outright that this is all
  const done = Object.entries(v).some(([k, x]) => MORE.test(k) && !/trunc|incomplete/i.test(k) && x === false);
  return done ? { more: false } : { more, ...(next !== undefined ? { next } : {}) };
}
function inAll(v: unknown, depth = 0): number {
  if (!isRec(v) || depth > 2) return 0;
  return Math.max(0, ...Object.entries(v).map(([k, x]) => (IN_ALL.test(k) && typeof x === 'number' ? x : inAll(x, depth + 1))));
}
/** The answer as data: what the app gives as such, or a text that is JSON, whole or a line for each thing. */
export function valueOf(a: { readonly text: string; readonly structured?: Json }): unknown {
  if (a.structured !== undefined) {
    // some wrap a plain answer: {"result": "…"}
    const only = isRec(a.structured) && Object.keys(a.structured).length === 1 ? Object.values(a.structured)[0] : undefined;
    return typeof only === 'string' ? (parse(only) ?? undefined) : a.structured;
  }
  const t = a.text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, '$1');
  if (!/^[[{]/.test(t)) return undefined;
  const whole = parse(t);
  if (whole !== undefined) return whole;
  const lines = t.split('\n').filter((l) => l.trim() !== '');
  const each = lines.map(parse);
  return lines.length > 1 && each.every(isRec) ? each : undefined;
}
export function answerOf(a: { readonly text: string; readonly structured?: Json }): Answer {
  const v = valueOf(a);
  const m = moreIn(v);
  if (v !== undefined) {
    const list = listIn(v);
    if (list !== undefined) {
      const rows = rowsOf(list);
      if (rows !== undefined)
        return { kind: 'rows', ...rows, ...m, more: m.more || inAll(v) > list.length || list.length > GRID_LIMITS.rows };
      if (
        list.length === 0 &&
        Object.values(isRec(v) ? v : {}).every((x) => isScalar(x) || (Array.isArray(x) && x.length === 0) || isRec(x))
      )
        return { kind: 'nothing', ...m };
    }
    if (isRec(v) && Object.keys(v).length > 0) {
      const one = rowsOf([v]);
      if (one !== undefined) return { kind: 'rows', ...one, ...m };
    }
  }
  const text = a.text.trim();
  if (text === '') return { kind: 'nothing', more: false };
  const grid = gridsIn(text).sort((x, y) => y.rows.length - x.rows.length)[0];
  const inGrid = grid !== undefined ? [grid.headers, ...grid.rows].reduce((n, r) => n + r.join('').replace(/\s/g, '').length, 0) : 0;
  if (
    grid !== undefined &&
    grid.rows.length >= 2 &&
    grid.headers.some((h) => h !== '') &&
    inGrid > text.replace(/[\s|*#-]/g, '').length * 0.4
  )
    return {
      kind: 'rows',
      headers: grid.headers.map((h, i) => h || `column ${i + 1}`),
      rows: grid.rows,
      more: grid.rows.length >= GRID_LIMITS.rows,
    };
  return { kind: 'words', text, more: false };
}
/** The field that takes what an app says to ask with for the rest, if it has one. */
export function nextField(fields: readonly Field[]): string | undefined {
  const names = fields.map((f) => f.name);
  return (
    names.find((n) =>
      /^(?:page_?token|(?:next_?|start_?|after_?)?cursor|next_?page(?:_?token)?|starting_?after|continuation_?token|after)$/i.test(n),
    ) ?? names.find((n) => /^page$/i.test(n))
  );
}
/** Rows of a further page under those before it; columns only one page has are kept. */
export function joinRows(a: Rows, b: Rows): Rows {
  const headers = [...a.headers, ...b.headers.filter((h) => !a.headers.includes(h))].slice(0, GRID_LIMITS.columns);
  const as = (r: Rows) => r.rows.map((x) => headers.map((h) => x[r.headers.indexOf(h)] ?? ''));
  return { headers, rows: [...as(a), ...as(b)].slice(0, GRID_LIMITS.rows) };
}
const cell = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
export const csvOf = (r: Rows): string => `${[r.headers, ...r.rows].map((x) => x.map(cell).join(',')).join('\n')}\n`;
export { GRID_LIMITS as ROW_LIMITS } from '@xo/side-by-side';
