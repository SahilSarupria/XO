/** The words two things share: cut to their beginning, months in one form, the common ones left out. */
const COMMON = new Set(
  'a an and are as at be been but by can could did do does for from had has have he her his how i in is it its may me my no not of on or our per she should so than that the their them then there these they this those to us was we were what when where which who will with would you your all each every'.split(
    ' ',
  ),
);
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
export const monthIn = (w: string): number =>
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/.test(
    w,
  )
    ? MONTHS.indexOf(w.slice(0, 3))
    : -1;
const stem = (w: string): string => {
  const m = monthIn(w);
  if (m >= 0) return MONTHS[m]!;
  return /\p{N}/u.test(w) || w.length <= 3 ? w : w.replace(/ies$/, 'y').replace(/(?:ings?|ed|es|s|e)$/u, '');
};
export const said = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}]+)?/gu)
    ?.map((w) => w.replace(/['’].*$/u, '')) ?? [];
export const stems = (s: string): string[] => said(s).flatMap((w) => (COMMON.has(w) ? [] : [stem(w)]));
/** A heading as words: "NetAmount" and "net_amount" are two. */
export const headStems = (s: string): string[] => stems(s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '));
