/**
 * K5 — reading values and labels written in Indian languages: digits of every Indian script, the months as each language writes
 * them, the rupee in words, and a label in Hindi or Marathi compared with a schema's English names word by word. Deterministic and
 * strict: a label matches a field only when every word of it matches one of the field's names, and only that one field.
 */
import {
  CURRENCY_WORDS,
  DIGIT_ZEROS,
  JOINING_WORDS,
  LABEL_WORDS,
  MONTH_NAMES,
  ROMAN_JOINING_WORDS,
  ROMAN_LABEL_WORDS,
  TOTAL_WORDS,
} from './lexicon/indic.js';

/** Zero-width joiners and non-joiners: shaping hints, never meaning, in a month name or a label word. */
const ZW = /[\u200c\u200d]/g;
const fold = (s: string): string => s.normalize('NFKC').replace(ZW, '').toLowerCase();

const DIGIT_OF = new Map<string, string>();
for (const zero of DIGIT_ZEROS) for (let d = 0; d < 10; d++) DIGIT_OF.set(String.fromCodePoint(zero + d), String(d));
const INDIC_DIGIT = new RegExp(`[${[...DIGIT_OF.keys()].join('')}]`, 'gu');

/** Digits of any Indian script written as 0–9; nothing else changes. */
export function asciiDigits(s: string): string {
  return s.replace(INDIC_DIGIT, (d) => DIGIT_OF.get(d) ?? d);
}

const MONTH_OF = new Map<string, number>();
for (const months of Object.values(MONTH_NAMES))
  months.forEach((names, i) => {
    for (const n of names) MONTH_OF.set(fold(n), i + 1);
  });

/** The month (1–12) an Indian-language word names; undefined otherwise. */
export function indicMonth(word: string): number | undefined {
  return MONTH_OF.get(fold(word).replace(/\.$/, ''));
}

/** Words that are a month name in some Indian language, longest first, for a pattern. */
export const INDIC_MONTH_WORDS: readonly string[] = [...MONTH_OF.keys()].sort((a, b) => b.length - a.length);

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The rupee in Indian-language words, as a pattern (longest first, so "रुपये" is not read as "रु" and "पये"). */
export const INDIC_CURRENCY = new RegExp(
  `(?<![\\p{L}\\p{M}])(?:${[...CURRENCY_WORDS]
    .map((w) => w.normalize('NFKC'))
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join('|')})(?![\\p{L}\\p{M}])`,
  'gu',
);

/** A row heading that totals the rows above it ("कुल", "एकूण"). */
export function isIndicTotal(cell: string): boolean {
  const t = fold(cell)
    .replace(/[^\p{L}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return TOTAL_WORDS.some((w) => t === fold(w) || t.startsWith(`${fold(w)} `));
}

const LABEL_WORD = new Map(Object.entries(LABEL_WORDS).map(([k, v]) => [fold(k), v]));
const ROMAN_WORD = new Map(Object.entries(ROMAN_LABEL_WORDS));
const JOINING = new Set(JOINING_WORDS.map(fold));
const ROMAN_JOINING = new Set(ROMAN_JOINING_WORDS);
/** Common abbreviations of the English words a schema uses, so "Policy No" and "पॉलिसी संख्या" are the same label. */
const ABBREVIATION: Readonly<Record<string, string>> = {
  no: 'number',
  nos: 'number',
  num: 'number',
  nbr: 'number',
  amt: 'amount',
  dt: 'date',
  ref: 'reference',
  qty: 'quantity',
  acct: 'account',
  acc: 'account',
  addr: 'address',
  tel: 'phone',
};
const ENGLISH_STOP = new Set(['of', 'the', 'a', 'an', 'and', 'for', 'in', 'per']);
/** The currency a header names beside its words ("राशि (रु.)", "Amount (Rs)"): it says the unit, not the field. */
const CURRENCY_WORD = new Set([...CURRENCY_WORDS.map((w) => fold(w).replace(/\.$/, '')), 'rs', 'inr', 'rupees']);

const isDevanagari = (w: string) => /[\u0900-\u097f]/u.test(w);
const isLatin = (w: string) => /^[a-z0-9%]+$/.test(w);

/** A word that only joins a label's words in Hindi or Marathi ("का", "की", "और"). */
export function isJoiningWord(word: string): boolean {
  return JOINING.has(fold(word));
}

/** The English word a Hindi or Marathi label word stands for, when it is a common word of business forms. */
export function englishLabelWord(word: string): string | undefined {
  return LABEL_WORD.get(fold(word));
}

// ------------------------------------------------------------------------------------------------- loanwords in Devanagari

/**
 * Many labels in Hindi are English words written in Devanagari ("पॉलिसी" for policy, "कंपनी" for company). They are compared by
 * their consonants, in classes both scripts share: vowels, the y and w glides and an h after a consonant carry too little to
 * compare. Two words with the same skeleton may still differ; a match is used only when it picks out exactly one field.
 */
const DEV_CONSONANT: Readonly<Record<string, string>> = {
  क: 'K',
  ख: 'K',
  ग: 'G',
  घ: 'G',
  ङ: 'N',
  च: 'C',
  छ: 'C',
  ज: 'J',
  झ: 'J',
  ञ: 'N',
  ट: 'T',
  ठ: 'T',
  त: 'T',
  थ: 'T',
  ड: 'D',
  ढ: 'D',
  द: 'D',
  ध: 'D',
  ण: 'N',
  न: 'N',
  प: 'P',
  फ: 'F',
  ब: 'B',
  भ: 'B',
  म: 'M',
  र: 'R',
  ल: 'L',
  व: 'V',
  श: 'S',
  ष: 'S',
  स: 'S',
  ह: 'H',
};
const NUKTA = '\u093c';
const ANUSVARA = '\u0902';
const LABIAL = new Set(['प', 'फ', 'ब', 'भ', 'म']);

/** A Devanagari word's consonant skeleton ("पॉलिसी" → "PLS"). */
export function devanagariSkeleton(word: string): string {
  // decomposed, so a nukta letter is its letter and the nukta
  const chars = [...word.normalize('NFD')];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c === ANUSVARA) {
      const next = chars.slice(i + 1).find((x) => DEV_CONSONANT[x] !== undefined);
      out += next !== undefined && LABIAL.has(next) ? 'M' : 'N';
      continue;
    }
    let k = DEV_CONSONANT[c];
    if (k === undefined) continue;
    if (chars[i + 1] === NUKTA) {
      // ज़ is z (read as J, as English z is), ड़ and ढ़ are flapped r, क़ ख़ ग़ फ़ keep their class
      if (c === 'ड' || c === 'ढ') k = 'R';
    }
    // an h after a consonant is aspiration (ph, th, kh), as English drops it too
    if (k === 'H' && out !== '') continue;
    out += k;
  }
  return collapse(out);
}

const collapse = (s: string): string => s.replace(/(.)\1+/g, '$1');

/** An English word's consonant skeletons ("policy" → "PLS"); more than one where its spelling allows two readings. */
export function latinSkeletons(word: string): string[] {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w === '') return [];
  const variants = new Set<string>();
  const build = (wAs: 'V' | '', softG: boolean) => {
    let out = '';
    for (let i = 0; i < w.length; i++) {
      const c = w[i]!;
      const n = w[i + 1] ?? '';
      const two = c + n;
      if (/^(?:t|s)ion$/.test(w.slice(i, i + 4)) || /^ssion$/.test(w.slice(i, i + 5))) {
        out += 'SN';
        i += w.slice(i, i + 5) === 'ssion' ? 4 : 3;
        continue;
      }
      if (two === 'ph') {
        out += 'F';
        i++;
        continue;
      }
      if (two === 'sh') {
        out += 'S';
        i++;
        continue;
      }
      if (two === 'ch') {
        out += 'C';
        i++;
        continue;
      }
      if (two === 'th' || two === 'kh' || two === 'gh' || two === 'ck') {
        out += two === 'gh' ? 'G' : two === 'ck' ? 'K' : two === 'kh' ? 'K' : 'T';
        i++;
        continue;
      }
      if (two === 'qu') {
        out += 'K';
        i++;
        continue;
      }
      switch (c) {
        case 'c':
          out += 'eiy'.includes(n) ? 'S' : 'K';
          break;
        case 'g':
          out += softG && 'eiy'.includes(n) ? 'J' : 'G';
          break;
        case 'x':
          out += 'KS';
          break;
        case 'z':
          out += 'J';
          break;
        case 'q':
          out += 'K';
          break;
        case 'w':
          out += wAs;
          break;
        case 'h':
          if (out === '') out += 'H';
          break;
        case 'y':
          break;
        default:
          if (!'aeiou'.includes(c)) out += c.toUpperCase();
      }
    }
    variants.add(collapse(out));
  };
  for (const wAs of ['V', ''] as const) for (const softG of [false, true]) build(wAs, softG);
  return [...variants];
}

// ------------------------------------------------------------------------------------------------------------ labels

/** One word of a label as it is compared: an English word, or the skeleton of a loanword written in Devanagari. */
type LabelWord = { readonly word: string } | { readonly skeleton: string };

/** A label's words, compared across languages: joining words left out, Hindi and Marathi words of business forms in English. */
export function labelWords(key: string): LabelWord[] {
  const out: LabelWord[] = [];
  // Hindi typed in English letters: only when the label has a Hindi word, so an English label keeps its own words
  const roman = key.split(' ').some((w) => ROMAN_WORD.has(fold(w)));
  for (const raw of key.split(' ')) {
    const w = fold(raw);
    if (w === '' || JOINING.has(w) || ENGLISH_STOP.has(w) || CURRENCY_WORD.has(w) || (roman && ROMAN_JOINING.has(w))) continue;
    const english = LABEL_WORD.get(w) ?? (roman ? ROMAN_WORD.get(w) : undefined) ?? (isLatin(w) ? (ABBREVIATION[w] ?? w) : undefined);
    if (english !== undefined) out.push({ word: english });
    else if (isDevanagari(w)) out.push({ skeleton: devanagariSkeleton(w) });
    else out.push({ word: w });
  }
  // a word said twice ("कुल योग": total, total) is said once
  return out.filter((x, i) => !('word' in x) || out.findIndex((y) => 'word' in y && y.word === x.word) === i);
}

/**
 * Whether a label (as a key) says the same as one of a field's names (as keys), across languages: as many meaningful words, each
 * the same English word, or a Devanagari loanword whose skeleton is the English word's. A label of loanwords alone needs at least
 * three consonants to compare; shorter ones ("बिल") match only beside a word that is the same.
 */
export function labelSays(labelKey: string, nameKey: string): boolean {
  const a = labelWords(labelKey);
  const b = labelWords(nameKey).filter((x): x is { word: string } => 'word' in x);
  if (a.length === 0 || a.length !== b.length || b.length !== labelWords(nameKey).length) return false;
  let exact = 0;
  let sounded = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!.word;
    if ('word' in x) {
      if (x.word !== y) return false;
      exact++;
      continue;
    }
    if (x.skeleton.length < 2 || !latinSkeletons(y).includes(x.skeleton)) return false;
    sounded += x.skeleton.length;
  }
  return exact > 0 || sounded >= 3;
}

/** Whether a label key is in a language other than English: another script, or a Hindi word typed in English letters. */
export const crossLanguage = (labelKey: string): boolean =>
  /[^\sa-z0-9%]/u.test(labelKey) || labelKey.split(' ').some((w) => ROMAN_WORD.has(w));
