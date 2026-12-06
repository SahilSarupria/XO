/**
 * Words in headers and labels, as the engine compares them. Generic only: common English abbreviations of business words
 * (no → number, amt → amount). Words of a domain ("commission" is a kind of "brokerage") come from pack data as a vocabulary.
 */
import { headerKey } from '@xo/document-fields';

export { headerKey };

/** A pack's synonyms: each key word stands for the words listed with it (both directions are applied). */
export type Vocabulary = Readonly<Record<string, readonly string[]>>;

const ABBREVIATIONS: Readonly<Record<string, string>> = {
  no: 'number',
  nos: 'number',
  num: 'number',
  nbr: 'number',
  amt: 'amount',
  amnt: 'amount',
  dt: 'date',
  ref: 'reference',
  refs: 'reference',
  qty: 'quantity',
  desc: 'description',
  pct: 'percent',
  '%': 'percent',
  yr: 'year',
  mth: 'month',
  txn: 'transaction',
  trn: 'transaction',
  acc: 'account',
  acct: 'account',
  addr: 'address',
  tel: 'phone',
  inv: 'invoice',
  id: 'identifier',
};

/** Words that carry no meaning in a header. */
const STOP = new Set(['of', 'the', 'a', 'an', 'and', 'for', 'to', 'by', 'on', 'at', 'in', 'per', 'as', 'is']);

/** A vocabulary folded into one map: every word to its canonical word. */
export function canonicalWords(v: Vocabulary | undefined): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [word, synonyms] of Object.entries(v ?? {})) {
    const canon = headerKey(word);
    out.set(canon, canon);
    for (const s of synonyms) for (const t of headerKey(s).split(' ')) if (t !== '' && !out.has(t)) out.set(t, canon);
  }
  return out;
}

/** The meaningful words of a header, abbreviations spelt out and synonyms folded to one word. */
export function wordsOf(header: string, canon: ReadonlyMap<string, string> = new Map()): string[] {
  const out: string[] = [];
  for (const raw of headerKey(header.replace(/([a-z])([A-Z])/g, '$1 $2')).split(' ')) {
    if (raw === '' || STOP.has(raw)) continue;
    const spelt = ABBREVIATIONS[raw] ?? raw;
    const word = canon.get(spelt) ?? spelt;
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

/** How much two headers say the same thing: Dice similarity of their words (0..1). */
export function wordSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  // a word that starts another (rec, record) is the same word shortened, when at least three letters long
  const same = (x: string, y: string) => x === y || (x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x)));
  const shared = a.filter((w) => b.some((v) => same(w, v))).length;
  return (2 * shared) / (a.length + b.length);
}
