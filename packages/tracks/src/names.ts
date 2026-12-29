/** ADR 0172 — a thing and many of them, and names as they are written on a list. */
const ODD: Readonly<Record<string, string>> = {
  people: 'person', children: 'child', men: 'man', women: 'woman', keys: 'key', shelves: 'shelf', knives: 'knife', leaves: 'leaf', lives: 'life', wolves: 'wolf',
  enquiries: 'enquiry', series: 'series', species: 'species', news: 'news', feedback: 'feedback', equipment: 'thing', furniture: 'thing', stuff: 'thing', staff: 'colleague',
  movies: 'movie', cookies: 'cookie', ties: 'tie', shoes: 'shoe', buses: 'bus', viruses: 'virus', statuses: 'status', houses: 'house', causes: 'cause', cases: 'case', courses: 'course',
  expenses: 'expense', licences: 'licence', licenses: 'license', purchases: 'purchase', releases: 'release', nurses: 'nurse', horses: 'horse', vehicles: 'vehicle', recipes: 'recipe',
}; // prettier-ignore
export const singular = (w: string): string => {
  const l = w.toLowerCase();
  if (ODD[l] !== undefined) return ODD[l]!;
  if (/(?:ss|us|is|[gl]as|atlas|canvas|bias)$/.test(l) || l.length < 4) return l;
  if (/ies$/.test(l)) return `${l.slice(0, -3)}y`;
  if (/(?:ch|sh|x|ss|zz)es$/.test(l)) return l.slice(0, -2);
  return l.replace(/s$/, '');
};
export const plural = (w: string): string => {
  const l = w.trim();
  const back = Object.entries(ODD).find(([m, o]) => o === l.toLowerCase() && !['equipment', 'furniture', 'stuff', 'staff'].includes(m));
  if (back !== undefined) return back[0];
  if (/[^aeiou]y$/i.test(l)) return `${l.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/i.test(l)) return `${l}es`;
  return `${l}s`;
};
export const many = (n: number, one: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : plural(one)}`;
export const cap = (s: string): string => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));
/** "Repair" in the middle of a sentence; "VIP guest" and "Anna's" stay as they are. */
export const low = (s: string): string => (/^\p{Lu}[\p{Ll}\s'-]/u.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
export const squash = (s: string): string => s.normalize('NFC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[ \t\u00a0]+/g, ' ').trim(); // prettier-ignore
/** Splits "a, b (c, d) and e": what stands in brackets stays together. */
export function listOf(s: string, and = true): string[] {
  const out: string[] = [];
  let [depth, cur] = [0, ''];
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ',' || ch === ';' || ch === '\n' || ch === '|' || ch === '•')) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  const last = out.length - 1;
  return out
    .flatMap((x, i) => (and && (i === last || out.length === 1) ? x.split(/\s+(?:and|&|plus)\s+(?![^()]*\))/i) : [x]))
    .map((x) =>
      x
        .replace(/^\s*(?:[-–*•]|\d+[.)])\s+/, '')
        .replace(/^\s*(?:and|or|plus(?! ones?\b)|also|then|&)\s+/i, '')
        .replace(/[.!?\s]+$/, (m) => (m.includes('?') ? '?' : ''))
        .trim(),
    )
    .filter((x) => x !== '');
}
/** Words two names share, whatever ending they have. */
export const rootsOf = (s: string): string[] => {
  const w =
    s
      .toLowerCase()
      .replace(/['’]s\b/g, '')
      .match(/[\p{L}\d]+/gu) ?? [];
  // "flat 3" is one name: the figure alone says nothing, and "flat" fits every flat
  const pairs = w.flatMap((x, i) => (/^\d{1,2}$/.test(x) && i > 0 && /^\p{L}{3,}$/u.test(w[i - 1]!) && !NO_PAIR.test(w[i - 1]!) ? [`${root(w[i - 1]!)}#${x}`] : [])); // prettier-ignore
  return [...new Set([...w.map(root).filter((x) => x.length > 1 && !SMALL.has(x)), ...pairs])];
};
const NO_PAIR = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|until|till|from|with|only|the|and|for|take|takes|took|give|about|need|needs|wants?|order(?:ed)?|now|have|has|are|over|under|after|before|next|last|another|make|made|send|sent|lent|gave|bought|sold|day|the)$/; // prettier-ignore
export const root = (w: string): string => {
  const x = singular(w);
  if (x.length <= 4) return x.replace(/e$/, '');
  return x.replace(/(?:ings?|ers?|ed|ment|tion|ion|e)$/, '').replace(/(.)\1$/, '$1');
};
const SMALL = new Set(
  'the and for with that this from into our your their his her its all any are was were will has have had not but who what when where how out off per via can may to of in on at by be is it as an or we he she they me my us you him them then than also so still just now please about there here one two three four five six seven eight nine ten some still got get gets do does did doing been being if up'
    .split(' ')
    .map((w) => (w.length > 4 ? w : w.replace(/e$/, '')))
    .concat(['the', 'one', 'some', 'be', 'here', 'there', 'he', 'me', 'she', 'we']),
);
