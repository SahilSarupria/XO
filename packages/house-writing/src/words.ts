/** Words that are written in two ways, and short forms with their long ones. Only pairs that mean the same wherever they stand. */

const list = (s: string): string[] => s.split(' ');
/** American → British, every form written out: no rule is applied to a word that is not here. */
const BRITISH = new Map<string, string>();
const put = (american: readonly string[], british: readonly string[]): void => american.forEach((a, i) => void BRITISH.set(a, british[i]!));
const forms = (stem: string, ends: readonly string[]): string[] => ends.map((e) => `${stem}${e}`);
const OUR = ['', 's', 'ed', 'ing', 'ful', 'fully', 'less', 'able', 'ably', 'ite', 'ites', 'er', 'ers', 'al', 'ally', 'hood', 'hoods', 'ly'];
for (const w of list('behavi col endeav fav flav hon hum lab neighb od rum sav vap vig harb parl'))
  put(forms(`${w}or`, OUR), forms(`${w}our`, OUR));
for (const w of list('cent theat fib lit calib somb'))
  put(forms(w, ['er', 'ers', 'ered', 'ering']), forms(w, ['re', 'res', 'red', 'ring']));
const VERB = ['e', 'es', 'ed', 'ing', 'er', 'ers'];
for (const w of list('analy paraly cataly')) put(forms(`${w}z`, VERB), forms(`${w}s`, VERB));
const ISE = [...VERB, 'ation', 'ations', 'ational', 'able'];
for (const w of list(
  'apolog author categor central character critic custom digit emphas equal familiar final formal general initial item jeopard legal local maxim memor minim mobil modern monet normal optim organ penal personal priorit real recogn reorgan special stabil standard subsid summar symbol sympath util visual',
))
  put(forms(`${w}iz`, ISE), forms(`${w}is`, ISE));
const LL = ['ed', 'ing', 'er', 'ers', 'or', 'ors'];
for (const w of list('cancel travel label model counsel signal total fuel dial level')) put(forms(w, LL), forms(`${w}l`, LL));
for (const [a, b, ends] of [
  ['marvelous', 'marvellous', ''],
  ['jewelry', 'jewellery', ''],
  ['enrollment', 'enrolment', ' s'],
  ['fulfillment', 'fulfilment', ''],
  ['installment', 'instalment', ' s'],
  ['skillful', 'skilful', ' ly'],
  ['willful', 'wilful', ' ly'],
  ['defense', 'defence', ' s'],
  ['offense', 'offence', ' s'],
  ['pretense', 'pretence', ' s'],
  ['gray', 'grey', ' s'],
  ['aluminum', 'aluminium', ''],
  ['cozy', 'cosy', ''],
  ['maneuver', 'manoeuvre', ' s'],
  ['plow', 'plough', ' s ed ing'],
  ['skeptic', 'sceptic', ' s al ism'],
  ['catalog', 'catalogue', ' s'],
  ['pajamas', 'pyjamas', ''],
  ['mustache', 'moustache', ' s'],
] as const)
  put(forms(a, ends.split(' ')), forms(b, ends.split(' ')));
put(['cataloged', 'cataloging', 'coziness'], ['catalogued', 'cataloguing', 'cosiness']);
/** The other way round. "Analyses" is also more than one analysis, and "tires" get tired: those say nothing. */
const AMERICAN = new Map([...BRITISH].map(([a, b]) => [b, a]));
for (const w of list('analyses paralyses catalyses')) AMERICAN.delete(w);
/** The word as the other side writes it, where it is written the wrong way. */
export function spelled(word: string, way: 'british' | 'american'): string | undefined {
  const now = (way === 'british' ? BRITISH : AMERICAN).get(word.toLowerCase());
  return now !== undefined ? casedAs(word, now) : undefined;
}
/** `now` written as `was` is: all capitals, a capital first, or none. */
export function casedAs(was: string, now: string): string {
  if (was.length > 1 && was === was.toUpperCase() && was !== was.toLowerCase()) return now.toUpperCase();
  if (/^\p{Lu}/u.test(was)) return `${now.charAt(0).toUpperCase()}${now.slice(1)}`;
  return now;
}

const SHORT: Readonly<Record<string, string>> = Object.fromEntries(
  (
    "can't cannot|won't will not|shan't shall not|don't do not|doesn't does not|didn't did not|isn't is not|aren't are not|wasn't was not|weren't were not|haven't have not|hasn't has not|hadn't had not|couldn't could not|shouldn't should not|wouldn't would not|mustn't must not|needn't need not|" +
    "i'm I am|you're you are|we're we are|they're they are|i've I have|you've you have|we've we have|they've they have|i'll I will|you'll you will|we'll we will|they'll they will|it'll it will|that'll that will|let's let us"
  )
    .split('|')
    .map((p) => [p.slice(0, p.indexOf(' ')), p.slice(p.indexOf(' ') + 1)]),
);
const IS = /^(it|that|there|here|what|where|who|he|she)'s$/;
/** The long form of a short one. "It's" is "it is", and "it has" before a word like "been". */
export function longForm(word: string, next: string): string | undefined {
  const w = word.toLowerCase().replace(/’/g, "'");
  const is = IS.exec(w);
  if (is !== null) {
    // "it's delayed" can be either; "is" is the one that is right for both a state and what is being done
    const has = /^(?:been|had|got|become)$/.test(next.toLowerCase());
    return casedAs(word.replace(/['’].*$/, ''), `${is[1]!} ${has ? 'has' : 'is'}`);
  }
  const long = Object.hasOwn(SHORT, w) ? SHORT[w] : undefined;
  if (long === undefined) return undefined;
  return /^\p{Lu}/u.test(word) && !long.startsWith('I ') ? `${long.charAt(0).toUpperCase()}${long.slice(1)}` : long;
}
/** Long forms people shorten when they write as they speak: the ones with "not", which read the same either way. */
const LONG = new Map(
  Object.entries(SHORT)
    .filter(([s, l]) => s.endsWith("n't") && (l.endsWith(' not') || l === 'cannot') && s !== "shan't" && s !== "mustn't" && s !== "needn't")
    .map(([s, l]) => [l, s]),
);
export const shortForm = (two: string): string | undefined => {
  const s = LONG.get(two.toLowerCase().replace(/\s+/g, ' '));
  return s !== undefined ? casedAs(two.split(/\s/)[0]!, s) : undefined;
};
