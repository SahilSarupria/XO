/**
 * UW-3b — is this sentence an instruction, and which kind?
 *
 * Language-level only: the mood and the deontic words of English, never subject-matter vocabulary. An instruction is a
 * sentence that opens with a base-form verb ("Run the tests."), a negative imperative ("Never commit secrets.", "Do not
 * mix changes.", "Avoid dead code."), "Always ...", or that carries a modal ("Reviewers must ...", "You should ...").
 *
 * The verb list is a general-purpose list of English action verbs (plus the capability lexicon's), not a domain list. A
 * verb it does not know simply makes the sentence "not recognised as an instruction" — the conservative direction: the
 * sentence then goes to the ordinary extractors exactly as before.
 */
import { CAPABILITY_VERBS } from '../capabilities/lexicon/capability-lexicon.js';
import { isBaseVerb } from './lexicon/english-verbs.js';

const GENERAL_ACTION_VERBS = `
  accept add adjust agree align allocate announce answer apply approve archive arrange ask assign attach attend audit
  avoid back backup book break bring build calculate call cancel capture change charge check choose clarify classify
  clean clear close collect combine comment commit communicate compare compile complete compute configure confirm
  connect consider contact continue copy correct create cut debug decide define delegate delete deliver deploy
  describe design determine develop discuss document download draft drop edit eliminate email enable encrypt enter
  ensure escalate estimate evaluate examine exclude execute explain export fetch file fill finalize find fix flag
  follow forward gather generate get give go grant handle hold identify implement import improve include inform
  install inspect integrate investigate invite issue keep label launch leave limit link list load lock log look maintain
  make mark measure meet merge migrate mix monitor move name note notify obtain open order organize pass pause pay
  perform pick place plan post prepare present prevent print prioritize process produce protect provide publish pull
  push put raise read rebase receive record reduce refactor refer refresh register reject release remove rename repeat
  replace reply report reproduce request require reserve reset resolve respond restart restore retest retry return
  review revise rotate route run save scan schedule search secure select send separate set setup share sign skip sort
  specify split start state stop store submit summarize supply support switch take talk test timebox track train
  transfer translate try turn understand unlock update upgrade upload use validate verify wait walk wash watch work
  write
`
  .split(/\s+/)
  .filter((w) => w.length > 0);

const ACTION_VERBS: ReadonlySet<string> = new Set([...GENERAL_ACTION_VERBS, ...Object.keys(CAPABILITY_VERBS)]);

export function isActionVerb(word: string): boolean {
  const w = word.toLowerCase();
  if (ACTION_VERBS.has(w)) return true;
  const m = /^(?:re|pre|un|co)-?(\p{L}+)$/u.exec(w);
  return m !== null && ACTION_VERBS.has(m[1]!);
}

const LEAD_CLAUSE =
  /^(?:if|when|whenever|before|after|once|unless|until|while|as|as soon as|during|for|in|on|at|upon|with|where)\b[^,]{1,120},\s*(.+)$/i;
/** A short lead phrase set off by a comma ("The next week, bump ...", "Early in the project, spend ..."). */
const LEAD_PHRASE = /^([^,.;:!?]{1,60}),\s*(.+)$/;
const LEAD_FILLER = /^(?:please|then|next|finally|first|second|third|now|also|lastly|afterwards|optionally)[,]?\s+/i;
const LEAD_ADVERB = /^\p{L}+ly,?\s+/iu;
/** "**Label:** rest" or "**Label**: rest" — the label is short and ends in a colon. */
const BOLD_LABEL = /^\s*(?:\*\*|__)([^*_]{1,40}?)(:?)(?:\*\*|__)(:?)\s+(.+)$/;

/** The verb that opens `text`, when it opens with one and is used as a verb: "Name the file" yes, "Name, role, ..." no. */
function opensWithVerb(text: string): boolean {
  const m = /^([\p{L}][\p{L}'’-]*)(.?)/u.exec(text);
  if (m === null) return false;
  const word = m[1]!;
  if (!isActionVerb(word.toLowerCase()) && !isBaseVerb(word)) return false;
  // A verb used as a label or a noun is followed by punctuation or nothing ("Break (5 minutes)", "Contact: ...", "Name,").
  const rest = text.slice(word.length).trimStart();
  return rest.length > 0 && !/^[,:;()[\]–—]/.test(rest) && !/^-\s/.test(rest);
}

/**
 * The instruction's main clause, starting at its verb ("When complete, paste the ship ..." → "paste the ship ..."), or
 * undefined when the sentence is not an instruction.
 */
export function imperativeClause(sentence: string): string | undefined {
  // A bold run-in label saying who or what the instruction is for ("**Onboardee and buddy:** Try to ...") is not the clause.
  const label = BOLD_LABEL.exec(sentence);
  const labelled = label !== null && (label[2] !== '' || label[3] !== '') && label[1]!.trim().split(/\s+/).length <= 5;
  // Leading punctuation and symbols (a bullet glyph, an emoji used as an icon, with its variation selector) are not words.
  let text = (labelled ? label[4]! : sentence).trim().replace(/^[\p{P}\p{S}\p{M}\p{Cf}\s]+/u, '');
  if (isTitleCaseLabel(text)) return undefined;
  const candidates: string[] = [];
  const lead = LEAD_CLAUSE.exec(text);
  if (lead !== null) candidates.push(lead[1]!);
  else {
    if (opensWithVerb(text.replace(LEAD_FILLER, ''))) return text.replace(LEAD_FILLER, '');
    const phrase = LEAD_PHRASE.exec(text);
    if (phrase !== null && phrase[1]!.split(/\s+/).length <= 8) candidates.push(phrase[2]!);
  }
  candidates.push(text);
  for (const c of candidates) {
    text = c.replace(LEAD_FILLER, '');
    if (opensWithVerb(text)) return text;
    const adverb = LEAD_ADVERB.exec(text);
    if (adverb !== null && opensWithVerb(text.slice(adverb[0].length))) return text.slice(adverb[0].length);
  }
  return undefined;
}

const LABEL_FUNCTION_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'for', 'to', 'in', 'on', 'at', 'by', 'with', '&', '/']);

/**
 * UW-3c: a title-case label ("Total Cover Amount", "Policy Booking Report", "Limit Opted") — every word capitalised or a
 * function word, no sentence punctuation at the end — names a thing; its first word is not a verb even when it could be.
 */
function isTitleCaseLabel(text: string): boolean {
  const t = text.trim();
  if (/[.!?;:]["')\]]*$/.test(t)) return false;
  const words = t.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (words.length < 2 || words.length > 8) return false;
  return words.every((w, k) => (k > 0 && LABEL_FUNCTION_WORDS.has(w.toLowerCase())) || /^[("'“]?\p{Lu}/u.test(w));
}

/**
 * A sentence that opens with a base-form verb ("Read the task.", "Re-read your diff.", "Designate a captain."). A leading
 * adverbial clause or short phrase ("When complete, paste ...", "The next week, bump ...") and a leading adverb ("regularly
 * test ...") are read past, so the main clause decides.
 */
export function isImperative(sentence: string): boolean {
  return imperativeClause(sentence) !== undefined;
}

/** A question: text that ends with a question mark. A question asks; it never states a rule or an instruction. */
export function isQuestion(text: string): boolean {
  return /\?["'’”)\]]*\s*$/.test(text.trim());
}

const NEGATIVE_LEAD = /^(?:never|do\s+not|don['’]t|avoid|no\s+\p{L})/iu;
const ALWAYS_LEAD = /^always\s+/i;
const PROHIBITION_MODAL = /\b(?:must\s+not|shall\s+not|may\s+not|cannot|can\s*not|must\s+never|should\s+not|should\s+never)\b/i;
const OBLIGATION_MODAL = /\b(?:must|shall|(?:is|are)\s+required\s+to|(?:need|needs|has|have)\s+to)\b/i;
const ADVISORY_MODAL = /\b(?:should|ought\s+to|(?:is|are)\s+(?:recommended|encouraged))\b/i;

/**
 * UW-3c: a plain instruction — a positive imperative that names something to do ("Request supplier-wise commission
 * statements", "Copy the template"), with no "always", no modal and no negation. It is an action; a norm about conduct
 * ("Always ...", "must", "should", "Never ...") is a rule.
 */
export function isPlainInstruction(sentence: string): boolean {
  const d = directiveOf(sentence);
  if (d === undefined || d.modality !== 'obligation' || d.polarity !== 'positive') return false;
  const clause = imperativeClause(sentence);
  if (clause === undefined || ALWAYS_LEAD.test(clause)) return false;
  return !OBLIGATION_MODAL.test(clause) && !ADVISORY_MODAL.test(clause) && !PROHIBITION_MODAL.test(clause);
}

export interface Directive {
  readonly modality: 'obligation' | 'prohibition' | 'advisory';
  readonly polarity: 'positive' | 'negative';
}

/**
 * The directive a sentence states, or undefined when it states none. Negative imperatives are prohibitions; positive
 * imperatives and "must" are obligations; "should" is advisory. A conditional opening ("If the requirement is unclear,
 * ask ...") is still read from its main clause, after the comma.
 */
export function directiveOf(sentence: string): Directive | undefined {
  let text = sentence.trim();
  const conditional = /^(?:if|when|whenever|before|after|once|unless|until|while)\b[^,]{1,120},\s*(.+)$/i.exec(text);
  if (conditional !== null) text = conditional[1]!;
  if (NEGATIVE_LEAD.test(text)) return { modality: 'prohibition', polarity: 'negative' };
  if (PROHIBITION_MODAL.test(text)) return { modality: 'prohibition', polarity: 'negative' };
  if (ALWAYS_LEAD.test(text)) return { modality: 'obligation', polarity: 'positive' };
  if (isImperative(text)) return { modality: 'obligation', polarity: 'positive' };
  if (OBLIGATION_MODAL.test(text)) return { modality: 'obligation', polarity: 'positive' };
  if (ADVISORY_MODAL.test(text)) return { modality: 'advisory', polarity: 'positive' };
  return undefined;
}
