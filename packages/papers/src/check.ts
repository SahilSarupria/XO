/** ADR 0144 — what can be held against each other: figures that should add up, the same paper twice, a name one letter off one that is known. */
import { ENDING } from './lexicon/concepts.js';
import type { Read } from './match.js';
import type { Row } from './pile.js';
import { plain } from './values.js';
import type { Want } from './want.js';

/** Papers that are there twice, each with the one it repeats: the same number from the same sender, or everything the same. */
export function doubles(rows: readonly Row[], wants: readonly Want[]): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, string>();
  const [num, from] = [
    wants.findIndex((w) => w.concept === 'number' && w.own.length === 0),
    wants.findIndex((w) => w.concept === 'sender'),
  ];
  const all = new Map(rows.map((r) => [r.id, r.values.map((x) => (x === undefined ? '' : plain(x.value)))]));
  /** One number on two papers that say different things of everything else was read wrong, or is no number of the paper. */
  const alike = (a: readonly string[], b: readonly string[]): boolean => {
    const both = a.map((x, i) => [x, b[i]!] as const).filter(([x, y], i) => i !== num && i !== from && x !== '' && y !== '');
    return both.filter(([x, y]) => x !== y).length <= both.length / 2;
  };
  for (const r of rows) {
    const v = all.get(r.id)!;
    const full = v.filter((x) => x !== '').length;
    const keys = [
      ...(full >= 2 && full >= wants.length * 0.6 ? [`all|${v.join('|')}`] : []),
      ...(num >= 0 && v[num] !== '' && from >= 0 && v[from] !== '' ? [`no|${v[from]}|${v[num]}`] : []),
    ];
    const first = keys.map((k) => seen.get(k)).find((x) => x !== undefined && alike(all.get(x)!, v));
    if (first !== undefined) out.set(r.id, first);
    for (const k of keys) if (!seen.has(k)) seen.set(k, r.id);
  }
  return out;
}

/** A total that is not what stands before it together is looked at; one that is needs no other proof. */
export function summed(values: readonly (Read | undefined)[], wants: readonly Want[]): readonly (Read | undefined)[] {
  const at = (id: string) => wants.findIndex((w) => w.concept === id && w.own.length === 0);
  const [n, t, a] = [at('net'), at('tax'), at('total')];
  if (n < 0 || t < 0 || a < 0) return values;
  const [x, y, z] = [values[n], values[t], values[a]];
  if (
    x === undefined ||
    y === undefined ||
    z === undefined ||
    typeof x.value !== 'number' ||
    typeof y.value !== 'number' ||
    typeof z.value !== 'number'
  )
    return values;
  const fits = Math.abs(x.value + y.value - z.value) < 0.02;
  return values.map((v, i) => {
    if (v === undefined || (i !== n && i !== t && i !== a)) return v;
    const { doubt, ...rest } = v;
    if (fits) return doubt === undefined || doubt === 'blurred' || doubt === 'two' ? rest : v;
    return i === a ? { ...rest, doubt: doubt ?? ('sum' as const) } : v;
  });
}

/** One letter apart, or two in a long name. */
export function nearly(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1 || a.length < 5) return false;
  const most = a.length >= 12 ? 2 : 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      least = Math.min(least, next[j]!);
    }
    if (least > most) return false;
    row = next;
  }
  return row[b.length]! <= most;
}
const bare = (p: string): string => (p.replace(ENDING, '').length >= 5 ? p.replace(ENDING, '') : p);
/** "NORTHGATE DAIRY LTD" is set like that for the head of a paper; in a list it is a name like the others. */
export function calmed(s: string): string {
  const words = s.split(' ');
  if (s !== s.toUpperCase() || words.length < 2 || !words.every((w) => w.length >= 4 || /^(?:LTD|INC|CO|AND|OF|THE|FOR|&)\.?$/.test(w)))
    return s;
  return words
    .map((w, i) =>
      i > 0 && /^(?:AND|OF|THE|FOR)$/.test(w) ? w.toLowerCase() : w.toLowerCase().replace(/(?:^|[-'’.])\p{L}/gu, (x) => x.toUpperCase()),
    )
    .join(' ');
}
/**
 * A name that is on this business's own lists is written as it stands there. One read off a picture that nobody here has, one letter from one
 * that somebody has, is asked about, with the known one ready to tap.
 */
export function known(r: Read | undefined, names: ReadonlyMap<string, string>, picture: boolean, w?: Want): Read | undefined {
  if (r === undefined || typeof r.value !== 'string' || (r.kind !== 'name' && r.kind !== 'text' && r.kind !== 'code')) return r;
  const p = plain(r.value);
  const who = r.kind === 'name' || w?.concept === 'sender' || w?.concept === 'addressee';
  const ours = names.get(p) ?? (who ? names.get(bare(p)) : undefined);
  if (ours !== undefined) return ours === r.value ? r : { ...r, value: ours };
  if (who && calmed(r.value) !== r.value) return { ...r, value: calmed(r.value) };
  if (p.length < 5 || !picture) return r;
  const near = [...names].filter(([k]) => nearly(p, k)).slice(0, 2);
  if (near.length === 0) return r;
  return { ...r, doubt: 'blurred', others: [...near.map(([, v]) => ({ value: v, text: v, spot: r.spot, label: r.label })), ...r.others] };
}
