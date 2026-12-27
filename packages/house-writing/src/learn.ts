/**
 * ADR 0136 — what somebody's changes to a draft say about how they write. Only what a rule can say is read out of them: a word for another,
 * a mark taken out, a greeting, a spelling. One change is an accident; the same one in two drafts is asked about, once.
 */
import { check } from './check.js';
import { endingOf, ENDING, GREETING, greetingOf, keyOf, type Rule } from './rules.js';
import { longForm, shortForm, spelled } from './words.js';

const tokens = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*|[^\s\p{L}\p{N}]/gu) ?? [];
const isWord = (t: string) => /^[\p{L}][\p{L}'’-]*$/u.test(t);
const COMMON = new Set(
  'a an the and or but so to of in on at by for from with as is are was were be been it its this that these those you your we our us they them their he she his her i me my not no yes will would can could may might must do does did have has had if then when where which who what how all any some each every more most less very just also only than there here about into over up down out'.split(
    ' ',
  ),
);
/** Where two texts differ: what was taken out and what stands there now. */
export function apart(
  a: readonly string[],
  b: readonly string[],
): { readonly out: string[]; readonly in: string[]; readonly at: number }[] {
  const [n, m] = [a.length, b.length];
  // the longest common part, by rows; drafts are short
  const w = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) w[i]![j] = a[i] === b[j] ? w[i + 1]![j + 1]! + 1 : Math.max(w[i + 1]![j]!, w[i]![j + 1]!);
  const out: { out: string[]; in: string[]; at: number }[] = [];
  let [i, j] = [0, 0];
  let cur: { out: string[]; in: string[]; at: number } | undefined;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      cur = undefined;
      i++;
      j++;
      continue;
    }
    if (cur === undefined) out.push((cur = { out: [], in: [], at: i }));
    if (j >= m || (i < n && w[i + 1]![j]! >= w[i]![j + 1]!)) cur.out.push(a[i++]!);
    else cur.in.push(b[j++]!);
  }
  return out;
}
export const LEARN = { words: 1200, times: 2 } as const;

/** The rules a person's change would follow from. Values are not looked at: a name or a figure that was changed is no way of writing. */
export function learn(was: string, now: string, o: { readonly values?: readonly string[] } = {}): Rule[] {
  const out: Rule[] = [];
  const add = (r: Rule) => {
    if (!out.some((x) => keyOf(x) === keyOf(r))) out.push(r);
  };
  const [first, last] = [
    (s: string) => /^[^\n]+/.exec(s.trim())?.[0].trim() ?? '',
    (s: string) =>
      s
        .trim()
        .split('\n')
        .slice(-4)
        .find((l) => ENDING.test(l.trim()))
        ?.trim() ?? '',
  ];
  const [g0, g1] = [first(was), first(now)];
  if (GREETING.test(g0) && GREETING.test(g1) && greetingOf(g0) !== greetingOf(g1)) add({ kind: 'greeting', is: greetingOf(g1) });
  const [e0, e1] = [last(was), last(now)];
  if (e0 !== '' && e1 !== '' && endingOf(e0) !== endingOf(e1)) add({ kind: 'ending', is: endingOf(e1) });
  const body = (s: string, g: string, e: string) =>
    s
      .trim()
      .split('\n')
      .filter((l) => l.trim() !== e || e === '')
      .slice(GREETING.test(g) ? 1 : 0)
      .join('\n');
  const [a, b] = [tokens(body(was, g0, e0)).slice(0, LEARN.words), tokens(body(now, g1, e1)).slice(0, LEARN.words)];
  const values = new Set((o.values ?? []).flatMap((v) => tokens(v).map((t) => t.toLowerCase())));
  for (const [mark, re] of [
    ['em_dash', /—/g],
    ['exclamation', /!/g],
    ['emoji', /\p{Extended_Pictographic}/gu],
    ['semicolon', /;/g],
  ] as const) {
    const [x, y] = [(was.match(re) ?? []).length, (now.match(re) ?? []).length];
    if (x > 0 && y === 0) add({ kind: 'never', mark });
  }
  const diffs = apart(a, b);
  // most of it is new: another text, and not a way of writing the same one
  if (diffs.reduce((n, d) => n + Math.max(d.out.length, d.in.length), 0) > Math.max(12, a.length * 0.6)) return out;
  for (const d of diffs) {
    const [x, y] = [d.out.join(' '), d.in.join(' ')];
    if (d.out.length === 0 || d.in.length === 0) continue;
    if (d.out.length === 1 && d.in.length === 1 && isWord(x) && isWord(y)) {
      if (spelled(x, 'british')?.toLowerCase() === y.toLowerCase()) {
        add({ kind: 'spelling', way: 'british' });
        continue;
      }
      if (spelled(x, 'american')?.toLowerCase() === y.toLowerCase()) {
        add({ kind: 'spelling', way: 'american' });
        continue;
      }
    }
    if (d.out.length === 1 && longForm(x, a[d.at + 1] ?? '')?.toLowerCase() === y.toLowerCase()) {
      add({ kind: 'short_forms', way: 'avoid' });
      continue;
    }
    if (shortForm(x)?.toLowerCase() === y.toLowerCase().replace(/’/g, "'")) {
      add({ kind: 'short_forms', way: 'use' });
      continue;
    }
    const plain = (ws: readonly string[]) =>
      ws.every((w) => isWord(w) && !values.has(w.toLowerCase())) && ws.some((w) => !COMMON.has(w.toLowerCase()));
    // a name, or a word that begins a sentence in one and not in the other, is no other word
    const name = (ws: readonly string[]) =>
      ws.some(
        (w, k) => /^\p{Lu}/u.test(w) && (d.at + k === 0 ? false : !/^[.!?:]$/.test(a[d.at + k - 1] ?? '') && a[d.at + k - 1] !== undefined),
      );
    if (d.out.length <= 3 && d.in.length <= 3 && plain(d.out) && plain(d.in) && !name(d.out) && x.toLowerCase() !== y.toLowerCase())
      add({
        kind: 'instead',
        of: x.toLowerCase(),
        say: /^\p{Lu}/u.test(x) && /^\p{Lu}/u.test(y) ? `${y.charAt(0).toLowerCase()}${y.slice(1)}` : y,
      });
  }
  return out;
}
/** What was seen before, a rule at a time: in how many drafts, and whether a person was asked. */
export interface Seen {
  readonly rule: Rule;
  readonly times: number;
  readonly last: string;
  readonly answered?: 'yes' | 'no';
}
/** The changes of one more draft put to those seen before. */
export function remember(seen: readonly Seen[], rules: readonly Rule[], at: string): Seen[] {
  const out = [...seen];
  for (const r of rules) {
    const k = out.findIndex((s) => keyOf(s.rule) === keyOf(r) && JSON.stringify(s.rule) === JSON.stringify(r));
    if (k >= 0) out[k] = { ...out[k]!, times: out[k]!.times + 1, last: at };
    else out.push({ rule: r, times: 1, last: at });
  }
  return out;
}
/** What to ask about now: seen in two drafts, not answered, not a rule already, the most often first. */
export const toAsk = (seen: readonly Seen[], rules: readonly Rule[]): Seen[] =>
  seen
    .filter((s) => s.times >= LEARN.times && s.answered === undefined && !rules.some((r) => JSON.stringify(r) === JSON.stringify(s.rule)))
    .sort((a, b) => b.times - a.times || b.last.localeCompare(a.last));
/** Whether a text keeps a rule already: a rule that would change nothing in what the business wrote is worth less to ask about. */
export const keeps = (text: string, r: Rule): boolean => check(text, [r], { message: true }).length === 0;
