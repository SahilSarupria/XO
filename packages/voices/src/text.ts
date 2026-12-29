/** ADR 0180 — words into stretches: one for each thing said, with its place. */
export const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** The same word in its forms: "buns", "bun"; "queued", "queue". */
export function stem(w: string): string {
  let s = w.toLowerCase().replace(/['’](?:s|re|ve|ll|d|m|t)$/, '').replace(/[^\p{L}\p{N}-]/gu, '');
  if (s.length > 4 && s.endsWith('ies')) return `${s.slice(0, -3)}y`;
  if (s.length > 4 && /(?:ss|sh|ch|x|z)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 5 && /(?:ing|ed)$/.test(s) && /[aeiouy].*(?:ing|ed)$/.test(s)) s = s.replace(/(?:ing|ed)$/, '').replace(/([bdfgmnprt])\1$/, '$1');
  return s.length > 4 ? s.replace(/e$/, '') : s;
} // prettier-ignore
export interface Word {
  readonly w: string;
  readonly from: number;
  readonly to: number;
}
export const wordsOf = (t: string): Word[] =>
  [...t.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)].map((m) => ({ w: m[0], from: m.index, to: m.index + m[0].length }));
export interface Piece {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  /** What joins it to the one before: a full stop, "but", "and", a comma. */
  readonly by: 'stop' | 'but' | 'and' | 'comma';
}
const trimmed = (t: string, from: number, to: number, by: Piece['by']): Piece | undefined => {
  let [a, b] = [from, to];
  while (a < b && /[\s,;:–—•*"“”()-]/.test(t[a]!)) a += 1;
  while (b > a && /[\s,;:–—"“”(]/.test(t[b - 1]!)) b -= 1;
  return b - a < 2 ? undefined : { from: a, to: b, text: t.slice(a, b), by };
};
const STOP = /(?<=[.!?…])["”)]*\s+(?=\S)|\n+|\s*;\s+|\s+[–—-]\s+|(?<=\.{2,})\s*/g;
const JOIN =
  /,?\s+\b(but|although|though|however|whereas|while|except(?: that)?|only|yet|unfortunately|sadly|even though)\b,?\s+|(,?\s+(?:and|plus|also|as well as|&|\+)\s+)|(,\s+)/gi;
/** Sentences, and in them the parts that could each say something of their own. */
export function piecesOf(t: string): Piece[] {
  const out: Piece[] = [];
  const put = (from: number, to: number, by: Piece['by']): void => {
    const p = trimmed(t, from, to, by);
    if (p !== undefined) out.push(p);
  };
  let at = 0;
  const lines: [number, number][] = [];
  for (const m of t.matchAll(STOP)) {
    if (m.index > at) lines.push([at, m.index]);
    at = m.index + m[0].length;
  }
  if (at < t.length) lines.push([at, t.length]);
  for (const [a, b] of lines) {
    const s = t.slice(a, b);
    let from = 0;
    let by: Piece['by'] = 'stop';
    for (const m of s.matchAll(JOIN)) {
      // "while three people chatted", "only one till": not a turn
      const word = m[1]?.toLowerCase();
      if (word === 'only' || (word === 'yet' && !/,\s*yet/i.test(m[0]))) continue;
      if (m.index === 0) continue;
      put(a + from, a + m.index, by);
      from = m.index + m[0].length;
      by = word !== undefined ? 'but' : m[2] !== undefined ? 'and' : 'comma';
    }
    put(a + from, b, by);
  }
  return out;
}
