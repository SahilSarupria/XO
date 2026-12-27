/** ADR 0139 — a file's rows as a list: which line holds the headings, which rows are none, and what each column holds. */
import { asName, EMAIL, fold, readAmount, readDay, readPhone, serialDay, spaced, type Order } from './values.js';

export interface Row {
  /** Its number in the file, as a spreadsheet shows it. */
  readonly at: number;
  readonly cells: readonly string[];
  /** A row that is none: what the others add up to, or the headings once more. */
  readonly no?: 'total' | 'head';
}
export interface Grid {
  readonly key: string;
  /** The file's name. */
  readonly name: string;
  readonly sheet?: string;
  readonly rows: readonly { readonly at: number; readonly cells: readonly string[] }[];
}
export interface List {
  readonly key: string;
  readonly file: string;
  readonly name: string;
  readonly head: readonly string[];
  readonly rows: readonly Row[];
  /** The numbers of rows with nothing in them. */
  readonly empty: readonly number[];
  /** Lines above the headings: a title, a day. */
  readonly above: readonly string[];
  /** The file says no headings, so the columns are numbered. */
  readonly bare?: true;
}
export const LIST = { rows: 50_000, columns: 80 } as const;

const isValue = (s: string): boolean =>
  readDay(s) !== undefined || readAmount(s) !== undefined || EMAIL.test(s.trim()) || readPhone(s) !== undefined;
const filled = (r: readonly string[]) => r.filter((c) => c.trim() !== '').length;
const TOTAL = /^\s*(?:grand|sub)?[\s-]*totals?\s*(?:$|[:(]|for\b|of\b)/i;

export function listOf(g: Grid): List | undefined {
  const live = g.rows.slice(0, LIST.rows + 50).filter((r) => filled(r.cells) > 0);
  if (live.length === 0) return undefined;
  const some = live
    .slice(0, 200)
    .map((r) => filled(r.cells))
    .sort((a, b) => a - b);
  const usual = some[Math.floor(some.length / 2)]!;
  const reads = (r: readonly string[]) => r.every((c) => c.trim() === '' || !isValue(c));
  let at = live.slice(0, 20).findIndex((r) => filled(r.cells) >= Math.max(Math.min(2, usual), usual - 1) && reads(r.cells));
  // a list with no headings: its first line is made of what the lines below it are made of
  const lines = live.slice(Math.max(0, at) + 1, Math.max(0, at) + 40);
  const first = at < 0 ? undefined : live[at]!.cells;
  if (first !== undefined && lines.length > 2) {
    const repeats = first.filter((c, k) => c.trim() !== '' && lines.filter((r) => fold(r.cells[k] ?? '') === fold(c)).length >= 2).length;
    if (
      repeats >= Math.max(1, filled(first) * 0.4) &&
      !live.slice(at + 1).some((r) => r.cells.every((c, k) => fold(c) === fold(first[k] ?? '')))
    )
      at = -1;
  }
  const width = Math.min(LIST.columns, Math.max(...live.slice(Math.max(0, at)).map((r) => r.cells.length)));
  const used = Array.from({ length: width }, (_, k) => k).filter(
    (k) => (at >= 0 && (live[at]!.cells[k] ?? '').trim() !== '') || live.slice(at + 1).some((r) => (r.cells[k] ?? '').trim() !== ''),
  );
  const seen = new Map<string, number>();
  const head = used.map((k, i) => {
    const h = at >= 0 ? spaced(live[at]!.cells[k] ?? '') : '';
    const name = h === '' ? `Column ${i + 1}` : h;
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    return n === 1 ? name : `${name} (${n})`;
  });
  const said = at >= 0 ? used.map((k) => fold(live[at]!.cells[k] ?? '')) : [];
  const body = live.slice(at + 1, at + 1 + LIST.rows).map((r): Row => {
    const cells = used.map((k) => r.cells[k] ?? '');
    const full = cells.filter((c) => c.trim() !== '');
    const total =
      cells.some((c) => TOTAL.test(c)) &&
      full.length <= Math.max(2, usual - 1) &&
      full.every((c) => TOTAL.test(c) || readAmount(c) !== undefined || c.length < 3);
    const again = said.length > 1 && cells.every((c, k) => fold(c) === said[k]);
    return { at: r.at, cells, ...(total ? { no: 'total' as const } : again ? { no: 'head' as const } : {}) };
  });
  // a form with its headings and nothing below them yet
  if (body.length === 0 && (at < 0 || head.length < 2)) return undefined;
  const have = new Set(g.rows.filter((r) => filled(r.cells) > 0).map((r) => r.at));
  const from = at >= 0 ? live[at]!.at : 0;
  const to = body[body.length - 1]?.at ?? from;
  const empty: number[] = [];
  for (let i = from + 1; i < to; i++) if (!have.has(i)) empty.push(i);
  const plain = (g.sheet !== undefined && !/^(?:sheet|table) ?\d*$/i.test(g.sheet) ? g.sheet : g.name.replace(/\.[a-z0-9]{1,5}$/i, ''))
    .replace(/[_]+/g, ' ')
    .trim();
  return {
    key: g.key,
    file: g.name,
    name: `${plain.charAt(0).toUpperCase()}${plain.slice(1)}`,
    head,
    rows: body,
    empty,
    above: live.slice(0, Math.max(0, at)).map((r) => spaced(r.cells.join(' '))),
    ...(at < 0 ? { bare: true as const } : {}),
  };
}

export type ColumnIs =
  | 'email'
  | 'phone'
  | 'day'
  | 'amount'
  /** A number that tells one row from the others. */
  | 'id'
  /** The name of a person. */
  | 'person'
  /** Words several rows share. */
  | 'words'
  | 'text'
  | 'nothing';
export interface Col {
  readonly name: string;
  readonly k: number;
  readonly is: ColumnIs;
  readonly filled: number;
  readonly distinct: number;
  /** For days: which way round the figures go, where the column itself says so; `both` where it says both. */
  readonly order?: Order | 'both' | 'unknown';
  /** An amount of money: a sign beside the figures or in the heading, or a heading that says so. */
  readonly money?: true;
}
const ID = /(?:^|[\s_./-])(?:id|no|nr|num|number|code|ref|reference|sku|isbn|serial|barcode|account|order)\.?$|^#$|^(?:s\.?no|id)\b/i;
const PHONE = /\b(?:phone|mobile|tel(?:ephone)?|cell|whats ?app|contact\s*(?:no|number)|landline)\b/i;
const PERSON =
  /\b(?:name|customer|client|guest|member|student|pupil|patient|contact|employee|staff|attendee|person|donor|parent|owner|driver|teacher|candidate|applicant|participant|manager|rep|volunteer|visitor|user)\b/i;
const NOT_PERSON =
  /\b(?:company|business|organi[sz]ation|firm|product|item|file|project|event|course|class|school|shop|store|branch|city|town|brand|supplier|vendor|account|user\s*name|property|building|site|room)\b/i;
const NAMELIKE = /^[\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){1,4}$/u;

/** By the rows themselves: what a list's columns are is worked out once, however often it is asked. */
const columnsKnown = new WeakMap<readonly Row[], { readonly head: readonly string[]; readonly cols: Col[] }>();
export function columnsOf(l: List): Col[] {
  const have = columnsKnown.get(l.rows);
  if (have !== undefined && have.head.length === l.head.length && have.head.every((h, i) => h === l.head[i])) return have.cols;
  const cols = columnsIn(l);
  columnsKnown.set(l.rows, { head: [...l.head], cols });
  return cols;
}
function columnsIn(l: List): Col[] {
  const body = l.rows.filter((r) => r.no === undefined);
  return l.head.map((name, k) => {
    const cells = body.map((r) => spaced(r.cells[k] ?? '')).filter((c) => c !== '' && !/^(?:-|—|n\/?a|none|null|nil)$/i.test(c));
    const n = cells.length;
    const distinct = new Set(cells.map(fold)).size;
    const base = { name, k, filled: n, distinct };
    if (n === 0) return { ...base, is: 'nothing' as const };
    const share = (f: (c: string) => boolean) => cells.filter(f).length / n;
    if (share((c) => c.includes('@')) >= 0.6) return { ...base, is: 'email' as const };
    const phoneish = PHONE.test(name);
    const days = cells.map((c) => readDay(c));
    const serials =
      /\b(?:date|day|on|due|when|joined|registered|born|dob|start|end|expir\w*|renew\w*)\b/i.test(name) ||
      days.some((d) => d !== undefined);
    const dayShare = days.filter((d, i) => d !== undefined || (serials && serialDay(cells[i]!) !== undefined)).length / n;
    if (dayShare >= 0.6 && !phoneish) {
      let [dmy, mdy, open] = [0, 0, 0];
      for (const c of cells) {
        const m = /^(\d{1,2})[-/](\d{1,2})[-/]\d{2,4}/.exec(c);
        if (m === null) continue;
        if (+m[1]! > 12) dmy++;
        else if (+m[2]! > 12) mdy++;
        else if (m[1] !== m[2]) open++;
      }
      const order =
        dmy > 0 && mdy > 0
          ? ('both' as const)
          : dmy > 0
            ? ('dmy' as const)
            : mdy > 0
              ? ('mdy' as const)
              : open > 0
                ? ('unknown' as const)
                : undefined;
      return { ...base, is: 'day' as const, ...(order !== undefined ? { order } : {}) };
    }
    const phones = share((c) => readPhone(c) !== undefined);
    if (phones >= 0.6 && (phoneish || share((c) => /^[+0]/.test(c) && readPhone(c) !== undefined) >= 0.6))
      return { ...base, is: 'phone' as const };
    const amounts = share((c) => readAmount(c) !== undefined);
    const idName = ID.test(name) && !/^(?:amount|total)/i.test(name);
    const coded = share((c) => /\d/.test(c) && /^[\p{L}\d][\p{L}\d/_.#-]*$/u.test(c) && !/^\d+\.\d+$/.test(c));
    if (amounts >= 0.6 && !idName && share((c) => /^0\d/.test(c)) < 0.2) {
      const money =
        /[£$€₹¥]|\b(?:price|cost|fee|fees|salary|wage|wages|rent|amount|total|balance|paid|revenue|sales|budget|deposit|pay|net|gross|vat|tax|fine|discount)\b/i.test(
          name,
        ) || cells.some((c) => readAmount(c)?.sign !== undefined && /[£$€₹¥]|\b[A-Z]{3}\b/.test(c));
      return { ...base, is: 'amount' as const, ...(money ? { money: true as const } : {}) };
    }
    if ((idName && coded >= 0.6) || (coded >= 0.8 && distinct >= n * 0.9 && amounts < 0.6)) return { ...base, is: 'id' as const };
    const names = share((c) => NAMELIKE.test(c) && c.length < 50);
    if (names >= 0.7 && !NOT_PERSON.test(name) && (PERSON.test(name) || (distinct > n * 0.7 && (n > 5 || (n > 3 && names === 1)))))
      return { ...base, is: 'person' as const };
    // "First name", "Surname": one word each
    if (/\b(?:first|last|given|family|sur|middle|fore)[\s_-]*name\b/i.test(name)) return { ...base, is: 'person' as const };
    if (distinct <= Math.max(12, n * 0.35) && share((c) => c.length <= 60) >= 0.9 && n >= 3) return { ...base, is: 'words' as const };
    return { ...base, is: 'text' as const };
  });
}
export const isGroup = (name: string): boolean => NOT_PERSON.test(name);

/** Words of names that are written right somewhere in the column: "MACLEOD" is MacLeod where another row says so. */
export function namesKnown(l: List, k: number): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of l.rows)
    for (const w of spaced(r.cells[k] ?? '').split(' '))
      if (/^\p{Lu}\p{Ll}*\p{Lu}\p{Ll}+$/u.test(w) && !out.has(w.toLowerCase())) out.set(w.toLowerCase(), w);
  return out;
}
/** One case all through a name of a person, or no capital at all: what is put right. A mixed one is somebody's own way to write it. */
export const badCase = (s: string): boolean => {
  const t = spaced(s);
  return /\p{L}{2}/u.test(t) && t.split(' ').some((w) => w.length > 2) && (t === t.toUpperCase() || t === t.toLowerCase());
};
export { asName };
