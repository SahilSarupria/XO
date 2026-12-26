/**
 * Words in headers and labels, as the engine compares them. Generic only: common English abbreviations of business words
 * (no → number, amt → amount). A domain's own words (one word that means another in that trade) come from pack data as a vocabulary.
 */
import { englishLabelWord, headerKey, isJoiningWord } from '@xo/document-fields';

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
    if (raw === '' || STOP.has(raw) || isJoiningWord(raw)) continue;
    // K5: a common word of business forms in Hindi or Marathi is its English word ("नाम" is name, "राशि" amount)
    const spelt = ABBREVIATIONS[raw] ?? englishLabelWord(raw) ?? raw;
    // a word one letter off a known word of at least six letters is that word misspelt ("comission", "brokerge")
    let word = canon.get(spelt);
    if (word === undefined && spelt.length >= 6) {
      const near = [...canon.keys()].find((k) => k.length >= 6 && oneEditApart(k, spelt));
      word = near !== undefined ? canon.get(near) : undefined;
    }
    word ??= spelt;
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

/** Two words one insertion, deletion or substitution apart. */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Words that say what kind of value a header holds, not what it is about: two headers sharing only these ("Product Name" and
 * "Supplier Name", "Client ID" and "Order ID") are not alike.
 */
export const GENERIC_WORDS: ReadonlySet<string> = new Set([
  'name',
  'amount',
  'amt',
  'total',
  'number',
  'code',
  'id',
  'date',
  'value',
  'type',
  'detail',
  'details',
  'description',
  'desc',
]);

/** Words two headers share, by the same rule as `wordSimilarity`. */
export function sharedWords(a: readonly string[], b: readonly string[]): string[] {
  const same = (x: string, y: string) => x === y || (x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x)));
  return a.filter((w) => b.some((v) => same(w, v)));
}

/** How much two headers say the same thing: Dice similarity of their words (0..1). */
export function wordSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  // a word that starts another (rec, record) is the same word shortened, when at least three letters long
  const same = (x: string, y: string) => x === y || (x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x)));
  const shared = a.filter((w) => b.some((v) => same(w, v))).length;
  return (2 * shared) / (a.length + b.length);
}
