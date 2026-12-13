/**
 * WS1-04 (CRD-04): a deliberately BROAD, deterministic detector for sentences that look like they
 * bear a decision — an obligation, a limit, an eligibility test, an exclusion, a deadline.
 *
 * It is the recall safety net for the rule-pattern parser, not an extractor. The parser
 * (`rule-pattern-parser.ts`) is a closed set of precise patterns; a sentence it cannot parse used
 * to vanish without a trace, so the miss rate was invisible. This detector is applied ONLY to the
 * sentences the parser rejected, and what it flags is reported for human review as
 * `UnclassifiedSentence` — it never becomes a node, a capability, or an approval candidate. Being
 * wide (many false positives) is the right trade here: a false positive costs a reviewer a glance,
 * a false negative is a missed rule nobody knows about.
 *
 * Insurance-flavoured because the pilot vertical is insurance operations (CRD-01); the cue
 * families are generic enough to fire on other policy documents too.
 */
import { CUE_FAMILIES, TABLE_HEADER_FAMILIES } from './lexicon/decision-cue-words.js';

/** Sentences this short are headings or fragments, not rules. */
const MIN_WORDS = 4;

/**
 * Returns the sorted, de-duplicated cue family names found in `sentence`; empty when the sentence
 * does not look decision-bearing. A single weak family (`coverage` or `quantity` alone) is not
 * enough: those words appear in plain description ("This claim form has 3 pages"), so they only
 * count alongside a second family.
 */
export function findDecisionCues(sentence: string): readonly string[] {
  const text = sentence.trim();
  if (text.split(/\s+/).filter((w) => w.length > 0).length < MIN_WORDS) return [];
  const found = CUE_FAMILIES.filter((f) => f.pattern.test(text)).map((f) => f.family);
  const unique = [...new Set(found)].sort();
  const strong = unique.filter((f) => f !== 'coverage' && f !== 'quantity');
  return strong.length > 0 || unique.length >= 2 ? unique : [];
}

/**
 * WS1-03: a table row read as header-bound facts ("Coverage: Buildings; Limit: 1000000; Excess: 1000").
 * Returns that statement and its cue families, or `undefined` when the row is not decision-bearing
 * (no recognised header, empty row, or no value under a decision-bearing column). The statement is
 * for human review only, exactly like a flagged sentence: it never becomes a rule by itself.
 */
export function tableRowStatement(
  header: readonly string[] | undefined,
  cells: readonly string[],
): { readonly text: string; readonly cues: readonly string[] } | undefined {
  if (header === undefined) return undefined;
  const pairs = header.map((h, i) => ({ h: h.trim(), v: (cells[i] ?? '').trim() })).filter((p) => p.h.length > 0 && p.v.length > 0);
  if (pairs.length < 2) return undefined;
  const cues = new Set<string>();
  for (const { h, v } of pairs.slice(1)) {
    // The first column labels the row (the thing a limit applies to); the rest carry the terms.
    for (const f of TABLE_HEADER_FAMILIES) if (f.pattern.test(h)) cues.add(f.family);
    if (/\d/.test(v)) for (const f of CUE_FAMILIES) if (f.family === 'quantity' && f.pattern.test(v)) cues.add('quantity');
  }
  const strong = [...cues].filter((c) => c !== 'quantity');
  if (strong.length === 0) return undefined;
  return { text: pairs.map((p) => `${p.h}: ${p.v}`).join('; '), cues: [...cues].sort() };
}
