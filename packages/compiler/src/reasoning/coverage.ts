/**
 * Silent-loss guard: finds sentences that the content classifier judges NORMATIVE (a rule, obligation, permission,
 * prohibition or procedure) but that no extracted reasoning node accounts for. Such a sentence was understood as
 * carrying meaning and then lost; it must be visible, never quietly absent.
 *
 * "Accounts for" is a token-overlap test (most of a node's content words appear in the sentence), deliberately lenient so
 * a node built from part of a sentence still counts. It is a diagnostic aid, not a proof: a miss means "may not have been
 * extracted". Language-level only, no subject-matter vocabulary.
 */
import { splitSentences } from '../capabilities/sentence-split.js';
import { classifySentenceKind, type ContentKind } from '../document/content-classification.js';
import { imperativeClause } from '../semantic/directive.js';

export interface NodeTexts {
  readonly texts: readonly string[];
}

export interface UncoveredSentence {
  readonly sentence: string;
  readonly kind: ContentKind;
}

const STOPWORDS = new Set(
  'the a an of to is are be by for in on or and if with that this any each than at as it its from not may must shall will'.split(' '),
);
const NORMATIVE: ReadonlySet<ContentKind> = new Set<ContentKind>(['rule', 'obligation', 'permission', 'prohibition', 'procedure']);

/** An imperative of three words or more whose verb is not followed by a capitalised word (a header row: "Date Update ..."). */
function isInstruction(sentence: string): boolean {
  const clause = imperativeClause(sentence);
  if (clause === undefined) return false;
  const words = clause.split(/\s+/).filter((w) => w.length > 0);
  return words.length >= 3 && !/^\p{Lu}\p{Ll}/u.test(words[1]!);
}

function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => !STOPWORDS.has(t));
}

/**
 * UW-3c: `actionNodes` (capabilities) account for an INSTRUCTION — a sentence the classifier does not call normative but
 * that is imperative ("Modify the .coveragerc to point to the src package"). Such a sentence is reported as a `procedure`
 * sentence when neither a rule nor an action accounts for it. Normative sentences are still checked against `nodes` only.
 */
export function uncoveredNormativeSentences(
  unitTexts: readonly string[],
  nodes: readonly NodeTexts[],
  actionNodes: readonly NodeTexts[] = [],
): readonly UncoveredSentence[] {
  const nodeTokenLists = nodes.map((n) => tokens(n.texts.join(' '))).filter((t) => t.length >= 2);
  const actionTokenLists = [...nodeTokenLists, ...actionNodes.map((n) => tokens(n.texts.join(' '))).filter((t) => t.length >= 2)];
  const out: UncoveredSentence[] = [];
  for (const unit of unitTexts) {
    for (const line of unit.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      for (const s of splitSentences(trimmed)) {
        const sentence = s.text.trim();
        if (/\?["'’”)\]]*$/.test(sentence)) continue; // UW-3c: a question states no rule, so it cannot have been lost as one
        const classified = classifySentenceKind(sentence);
        const instruction = !NORMATIVE.has(classified) && isInstruction(sentence);
        if (!NORMATIVE.has(classified) && !instruction) continue;
        const kind: ContentKind = instruction ? 'procedure' : classified;
        const sentenceTokens = new Set(tokens(sentence));
        if (sentenceTokens.size === 0) continue;
        const lists = instruction ? actionTokenLists : nodeTokenLists;
        const covered = lists.some((nt) => nt.filter((t) => sentenceTokens.has(t)).length / nt.length >= 0.6);
        if (!covered) out.push({ sentence, kind });
      }
    }
  }
  return out;
}

/** A sentence of the document that no output accounts for, with what the classifier makes of it. */
export interface UnreadSentence {
  readonly sentence: string;
  readonly kind: ContentKind;
}

export const MAX_UNREAD = 5000;

/**
 * G-3 (D-C9): every sentence of the document that no extracted rule, constraint or capability accounts for, whatever it looks like.
 * `uncoveredNormativeSentences` reports the ones that read as rules or instructions; this list is the complete account, so a
 * sentence the classifier misjudged is still reported as not read instead of disappearing. A sentence counts as read when one
 * output says most of what it says and it holds most of that output's words. Questions and fragments of fewer than two content
 * words are left out (they state nothing to lose). Bounded at MAX_UNREAD.
 */
export function unreadSentences(
  unitTexts: readonly string[],
  nodes: readonly NodeTexts[],
  actionNodes: readonly NodeTexts[] = [],
): readonly UnreadSentence[] {
  const lists = [...nodes, ...actionNodes].map((n) => tokens(n.texts.join(' '))).filter((t) => t.length >= 2);
  const out: UnreadSentence[] = [];
  const seen = new Set<string>();
  for (const unit of unitTexts) {
    for (const line of unit.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      for (const s of splitSentences(trimmed)) {
        const sentence = s.text.trim();
        if (/\?["'’”)\]]*$/.test(sentence) || seen.has(sentence)) continue;
        const sentenceTokens = new Set(tokens(sentence));
        if (sentenceTokens.size < 2) continue;
        // read when one output says most of what the sentence says, and the sentence holds most of that output's words
        const covered = lists.some((nt) => {
          const shared = new Set(nt.filter((t) => sentenceTokens.has(t)));
          return shared.size / nt.length >= 0.6 && shared.size / sentenceTokens.size >= 0.6;
        });
        if (covered) continue;
        seen.add(sentence);
        out.push({ sentence, kind: classifySentenceKind(sentence) });
        if (out.length >= MAX_UNREAD) return out;
      }
    }
  }
  return out;
}
