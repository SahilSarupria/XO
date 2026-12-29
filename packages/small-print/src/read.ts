/**
 * ADR 0176 — a paper read into what counts: what this business has to do and must not, what the others do, what it costs, which days are named, and what follows
 * if not. A sentence is taken apart by its own words; nothing is worded anew beyond "you" and "they", and a paragraph nothing was read from is listed.
 */
import { rootsOf } from '@xo/roads';
import {
  ANNEX,
  ASKING,
  BE_BILLED_FOR,
  BE_CHARGED,
  BILLED_EXTRA,
  BILLS,
  CHANGES,
  CONTACT,
  CONTRACT_HEAD,
  COST_WORD,
  DOES,
  DONE_TO,
  DUE_WORDS,
  ENDS,
  GIVES,
  IS_DUE,
  LATE,
  META,
  OR_WE_CHARGE,
  PARTY_WORD,
  POLITE_ONLY,
  RECEIVES,
  TERMS_HEAD,
  VAGUE,
} from './lexicon/words.js';
import { LIMITS, type Block, type Money, type Parties, type Place, type Point, type PointKind, type Print, type PrintKind, type Said, type Side, type Term, type Topic, type Turned, type When } from './model.js'; // prettier-ignore
import { isOurs, partiesOf } from './parties.js';
import { head, termOf } from './term.js';
import { blocksOf, cap, sentencesOf, squash } from './text.js';
import { clockIn, daysIn, relIn, rhythmIn, type DayAt, type Rel } from './times.js';
import { base as bareVerb, calledThem, isYou, shortName, turned } from './turn.js';
import { resolve } from './stand.js';

export interface ReadHints {
  readonly today: string;
  /** Names of this business and of whoever reads. */
  readonly ours?: readonly string[];
  /** The file's name, where nothing in it says what it is. */
  readonly file?: string;
  readonly turned?: Turned;
  readonly monthFirst?: boolean;
}
type Modal = { readonly kind: 'free' | 'do' | 'not' | 'may' | 'will'; readonly re: string };
const NOT = '(?:not|never|under no circumstances)';
const MODALS: readonly Modal[] = [
  { kind: 'free', re: `(?:do|does|will|did)\\s+not\\s+(?:need|have)\\s+to|need\\s+not|(?:is|are)\\s+not\\s+(?:required|obliged|obligated|expected)\\s+to` },
  { kind: 'not', re: `(?:shall|must|may|will|should|can|could|do|does|is to|are to)\\s+(?:also\\s+|at no time\\s+)?${NOT}(?:\\s+be\\s+(?:allowed|permitted|entitled)\\s+to)?|cannot|can['’]t|mustn['’]t|shouldn['’]t|won['’]t|(?:is|are)\\s+not\\s+(?:allowed|permitted|entitled|authori[sz]ed)\\s+to|(?:is|are)\\s+(?:prohibited|forbidden|barred)\\s+from|agrees?\\s+not\\s+to|(?:shall|will|must)\\s+refrain\\s+from` },
  { kind: 'may', re: `(?:may|might|can|could)|(?:is|are|shall be|will be)\\s+(?:also\\s+)?(?:entitled|allowed|permitted|free|welcome|able)\\s+to|(?:has|have|shall have|will have)\\s+(?:the\\s+|a\\s+)?(?:right|option|choice)\\s+(?:to|of)|reserves?\\s+the\\s+right\\s+to` },
  { kind: 'do', re: `(?:shall|must|should|ought\\s+to|needs?\\s+to|has\\s+to|have\\s+to|will\\s+(?:also\\s+)?(?:need|have)\\s+to|(?:is|are|will\\s+be|shall\\s+be)\\s+(?:required|obliged|obligated|expected|asked|requested|advised|liable|bound)\\s+to|(?:is|are)\\s+to|agrees?\\s+to|undertakes?\\s+to|covenants?\\s+to|warrants?\\s+(?:that|to)|(?:is|are|shall\\s+be|will\\s+be)\\s+(?:solely\\s+|fully\\s+)?(?:responsible|liable)\\s+for|(?:it|this)\\s+is\\s+your\\s+responsibility\\s+to|will\\s+need)` },
  { kind: 'will', re: `will|['’]ll` },
]; // prettier-ignore
const ANY = MODALS.map((m, i) => `(?<m${i}>${m.re})`).join('|');
const MODAL = new RegExp(`(?<![\\p{L}’'])(?:${ANY})(?![\\p{L}’'])`, 'iu');
/** "3 May" is a day and no permission. */
const noMonth = (t: string): string =>
  t
    .replace(
      /(\d(?:st|nd|rd|th)?\s+|\b(?:in|of|until|till|from|by|since|during|early|late|mid|end|to|and)[\s-]+)May\b(?!\s+(?:not|we|you|I)\b)/g,
      '$1M__',
    )
    .replace(/\bMay(?=\s+\d|,)/g, 'M__');
const MODALS_ALL = new RegExp(MODAL.source, 'giu');
/** "Owners who cannot pay on time should …": the second is what the sentence says. */
function modalIn(t: string): RegExpExecArray | null {
  const s = noMonth(t);
  const all = [...s.matchAll(MODALS_ALL)];
  return all.find((m) => !/\b(?:who|which|that)\s+$/i.test(s.slice(0, m.index))) ?? all[0] ?? null;
}
const COND_FIRST =
  /^((?:if|where|without|unless|should|in the event(?: that| of)?|in case(?: of)?|when|whenever|once|as soon as|provided that|before|after|until|for (?:any|every|each)|on|upon)\b[^,]{3,220}),\s+(?:then\s+)?(.+)$/i;
/** "In case of an accident call the police". */
const EMERGENCY =
  /^((?:in case of|in the event of|if|when)\b[^,]{3,80}?)\s+((?:call|contact|tell|inform|ring|notify|phone|report|leave|stop|switch|turn|use|ask|write|send)\s+.+)$/i;
const COND_LAST =
  /[,\s]+((?:unless|if|provided\s+that|providing(?:\s+that)?|(?<=,\s*)provided|except(?:\s+(?:if|where|when|for|in|with))?|as long as|so long as|only if|only where|only when)\s+.+)$/i;
/** "Read your meter", "tell us": a verb with something after it, and no noun. */
const BIDS =
  /^\p{L}+(?:\s+(?:in|out|up|off|back|down|away))?\s+(?:the|your|an?|all|any|this|these|that|it|us|me|our|at|in|to|for|with|by|on|only|each|every|both|them|if|before|as|no|one|two|\p{L}+ing|\p{L}+s)\b/iu;
const CLAUSE = 'you|we|they|it|either party|neither party|each party|both parties|the \\p{L}+(?: \\p{L}+)?';
/** "We're writing to let you know that …" */
const NEWS =
  /^(?:(?:we|i) (?:are|am) (?:writing|pleased|happy|delighted|sorry|getting in touch)(?: to (?:let you know|inform you|tell you|advise you|confirm|say|announce|remind you)(?: that)?|\s+that)|(?:this (?:letter|e-?mail|notice|message) is to|(?:we|i) (?:would like|want|wish) to) (?:let you know|inform you|tell you|advise you|confirm|remind you|notify you)(?: that)?|please be (?:informed|advised|aware) that|you are (?:hereby )?(?:informed|notified|reminded) that)\s+/i;
const SUBJ_MADE =
  /^(?:this|the)\s+(?:\p{L}+\s+){0,3}(?:agreement|contract|lease|licen[cs]e|deed)\s+(?:is|was|has been)\s+(?:made|entered|dated|concluded)\b/iu;
/** Short forms written out: "we'll" is "we will". */
const plainly = (s: string): string =>
  s.replace(/\b(ca)n['’]t\b/gi, '$1nnot').replace(/\bneedn['’]t\b/gi, 'need not').replace(/\bwon['’]t\b/gi, 'will not').replace(/\b(do|does|did|is|are|was|has|have|must|should|would|could)n['’]t\b/gi, '$1 not').replace(/\b(you|we|they|i|it|there|that)['’]ll\b/gi, '$1 will').replace(/\b(you|we|they)['’]re\b/gi, '$1 are').replace(/\bi['’]m\b/gi, 'I am').replace(/\b(you|we|they|i)['’]ve\b/gi, '$1 have').replace(/\b(you|we|they|i)['’]d\b/gi, '$1 would').replace(/\b(it|that|there|what)['’]s\b/gi, '$1 is'); // prettier-ignore
const SUBJ_NOTHING =
  /^(?:this|the|these|any|all|such|no)\s+(?:agreement|contract|lease|clause|clauses|section|terms?|terms and conditions|conditions|document|paragraph|headings?|provisions?|laws?|courts?|notice|notices|waiver|variation|amendment)\b/i;
const YOU_GET =
  /^(?:receive|get|hear|be (?:given|sent|contacted|notified|informed|told|provided|refunded|paid|reimbursed|able|entitled)|have|still|only|not)\b/i;
/** "Before we can print we need …": two clauses with nothing between. */
const COND_BARE =
  /^((?:before|once|when|after|until|as soon as|if|unless)\s+(?:you|we|they|it|the|your|our|this|a|any)\b.{4,90}?)\s+((?:we|you|please|it|they|the \p{L}+)\s+(?:need|require|must|will|should|have|shall|may|can|cannot|do)\b.+)$/iu;
export function moneyIn(t: string): Money[] {
  const out: (Money & { at: number })[] = [];
  const PER = `(?:\\s*(?:\\+\\s*vat|\\(?(?:excl(?:uding|\\.)?|incl(?:uding|\\.)?|plus|ex|inc)\\.?\\s+(?:of\\s+)?vat\\)?))?,?\\s*(?:(?:/|per|a|an|each|every|for each|for every|\\bp)\\s*\\.?\\s*(month|week|year|annum|day|night|hour|quarter|term|session|class|lesson|visit|person|head|guest|child|pupil|student|adult|participant|member|user|seat|kg|kilo(?:gram)?|litre|liter|unit|item|piece|page|copy|box|order|delivery|mile|km|room|table|square (?:metre|meter|foot)|m²|sqm|calendar month|working day|late day|reminder|transaction)s?\\b|\\bpp\\b|(monthly|weekly|annually|yearly|daily|quarterly)\\b)?`;
  const re = new RegExp(`(?:(?<![\\p{L}])(Rs\\.?|INR|USD|EUR|GBP|US\\$|A\\$|C\\$|[£$€₹])\\s?(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s?(k|m|bn|million|lakh|thousand)?(?![\\p{L}])|(\\d[\\d.,]*)\\s?(EUR|GBP|USD|INR|euros?|pounds?(?:\\s+sterling)?|dollars?|rupees|€|£|p(?=\\s+(?:to|per|a|each|and)\\b)|pence|cents?)(?![\\p{L}]))${PER}`, 'giu');
  for (const m of t.matchAll(re)) {
    const raw = (m[2] ?? m[4]!).replace(/[.,]$/, '');
    const plain = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : /^\d+,\d{2}$/.test(raw) ? raw.replace(',', '.') : raw.replace(/,/g, '');
    const by = /^k|thousand/i.test(m[3] ?? '') ? 1_000 : /^m/i.test(m[3] ?? '') ? 1_000_000 : /^bn/i.test(m[3] ?? '') ? 1e9 : /^lakh/i.test(m[3] ?? '') ? 100_000 : 1;
    const amount = Number(plain) * by;
    if (!Number.isFinite(amount)) continue;
    const u = (m[1] ?? m[5]!).toLowerCase();
    const unit = /^p(?:ence)?$/.test(u) ? 'p' : /^cent/.test(u) ? 'c' : /£|gbp|pound/.test(u) ? '£' : /€|eur/.test(u) ? '€' : /₹|rs|inr|rupee/.test(u) ? '₹' : /^a\$/.test(u) ? 'A$' : /^c\$/.test(u) ? 'C$' : '$';
    const per = (m[6] ?? m[7])?.toLowerCase().replace(/^(?:annum|annually|yearly)$/, 'year').replace(/^monthly|calendar month$/, 'month').replace(/^weekly$/, 'week').replace(/^daily$/, 'day').replace(/^quarterly$/, 'quarter') ?? (/\bpp$/i.test(m[0]) ? 'person' : undefined);
    const p = out.at(-1);
    // "from £2,400 to £2,900"
    if (p !== undefined && p.unit === unit && /\bfrom\b[^.;]*$/i.test(t.slice(0, p.at)) && /^\D{0,12}\bto\s+$/i.test(t.slice(p.at).slice(t.slice(p.at).search(/\d/)).replace(/^[\d.,]+/, '').slice(0, Math.max(0, m.index - p.at - 1 - String(p.amount).length + 2)))) {
      out[out.length - 1] = { amount, unit, ...(per !== undefined ? { per } : p.per !== undefined ? { per: p.per } : {}), was: p.amount, at: m.index };
      continue;
    }
    out.push({ amount, unit, ...(per !== undefined ? { per } : {}), at: m.index });
  }
  return out.map(({ at: _a, ...x }) => x);
} // prettier-ignore

interface Raw {
  readonly kind: PointKind;
  readonly who: Side;
  readonly what: string;
  readonly cond?: string;
  readonly day?: DayAt;
  readonly rel?: Rel;
  readonly rule?: string;
  readonly said?: string;
  readonly clock?: string;
  readonly money: readonly Money[];
  readonly how?: string;
  readonly at: Place;
  readonly under?: string;
  readonly vague?: string;
  readonly text: string;
  readonly more?: readonly string[];
  items?: string[];
}
const FOLK = 'child(?:ren)?|son|daughter|staff|team|employees?|guests?|visitors?|family|pupils?|dog|pet|agents?|representatives?|household';
/** Which of the two a sentence is about. */
export function whoIs(p: Parties, letter: boolean, dear?: string): (subject: string) => Side | undefined {
  const has = (s: string, terms: readonly string[], name?: string): boolean =>
    terms.some((t) => new RegExp(`(?<![\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![\\p{L}])`, 'iu').test(s)) || (name !== undefined && s.toLowerCase().includes(shortName(name).toLowerCase()));
  return (subject) => {
    // "the price of your plan" is no person; "your child", "your staff" is whoever reads it
    const s = squash(subject).replace(/\b(?:your|our|their|the\s+\p{L}+['’]s)\s+(?!(?:child(?:ren)?|son|daughter|staff|team|employees?|guests?|visitors?|family|pupils?|dog|pet|agents?|representatives?|contractors?|household)\b)\p{L}+(?:\s+(?!and\b)\p{L}+)?/giu, ' ');
    if (new RegExp(`\\byour\\s+(?:${FOLK})\\b`, 'i').test(s)) return p.us.terms.some((t) => /^(?:we|us)$/i.test(t)) ? 'them' : 'us';
    if (/\breceiving party|disclosing party|\brecipient\b/i.test(s) && !p.them.terms.concat(p.us.terms).some((t) => /receiving|disclosing|recipient/i.test(t))) return 'both';
    if (/\b(?:either|both)\s+(?:you|we|the\s+\p{L}+)\s+(?:or|and)\s+(?:you|we|us|the\s+\p{L}+)\b/iu.test(s)) return 'both';
    if (/\b(?:either|each|both|neither|no|any|one|the)\s+(?:party|parties|side|sides|of (?:us|the parties|you))\b|\bparties\b/i.test(s)) return 'both';
    const us = has(s, isYou(p.us) || p.us.terms.length > 0 ? p.us.terms : ['you'], p.us.name) || (letter && dear !== undefined && new RegExp(`\\b${dear}s?\\b`, 'i').test(s));
    const them = has(s, p.them.terms.includes('we') ? [...p.them.terms, 'us', ...(p.us.terms.includes('I') ? [] : ['I'])] : p.them.terms, p.them.name);
    if (us && them) {
      // the one that stands last before the verb, not the one something is done for
      const last = (terms: readonly string[], n?: string): number => Math.max(-1, ...[...terms, ...(n !== undefined ? [shortName(n)] : [])].map((t) => s.toLowerCase().lastIndexOf(t.toLowerCase())));
      return last(p.us.terms, p.us.name) > last(p.them.terms, p.them.name) ? 'us' : 'them';
    }
    if (us || them) return us ? 'us' : 'them';
    // a paper that names both and then says "we refuel it": whoever wrote it
    const says = (w: RegExp): boolean => [...p.us.terms, ...p.them.terms].some((t) => w.test(t));
    if (letter || says(/^(?:we|us|you)$/i)) return undefined;
    return /^we\b/i.test(s) ? 'them' : /^you\b/i.test(s) ? 'us' : undefined;
  };
} // prettier-ignore
const HOW =
  /\b(?:in writing|by (?:e-?mail|post|registered (?:post|mail)|recorded delivery|letter|phone|telephone|bank transfer|direct debit|card|cheque|courier|fax)|in person|online|via (?:the|our|your)\s+(?:portal|website|app|online form)|(?:through|on) (?:the|our) (?:portal|website))\b/i;
const strip = (s: string, cut: string | undefined): string => {
  if (cut === undefined || cut === '') return s;
  const i = s.toLowerCase().indexOf(cut.toLowerCase().trim());
  if (i < 0) return s;
  return `${s.slice(0, i).replace(/\s+(?:by|on|at|before|until|within|from|and)\s*$/i, '')} ${s.slice(i + cut.trim().length)}`;
};
const clean = (s: string): string =>
  squash(s).replace(/\(\s*\)/g, '').replace(/\b(and|or) (?:shall|must|will) (?!not\b|be\b)(?=\p{Ll})/gu, '$1 ').replace(/\s+([,.;:)])/g, '$1').replace(/^[,;:.\s]+|[,;:.\s]+$/g, '').replace(/,?\s+(?:that is|i\.?e\.?|namely)$/i, '').replace(/\s+(?:and|or|by|on|at|the|to|of|commencing|starting|beginning|,)$/i, '').replace(/,\s*,/g, ',').trim(); // prettier-ignore
const short = (s: string): string => {
  if (s.length <= LIMITS.what) return s;
  const c = s.slice(0, LIMITS.what);
  const k = Math.max(c.lastIndexOf('; '), c.lastIndexOf(', '), c.lastIndexOf('. '));
  return `${c.slice(0, k > 80 ? k : c.lastIndexOf(' ')).replace(/[,;.\s]+$/, '')} …`;
};
/** Two duties in one breath: "The Tenant shall pay …, and the Landlord may …", "sign by 3 January and return by 5 January". */
interface Clause {
  readonly text: string;
  readonly at: number;
  readonly other?: true;
  /** As it is read, where it leaves out whom it speaks of. */
  readonly say?: string;
}
function clausesOf(t: string, at: number): Clause[] {
  // "The Couple may print the pictures but may not sell them"
  const but =
    /^((.{2,60}?)\s+(?:may|can|must|shall|will|should)\s+(?!not\b).{3,200}?),?\s+(?:but|and)\s+((?:may|can|must|shall|will|should)\s*not\s+.+)$/i.exec(
      t,
    );
  if (but !== null) return [...clausesOf(but[1]!, at), { text: but[3]!, at: at + t.lastIndexOf(but[3]!), say: `${but[2]!} ${but[3]!}` }];
  // "send it back within 28 days or we charge £70"
  const other = /[,;]?\s+(otherwise|or else)\s+(?=(?:you|we|they|it|the)\b)/i.exec(t) ?? OR_WE_CHARGE.exec(/\beither\b/i.test(t) ? '' : t);
  if (other !== null && other.index > 10)
    return [
      { text: t.slice(0, other.index), at },
      { text: t.slice(other.index + other[0].length - 0), at: at + other.index + other[0].length, other: true },
    ];
  // "shall confirm each order within three days and send it within ten"
  const two =
    /^((.{2,60}?)\s+(?:shall|must|will|may)\s+)(.{5,200}?\b(?:within|by|before)\b.{3,60}?)\s+and\s+((?!the\b)\p{Ll}+\b.{0,120}?\b(?:within|by|before)\b.+)$/iu.exec(
      t,
    );
  if (two !== null && ASKING.test(two[4]!) && modalIn(two[4]!) === null)
    return [
      { text: `${two[1]!}${two[3]!}`, at },
      { text: two[4]!, at: at + t.length - two[4]!.length, say: `${two[1]!}${two[4]!}` },
    ];
  // "must not put anything on the roof and shall give access"
  const then = /^((.{2,60}?)\s+(?:must|shall|may|will)\s+not\s+.{3,220}?),?\s+(?:and|but)\s+((?:shall|must|will|may)\s+(?!not\b).+)$/i.exec(
    t,
  );
  if (then !== null)
    return [
      { text: then[1]!, at },
      ...clausesOf(then[3]!, at + t.length - then[3]!.length).map((x) => ({ ...x, say: `${then[2]!} ${x.say ?? x.text}` })),
    ];
  const cuts: number[] = [];
  const re = new RegExp(`(?:,|;)?\\s+(?:and|but|or)\\s+(?=(?:${CLAUSE})\\s+(?:also\\s+)?(?:${MODALS.map((m) => m.re).join('|')})(?![\\p{L}]))`, 'giu'); // prettier-ignore
  for (const m of noMonth(t).matchAll(re))
    if (
      modalIn(t.slice(cuts.at(-1) ?? 0, m.index)) !== null ||
      /^(?:please|kindly)\b/i.test(t) ||
      ASKING.test(t.slice(cuts.at(-1) ?? 0, m.index).replace(/^.*,\s+/, ''))
    )
      cuts.push(m.index + m[0].length);
  if (cuts.length === 0) return [{ text: t, at }];
  const out: Clause[] = [];
  let from = 0;
  for (const c of [...cuts, t.length]) {
    const s = t.slice(from, c).replace(/(?:,|;)?\s+(?:and|but|or)\s*$/i, '');
    if (s.trim() !== '') out.push({ text: s, at: at + from });
    from = c;
  }
  return out;
}
const PARTY_LINE = new RegExp(`^(?:the\\s+)?(?:${PARTY_WORD}|between|and)\\s*:`, 'i');
const THEY_WROTE =
  /^(?:the|our)\s+(?:committee|management|board|trustees|association|society|office|team|council|club|school|organi[sz]ers?)$/i;
const THEY_IF = /^((?:if|when|unless|where|should)\s+)(?:they|he|she)(?=\s)/i;
const AND_VERB =
  /(\band\s+)(pays|sends|gives|keeps|returns|reports|repairs|cleans|takes|provides|delivers|insures|checks|tells|informs)\b/gi;
const AGREEMENT_HEAD = /\b(?:agreement|contract|deed)$/i;
export function kindOf(blocks: readonly Block[]): PrintKind {
  const first = blocks.slice(0, 14).map((b) => b.text);
  const text = blocks.map((b) => b.text).join('\n');
  const dear = blocks.slice(0, 25).some((b) => /^(?:dear\b|to whom it may concern|hello\b[^.]{0,40},?$|hi\b[^.]{0,40},?$)/i.test(b.text));
  const bye = blocks.some((b) => /^(?:yours (?:sincerely|faithfully|truly)|kind regards|best regards|best wishes|with (?:kind|best|warm) (?:regards|wishes)|sincerely|regards|many thanks)\b/i.test(b.text));
  const shall = (text.match(/\bshall\b/gi) ?? []).length;
  const numbered = blocks.filter((b) => b.no !== undefined && /^\d/.test(b.no)).length;
  const title = first.slice(0, 5).some((x) => CONTRACT_HEAD.test(x) && x.length < 90);
  const between = /\b(?:between|by and between)\b[\s\S]{0,300}\band\b/i.test(first.join('\n')) || /\bthis (?:agreement|contract|lease|licen[cs]e|deed) (?:is made|is between|dated|sets out)\b/i.test(text);
  const lines = blocks.slice(0, 14).filter((b) => PARTY_LINE.test(b.text)).length;
  if (title && lines >= 2) return 'contract';
  if ((title && (between || shall >= 3 || numbered >= 4)) || (between && shall + numbered >= 4)) return dear && !title ? 'letter' : TERMS_HEAD.test(first[0] ?? '') && !between ? 'terms' : 'contract';
  // "Volunteer agreement" over what each will do, without a clause number
  if (!dear && first.slice(0, 3).some((x) => AGREEMENT_HEAD.test(x) && x.length < 60) && (text.match(/\b(?:shall|must|will|agrees?|may)\b/gi) ?? []).length >= 4) return 'contract';
  if (dear || (bye && blocks.length < 80)) return 'letter';
  if (first.slice(0, 4).some((x) => TERMS_HEAD.test(x) && x.length < 80) && (numbered >= 3 || /\byou\b/i.test(text))) return 'terms';
  return shall >= 4 && numbered >= 4 ? 'contract' : 'text';
} // prettier-ignore

export function readPrint(raw: string, h: ReadHints): Print {
  return readBlocks(blocksOf(raw), h);
}
export function readBlocks(blocks: readonly Block[], h: ReadHints): Print {
  const kind = kindOf(blocks);
  const letter = kind === 'letter' || kind === 'text';
  const parties = partiesOf(blocks, letter ? 'letter' : 'other', { ours: h.ours ?? [], ...(h.turned?.swapped === true ? { swapped: true } : {}) });
  const dearAt = blocks.findIndex((b) => /^dear\b/i.test(b.text));
  const dear = /^dear\s+(?:all\s+)?([a-z]{4,14}?)s?\b(?=[\s,]*$)/i.exec(blocks[dearAt]?.text ?? '')?.[1];
  const day = dayOf(blocks, h, letter, dearAt);
  const today = day ?? h.today;
  const who = whoIs(parties, letter, dear !== undefined && !/^(?:sirs?|madam|team|friend|colleague)$/i.test(dear) ? dear : undefined);
  const term = termOf(blocks, today, { who }, { ...(h.monthFirst === true ? { monthFirst: true } : {}), letter });
  const mine = parties.us.terms.some((t) => /^(?:we|us)$/i.test(t));
  // only one of the two has anything to do in it: then whatever has to be done is for them
  const oneSided = letter || kind === 'terms' || parties.them.terms.filter((x) => x !== 'we').length === 0;
  const alone: Side = oneSided ? 'us' : 'open';
  // a deposit is given back by the one who took it
  const gave = parties.us.terms.some((x) => RECEIVES.test(x)) ? 'them' : parties.us.terms.some((x) => GIVES.test(x)) ? 'us' : undefined;
  const holds: Side = gave ?? 'open';
  const raws: Raw[] = [];
  const seen = new Set<number>();
  const left: Place[] = [];
  let contact: string | undefined;
  const lastAt = blocks.findIndex((b, i) => i > dearAt && /^(?:yours (?:sincerely|faithfully|truly)|kind regards|best regards|best wishes|with (?:kind|best|warm) (?:regards|wishes)|sincerely|regards)\b/i.test(b.text));
  const names = [...parties.us.terms, ...parties.them.terms, ...[parties.us.name, parties.them.name].flatMap((x) => (x === undefined ? [] : [x, shortName(x)]))].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  const NOW = new RegExp(`^((?:the\\s+)?(?:${[...names, 'we', 'you', 'i'].join('|')}))\\s+(?:also\\s+|hereby\\s+|then\\s+)?(\\p{Ll}+?)(e?s|ies)?\\s+(.+)$`, 'iu');
  const turn = (s: string): string => cap(clean(turned(s, parties)));

  const one = (sentence: string, place: Place, o: { lead?: { who: Side; kind: PointKind }; under?: string; other?: true } = {}): Raw[] => {
    let t = plainly(squash(sentence)).replace(/^(?:please (?:note|be aware|remember)(?: that)?|note(?: that)?:?|important:?|n\.?b\.?:?|also,?|in addition,?|additionally,?|furthermore,?|however,?|therefore,?|finally,?|as a reminder,?|reminder:?|in (?:that|this|such a) case,?|then,?|otherwise,?(?= (?:we|you|the)\b))\s+/i, '');
    t = t.replace(NEWS, '');
    if (SUBJ_MADE.test(t)) return [];
    if (t.length < 4 || POLITE_ONLY.test(t)) {
      if (contact === undefined && CONTACT.test(t)) contact = contactIn(t);
      return [];
    }
    let cond: string | undefined = o.other === true ? 'Otherwise' : undefined;
    const w0 = /^(without\s+.{3,70}?)\s+((?:you|your\s+\p{L}+|we|the\s+\p{L}+|nobody|no\s?one)\s+(?:cannot|can\s+not|will\s+not|may\s+not|must\s+not|can)\b.+)$/iu.exec(t);
    if (cond === undefined && w0 !== null) [cond, t] = [w0[1]!, w0[2]!];
    const c = cond !== undefined ? null : COND_FIRST.exec(t);
    if (c !== null && !/^(?:on|upon|before|after)\s+(?:the\s+)?\d/i.test(c[1]!) && !(daysIn(c[1]!, today).length > 0 && /^(?:on|before|after|until)\b/i.test(c[1]!))) {
      cond = c[1]!;
      t = c[2]!;
      if (POLITE_ONLY.test(`${cond}, ${t}`) || (/\b(?:questions?|queries|help|concerns?)\b/i.test(cond) && CONTACT.test(t))) {
        contact ??= contactIn(t);
        return [];
      }
    } else if (cond === undefined && COND_BARE.test(t) && !/^[^,]{0,120},/.test(COND_BARE.exec(t)![1]!)) {
      const m = COND_BARE.exec(t)!;
      [cond, t] = [m[1]!, m[2]!];
    } else if (cond === undefined && /^(?:in case of|in the event of|if|when)\b/i.test(t) && EMERGENCY.test(t)) {
      const m = EMERGENCY.exec(t)!;
      [cond, t] = [m[1]!, m[2]!];
    } else if (/^(?:if|unless|should you)\b/i.test(t) && !/,/.test(t)) {
      // "If you wish to renew please tell us …"
      const m = /^((?:if|unless|should)\b.{5,120}?)\s+(please|kindly|you (?:must|should|need to|have to|shall)|we (?:will|may|shall))\s+(.+)$/i.exec(t);
      if (m !== null) [cond, t] = [m[1]!, `${m[2]!} ${m[3]!}`];
    }
    const l = COND_LAST.exec(t);
    if (l !== null && l.index > 12 && modalIn(t.slice(0, l.index)) !== null || (l !== null && l.index > 8 && /^(?:please|kindly)\b/i.test(t))) {
      const k = l!;
      if (cond === undefined && !/^if (?:possible|necessary|applicable|any|required|needed)\b/i.test(k[1]!)) {
        cond = k[1]!;
        t = t.slice(0, k.index);
      }
    }
    const vague = VAGUE.exec(squash(sentence))?.[0];
    const all = squash(sentence);
    const some = /\b(?:between|less than|more than|fewer than|over|under)\s+(?:\d+\s+and\s+)?$/i;
    const d = daysIn(t, today, h.monthFirst);
    const days = d.length > 0 ? d : [];
    const r0 = relIn(t);
    // "less than 4 weeks before the event" is a case, and no last day
    const rel = r0 !== undefined && some.test(t.slice(0, r0.at)) ? undefined : r0;
    const rhythm = rhythmIn(t);
    const clock = days.length > 0 || rhythm !== undefined ? clockIn(days.length > 0 ? t.replace(days[0]!.said, (x) => ' '.repeat(x.length)) : t) : clockIn(t);
    // "if it is paid within 14 days": the day stands in the condition
    const inCond = cond === undefined || days.length > 0 || rel !== undefined ? {} : { day: daysIn(cond, today, h.monthFirst)[0], rel: /\b(?:less|more|fewer) than\b|\bbetween\b/i.test(cond) ? undefined : relIn(cond) };
    const money = moneyIn(t);
    const how = HOW.exec(t)?.[0];
    const make = (k: PointKind, w: Side, what: string): Raw => {
      const whenDay = pick(days, k);
      let x = what;
      if (k === 'day' || k === 'cost' || k === 'else') x = what;
      else if (whenDay !== undefined && days.length === 1) x = strip(x, whenDay.said);
      else if (rel !== undefined && rel.from === '') x = strip(x, rel.said);
      if (clock !== undefined && k !== 'day' && k !== 'cost' && k !== 'else' && (whenDay !== undefined || rhythm !== undefined)) x = strip(x, clock.said);
      return {
        kind: k, who: w, what: short(turn(clean(x) === '' ? t : x)), text: all, money, at: place,
        ...(cond !== undefined ? { cond: short(turn(cond)) } : {}),
        ...(whenDay !== undefined ? { day: whenDay } : rel !== undefined ? { rel } : inCond.day !== undefined ? { day: { ...inCond.day, lead: 'by' } } : inCond.rel !== undefined ? { rel: inCond.rel } : rhythm !== undefined ? { rule: rhythm.rule, said: rhythm.said } : {}),
        ...(whenDay !== undefined && days.length > 1 && whenDay.to === undefined ? { more: days.filter((y) => y !== whenDay && y.day > whenDay.day && !/^(?:dated|since)$/.test(y.lead ?? '')).map((y) => y.day) } : {}),
        ...(clock !== undefined ? { clock: clock.clock } : {}),
        ...(how !== undefined ? { how } : {}),
        ...(o.under !== undefined && o.under !== '' ? { under: o.under } : {}),
        ...(vague !== undefined ? { vague } : {}),
      }; // prettier-ignore
    };
    const consequence = cond !== undefined && (w0 !== null || LATE.test(cond) || /^if\b/i.test(cond)) && !/\bnot (?:wish|want|like|need|agree)\b/i.test(cond) && /\b(?:otherwise|nothing|not|without|n['’]t|fails?|failure|late|later|neither|breach\w*|default|overdue|unpaid)\b/i.test(cond);
    // asked for: "Please send …", or a line that begins with its verb
    const ask = /^(?:please|kindly)\s+(?:also\s+|could you\s+|can you\s+)?(.+)$/i.exec(t) ?? /^(?:we|i)\s+(?:would|should)\s+(?:be\s+(?:very\s+)?(?:glad|grateful|happy|pleased|thankful)|appreciate it)\s+if\s+you\s+(?:could|would|can)\s+(.+)$/i.exec(t) ?? /^(?:could|can|would) you\s+(?:please\s+|kindly\s+)?(.+?)\??$/i.exec(t);
    if (ask !== null) {
      const v = ask[1]!;
      if (/^(?:note|see|find|refer|be aware|remember that|accept)\b/i.test(v) && days.length === 0) return [];
      const neg = /^(?:do not|don['’]t|never|avoid|refrain from)\s+(.+)$/i.exec(v);
      return [neg !== null ? make('not', mine ? 'them' : 'us', neg[1]!) : make('do', mine ? 'them' : 'us', v)];
    }
    // "To accept, sign this letter and return it by 15 January"
    const goal = /^(to\s+\p{L}+(?:\s[^,]{1,60})?),\s+(?:please\s+)?(\p{L}+\b.+)$/iu.exec(t);
    if (goal !== null && ASKING.test(goal[2]!) && BIDS.test(goal[2]!)) return [{ ...make('do', mine ? 'them' : 'us', goal[2]!), cond: cap(goal[1]!) }];
    if (/\byou\s+(?:will\s+|then\s+|also\s+)*(?:become|are|be)\s+(?:also\s+|then\s+)?eligible\b/i.test(t) && !mine) return [make('may', 'us', t)];
    const never = /^(?:do not|don['’]t|never|no)\s+(.+)$/i.exec(t);
    if (never !== null && (letter || o.lead !== undefined || kind === 'terms') && !/\b(?:is|are|was)\b/i.test(t.slice(0, 40)) ) return [make('not', 'us', /^no\b/i.test(t) ? t : never[1]!)];
    const need = /^(?:(?:for|to|in|during|so|therefore|because of)\b[^,]{0,40}?,?\s+)?(?:we|i)\s+(?:(?:also|now|still|will|would|do|must|kindly|therefore)\s+)*(?:need|require|ask(?: for)?|request|want|expect|would like|like)\s+(?:that\s+)?(?:(?:for\s+)?you\s+(?:to\s+)?(.+)|(.+?)\s+from you\b(.*))$/i.exec(t);
    if (need?.[1] !== undefined && !mine && /^not\s+(?:to\s+)?/i.test(need[1])) return [make('not', 'us', need[1].replace(/^not\s+(?:to\s+)?/i, ''))];
    if (need !== null && !mine) return [make('do', 'us', need[1] ?? `Provide ${need[2]!}${need[3] ?? ''}`)];
    // "We also need the consent form back by 4 December"
    const want = /^(?:to .{3,40}?,?\s+)?(?:we|i)\s+(?:(?:also|now|still|will|would|do|must)\s+)*(?:need|require)\s+(?!to\b)(.+)$/i.exec(t);
    // "We'd like to record the talk"
    const like = /^(?:we|i)\s+would\s+(?:also\s+)?(?:like|love|be happy)\s+to\s+(.+)$/i.exec(t);
    if (like !== null && !mine && !/^(?:thank|invite|remind|hear|see|welcome|know)\b/i.test(like[1]!)) return [make('may', 'them', like[1]!)];
    if (want !== null && !mine && (letter || kind === 'terms')) return [make('do', 'us', /\bback\b/i.test(want[1]!) ? `Give back ${want[1]!.replace(/\s+back\b/i, '')}` : `Provide ${want[1]!}`)];
    // "You have 14 days from the start date to cancel"
    const has = /^you (?:will )?have\s+(.{3,60}?)\s+(?:to|in which to)\s+(\p{L}+.*)$/iu.exec(t);
    if (has !== null && !mine && /\b(?:days?|weeks?|months?|until)\b/i.test(has[1]!)) return [make('may', 'us', has[2]!)];
    const granted = /^(.{2,60}?)\s+(?:is|are)\s+(?:hereby\s+)?(?:granted|given)\s+(?:the|a|an)\s+(?:\p{L}+[- ]){0,3}(?:right|licen[cs]e|permission)\s+to\s+.+$/iu.exec(t);
    const holder = granted === null ? undefined : who(granted[1]!);
    if (holder !== undefined && holder !== 'open') return [make('may', holder, t)];
    const right = /^you have (?:the |a )?(?:right|option|choice|chance) (?:to|of) (.+)$/i.exec(t);
    if (right !== null && !mine) return [make('may', 'us', right[1]!)];
    if (/\b(?:is|are) (?:an offence|illegal|unlawful|against the (?:law|rules)|not (?:allowed|permitted)|prohibited|forbidden)\b/i.test(t)) return [make('not', alone === 'us' ? 'us' : 'both', t)];
    if (o.lead === undefined && ASKING.test(t) && BIDS.test(t)) return [make('do', mine ? 'them' : 'us', t)];
    if (/\b(?:is|are|shall be|will be)\s+not\s+(?:liable|responsible)\b|\b(?:accepts?|takes?|bears?)\s+no\s+(?:liability|responsibility)\b/i.test(t)) return [make('not', who(t.split(/\s+(?:is|are|shall|will|accepts?|takes?|bears?)\s/i)[0]!) ?? 'open', t)];
    if (/\bneeds?\s+(?:to have\s+)?(?:our|the\s+\p{L}+['’]s|their|your|prior|written|previous)\b.{0,24}\b(?:approval|consent|permission|agreement|ok)\b/iu.test(t) && money.length === 0) return [make('do', alone, t)];
    if (/\b(?:is|are|will be)\s+(?:taken|collected|debited)\b/i.test(t) && COST_WORD.test(t)) return [make('cost', 'us', t)];
    if (BILLED_EXTRA.test(t)) return [make('cost', 'us', t)];
    if (/\b(?:deposit|bond|money|payment)\b.*\b(?:comes? back|(?:will be|is) (?:transferred|refunded|reimbursed|returned|credited|paid back))\b/i.test(t) || /\bwill be (?:transferred|refunded|reimbursed|credited|paid out)\b/i.test(t)) return [make('do', alone === 'us' ? 'them' : /\b(?:deposit|bond)\b/i.test(t) ? holds : 'open', t)];
    if (/\b(?:is|are)\s+not\s+(?:included|covered|part of)\b/i.test(t)) return [make('not', 'them', t)];
    if (/\b(?:only (?:allowed|permitted)|(?:allowed|permitted) only)\b/i.test(t)) return [make('may', alone, t)];
    if (/(?<!\b(?:before|until|when|once|after|if|unless)\s+(?:the|your|this|our|a)\s+)\b(?:offer|guarantee|warranty|right|claim|permit|cover|booking|place|discount|membership|licen[cs]e)\s+(?:then\s+|automatically\s+)?(?:lapses|expires|becomes (?:void|invalid)|is (?:void|lost|forfeited))\b/i.test(t) && (days.length === 0 || cond !== undefined)) return [make('else', 'open', t)];
    if (/\b(?:laps(?:es|e)|(?:is|are|becomes?) (?:void|invalid|lost|forfeited)|ends? the \p{L}+|expires?)\b/iu.test(t) && (cond !== undefined || /^(?:doing so|this|that|it)\b/i.test(t)) && days.length === 0) return [make('else', 'open', t)];
    // "HC displays the pieces where customers can see them"
    const does3 = NOW.exec(t);
    const gets = does3 !== null && /^(?:receiv|get|earn)e?$/i.test(does3[2]!) ? who(does3[1]!) : undefined;
    if (gets === 'us' || gets === 'them') return [make('do', gets === 'us' ? 'them' : 'us', t)];
    const by3 = does3 === null || does3[3] === undefined || /^(?:we|you|i)$/i.test(does3[1]!) || /^(?:acknowledg|agree|confirm|represent|understand|mean|ha|wa|i|wish|remain|declar|state|recogni[sz]|want|appear|exist|becom|end|start|begin|expir|need|undertak|covenant|warrant|reserv|ought)$/i.test(does3[2]!) ? undefined : who(does3[1]!);
    // whoever receives something is given it by the other
    if (does3 !== null && by3 !== undefined && by3 !== 'open') return [make('do', by3, `${by3 === 'us' ? bareVerb(`${does3[2]!}${does3[3]!}`) : `${does3[2]!}${does3[3]!}`} ${by3 === 'us' ? does3[4]!.replace(AND_VERB, (_x, a: string, v: string) => `${a}${bareVerb(v)}`) : does3[4]!}`)];
    const m = modalIn(t);
    if (m !== null) {
      const subject = t.slice(0, m.index).trim();
      const rest = t.slice(m.index + m[0].length).trim().replace(/^(?:also|then|always|at all times|at its own (?:cost|expense)|promptly|therefore|only)\s+/i, (x) => (/own|only/i.test(x) ? x : ''));
      const g = m.groups ?? {};
      const k0 = MODALS[[0, 1, 2, 3, 4].find((i) => g[`m${i}`] !== undefined)!]!.kind;
      if (k0 === 'free') return [make('may', who(subject) ?? 'open', t)];
      const k = k0;
      const none = /^(?:(?:during|for|in|until|before|after|within)\b.{3,50}?\s)?(?:neither|no)\s+(?:party|of (?:the parties|us)|side|person|one)\b/i.test(subject);
      // "If the Photographer falls ill, she will …"
      const whom = /^(?:it|they|he|she)$/i.test(subject) && cond !== undefined ? who(/^(?:if|when|where|should|unless|once|as soon as)\s+(.{2,50}?)\s+(?:\p{Ll}+s|\p{Ll}+ed|is|are|has|have|does|do|cannot|can|be)\b/iu.exec(cond)?.[1] ?? '') : undefined;
      let w = none ? 'both' : (whom ?? who(subject));
      // "the committee", in a paper that calls nobody so, are those who wrote it
      if (w === undefined && THEY_WROTE.test(subject)) w = 'them';
      if (w === undefined && o.lead !== undefined && subject === '') w = o.lead.who;
      // "if a party is asked by law, it shall …"
      if (w === undefined && /^(?:it|they|he|she)$/i.test(subject)) w = cond === undefined ? undefined : (who(cond) ?? (/\ba(?:ny)? party\b/i.test(cond) ? 'both' : undefined));
      if (k === 'not' && w === undefined && /^(?:do|does)\s/i.test(m[0])) return [];
      // "No more than 120 people may be in the hall"
      if (!none && /^no\b/i.test(subject) && w === undefined) return [make('not', alone, t)];
      // "proof that you are allowed to work there" allows nothing
      if (subject.length > 160 || (k === 'may' && /\S\s+(?:that|whether)\s+(?:you|we|they|he|she)$/i.test(subject) && !/^(?:we|i)\b.{0,20}\b(?:agree|confirm)/i.test(subject))) return [];
      const be = /^be\s+(?:promptly\s+|also\s+|fully\s+|immediately\s+)?(\p{L}+)\b(.*)$/iu.exec(rest);
      const agent = be === null ? undefined : who(/\bby\s+(?:the\s+)?([\p{L} ]{2,30})/iu.exec(be[2]!)?.[1] ?? '');
      const verb = be === null ? undefined : DONE_TO[be[1]!.toLowerCase()];
      // "Major repairs shall be carried out by the Licensor"
      if (w === undefined && (agent === 'us' || agent === 'them') && (k === 'do' || k === 'will')) return [make('do', agent, verb === undefined ? t : `${verb}${/^carried$/i.test(be![1]!) ? ' out' : ''} ${low(subject)} ${be![2]!.replace(/^\s+out\b/i, '').replace(/\s*\bby\s+(?:the\s+)?[\p{L} ]{2,30}/iu, '')}`)];
      const act = k === 'will' ? 'do' : k;
      if (w === undefined && agent !== undefined && k !== 'do' && k !== 'not') return [make(act, agent, t)];
      if (none) return [make(k === 'may' || k === 'do' || k === 'will' || k === 'not' ? 'not' : k, 'both', rest)];
      if (w !== undefined && !(be !== null && w !== 'both' && /^(?:your|our|their|his|her|its|the\s+\p{L}+['’]s)\b/iu.test(subject))) {
        if (w === 'us' && k === 'will' && /^(?:find|see|notice)\b/i.test(rest)) return [];
        // "the Client must be informed": the other one has to do it
        if (be !== null && (k === 'do' || k === 'will') && (w === 'us' || w === 'them') && /^(?:informed|told|notified|given|sent|paid|reimbursed|refunded|consulted|asked|warned|invited|provided)$/i.test(be[1]!)) return [make('do', w === 'us' ? 'them' : 'us', t)];
        // "you will receive", "you will be charged"
        if (w === 'us' && k === 'will' && YOU_GET.test(rest)) return [make(money.length > 0 ? 'cost' : 'do', 'them', t)];
        if (BE_CHARGED.test(rest)) return [make(consequence ? 'else' : money.length > 0 ? 'cost' : 'do', 'us', rest.replace(BE_BILLED_FOR, 'pay '))];
        if (consequence && (w !== 'us' || (k !== 'do' && !(k === 'may' && !/\bnot\b/i.test(m[0]))))) return [make('else', w, `${subject} ${m[0]} ${rest}`)];
        if (/^(?:is|are|shall be|will be)\s.*(?:responsible|liable)\s+for$/i.test(m[0]) && !/^\p{L}+ing\b/iu.test(rest)) return [make('do', w, `Take care of ${rest}`)];
        if (/^(?:is|are|shall be|will be)\s.*(?:responsible|liable)\s+for$/i.test(m[0])) return [make('do', w, `See to ${rest}`)];
        return [make(act, w, rest)];
      }
      // "the form must be returned", "deliveries are to be made"
      if (be !== null && verb !== undefined && (k === 'do' || k === 'not')) {
        const lower = /^\p{Lu}\p{Ll}+(?:\s+(?!\p{Lu})|$)/u.test(subject) ? subject.charAt(0).toLowerCase() + subject.slice(1) : subject;
        const thing = lower.replace(/^(?:all|any|each|every)\s+(?=\p{L}+s\b)/iu, (x) => x.toLowerCase());
        const doer: Side = agent ?? (alone === 'open' && !mine && /\byour\b/i.test(t) ? 'us' : alone);
        return [make(k === 'not' ? 'not' : 'do', doer, `${verb} ${/^(?:the|a|an|your|our|all|any|each|every|this|these|no)\b/i.test(thing) ? thing.charAt(0).toLowerCase() + thing.slice(1) : thing} ${be[2]!}`)];
      }
      if (/^(?:somebody|someone|anyone|everybody|everyone)\b/i.test(subject) && letter && k !== 'will') return [make(act, 'us', t.replace(/^(\p{L}+)\s+must\b/iu, 'Make sure that $1 is there: ').length > 0 ? t : t)];
      if (SUBJ_NOTHING.test(subject) && money.length === 0 && days.length === 0 && !consequence) return [];
      if ((k === 'will' || k === 'may') && /\b(?:not|unpaid|late|missing|unclaimed)\b/i.test(subject)) return [make('else', 'open', t)];
      if (consequence) return [make('else', be !== null && k === 'will' ? 'them' : 'open', t)];
      if (money.length > 0 || (COST_WORD.test(subject) && k !== 'may' && (k === 'will' || /^be\b/i.test(rest)) && !/\bwho\b/i.test(subject))) return [make('cost', 'us', t)];
      if (k === 'will' && days.length > 0) return [make('day', 'open', t)];
      if (k === 'will' && be !== null) return [make('do', letter || kind === 'terms' ? 'them' : 'open', t)];
      if (k === 'will' && letter) return days.length > 0 || rhythm !== undefined ? [make('day', 'open', t)] : [];
      return [make(act, alone, t)];
    }
    // "The Supplier lends the Customer …", "We charge …"
    const now = NOW.exec(t);
    const doer = now === null || /\b(?:is|are|has|have|was|were|been|do|does)$/i.test(now[1]!) ? undefined : who(now[1]!);
    const third = now !== null && now[3] !== undefined && !/^(?:we|you|i)$/i.test(now[1]!) && !/^(?:acknowledg|agree|confirm|represent|understand|mean|ha|wa|i|wish|remain|declar|state|recogni[sz]|want|appear|exist|becom|end|start|begin|expir)$/i.test(now[2]!);
    const does = now !== null && (third || DOES.test(now[2]!));
    if (doer !== undefined && doer !== 'open' && does && now !== null && !/^(?:hold|own)/i.test(now[2]!)) return [make(money.length > 0 && doer === 'them' && BILLS.test(now[2]!) ? 'cost' : 'do', money.length > 0 && BILLS.test(now[2]!) ? 'us' : doer, `${doer === 'us' ? bareVerb(`${now[2]!}${now[3] ?? ''}`) : `${now[2]!}${now[3] ?? ''}`} ${now[4]!}`)];
    if (LATE.test(t) && /\b(?:interest|fee|charge|penalt\w+|fine)\b/i.test(t) && /%|\binterest\b/.test(t)) return [make('else', alone, t)];
    if (o.lead !== undefined && /^not\s/i.test(t)) return [make('not', o.lead.who, t.replace(/^not\s+(?:to\s+)?/i, ''))];
    if (/\b(?:fee|deposit|price|balance|cost|payment)s?\b.*\b(?:is|are)\s+(?:then\s+)?(?:due|kept|lost|forfeited|refunded|returned|non-refundable|not (?:refunded|returned|refundable|paid back|given back))\b/i.test(t) && /\b(?:before|cancel\w*|less|more|between|no-?show)\b/i.test(`${cond ?? ''} ${t}`)) return [make('else', 'us', t)];
    if (o.lead !== undefined) return [make(o.lead.kind, o.lead.who, t)];
    if (ASKING.test(t) && (letter || kind === 'terms') && !/^(?:be|read|list|use|name|store|book|order|report|visit|call|show|notice|review|test|record|answer|supply|cover)\s+(?:of|is|was|are)\b/i.test(t) && t.split(' ').length >= 3) return [make('do', 'us', t)];
    if (consequence || (cond !== undefined && /\b(?:is|are)\s+(?:blocked|suspended|closed|cancelled|withdrawn|stopped|lost|charged|kept|cut off)\b/i.test(t))) return [make('else', who(t.split(' ').slice(0, 2).join(' ')) ?? 'open', t)];
    // "the deposit is returned within 30 days"
    if (/\b(?:is|are)\s+(?:returned|refunded|paid back|given back)\b/i.test(t)) return [make('do', alone === 'us' ? 'them' : holds, t)];
    if (money.length > 0) return [make('cost', 'us', t)];
    if (/\d\s?%/.test(t) && COST_WORD.test(t) && /\b(?:is|are|will be|goes?|drops?|rises?|falls?)\s+(?:reduced|increased|raised|lowered|cut|up|down|waived|payable|due|charged|to|by)\b/i.test(t)) return [make('cost', 'us', t)];
    if (IS_DUE.test(t) && (COST_WORD.test(t.replace(DUE_WORDS, ' ')) || /^(?:it|this|they)\b/i.test(t)) && days.length === 0) return [make('cost', 'us', t)];
    if (days.length > 0 && t.split(' ').length <= 45) return [make('day', 'open', t)];
    if (/\b(?:is|are) (?:made|due|payable|paid|delivered|charged|collected)\b/i.test(t) && (rhythm !== undefined || rel !== undefined)) return [make(/\b(?:due|payable|paid|charged)\b/i.test(t) ? 'cost' : 'day', /\b(?:due|payable|paid|charged)\b/i.test(t) ? 'us' : 'open', t)];
    if (rel !== undefined && /\b(?:is|are)\s+(?:\p{L}+ed|done|made|given|sent|dealt|put)\b/iu.test(t)) return [make('do', alone === 'us' ? 'them' : 'open', t)];
    if (rhythm !== undefined && t.split(' ').length <= 25) return [make('day', 'open', t)];
    if (/\b(?:is|are) (?:not (?:allowed|permitted)|prohibited|forbidden)\b/i.test(t)) return [make('not', letter || kind === 'terms' ? 'us' : 'both', t)];
    return [];
  };

  let lead: { who: Side; kind: PointKind; verb: string; raw?: Raw; under: string } | undefined;
  blocks.forEach((b, i) => {
    if (b.head === true || META.test(b.text) || (dearAt >= 0 && i <= dearAt) || (lastAt >= 0 && i >= lastAt)) {
      if (b.head === true) lead = undefined;
      if (lastAt >= 0 && i >= lastAt && i < lastAt + 1) contact ??= undefined;
      return;
    }
    const under = head(blocks, i);
    if (b.item !== true) lead = undefined;
    if (b.item === true && lead !== undefined) {
      seen.add(i);
      const t = b.text.replace(/[;,.]?\s*(?:and|or)?$/i, '');
      const place = { b: i, from: 0, to: b.text.length };
      const full = modalIn(t);
      if (full !== null && who(t.slice(0, full.index)) !== undefined) {
        for (const s of sentencesOf(b.text)) raws.push(...one(s.text, { b: i, from: s.at, to: s.at + s.text.length }, { under }));
        return;
      }
      if (lead.verb === '' || lead.raw === undefined) {
        raws.push(...one(lead.verb === '' ? t : `${lead.verb} ${t}`, place, { lead: { who: lead.who, kind: lead.kind }, under }));
        return;
      }
      if (daysIn(t, today, h.monthFirst).some((x) => /^(?:by|before|on|until|no later)/.test(x.lead ?? '') && x.day >= today) && lead.raw.day === undefined && lead.kind === 'do') {
        raws.push(...one(`${lead.verb} ${low(t)}`, place, { lead: { who: lead.who, kind: lead.kind }, under }));
        return;
      }
      (lead.raw.items ??= []).push(short(turn(t)));
      return;
    }
    // "The Supplier shall:", "Please bring the following:"
    const next = blocks[i + 1];
    if (next?.item === true && (/:$/.test(b.text) || /\b(?:will|to|must|should|can|may|shall|need|from you|following)$/i.test(b.text))) {
      const last = sentencesOf(b.text).at(-1)!;
      const t = last.text.replace(/\s*(?:the following|as follows|these|the items below|all of the following)?\s*:$/i, '').trim();
      const m = modalIn(t);
      const asks = /^(?:please|kindly)\s+(.+)$/i.exec(t);
      const wants = !mine && (/^(?:we|i)\s+(?:(?:also|now|still|will|would|do|must)\s+)*(?:need|require|ask for|request)\b(?!\s+you\s+to\b)/i.test(t) || /\b(?:we|i)\b.{0,20}\b(?:need|require|are missing|ask for)(?:\s+(?:to have|to see))?(?:\s+from you)?$/i.test(t) || /\bfrom you$/i.test(t));
      const askTo = !mine && /\b(?:we|i)\s+(?:(?:also|now|do|would|must)\s+)*(?:ask|expect|want|like|need|request|require)\s+(?:for\s+)?you\s+to$/i.test(t);
      const w = wants || askTo ? ('us' as Side) : m !== null ? who(t.slice(0, m.index)) : asks !== null ? ('us' as Side) : ASKING.test(t) && letter ? ('us' as Side) : undefined;
      const rest = m !== null ? t.slice(m.index + m[0].length).trim() : (asks?.[1] ?? t);
      const g = m?.groups ?? {};
      const k = m === null || askTo || wants ? 'do' : MODALS[[0, 1, 2, 3, 4].find((x) => g[`m${x}`] !== undefined)!]!.kind;
      if (w !== undefined) {
        for (const s of sentencesOf(b.text).slice(0, -1)) raws.push(...one(s.text, { b: i, from: s.at, to: s.at + s.text.length }, { under }));
        const kd: PointKind = k === 'will' ? 'do' : k === 'free' ? 'may' : k;
        const verb = askTo ? '' : wants || /\bneeds?$/i.test(m?.[0] ?? '') ? 'provide' : clean(rest.replace(/\b(?:the following|as follows|these)\b.*$/i, ''));
        const raw = verb === '' ? undefined : one(last.text.replace(/:$/, ''), { b: i, from: last.at, to: last.at + last.text.length }, { under })[0];
        if (raw !== undefined) raws.push(raw);
        lead = { who: w, kind: kd, verb, under, ...(raw !== undefined ? { raw } : {}) };
        seen.add(i);
        return;
      }
    }
    // "If the Couple cancel … If they cancel less than 60 days before …": the same ones
    let same: string | undefined;
    for (const s0 of sentencesOf(b.text)) {
      const s = same !== undefined && THEY_IF.test(s0.text) ? { ...s0, text: s0.text.replace(THEY_IF, `$1${same}`) } : s0;
      const named = /^(?:if|when|unless|where|should)\s+((?:the\s+)?\p{L}+)\s/iu.exec(s.text)?.[1];
      same = named !== undefined && !/^(?:you|we|i|they|it|he|she|this|that|the|any|no|a|an)$/i.test(named) && (who(named) === 'us' || who(named) === 'them') ? named : same;
      const else_ = /^(?:otherwise|or else),?\s+/i.exec(s.text)?.[0];
      const got = (else_ !== undefined ? [{ text: s.text, at: s.at, other: true as const, say: s.text.slice(else_.length) }] : clausesOf(s.text, s.at)).flatMap((c) => one(c.say ?? c.text, { b: i, from: c.at, to: Math.min(s0.at + s0.text.length, c.at + c.text.length) }, { under, ...(c.other === true ? { other: true as const } : {}) }).map((r) => (c.other === true && r.kind !== 'not' ? { ...r, kind: 'else' as const, who: who((c.say ?? c.text).split(' ').slice(0, 3).join(' ')) ?? r.who, what: short(turn(c.say ?? c.text)) } : r)));
      // "if it is not paid, a notice may be sent and the charge will rise": the one condition is for both
      const first = got[0]?.cond;
      if (first !== undefined && /^(?:if|unless|when|where)\b/i.test(s.text)) got.forEach((g, k) => { if (k > 0 && g.cond === undefined) got[k] = { ...g, cond: first, kind: got[0]!.kind === 'else' ? 'else' : g.kind, ...(g.day === undefined && g.rel === undefined && got[0]!.kind === 'else' && got[0]!.day !== undefined ? { day: got[0]!.day } : {}) }; });
      if (got.length > 0 || POLITE_ONLY.test(s.text)) seen.add(i);
      else if (s.text.split(' ').length >= 4 && !SUBJ_MADE.test(s.text) && !(i < 14 && (PARTY_LINE.test(b.text) || [...parties.us.terms, ...parties.them.terms].some((x) => b.text.toLowerCase().startsWith(`${x.toLowerCase()}:`))))) left.push({ b: i, from: s.at, to: s.at + s.text.length });
      raws.push(...got);
    }
  });
  // "The Supplier lends the Customer a machine", and "the machine shall be returned": by whoever had it
  raws.forEach((r, k) => {
    if (r.kind !== 'do' || r.who !== 'open' || !/^(?:return|give back|hand back)\b/i.test(r.what)) return;
    const own = rootsOf(r.what.split(/\b(?:within|by|before|after|at|on)\b/i)[0]!).filter((w) => w !== 'return');
    const from = raws.find((x) => x !== r && (x.who === 'us' || x.who === 'them') && /\b(?:lend|loan|provid|suppl|issu|giv|hand|rent|hir|let)/i.test(x.text) && own.length > 0 && own.every((w) => rootsOf(x.text).includes(w)));
    if (from !== undefined && !/\b(?:deposit|bond|fee|money|payment)\b/i.test(r.what)) raws[k] = { ...r, who: from.who === 'us' ? 'them' : 'us' };
  });
  contact ??= contactIn(blocks.slice(Math.max(0, lastAt)).map((b) => b.text).join(' '));
  const base = { kind, parties, blocks, term, ...(day !== undefined ? { day } : {}) };
  const points = settle(raws, term, day, h, letter, turn);
  const topics = topicsOf(points, term, blocks);
  const name = nameOf(blocks, kind, parties, h.file);
  const known = [term.start?.at, term.startOpen?.at, term.length?.at, term.end?.at, term.renews?.at, ...(term.notice ?? []).map((n) => n.at)];
  return { ...base, name, points, topics, left: left.filter((x) => !known.some((k) => k?.b === x.b && k.from === x.from) && x.b >= firstText(blocks, dearAt)), missing: annexOf(blocks), ...(contact !== undefined ? { contact } : {}) };
} // prettier-ignore
const low = (s: string): string => (/^[A-Z]{2}|^I\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
/** Behind the title and whatever stands with it. */
const firstText = (blocks: readonly Block[], dearAt: number): number =>
  dearAt >= 0 ? dearAt + 1 : blocks[0] !== undefined && !/[.:]$/.test(blocks[0].text) ? 1 : 0;
/** Of several days in one sentence the one that is the limit, or the first. */
const pick = (d: readonly DayAt[], k: PointKind): DayAt | undefined =>
  (k === 'do' ? d.find((x) => /^(?:by|before|until|no later|not later|on or before|up to|due)/.test(x.lead ?? '')) : undefined) ?? d.find((x) => !/^(?:dated|since|as of)$/.test(x.lead ?? '')); // prettier-ignore
/** The day a letter was written, or an agreement made. */
function dayOf(blocks: readonly Block[], h: ReadHints, letter: boolean, dearAt: number): string | undefined {
  if (h.turned?.paper !== undefined) return h.turned.paper;
  const near = blocks.slice(0, letter ? Math.max(8, dearAt + 3) : 14);
  for (const b of near) {
    const d = daysIn(b.text, h.today, h.monthFirst);
    if (d.length === 0) continue;
    if (new RegExp(`^(?:date|dated|sent|issued|issue date|letter date)(?:\\s+(?:on|of issue))?\\s*:?\\s*$`, 'i').test(b.text.slice(0, d[0]!.at + (d[0]!.lead === undefined ? 0 : d[0]!.lead.length))) || /^(?:\p{L}[\p{L} ]{1,20},\s*)?$/u.test(b.text.replace(d[0]!.said, '').trim().replace(/,$/, ', ').trimStart())) return d[0]!.day;
    if (/\b(?:made|dated|entered into|signed|date of this)\b/i.test(b.text) && !letter) return d[0]!.day;
  }
  return undefined;
} // prettier-ignore
function contactIn(t: string): string | undefined {
  const mail = /[\w.+-]+@[\w-]+\.[\w.-]*\w/.exec(t)?.[0];
  const tel = /(?<![\d£$€])(?:\+?\d[\d\s()-]{7,16}\d)(?!\d)/.exec(t)?.[0];
  const who = /\b(?:call|contact|phone|ring|email|e-mail|write to|speak to|ask for)\s+((?:\p{Lu}[\p{L}'’-]+)(?:\s+\p{Lu}[\p{L}'’-]+){0,2})/u.exec(t)?.[1];
  const l = [who, tel === undefined || /20\d{2}/.test(tel) ? undefined : squash(tel), mail].filter((x): x is string => x !== undefined);
  return l.length === 0 || (l.length === 1 && l[0] === who) ? undefined : l.join(', ');
} // prettier-ignore
function nameOf(blocks: readonly Block[], kind: PrintKind, p: Parties, file: string | undefined): string {
  // who stands over the title: "FibreNorth Business Broadband", and under it "Your contract summary"
  const over = blocks[0]?.text ?? '';
  const top = blocks.length > 2 && kind !== 'letter' && over.length <= 50 && /^\p{Lu}[\p{L}&.'’ -]+$/u.test(over) && over.split(' ').filter((w) => /^\p{Lu}/u.test(w)).length >= 2 && !CONTRACT_HEAD.test(over) && !TERMS_HEAD.test(over) && (CONTRACT_HEAD.test(blocks[1]!.text) || TERMS_HEAD.test(blocks[1]!.text)) ? over : undefined;
  const other = p.them.name !== undefined ? shortName(p.them.name) : top;
  const subject = blocks.slice(0, 20).map((b) => /^(?:re|subject|betreff|concerning|regarding)\s*:\s*(.{3,80})$/i.exec(b.text)?.[1]).find((x) => x !== undefined);
  const loud = blocks.slice(0, 8).find((b) => b.text.length <= 70 && b.text.length >= 6 && (b.head === true || /^[^a-z]*[A-Z]{3}[^a-z]*$/.test(b.text)) && b.no === undefined && !META.test(b.text) && !/^(?:conditions|terms|introduction|background)$/i.test(b.text))?.text;
  const title = blocks.slice(0, 6).find((b) => b.text.length <= 70 && (CONTRACT_HEAD.test(b.text) || TERMS_HEAD.test(b.text)) && !/[.;,]$/.test(b.text) && !/\bthis\b/i.test(b.text))?.text;
  const calm = (x: string): string => {
    const s = x.replace(/\s+(?:between|by and between|made)$/i, '');
    return /[a-z]/.test(s) ? s : cap(s.toLowerCase());
  };
  const f = file === undefined ? undefined : cap(squash(file.replace(/(?:\.[a-z0-9]{2,5})+$/i, '').replace(/[_-]+/g, ' ')));
  const n = kind === 'letter' ? (subject ?? (other !== undefined ? `Letter from ${other}` : f ?? 'Letter')) : title !== undefined ? `${calm(title)}${other !== undefined && !title.toLowerCase().includes(other.toLowerCase()) ? `, ${other}` : ''}` : subject ?? (loud !== undefined ? `${calm(loud)}${other !== undefined && !loud.toLowerCase().includes(other.toLowerCase()) ? `, ${other}` : ''}` : undefined) ?? f ?? (other !== undefined ? `Paper from ${other}` : 'Paper');
  return squash(n).slice(0, LIMITS.name);
} // prettier-ignore
/** Papers it counts on that did not come along. */
function annexOf(blocks: readonly Block[]): Said<string>[] {
  const out = new Map<string, Said<string>>();
  const heads = blocks.filter((b) => b.head === true || b.text.length < 60).map((b) => b.text.toLowerCase());
  blocks.forEach((b, i) => {
    if (b.head === true || b.text.length < 25) return;
    for (const m of b.text.matchAll(ANNEX)) {
      const v = squash(m[0]);
      // "Schedule" with a number, or a paper that is spoken of as somewhere else
      const numbered = /\s(?:\d+|[A-H]|[IVX]+)$/.test(v) && /^[A-Z]/.test(v);
      const else_ = /\b(?:available|attached|enclosed|found|published|on our website|separate|set out in|see|in accordance with|subject to|as per|according to|comply with|apply|copy of)\b/i.test(b.text.slice(Math.max(0, m.index - 60), m.index + v.length + 60));
      if (!numbered && !(else_ && !/^(?:enclosure|attachment|schedule|exhibit|addendum)$/i.test(v) && !/\b(?:these|this)\s+$/i.test(b.text.slice(0, m.index)))) continue;
      const key = v.toLowerCase();
      if (out.has(key) || heads.some((x) => x.startsWith(key)) || (/terms/i.test(v) && blocks.slice(0, 4).some((x) => /\bterms\b/i.test(x.text)))) continue;
      out.set(key, { value: cap(v), at: { b: i, from: m.index, to: m.index + v.length } });
    }
  });
  return [...out.values()].slice(0, 12);
} // prettier-ignore

/** Days are put to what was read, now that it is known when it starts and ends. */
function settle(raws: readonly Raw[], term: Term, day: string | undefined, h: ReadHints, letter: boolean, turn: (s: string) => string): Point[] {
  const named = raws.filter((r) => r.day !== undefined && (r.kind === 'day' || r.kind === 'cost' || r.text.length < 60 || /\b(?:finish|complet)\w*/i.test(r.text))).map((r) => ({ words: new Set(rootsOf(r.text.replace(r.day!.said, ' '))), day: r.day!.day, ...(r.day!.to !== undefined ? { to: r.day!.to } : {}), text: r.text, ...(raws.indexOf(r) < 4 && r.kind === 'day' ? { first: true as const } : {}) }));
  let last: When | undefined;
  return raws.slice(0, LIMITS.points).map((r, i): Point => {
    let when: When | undefined;
    if (r.day !== undefined) {
      const by = /^(?:by|before|until|till|no later|not later|on or before|up to|due)/.test(r.day.lead ?? '') || (r.kind === 'do' && r.day.lead === undefined && /\bdeadline\b/i.test(r.text));
      when = { day: r.day.lead === 'before' ? r.day.day : r.day.day, ...(r.day.to !== undefined ? { to: r.day.to } : {}), ...(by ? { by: true as const } : {}), ...(r.clock !== undefined ? { clock: r.clock } : {}), said: r.day.said.trim() };
    } else if (r.rel !== undefined) when = resolve(r.rel, { term, named, turned: h.turned ?? {}, today: h.today, letter, turn, ...(day !== undefined ? { day } : {}) });
    else if (r.rule !== undefined) when = { rule: r.rule, said: r.said!, ...(r.clock !== undefined ? { clock: r.clock } : {}) };
    if (r.kind === 'else' && when === undefined && last?.day !== undefined && /\b(?:that (?:date|day|time)|by then|in time|on time|within this (?:time|period)|this deadline|hear from)\b/i.test(r.cond ?? r.text)) when = { day: last.day, said: r.cond ?? '' };
    if (when?.day !== undefined && r.kind === 'do') last = when;
    const { kind, who, what, cond, money, how, at, under, vague, items, more } = r;
    return {
      id: `p${i + 1}`, kind, who, what, at,
      ...(items !== undefined ? { items } : {}), ...(more !== undefined && more.length > 0 ? { more } : {}), ...(cond !== undefined ? { cond } : {}), ...(when !== undefined ? { when } : {}),
      ...(money.length > 0 ? { money } : {}), ...(how !== undefined ? { how: how.toLowerCase() } : {}), ...(under !== undefined ? { under } : {}), ...(vague !== undefined ? { vague } : {}),
    };
  });
} // prettier-ignore
/** "If we have to cancel a lesson": one time of many, and not the whole thing. */
const ONE_OF =
  /\bcancel\w* (?:a|an|one|any|single|your next|the next) (?:\p{L}+ )?(?:lesson|class|session|appointment|visit|delivery|meeting|shift|date|day|event|treatment|order)s?\b/iu;
/** What each topic is answered by. */
function topicsOf(points: readonly Point[], term: Term, blocks: readonly Block[]): Record<Topic, readonly string[]> {
  const text = (p: Point): string => blocks[p.at.b]!.text.slice(p.at.from, p.at.to);
  const pick_ = (f: (p: Point, t: string) => boolean): string[] => points.filter((p) => f(p, `${p.cond ?? ''} ${text(p)}`)).map((p) => p.id);
  const termAt = new Set([...(term.notice ?? []).map((n) => n.at.b)]);
  // "Prices are set out in Annex 1. The Manufacturer may adjust them …": what is changed stands in the sentence before, or over it
  const before = (p: Point): string => `${p.under ?? ''} ${blocks[p.at.b]!.text.slice(0, p.at.from)} ${p.at.from === 0 && p.at.b > 0 ? blocks[p.at.b - 1]!.text : ''}`;
  const price = /\b(?:prices?|rents?|fees?|charges?|rates?|premiums?|tariffs?|salary|wages?)\b/i;
  const alters = (p: Point, t: string): boolean => CHANGES.test(t) || (/\b(?:adjust|chang|rais|increas|review|amend|revis|vary)\w*\s+(?:them|it|these|those|this)\b/i.test(t) && price.test(before(p)));
  const change = pick_((p, t) => alters(p, t) && p.kind !== 'else' && !/\bchange (?:the )?(?:date|time|booking)\b/i.test(t));
  const outs = pick_((p, t) => (p.cond !== undefined && /\b(?:leave|cancel|terminat\w*|end|quit)\b.{0,40}\b(?:early|before)\b/i.test(p.cond) && p.kind !== 'day') || (/\b(?:terminat\w*|cancel\w*|end(?:s|ed)? (?:this|the|it)\b|break (?:clause|date)|give up|not (?:want to )?(?:renew|carry on|continue|go on|stay)|resign\w*|withdraw\w*)/i.test(t) && !ONE_OF.test(t) && !CHANGES.test(t) && p.kind !== 'else' && (termAt.has(p.at.b) || p.kind !== 'cost') && p.kind !== 'day'));
  return {
    cost: pick_((p, t) => (p.money?.length ?? 0) > 0 && p.kind !== 'else' && !change.includes(p.id) && (COST_WORD.test(t) || p.kind === 'cost')),
    change,
    ends: pick_((p, t) => (p.kind === 'day' || p.kind === 'do') && new RegExp(ENDS.source, 'i').test(t) && p.when?.day !== undefined && p.when.day === term.end?.day),
    out: outs.length > 0 ? outs : pick_((p, t) => p.kind !== 'day' && !ONE_OF.test(t) && !CHANGES.test(t) && /\b(?:cancel\w*|terminat\w*|give up|quit|close (?:your|the) account|stop (?:helping|using|your)|if (?:you|i|we) (?:leave|stop|resign|withdraw))\b/i.test(t)),
    late: pick_((p, t) => p.kind === 'else' || (p.cond !== undefined && p.kind !== 'may' && /\b(?:fails?|late|overdue|unpaid|not (?:paid|returned|received)|more than .{1,12} (?:days?|weeks?) late)\b/i.test(p.cond)) || /\b(?:days?|weeks?) late\b/i.test(t) || /\b(?:late (?:returns?|payments?|fees?|cancellations?|arrivals?|submissions?|collections?|deliver(?:y|ies))|(?:returned|paid|cancell?ed|handed in|collected|delivered) late)\b/i.test(t) || (LATE.test(t) && /\b(?:interest|late fee|penalt|overdue|suspend|forfeit|default)\b/i.test(t))),
  };
} // prettier-ignore
export { calledThem, isOurs };
