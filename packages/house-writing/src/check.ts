/** ADR 0136 — a text held against the rules, by looking: where one is not kept, and what stands there when it is. No model takes part. */
import { ENDING, GREETING, type DateForm, type Rule } from './rules.js';
import { casedAs, longForm, shortForm, spelled } from './words.js';

export interface Found {
  readonly from: number;
  readonly to: number;
  readonly rule: Rule;
  /** What to write instead; absent where only a person can put it right (a sentence that is too long). */
  readonly say?: string;
}
/** What is somebody else's, or no writing: an address, a link, a field to be filled, something quoted. */
const LEAVE = /\bhttps?:\/\/\S+|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\{[^{}\n]*\}|\[[^\]\n]*\]|“[^”\n]*”|"[^"\n]*"|`[^`\n]*`/gu;
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const DAY = new RegExp(
  `\\b(?:(\\d{4})-(\\d\\d)-(\\d\\d)|(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')})\\.?,? (\\d{4})|(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4}))\\b`,
  'g',
);
const monthOf = (s: string) => MONTHS.findIndex((m) => m.startsWith(s.slice(0, 3)));
export function dayLike(y: number, m: number, d: number, like: DateForm): string {
  const two = (n: number) => String(n).padStart(2, '0');
  switch (like) {
    case '2026-01-03':
      return `${y}-${two(m + 1)}-${two(d)}`;
    case 'January 3, 2026':
      return `${MONTHS[m]!} ${d}, ${y}`;
    case '3 Jan 2026':
      return `${d} ${MONTHS[m]!.slice(0, 3)} ${y}`;
    default:
      return `${d} ${MONTHS[m]!} ${y}`;
  }
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SENTENCE = /[^.!?\n]+(?:[.!?](?=\s|$)|(?=\n)|$)/g;
const wordsIn = (s: string) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

/** Where a text does not keep the rules, in the order it is read. `message`: its first and last lines greet and sign. */
export function check(text: string, rules: readonly Rule[], o: { readonly message?: boolean } = {}): Found[] {
  const out: Found[] = [];
  const left = [...text.matchAll(LEAVE)].map((m) => [m.index, m.index + m[0].length] as const);
  const free = (a: number, b: number) => !left.some(([x, y]) => a < y && b > x) && !out.some((f) => a < f.to && b > f.from);
  const add = (from: number, to: number, rule: Rule, say?: string) => {
    if (free(from, to) && text.slice(from, to) !== say) out.push({ from, to, rule, ...(say !== undefined ? { say } : {}) });
  };
  // the longest first: "best in class" before "best"
  const swaps = rules.filter((r) => r.kind === 'instead').sort((a, b) => b.of.length - a.of.length);
  for (const r of swaps) {
    const plural = /^[\p{L} -]+[^s]$/u.test(r.of) && r.say !== null && /^[\p{L} -]+[^s]$/u.test(r.say);
    for (const m of text.matchAll(
      new RegExp(`(?<![\\p{L}\\p{N}-])${esc(r.of).replace(/ +/g, '\\s+')}(${plural ? 's?' : ''})(?![\\p{L}\\p{N}-])`, 'giu'),
    ))
      add(m.index, m.index + m[0].length, r, r.say !== null ? `${casedAs(m[0], r.say)}${m[1] ?? ''}` : undefined);
  }
  for (const r of rules) {
    switch (r.kind) {
      case 'spelling':
        for (const m of text.matchAll(/[\p{L}]+/gu)) {
          const say = spelled(m[0], r.way);
          if (say !== undefined) add(m.index, m.index + m[0].length, r, say);
        }
        break;
      case 'never':
        if (r.mark === 'em_dash') for (const m of text.matchAll(/\s*—\s*|\s+--\s+/g)) add(m.index, m.index + m[0].length, r, ', ');
        else if (r.mark === 'exclamation') for (const m of text.matchAll(/!+/g)) add(m.index, m.index + m[0].length, r, '.');
        else if (r.mark === 'emoji')
          for (const m of text.matchAll(/ ?(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)+/gu))
            add(m.index, m.index + m[0].length, r, '');
        else for (const m of text.matchAll(/;(?=\s)/g)) add(m.index, m.index + 1, r, '.');
        break;
      case 'short_forms':
        if (r.way === 'avoid') {
          for (const m of text.matchAll(/[\p{L}]+['’](?:t|s|re|ve|ll|m|d)\b/giu)) {
            const next = /^\s+([\p{L}]+)/u.exec(text.slice(m.index + m[0].length))?.[1] ?? '';
            const say = longForm(m[0], next);
            if (say !== undefined) add(m.index, m.index + m[0].length, r, say);
          }
        } else
          for (const m of text.matchAll(/\b(?:cannot|(?:do|does|did|is|are|was|were|have|has|had|could|should|would|will) not)\b/gi)) {
            const say = shortForm(m[0]);
            if (say !== undefined) add(m.index, m.index + m[0].length, r, say);
          }
        break;
      case 'date':
        for (const m of text.matchAll(DAY)) {
          const [y, mo, d] =
            m[1] !== undefined
              ? [+m[1], +m[2]! - 1, +m[3]!]
              : m[4] !== undefined
                ? [+m[6]!, monthOf(m[5]!), +m[4]]
                : [+m[9]!, monthOf(m[7]!), +m[8]!];
          if (mo >= 0 && mo < 12) add(m.index, m.index + m[0].length, r, dayLike(y, mo, d, r.like));
        }
        break;
      case 'sentence':
        for (const m of text.matchAll(SENTENCE)) {
          const s = m[0].trim();
          if (wordsIn(s) > r.most) {
            const at = m.index + m[0].indexOf(s);
            if (!out.some((f) => f.rule === r && f.from === at)) out.push({ from: at, to: at + s.length, rule: r });
          }
        }
        break;
      case 'length':
        if (wordsIn(text) > r.most) out.push({ from: 0, to: text.length, rule: r });
        break;
      case 'greeting': {
        const first = /^[^\n]+/.exec(text)?.[0].trim();
        const m = o.message === true && first !== undefined ? GREETING.exec(first) : null;
        if (m === null) break;
        const name = m[2]!.trim();
        const say = r.is.includes('{name}') ? (name === '' ? undefined : r.is.replace('{name}', name)) : r.is;
        if (say !== undefined && say !== first) out.push({ from: 0, to: first!.length, rule: r, say });
        break;
      }
      case 'ending': {
        if (o.message !== true) break;
        const lines = [...text.matchAll(/[^\n]+/g)].slice(-4);
        const at = lines.find((l) => ENDING.test(l[0].trim()));
        if (at !== undefined && at[0].trim() !== r.is) out.push({ from: at.index, to: at.index + at[0].length, rule: r, say: r.is });
        break;
      }
      default:
        break;
    }
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}
/** The text with everything put right that can be without choosing words. */
export function putRight(text: string, found: readonly Found[]): string {
  let out = '';
  let at = 0;
  for (const f of found) {
    if (f.say === undefined || f.from < at) continue;
    out += text.slice(at, f.from) + f.say;
    at = f.to;
    // a sentence begins after what is now a full stop
    if ((f.rule.kind === 'never' && f.rule.mark === 'semicolon') || (f.rule.kind === 'never' && f.rule.mark === 'exclamation')) {
      const m = /^(\s+)(\p{Ll})/u.exec(text.slice(at));
      if (m !== null) {
        out += `${m[1]!}${m[2]!.toUpperCase()}`;
        at += m[0].length;
      }
    }
  }
  return (out + text.slice(at)).replace(/,\s*([.,;:!?])/g, '$1').replace(/\.{2}(?!\.)/g, '.');
}
