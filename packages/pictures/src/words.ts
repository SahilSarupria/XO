/** Words cut to what they share: "takings", "took" and "take" are one, and so are "Net amount", "net_amount" and "NetAmount". */
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
export const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const ONLY_MONTH = new RegExp(`^(?:${MONTH})$`, 'i');
/** 0 for January; -1 where it is no month. */
export const monthOf = (w: string): number =>
  ONLY_MONTH.test(w) ? MONTHS.findIndex((m) => m.startsWith(w.toLowerCase().slice(0, 3))) : -1;
export const monthName = (m: number): string => `${MONTHS[m]!.charAt(0).toUpperCase()}${MONTHS[m]!.slice(1)}`;

/** Forms no ending gives away. */
const IRREGULAR = new Map(
  'took take,taken take,sold sell,sale sell,sales sell,paid pay,spent spend,made make,sent send,bought buy,got get,gave give,given give,held hold,left leave,came come,went go,won win,lost lose,people person,men man,women woman,children child,cost cost,costs cost'
    .split(',')
    .map((p) => p.split(' ') as [string, string]),
);
export function stemOf(word: string): string {
  const w = IRREGULAR.get(word) ?? word;
  return /\p{N}/u.test(w) || w.length <= 3 ? w : w.replace(/ies$/, 'y').replace(/(?:ings?|ed|es|s|e)$/u, '');
}
export interface Said {
  readonly word: string;
  readonly stem: string;
  readonly from: number;
  readonly to: number;
}
export function saidIn(text: string): Said[] {
  return [...text.toLowerCase().matchAll(/[\p{L}\p{N}\p{M}]+(?:['’]\p{L}+)?/gu)].map((m) => {
    const word = m[0].replace(/['’].*$/u, '');
    return { word, stem: stemOf(word), from: m.index, to: m.index + m[0].length };
  });
}
const JOINING = new Set('a an and are as at be by for from in is it its of on or our per the their to was we were with your my'.split(' '));
/** The words a heading, a value or a name is made of. */
export const stemsOf = (s: string): string[] =>
  saidIn(
    s
      .normalize('NFKC')
      .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
      .replace(/_+/g, ' '),
  )
    .filter((x) => !JOINING.has(x.word))
    .map((x) => x.stem);
