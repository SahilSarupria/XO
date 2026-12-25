/**
 * Rules learned from the answers people stand behind, for steps that sort rows into labels: "when Type is Refund, it is support".
 *
 * A pattern in a few rows is usually luck, and with thousands of words to try some word always fits. A rule is proposed only when
 *
 *   - it was found in the older answers and then held in the newer ones it was not found in, with no exception anywhere;
 *   - it would be very unlikely by luck: the chance that a label this common falls on every row the rule covers, times the number of
 *     conditions tried, is at most 1 in 100.
 *
 * It decides nothing until a person approves it, and stops deciding the moment a person corrects an answer it gave.
 */
import { createHash } from 'node:crypto';
import { truthOf, type JudgedCase, type JudgmentQuestion } from './types.js';

/** The document's own text, as a place a word can be found. */
export const DOCUMENT = '(document)';

export interface Condition {
  /** A column, or `DOCUMENT`. */
  readonly column: string;
  readonly op: 'is' | 'says';
  /** Lower case. */
  readonly value: string;
}

export interface LearnedRule {
  readonly id: string;
  readonly step: string;
  readonly when: Condition;
  /** The column it fills, and with which label. */
  readonly column: string;
  readonly then: string;
}

export interface RuleProposal extends LearnedRule {
  /** Different rows it covers among the answers people stand behind; every one of them agrees. */
  readonly covers: number;
  /** Of those, how many are newer answers it was not learned from. */
  readonly checkedOn: number;
  /** How likely a pattern this strong is by luck, over everything that was tried (0.01 is 1 in 100). */
  readonly byLuck: number;
}

export const RULE_LIMITS = { minAnswers: 20, minCovers: 5, minCheckedOn: 3, byLuck: 0.01, perStep: 10, wordsPerRow: 400 } as const;

const STOP = new Set(
  'about after again also been before being below between both could does doing down during each from further have having here hers into itself just more most much must only other ours over same should some such than that their them then there these they this those through under until very were what when where which while whom will with would your yours please hello dear regards thank thanks'.split(
    ' ',
  ),
);
const tidy = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const wordsOf = (s: string): Set<string> =>
  new Set((tidy(s).match(/\p{L}[\p{L}\p{N}'-]{3,29}/gu) ?? []).filter((w) => !STOP.has(w)).slice(0, RULE_LIMITS.wordsPerRow));

/** Every condition a row meets: its short values as they are, and the words its longer values and its document say. */
function conditionsOf(q: JudgmentQuestion): Condition[] {
  const out: Condition[] = [];
  for (const [column, raw] of Object.entries(q.fields)) {
    const v = tidy(raw);
    if (v === '') continue;
    if (v.length <= 60) out.push({ column, op: 'is', value: v });
    if (v.includes(' ')) for (const w of wordsOf(v)) out.push({ column, op: 'says', value: w });
  }
  if (q.text !== undefined) for (const w of wordsOf(q.text)) out.push({ column: DOCUMENT, op: 'says', value: w });
  return out;
}

export function meets(q: JudgmentQuestion, c: Condition): boolean {
  if (c.column === DOCUMENT) return q.text !== undefined && wordsOf(q.text).has(c.value);
  const raw = Object.entries(q.fields).find(([k]) => tidy(k) === tidy(c.column))?.[1];
  if (raw === undefined) return false;
  return c.op === 'is' ? tidy(raw) === c.value : wordsOf(raw).has(c.value);
}

const keyOf = (c: Condition): string => JSON.stringify([tidy(c.column), c.op, c.value]);
export const ruleId = (r: Omit<LearnedRule, 'id'>): string =>
  `jr_${createHash('sha256')
    .update(JSON.stringify([r.step, keyOf(r.when), r.column, r.then]))
    .digest('hex')
    .slice(0, 24)}`;

/** The latest answer people stand behind for each different question, oldest first. */
export function settledQuestions(cases: readonly JudgedCase[]): JudgedCase[] {
  const by = new Map<string, JudgedCase>();
  for (const c of [...cases].sort((a, b) => (a.settledAt ?? '').localeCompare(b.settledAt ?? '')))
    if (truthOf(c) !== undefined) by.set(c.question, c);
  return [...by.values()].sort((a, b) => a.settledAt!.localeCompare(b.settledAt!) || a.question.localeCompare(b.question));
}

/** Rules worth showing a person for one step that sorts rows into `labels`. `known`: rules already decided about, not proposed again. */
export function proposeRules(
  step: string,
  into: readonly string[],
  labels: readonly string[],
  cases: readonly JudgedCase[],
  known: ReadonlySet<string> = new Set(),
): RuleProposal[] {
  const settled = settledQuestions(cases.filter((c) => c.step === step));
  if (settled.length < RULE_LIMITS.minAnswers) return [];
  const cut = Math.ceil(settled.length * 0.6);
  const found: RuleProposal[] = [];
  for (const column of into) {
    const labelOf = (c: JudgedCase): string => {
      const v = tidy(truthOf(c)![column] ?? '');
      return labels.find((l) => tidy(l) === v) ?? '';
    };
    const share = new Map<string, number>();
    for (const c of settled) share.set(labelOf(c), (share.get(labelOf(c)) ?? 0) + 1 / settled.length);
    const seen = new Map<string, { when: Condition; learned: Map<string, number>; checked: Map<string, number> }>();
    settled.forEach((c, i) => {
      const unique = new Map(conditionsOf(c).map((x) => [keyOf(x), x] as const));
      for (const [k, when] of unique) {
        const e = seen.get(k) ?? { when, learned: new Map<string, number>(), checked: new Map<string, number>() };
        const side = i < cut ? e.learned : e.checked;
        side.set(labelOf(c), (side.get(labelOf(c)) ?? 0) + 1);
        seen.set(k, e);
      }
    });
    // every condition common enough to be tried counts against luck, whether or not it worked
    const tried = [...seen.values()].filter((e) => [...e.learned.values()].reduce((a, b) => a + b, 0) >= RULE_LIMITS.minCovers);
    for (const e of tried) {
      if (e.learned.size !== 1) continue;
      const then = [...e.learned.keys()][0]!;
      if (then === '') continue;
      const checkedOn = e.checked.get(then) ?? 0;
      if (checkedOn < RULE_LIMITS.minCheckedOn || e.checked.size !== 1) continue;
      const covers = e.learned.get(then)! + checkedOn;
      const byLuck = Math.min(1, tried.length * Math.pow(share.get(then)!, covers));
      if (byLuck > RULE_LIMITS.byLuck) continue;
      const rule = { step, when: e.when, column, then };
      found.push({ id: ruleId(rule), ...rule, covers, checkedOn, byLuck });
    }
  }
  // the fewest rules that say the most: a value before a word, wider before narrower; one that adds no row is left out
  found.sort((a, b) => b.covers - a.covers || (a.when.op === b.when.op ? 0 : a.when.op === 'is' ? -1 : 1) || a.id.localeCompare(b.id));
  const kept: RuleProposal[] = [];
  const covered = new Set<string>();
  for (const r of found) {
    const rows = settled.filter((c) => meets(c, r.when)).map((c) => `${r.column}:${c.question}`);
    if (rows.every((x) => covered.has(x))) continue;
    rows.forEach((x) => covered.add(x));
    kept.push(r);
  }
  return kept.filter((r) => !known.has(r.id)).slice(0, RULE_LIMITS.perStep);
}

/** What approved rules say about a row: an answer for every column of the step, or nothing (no rule, or two that disagree). */
export function decideByRules(
  rules: readonly LearnedRule[],
  into: readonly string[],
  q: JudgmentQuestion,
): { readonly answer: Record<string, string>; readonly rule: string } | undefined {
  const answer: Record<string, string> = {};
  let rule: string | undefined;
  for (const column of into) {
    const hits = rules.filter((r) => r.column === column && meets(q, r.when));
    if (hits.length === 0 || new Set(hits.map((r) => r.then)).size !== 1) return undefined;
    answer[column] = hits[0]!.then;
    rule ??= hits[0]!.id;
  }
  return rule === undefined ? undefined : { answer, rule };
}

/** A rule as a person reads it. */
export function ruleInWords(r: LearnedRule): string {
  const where = r.when.column === DOCUMENT ? 'the document' : r.when.column;
  return `When ${where} ${r.when.op === 'is' ? 'is' : 'says'} “${r.when.value}”, ${r.column} is “${r.then}”`;
}
