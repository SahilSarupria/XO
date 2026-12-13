/**
 * A2 — names XO was never given. The known-value dictionary finds the customer's own clients; this finds the rest: a person or a
 * company named in free text (a chat message, an email, a document) that is in no spreadsheet and no setting. It runs in process,
 * without a model, so it can sit in front of every hosted call.
 *
 * It finds a name by what is around it and by its shape, and uses word lists only as one signal among several:
 *   1. a title before it (Mr, Mrs, Dr, Shri, Smt, Kumari, श्री …);
 *   2. a salutation, a signature or a role before it (Dear, Regards, client, covered party, spoke to, s/o …);
 *   3. a known given name or surname next to another capitalised word ("Rohan Mehta", "Asha Gopalakrishnan");
 *   4. a known given name or surname alone, when it is not also an ordinary word;
 *   5. a run of capitalised words that ends in a company word (Pvt, Ltd, Traders, Brokers, Industries …) — an organisation;
 *   6. a run of two or three capitalised words none of which is an ordinary word ("Tenzin Dorjee") — a person.
 * It prefers masking a word too many over leaking a name: a false mask costs the model a word, a miss costs the customer.
 */
import {
  AMBIGUOUS_NAMES,
  COMMON_WORDS,
  DEVANAGARI_HONORIFICS,
  DEVANAGARI_STOP,
  GIVEN_NAMES,
  HINGLISH_COMMON,
  HINGLISH_POSTPOSITIONS,
  HONORIFICS,
  ORG_SUFFIXES,
  STRONG_CUES,
  SURNAMES,
  WEAK_CUES,
} from './lexicon/names-data.js';

export interface NameHit {
  readonly start: number;
  readonly end: number;
  readonly entity: 'PERSON' | 'ORG';
  /** Which rule found it (for measurement; never shown with the value). */
  readonly rule: string;
}

/** The word lists, for a measurement that must keep its held-out names out of them. */
export const NAME_WORD_LISTS = { given: GIVEN_NAMES, surnames: SURNAMES } as const;

const GIVEN = new Set(GIVEN_NAMES);
const FAMILY = new Set(SURNAMES);
const known = (w: string): boolean => GIVEN.has(w) || FAMILY.has(w);

interface Tok {
  readonly text: string;
  readonly lower: string;
  readonly start: number;
  readonly end: number;
  /** Capitalised (Latin), all capitals, an initial, or Devanagari. */
  readonly cap: boolean;
  readonly upper: boolean;
  readonly initial: boolean;
  readonly deva: boolean;
}

const WORD = /[\p{L}\p{M}][\p{L}\p{M}\p{N}_'’-]*\.?/gu;
/** A vault placeholder (PERSON_0001) or any code with digits or underscores: never a name, and it ends one. */
const CODE = /[\p{N}_]/u;
const DEVA = /[ऀ-ॿ]/;

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(WORD)) {
    let raw = m[0];
    // a trailing period belongs to an initial or a title ("R.", "Dr."), not to the word at a sentence's end
    const bare = raw.replace(/\.$/, '');
    const isInitial = /^\p{Lu}$/u.test(bare);
    const isTitle = HONORIFICS.has(bare.toLowerCase());
    if (raw.endsWith('.') && !isInitial && !isTitle) raw = bare;
    const first = bare[0] ?? '';
    const deva = DEVA.test(first);
    const code = CODE.test(bare);
    const upper = !code && bare.length > 1 && bare === bare.toUpperCase() && bare !== bare.toLowerCase();
    out.push({
      text: raw,
      // a code is kept as a token (so it separates what is around it) but can never match a list or a shape
      lower: code ? '\u0000' : bare.toLowerCase().replace(/’/g, "'"),
      start: m.index,
      end: m.index + raw.length,
      cap: !code && (deva || /\p{Lu}/u.test(first)),
      upper,
      initial: !code && isInitial,
      deva: !code && deva,
    });
  }
  return out;
}

/** Only spaces (or a period after an initial) between two tokens: they can be one name. */
function joined(text: string, a: Tok, b: Tok): boolean {
  const gap = text.slice(a.end, b.start);
  return /^[ \t]{1,2}$/.test(gap) || (a.text.endsWith('.') && /^[ \t]{0,2}$/.test(gap));
}

/** A sentence starts before this token (so its capital letter says nothing). */
function sentenceStart(text: string, toks: readonly Tok[], i: number): boolean {
  if (i === 0) return true;
  const gap = text.slice(toks[i - 1]!.end, toks[i]!.start);
  return /[.!?\n:]\s*$/.test(gap) || /^\s*$/.test(text.slice(0, toks[i]!.start));
}

/** English word endings no name in the lists has, used only by the shape rule: "Indemnity Clause" is a term, not a person. */
const ENGLISH_ENDING =
  /(?:tion|sion|ment|ness|ity|ance|ence|ship|ism|ize|ise|able|ible|ful|less|ous|ive|ical|ing|ings|ed|ery|ory|ary|ure)$/;

/** Capitalised (Latin) and not an ordinary word: Devanagari has no capitals, so shape alone says nothing there. */
const looksLikeName = (t: Tok): boolean =>
  t.lower !== '\u0000' && (t.cap || t.upper) && !t.deva && !COMMON_WORDS.has(t.lower) && !HONORIFICS.has(t.lower) && t.lower.length >= 2;

/** Extends a name forward from token i over joined, name-shaped tokens (at most `max`). */
function extend(text: string, toks: readonly Tok[], i: number, max: number, accept: (t: Tok) => boolean): number {
  let j = i;
  while (j + 1 < toks.length && j - i + 1 < max && joined(text, toks[j]!, toks[j + 1]!) && accept(toks[j + 1]!)) j++;
  return j;
}

/** A weak cue written as a label ("Nominee: …", "Covered party - …") is as good as a strong one. */
function labelledCue(text: string, toks: readonly Tok[], i: number): boolean {
  const raw = text.slice(Math.max(0, toks[i]!.start - 40), toks[i]!.start).toLowerCase();
  if (!/[:\-–—]\s*$/u.test(raw)) return false;
  return cueAt(text, toks, i, WEAK_CUES);
}

function cueAt(text: string, toks: readonly Tok[], i: number, cues: readonly string[]): boolean {
  // the words before token i, lower case, with their punctuation squeezed: "Regards,\n" → "regards"
  const before = text
    .slice(Math.max(0, toks[i]!.start - 40), toks[i]!.start)
    .toLowerCase()
    .replace(/[\s,:;—–-]+$/u, '')
    .replace(/\s+/g, ' ');
  return cues.some((c) => before === c || before.endsWith(` ${c}`) || before.endsWith(`\n${c}`) || before.endsWith(`(${c}`));
}

export function detectNames(text: string): NameHit[] {
  const toks = tokenize(text);
  const hits: NameHit[] = [];
  const add = (i: number, j: number, entity: NameHit['entity'], rule: string) =>
    hits.push({ start: toks[i]!.start, end: toks[j]!.end, entity, rule });
  const nameTok = (t: Tok) => t.initial || looksLikeName(t) || known(t.lower);

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;

    // 5. an organisation: capitalised words ending in a company word (Shree Balaji Textiles Pvt Ltd)
    if (t.cap && !t.deva) {
      let j = i;
      const orgTok = (x: Tok) => x.cap || x.upper || x.lower === '&' || x.lower === 'and' || x.lower === 'of';
      while (j + 1 < toks.length && j - i < 7 && joined(text, toks[j]!, toks[j + 1]!) && orgTok(toks[j + 1]!)) j++;
      let last = -1;
      for (let k = i + 1; k <= j; k++) if (ORG_SUFFIXES.has(toks[k]!.lower)) last = k;
      if (last > i && toks.slice(i, last).some((x) => looksLikeName(x) || known(x.lower))) {
        add(i, last, 'ORG', 'organisation');
        i = last;
        continue;
      }
    }

    // 1. a title: Mr R. K. Sharma, Smt. Kamla Devi, Dr Iyer
    if (HONORIFICS.has(t.lower) && i + 1 < toks.length && joined(text, t, toks[i + 1]!) && nameTok(toks[i + 1]!)) {
      const j = extend(text, toks, i + 1, 4, nameTok);
      add(i + 1, j, 'PERSON', 'title');
      i = j;
      continue;
    }
    // 1b. a Devanagari title: श्री रमेश कुमार
    if (DEVANAGARI_HONORIFICS.includes(t.text) && i + 1 < toks.length && toks[i + 1]!.deva) {
      const j = extend(text, toks, i + 1, 3, (x) => x.deva && !DEVANAGARI_STOP.has(x.text));
      add(i + 1, j, 'PERSON', 'title-devanagari');
      i = j;
      continue;
    }

    // 2. a salutation, a signature, kin or a role before it
    const strong = cueAt(text, toks, i, STRONG_CUES) || labelledCue(text, toks, i);
    if (strong && (nameTok(t) || (known(t.lower) && !t.cap))) {
      const j = extend(text, toks, i, 4, (x) => nameTok(x) || known(x.lower));
      if (looksLikeName(t) || known(t.lower) || j > i) {
        add(i, j, 'PERSON', 'cue');
        i = j;
        continue;
      }
    }

    // 3. a known name next to another capitalised word: Rohan Mehta, R. Gopalakrishnan, Asha Kulkarni-Rao
    if ((t.cap || t.upper) && i + 1 < toks.length && joined(text, t, toks[i + 1]!)) {
      const n = toks[i + 1]!;
      const pair =
        ((GIVEN.has(t.lower) || t.initial) && (n.cap || n.upper) && !COMMON_WORDS.has(n.lower)) ||
        ((t.cap || t.upper) && !COMMON_WORDS.has(t.lower) && FAMILY.has(n.lower) && (n.cap || n.upper));
      if (pair) {
        const j = extend(text, toks, i + 1, 3, (x) => (x.cap || x.upper) && !COMMON_WORDS.has(x.lower));
        add(i, j, 'PERSON', 'known-pair');
        i = j;
        continue;
      }
    }
    // 3b. lower-case chat: "spoke to rohan mehta", "rohan mehta called"
    if (!t.cap && GIVEN.has(t.lower) && i + 1 < toks.length && joined(text, t, toks[i + 1]!) && FAMILY.has(toks[i + 1]!.lower)) {
      add(i, i + 1, 'PERSON', 'known-pair-lower');
      i++;
      continue;
    }
    // 3c. Hinglish in English letters: an unknown lower-case pair before a postposition, "aaj debolina bhowmick se baat hui"
    if (!t.cap && i + 2 < toks.length && joined(text, t, toks[i + 1]!) && joined(text, toks[i + 1]!, toks[i + 2]!)) {
      const a = t;
      const b = toks[i + 1]!;
      const post = toks[i + 2]!;
      const plain = (x: Tok) =>
        !x.cap && x.lower.length >= 3 && !COMMON_WORDS.has(x.lower) && !HINGLISH_COMMON.has(x.lower) && /^[a-z'-]+$/.test(x.lower);
      if (HINGLISH_POSTPOSITIONS.has(post.lower) && plain(a) && plain(b)) {
        add(i, i + 1, 'PERSON', 'hinglish-pair');
        i++;
        continue;
      }
    }
    // weak cue + a lower-case known name that is not an ordinary word: "call asha tomorrow" is not enough; "client rohan" is
    if (!t.cap && known(t.lower) && !AMBIGUOUS_NAMES.has(t.lower) && cueAt(text, toks, i, WEAK_CUES)) {
      add(i, i, 'PERSON', 'cue-lower');
      continue;
    }

    // 4. a known name alone (not also an ordinary word): "Priyanka said", "ask Gopalakrishnan"
    if ((t.cap || t.upper) && known(t.lower) && !AMBIGUOUS_NAMES.has(t.lower) && !COMMON_WORDS.has(t.lower)) {
      add(i, i, 'PERSON', 'known-single');
      continue;
    }

    // 2b. a weak cue before capitalised words that look like a name: "client Tenzin Dorjee", "from Wangchuk"
    if (looksLikeName(t) && cueAt(text, toks, i, WEAK_CUES) && !sentenceStart(text, toks, i)) {
      const j = extend(text, toks, i, 4, (x) => looksLikeName(x) || x.initial);
      add(i, j, 'PERSON', 'cue-weak');
      i = j;
      continue;
    }

    // 6. two or three capitalised words, none an ordinary word: Tenzin Dorjee, Lalremruati Hmar. At a sentence's start the first
    // word's capital says nothing, so it counts only when the run is three words or the next one is a known surname.
    const shaped = (x: Tok) => looksLikeName(x) && (known(x.lower) || !ENGLISH_ENDING.test(x.lower));
    if (shaped(t) && i + 1 < toks.length && joined(text, t, toks[i + 1]!) && shaped(toks[i + 1]!)) {
      const j = extend(text, toks, i + 1, 3, shaped);
      const next = toks[j + 1];
      const subject = next !== undefined && joined(text, toks[j]!, next) && !next.cap && !next.upper;
      if (!sentenceStart(text, toks, i) || j > i + 1 || FAMILY.has(toks[i + 1]!.lower) || subject) {
        add(i, j, 'PERSON', 'shape');
        i = j;
        continue;
      }
    }
  }
  return hits;
}
