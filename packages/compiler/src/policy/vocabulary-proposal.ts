import type { DecisionTree, TreeInput } from '@xo/capability-layer';
import type { ClauseModel } from './model-extract.js';

/**
 * Model-proposed evidence vocabulary: the self-serve way to fill the Business Knowledge Base for a compiled tree.
 *
 * The runtime checks evidence with domain vocabulary it does not contain (see capability-layer's EvidenceLexicon). Writing that
 * vocabulary by hand for every input does not scale, so a model proposes it, one input at a time, from the input's own name,
 * description and labels. Nothing here is trusted: every proposal is validated mechanically (well-formed, bounded, patterns that
 * compile and cannot match everything) and the result is returned as PROPOSALS for a reviewer to approve into the knowledge base.
 * This module knows no industry.
 */
export interface ProposedValue {
  readonly value: string | number | boolean;
  readonly patterns: readonly string[];
}
export interface ProposedVocabularyEntry {
  readonly concept: string;
  readonly names: readonly string[];
  readonly trees: readonly string[];
  readonly cues: readonly string[];
  readonly values?: readonly ProposedValue[];
}
export interface VocabularyProposal {
  readonly entries: readonly ProposedVocabularyEntry[];
  /** inputs for which no usable proposal came back, with why (a reviewer or a retry handles them) */
  readonly rejected: readonly { readonly input: string; readonly reason: string }[];
}

const MAX_CUES = 24;
const MAX_PATTERNS = 12;
const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9$%]+/g, ' ')
    .trim();

export function vocabularyPrompt(tree: DecisionTree, input: TreeInput): string {
  const labels =
    input.type === 'boolean' ? 'true|false' : input.enum !== undefined && input.enum.length > 0 ? input.enum.join('|') : undefined;
  return [
    'You help a checker decide whether a sentence from a case file is evidence for one input of a rule. Reply with JSON only.',
    `Rule set: ${tree.description}`,
    `Input: ${input.name} (${input.type}${labels !== undefined ? `, labels: ${labels}` : ''})`,
    `Meaning: ${input.description}`,
    'Shape: {"cues":["<words or short phrases a sentence ABOUT this input would contain, lower case, include common synonyms and abbreviations>"],',
    labels !== undefined
      ? ' "values":[{"value":<one label>,"patterns":["<regular expression over lower-case text with punctuation removed (letters, digits, spaces) that STATES this label>"]}]}'
      : ' "values":[]}',
    'Rules: 5 to 20 cues, each 2 to 40 characters. For each label give 2 to 8 patterns that state it unambiguously and would NOT match a sentence stating a different label. Patterns are matched against lower-case text with all punctuation replaced by spaces, so write them without punctuation. Do not use ".*" or lookarounds.',
  ].join('\n');
}

function coerceValue(v: unknown, input: TreeInput): string | number | boolean | undefined {
  if (input.type === 'boolean') return v === true || v === 'true' ? true : v === false || v === 'false' ? false : undefined;
  if (typeof v === 'string' && input.enum?.includes(v)) return v;
  return undefined;
}

/** Validates one raw model reply into cues and values for an input, or says why not. */
export function parseVocabulary(text: string, input: TreeInput): { cues: string[]; values: ProposedValue[] } | string {
  const m = /\{[\s\S]*\}/.exec(text);
  if (m === null) return 'no JSON in the reply';
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return 'the reply was not valid JSON';
  }
  const cues = (Array.isArray(j['cues']) ? (j['cues'] as unknown[]) : [])
    .filter((c): c is string => typeof c === 'string')
    .map((c) => norm(c))
    .filter((c) => c.length >= 2 && c.length <= 40);
  const uniq = [...new Set(cues)].slice(0, MAX_CUES);
  if (uniq.length < 3) return 'fewer than 3 usable cues';
  const values: ProposedValue[] = [];
  const labelled = input.type === 'boolean' || (input.enum !== undefined && input.enum.length > 0);
  if (labelled) {
    for (const raw of Array.isArray(j['values']) ? (j['values'] as unknown[]) : []) {
      if (typeof raw !== 'object' || raw === null) continue;
      const value = coerceValue((raw as { value?: unknown }).value, input);
      const patterns: string[] = [];
      for (const p of Array.isArray((raw as { patterns?: unknown }).patterns)
        ? ((raw as { patterns: unknown[] }).patterns as unknown[])
        : []) {
        if (typeof p !== 'string' || p.length < 4 || p.length > 120 || /\.\*|\(\?|\\[1-9]|\)[+*]/.test(p)) continue; // too short, too broad, lookaround, backreference or nested quantifier
        try {
          const re = new RegExp(p);
          if (re.test('') || re.test('a') || re.test('the')) continue; // would match nearly anything
        } catch {
          continue;
        }
        patterns.push(p.toLowerCase());
      }
      if (value !== undefined && patterns.length > 0) values.push({ value, patterns: [...new Set(patterns)].slice(0, MAX_PATTERNS) });
    }
    const wanted = input.type === 'boolean' ? 2 : input.enum!.length;
    if (new Set(values.map((v) => String(v.value))).size < wanted) return `patterns for fewer than ${wanted} labels`;
  }
  return { cues: uniq, values };
}

export async function proposeEvidenceVocabulary(trees: readonly DecisionTree[], model: ClauseModel): Promise<VocabularyProposal> {
  const entries: ProposedVocabularyEntry[] = [];
  const rejected: { input: string; reason: string }[] = [];
  for (const tree of trees)
    for (const input of tree.inputs) {
      if (input.derivation !== undefined) continue; // recomputed by the runtime, nothing to recognise
      let reply: string;
      try {
        reply = await model(vocabularyPrompt(tree, input));
      } catch (e) {
        rejected.push({ input: input.name, reason: `model call failed: ${(e as Error).message}` });
        continue;
      }
      const parsed = parseVocabulary(reply, input);
      if (typeof parsed === 'string') {
        rejected.push({ input: input.name, reason: parsed });
        continue;
      }
      entries.push({
        concept: input.description.slice(0, 120),
        names: [input.name],
        trees: [tree.id],
        cues: parsed.cues,
        ...(parsed.values.length > 0 ? { values: parsed.values } : {}),
      });
    }
  return { entries, rejected };
}
