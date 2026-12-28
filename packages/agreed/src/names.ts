/** ADR 0164 — who is meant: the people named over the notes, those XO knows, and those the notes themselves show at work. */
import { GIVEN } from './lexicon/given.js';
import { GROUP, NOBODY, ROLE, VERB } from './lexicon/words.js';

const TITLE = '(?:(?:Dr|Mr|Mrs|Ms|Prof|Sr|Fr)\\.?\\s+)';
const WORD = "\\p{Lu}[\\p{L}'’-]*\\p{Ll}[\\p{L}'’-]*";
export const NAME = `(?:${TITLE}?${WORD}(?:\\s+(?:(?:van|von|de|der|den|da|di|el|al|bin)\\s+)*(?:${WORD}|\\p{Lu}\\.))?|\\p{Lu}\\.\\s*${WORD}|(?:Speaker|Person|Participant)\\s\\d{1,2}|\\p{Lu}{2,3}(?!\\p{L}))`;
const FAMILY = /^(?:mum|mom|mommy|mummy|dad|daddy|papa|mama|grandma|grandpa|granny|gran|nana|auntie?|uncle)$/i;
const SHAPE = new RegExp(`^${NAME}$`, 'u');
export const cap = (s: string): string => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));
const plain = (s: string): string =>
  s
    .trim()
    .replace(/^@/, '')
    .replace(/[’]/g, "'")
    .replace(/['’]s$/i, '')
    .replace(/^(?:dr|mr|mrs|ms|prof)\.?\s+/i, '')
    .toLowerCase();

export class Names {
  private readonly full = new Map<string, string>();
  private readonly first = new Map<string, string | null>();
  /** Those that the notes list as being there, in the order they stand. */
  readonly there: string[] = [];
  constructor(
    people: readonly string[],
    private readonly given: ReadonlySet<string> = GIVEN,
  ) {
    for (const p of people) this.add(p);
  }
  add(name: string, there = false): void {
    const n = name
      .trim()
      .replace(/^@/, '')
      .replace(/^(?:my|our|the)\s+/i, '');
    if (n === '' || n.length > 60) return;
    const key = plain(n);
    if (!this.full.has(key)) this.full.set(key, cap(n));
    const words = key.split(/\s+/);
    if (words.length > 1) {
      for (const w of [words[0]!, words.at(-1)!]) {
        if (w.length < 2 || /\.$/.test(w)) continue;
        const was = this.first.get(w);
        this.first.set(w, was === undefined || was === cap(n) ? cap(n) : null);
      }
      // "SR" is S. Rao
      const short = words.map((w) => w[0]).join('');
      if (!this.full.has(short)) this.full.set(short, cap(n));
    }
    if (there && !this.there.includes(this.full.get(key)!)) this.there.push(this.full.get(key)!);
  }
  known(s: string): string | undefined {
    const t = plain(s);
    return this.full.get(t) ?? this.first.get(t) ?? undefined;
  }
  /** Two people share this first name. */
  twice(s: string): boolean {
    return this.first.get(plain(s)) === null && !this.full.has(plain(s));
  }
  isGiven(s: string): boolean {
    const f = plain(s).split(/\s+/)[0]!;
    return this.given.has(f) || (/-/.test(f) && this.given.has(f.split('-')[0]!)) || FAMILY.test(f);
  }
  /** Who "she" is: the one other person there, or whoever was named last. */
  last: string | undefined;
  he(_s: string): string[] {
    return this.there.length === 1 ? [this.there[0]!] : this.last !== undefined ? [this.last] : [];
  }
  /** One person, by the shape of the word. `sure` where the place says that a person stands here. */
  one(s: string, sure = false): string | undefined {
    const t = s
      .trim()
      .replace(/^@/, '')
      .replace(/[.,:;]+$/, '');
    if (t === '' || t.length > 40) return undefined;
    const k = this.known(t);
    if (k !== undefined) return k;
    if (GROUP.test(t)) return 'everyone';
    if (/^(?:me|myself|i)$/i.test(t)) return 'me';
    if (/^(?:Dr|Mr|Mrs|Ms|Prof)\b/.test(t) && SHAPE.test(t)) return t;
    // "Theresa's brother"
    if (new RegExp(`^${NAME}['’]s\\s+\\p{Ll}+$`, 'u').test(t)) return t;
    if (NOBODY.test(t) || VERB.test(t)) return undefined;
    if (ROLE.test(t)) return t.replace(/^the\s+/i, 'the ');
    if (this.isGiven(t) && t.split(/\s+/).length <= 3 && (SHAPE.test(t) || /^\p{Ll}[\p{L}'-]+$/u.test(t))) return cap(t);
    if (/^@/.test(s.trim()) && /^[\p{L}][\p{L}\d._-]*$/u.test(t)) return cap(t);
    if (sure && SHAPE.test(t) && !t.split(/\s+/).some((w) => NOBODY.test(w) || VERB.test(w))) return t;
    return undefined;
  }
  /** "T asks sales": the one person there whose name begins with it. */
  letters(): void {
    for (const p of this.there) {
      const l = p[0]!.toLowerCase();
      if (this.there.filter((x) => x[0]!.toLowerCase() === l).length === 1 && !/^[aio]$/.test(l) && !this.full.has(l)) this.full.set(l, p);
    }
  }
  /** Nobody else says that this is a person: it is only the shape of the word. */
  guessed(s: string): boolean {
    return (
      this.known(s) === undefined &&
      !this.isGiven(s) &&
      !GROUP.test(s) &&
      !ROLE.test(s) &&
      !/^(?:me|everyone)$|^(?:Speaker|Person|Participant)\s\d|^(?:Dr|Mr|Mrs|Ms|Prof)\b|['’]s\s/.test(s)
    );
  }
  /** "Ben", "Ben and Carla", "@noor + @sam", "Marek / Ilse": all of them, or nothing. */
  many(s: string, sure = false): string[] | undefined {
    const t = s
      .trim()
      .replace(/^(?:owners?|leads?|who|responsible|assigned(?:\s+to)?|assignees?|by|with|dri|resp\.?)\s*[:=]?\s+(?=\S)/i, '')
      .replace(/\s*\((?:lead|owner|chair|support)\)/gi, '');
    if (t === '' || t.length > 90 || /\d/.test(t.replace(/^@\S+$/, '').replace(/\b(?:Speaker|Person|Participant)\s\d{1,2}/g, '')))
      return undefined;
    const out: string[] = [];
    for (const p of t.split(/\s*(?:,|;|&|\+|\/|\band\b|\bwith\b)\s*/i).filter((x) => x !== '')) {
      const n = this.one(p, sure);
      if (n === undefined) return undefined;
      if (!out.includes(n)) out.push(n);
    }
    return out.length > 0 && out.length <= 6 ? out : undefined;
  }
}
