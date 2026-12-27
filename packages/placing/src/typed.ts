/** ADR 0149 — people who are said by name and are on no list: "Ana, Bo and Cy", "me, Jo and Pat". */
import { GLUE } from '@xo/ways';

const PEOPLE_WORD = /^(?:people|everyone|everybody|staff|team|guests?|members?|students?|kids|children)$/i;
/** One name, or oneself. */
export const TYPED = "(?:\\p{Lu}[\\p{L}'’-]*(?:\\s+\\p{Lu}[\\p{L}'’-]*)?|me|myself|I)";
export const AND = '(?:\\s*(?:,|&|\\band\\b)\\s*(?:and\\s+)?)';
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** "Ana, Bo and Cy": the "and" says which is the last of them. */
export const rowRe = (one: string): string => `(?:${one}(?:\\s*,\\s*${one})*\\s*,?\\s*(?:\\band\\b|&|\\bor\\b)\\s*${one})`;

const NO_NAME =
  /^(?:every|each|the|a|an|and|or|my|our|their|his|her|all|both|them|us|we|they|it|team|staff|people|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|january|february|march|april|may|june|july|august|september|october|november|december|make|split|share|divide|take|put|give|who|seat|pair|group|mix|sort|rotate|let|assign|book|plan|schedule|please|next|this|week|morning|afternoon|evening|night|early|late|xo)$/i;
/** People said by name one after another: "Ben, Cleo and Dev". */
export function typedNames(text: string): { readonly names: readonly string[]; readonly said: string } | undefined {
  let best: { readonly names: readonly string[]; readonly said: string } | undefined;
  for (const m of [
    ...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${rowRe(TYPED)}`, 'gu')),
    ...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${TYPED}(?:${AND}${TYPED})+`, 'gu')),
  ]) {
    const names = m[0]
      .split(new RegExp(AND, 'u'))
      // "Split Ana, Bo and Cy" begins with what is to be done
      .map((x, i) =>
        i === 0 && /\s/.test(x.trim()) && NO_NAME.test(x.trim().split(/\s+/)[0]!) ? x.trim().replace(/^\S+\s+/, '') : x.trim(),
      )
      .filter((x) => x !== '' && !x.split(/\s+/).some((w) => NO_NAME.test(w)));
    // "Ana, Bo and Cy, Ana and Bo apart": the second time she is said is another sentence
    if (new Set(names.map((x) => x.toLowerCase())).size < names.length) continue;
    // the longest row is the people; two of them, further on, are the ones a rule is about
    if (names.length >= 2 && names.length > (best?.names.length ?? 0) + (best === undefined ? 0 : 1))
      best = { names: [...new Set(names.map((x) => (/^(?:me|myself|I)$/.test(x) ? 'Me' : x)))], said: m[0] };
  }
  if (best !== undefined) return best;
  const low =
    /\b(?:between|among|amongst|for|with|rotate|of)\s+((?:[\p{L}'’-]{2,20}\s*,\s*)*[\p{L}'’-]{2,20}\s*(?:,\s*)?(?:and|&)\s+[\p{L}'’-]{2,20})(?=\s*(?:[,.;?!]|$|\b(?:every|each|so|by|until|take|next|on|for|with|evenly|equally)\b))/iu.exec(
      text,
    );
  if (low !== null) {
    const names = low[1]!.split(/\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/i).filter((x) => x !== '');
    if (names.length >= 2 && names.every((x) => !NO_NAME.test(x) && !GLUE.has(x.toLowerCase()) && !PEOPLE_WORD.test(x) && !/s$/.test(x)))
      return { names: names.map((x) => (/^(?:me|myself|i)$/i.test(x) ? 'Me' : cap(x))), said: low[1]! };
  }
  return undefined;
}
