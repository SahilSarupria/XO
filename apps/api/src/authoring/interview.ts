/**
 * K11 — an expert interview that becomes a decision. XO asks the expert structured questions: what the decision answers, what they
 * look at (and, for amounts and counts, the values that make a difference), then one case at a time, "what would you decide
 * here?". From the answers it builds the simplest decision tree that agrees with every one, says it back in words, and checks it on
 * cases it never asked about, which the expert answers without seeing XO's answer: the agreement on those is the measure.
 *
 * Deterministic: the same answers give the same questions and the same tree. Nothing here knows what any decision is about.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DecisionTree, TreeNode } from '@xo/capability-layer';
import { ErrorCode, XoError } from '@xo/errors';

export type FactKind = 'number' | 'boolean' | 'choice';

export interface InterviewFact {
  readonly name: string;
  /** How the expert says it ("days since the purchase"). */
  readonly label: string;
  readonly kind: FactKind;
  /** number: the values that make a difference, ascending ("30 days", "5,000"). */
  readonly points?: readonly number[];
  /** choice: its values. */
  readonly values?: readonly string[];
}

export type CaseFacts = Readonly<Record<string, number | boolean | string>>;

export interface AskedCase {
  readonly caseId: string;
  readonly facts: CaseFacts;
  /** `learning`: XO chose it to learn from; `check`: a held-out case, answered without seeing XO's answer. */
  readonly phase: 'learning' | 'check';
  /** The expert's outcome, or `skip` (they could not say). */
  readonly answer?: string;
  /** What XO's tree said, kept for a check case from when it was asked (never shown before the expert answers). */
  readonly predicted?: string;
  readonly answeredAt?: string;
  /**
   * A double check: the same facts asked again because the answer to `of` went against everything the expert said about cases like
   * it. Its answer replaces that one; it is not counted twice.
   */
  readonly confirms?: { readonly of: string; readonly said: string; readonly usual: string };
}

export interface InterviewState {
  readonly draftId: string;
  readonly revision: number;
  readonly startedAt: string;
  readonly startedBy: string;
  readonly question: string;
  readonly outcomes: readonly string[];
  readonly facts: readonly InterviewFact[];
  readonly cases: readonly AskedCase[];
  /** Seconds the expert spent answering cases, summed from each answer's gap (capped per answer), for "about 30 minutes". */
  readonly answeringSeconds: number;
}

export const INTERVIEW_LIMITS = Object.freeze({
  outcomes: 12,
  facts: 12,
  points: 8,
  values: 12,
  cases: 400,
  checkCases: 100,
  gapSeconds: 300,
});
const NAME = /^[a-z][a-z0-9_]{0,63}$/;

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads what the expert said in the first two questions: what the decision answers, and what they look at. */
export function parseSetup(v: unknown): Pick<InterviewState, 'question' | 'outcomes' | 'facts'> {
  if (!isObject(v)) return bad('the interview is { question, outcomes, facts }');
  const question = typeof v['question'] === 'string' ? v['question'].trim() : '';
  if (question === '' || question.length > 500) bad('"question" says what the decision answers, in a sentence');
  const outcomes = Array.isArray(v['outcomes']) ? v['outcomes'].map((o) => (typeof o === 'string' ? o.trim() : '')) : [];
  if (outcomes.length < 2 || outcomes.length > INTERVIEW_LIMITS.outcomes || outcomes.some((o) => o === '' || o.length > 200))
    bad(`"outcomes" lists 2 to ${INTERVIEW_LIMITS.outcomes} answers the decision can give`);
  if (new Set(outcomes).size !== outcomes.length) bad('each outcome is said once');
  const facts = Array.isArray(v['facts']) ? v['facts'] : [];
  if (facts.length < 1 || facts.length > INTERVIEW_LIMITS.facts)
    bad(`"facts" lists 1 to ${INTERVIEW_LIMITS.facts} things the expert looks at`);
  const parsed = facts.map((f, i): InterviewFact => {
    if (!isObject(f)) return bad(`fact ${i + 1} is { name, label, kind }`);
    const name = typeof f['name'] === 'string' ? f['name'] : '';
    if (!NAME.test(name)) bad(`fact ${i + 1}: the name is lower case letters, digits and _`);
    const label = typeof f['label'] === 'string' ? f['label'].trim() : '';
    if (label === '' || label.length > 200) bad(`fact ${name}: say what it is`);
    const kind = f['kind'];
    if (kind !== 'number' && kind !== 'boolean' && kind !== 'choice') return bad(`fact ${name}: the kind is number, boolean or choice`);
    if (kind === 'number') {
      const points = Array.isArray(f['points']) ? f['points'] : [];
      if (points.length < 1 || points.length > INTERVIEW_LIMITS.points || !points.every((p) => typeof p === 'number' && Number.isFinite(p)))
        bad(`fact ${name}: give 1 to ${INTERVIEW_LIMITS.points} values that make a difference`);
      const sorted = [...new Set(points as number[])].sort((a, b) => a - b);
      return { name, label, kind, points: sorted };
    }
    if (kind === 'choice') {
      const values = Array.isArray(f['values']) ? f['values'].map((x) => (typeof x === 'string' ? x.trim() : '')) : [];
      if (
        values.length < 2 ||
        values.length > INTERVIEW_LIMITS.values ||
        values.some((x) => x === '' || x.length > 100) ||
        new Set(values).size !== values.length
      )
        bad(`fact ${name}: give 2 to ${INTERVIEW_LIMITS.values} different values`);
      return { name, label, kind, values };
    }
    return { name, label, kind };
  });
  if (new Set(parsed.map((f) => f.name)).size !== parsed.length) bad('each fact has its own name');
  return { question, outcomes, facts: parsed };
}

// ------------------------------------------------------------------------------------------------------------ the space

/** The values XO asks about for a fact: for a number, one in each stretch its points make, and each point itself. */
export function levels(f: InterviewFact): (number | boolean | string)[] {
  if (f.kind === 'boolean') return [false, true];
  if (f.kind === 'choice') return [...f.values!];
  const p = f.points!;
  const span = p.length > 1 ? p[p.length - 1]! - p[0]! : Math.max(1, Math.abs(p[0]!));
  const step = (a: number, b: number) => Math.round(((a + b) / 2) * 100) / 100;
  const below = Math.round((p[0]! - Math.max(1, span / Math.max(1, p.length))) * 100) / 100;
  const above = Math.round((p[p.length - 1]! + Math.max(1, span / Math.max(1, p.length))) * 100) / 100;
  // a value below the first point; for a positive point, half of it (not 0 or a negative amount, which read oddly)
  const out: number[] = [p[0]! > 0 && below <= 0 ? Math.round((p[0]! / 2) * 100) / 100 : below];
  p.forEach((x, i) => {
    out.push(x);
    if (i < p.length - 1) out.push(step(x, p[i + 1]!));
  });
  out.push(above);
  return [...new Set(out)];
}

const keyOf = (facts: readonly InterviewFact[], c: CaseFacts) => facts.map((f) => String(c[f.name])).join('\u0000');

/** A pseudo-random sequence from a seed: deterministic, so the same interview asks the same cases. */
function rng(seed: string): () => number {
  let h = createHash('sha256').update(seed).digest();
  let i = 0;
  return () => {
    if (i + 4 > h.length) {
      h = createHash('sha256').update(h).digest();
      i = 0;
    }
    const v = h.readUInt32BE(i) / 0x1_0000_0000;
    i += 4;
    return v;
  };
}

/** Every combination of the facts' levels, or (when there are too many) a fixed sample of them. */
export function caseSpace(facts: readonly InterviewFact[], seed: string, max = 4000): CaseFacts[] {
  const ls = facts.map(levels);
  const total = ls.reduce((n, l) => n * l.length, 1);
  if (total <= max) {
    const out: CaseFacts[] = [];
    const walk = (i: number, acc: Record<string, number | boolean | string>) => {
      if (i === facts.length) return void out.push({ ...acc });
      for (const v of ls[i]!) walk(i + 1, { ...acc, [facts[i]!.name]: v });
    };
    walk(0, {});
    return out;
  }
  const r = rng(`space:${seed}`);
  const seen = new Set<string>();
  const out: CaseFacts[] = [];
  while (out.length < max) {
    const c = Object.fromEntries(facts.map((f, i) => [f.name, ls[i]![Math.floor(r() * ls[i]!.length)]!]));
    const k = keyOf(facts, c);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------ the tree

type Split =
  | { readonly fact: string; readonly kind: 'number'; readonly op: '>' | '>='; readonly at: number }
  | { readonly fact: string; readonly kind: 'boolean' }
  | { readonly fact: string; readonly kind: 'choice'; readonly value: string };

export type Learned =
  | { readonly leaf: true; readonly outcome: string; readonly support: number; readonly conflicting: number }
  | { readonly leaf: false; readonly split: Split; readonly yes: Learned; readonly no: Learned };

const holds = (s: Split, c: CaseFacts): boolean => {
  const v = c[s.fact];
  if (s.kind === 'boolean') return v === true;
  if (s.kind === 'choice') return v === s.value;
  return typeof v === 'number' && (s.op === '>' ? v > s.at : v >= s.at);
};

const entropy = (labels: readonly string[]): number => {
  const counts = new Map<string, number>();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  let e = 0;
  for (const n of counts.values()) {
    const p = n / labels.length;
    e -= p * Math.log2(p);
  }
  return e;
};

const majority = (labels: readonly string[], order: readonly string[]): string => {
  const counts = new Map<string, number>();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))[0]![0];
};

function candidates(facts: readonly InterviewFact[]): Split[] {
  const out: Split[] = [];
  for (const f of facts) {
    if (f.kind === 'boolean') out.push({ fact: f.name, kind: 'boolean' });
    else if (f.kind === 'choice') for (const v of f.values!) out.push({ fact: f.name, kind: 'choice', value: v });
    else
      for (const p of f.points!)
        out.push({ fact: f.name, kind: 'number', op: '>', at: p }, { fact: f.name, kind: 'number', op: '>=', at: p });
  }
  return out;
}

/**
 * The simplest tree that agrees with the answers: at each step the check that tells the outcomes apart best (information gain), until
 * every case at a step has one outcome or no check separates them. A step where the expert's answers still differ keeps the most
 * common one and says how many it does not match.
 */
export function learnTree(
  facts: readonly InterviewFact[],
  outcomes: readonly string[],
  cases: readonly { facts: CaseFacts; answer: string }[],
  depth = 0,
): Learned {
  const labels = cases.map((c) => c.answer);
  if (cases.length === 0) return { leaf: true, outcome: outcomes[0]!, support: 0, conflicting: 0 };
  const top = majority(labels, outcomes);
  const pure = labels.every((l) => l === labels[0]);
  if (pure || depth >= 12) return { leaf: true, outcome: top, support: cases.length, conflicting: labels.filter((l) => l !== top).length };
  const base = entropy(labels);
  let best: { split: Split; gain: number; balance: number } | undefined;
  for (const s of candidates(facts)) {
    const yes = cases.filter((c) => holds(s, c.facts));
    if (yes.length === 0 || yes.length === cases.length) continue;
    const no = cases.filter((c) => !holds(s, c.facts));
    const gain =
      base -
      (yes.length / cases.length) * entropy(yes.map((c) => c.answer)) -
      (no.length / cases.length) * entropy(no.map((c) => c.answer));
    const balance = Math.min(yes.length, no.length);
    // ties: the more even split, then the order the expert listed the facts (the candidates' order)
    if (best === undefined || gain > best.gain + 1e-9 || (Math.abs(gain - best.gain) <= 1e-9 && balance > best.balance))
      best = { split: s, gain, balance };
  }
  if (best === undefined || best.gain <= 1e-9)
    return { leaf: true, outcome: top, support: cases.length, conflicting: labels.filter((l) => l !== top).length };
  const yes = cases.filter((c) => holds(best!.split, c.facts));
  const no = cases.filter((c) => !holds(best!.split, c.facts));
  const t: Learned = {
    leaf: false,
    split: best.split,
    yes: learnTree(facts, outcomes, yes, depth + 1),
    no: learnTree(facts, outcomes, no, depth + 1),
  };
  // two ends that say the same thing are one
  return !t.yes.leaf || !t.no.leaf || t.yes.outcome !== t.no.outcome
    ? t
    : { leaf: true, outcome: t.yes.outcome, support: t.yes.support + t.no.support, conflicting: t.yes.conflicting + t.no.conflicting };
}

export function predict(t: Learned, c: CaseFacts): { outcome: string; support: number } {
  let n = t;
  while (!n.leaf) n = holds(n.split, c) ? n.yes : n.no;
  return { outcome: n.outcome, support: n.support };
}

const answered = (s: InterviewState, phase: AskedCase['phase']) =>
  s.cases.filter(
    (c): c is AskedCase & { answer: string } =>
      c.phase === phase && c.confirms === undefined && c.answer !== undefined && c.answer !== 'skip',
  );

/** The fewest answers, all agreeing, that make an answer going against them worth asking again. */
const CONFIRM_SUPPORT = 3;

export function learnedFrom(s: InterviewState): Learned | undefined {
  const learning = answered(s, 'learning');
  return learning.length === 0 ? undefined : learnTree(s.facts, s.outcomes, learning);
}

// ------------------------------------------------------------------------------------------------------------ the next question

const differences = (facts: readonly InterviewFact[], a: CaseFacts, b: CaseFacts) => facts.filter((f) => a[f.name] !== b[f.name]).length;

/**
 * The next case to ask about: the one least like any case asked so far (so every combination is reached), and among those the one
 * where the tree so far rests on the fewest answers. The first is the case of each fact's first value.
 */
export function nextLearningCase(s: InterviewState): CaseFacts | undefined {
  const space = caseSpace(s.facts, s.draftId);
  const asked = s.cases.map((c) => c.facts);
  const askedKeys = new Set(asked.map((c) => keyOf(s.facts, c)));
  const open = space.filter((c) => !askedKeys.has(keyOf(s.facts, c)));
  if (open.length === 0) return undefined;
  if (asked.length === 0) return open[0];
  const tree = learnedFrom(s);
  let best: { c: CaseFacts; distance: number; support: number } | undefined;
  for (const c of open) {
    const distance = Math.min(...asked.map((a) => differences(s.facts, a, c)));
    const support = tree === undefined ? 0 : predict(tree, c).support;
    if (best === undefined || distance > best.distance || (distance === best.distance && support < best.support))
      best = { c, distance, support };
  }
  return best?.c;
}

/**
 * Fresh cases to check the tree on, never asked before: each fact drawn at random over its whole range (an amount anywhere between
 * the lowest and highest value asked about, not only the ones asked), so the check also tests what lies between the points.
 */
export function checkCases(s: InterviewState, count: number): CaseFacts[] {
  const askedKeys = new Set(s.cases.map((c) => keyOf(s.facts, c.facts)));
  const r = rng(`check:${s.draftId}:${s.cases.length}`);
  const draw = (f: InterviewFact): number | boolean | string => {
    const ls = levels(f);
    if (f.kind !== 'number') return ls[Math.floor(r() * ls.length)]!;
    const lo = Math.min(...(ls as number[]));
    const hi = Math.max(...(ls as number[]));
    const whole = (f.points ?? []).every((p) => Number.isInteger(p));
    // one in four on a point itself, where "more than" and "at least" differ
    if (r() < 0.25) return f.points![Math.floor(r() * f.points!.length)]!;
    const v = lo + r() * (hi - lo);
    return whole ? Math.round(v) : Math.round(v * 100) / 100;
  };
  const out: CaseFacts[] = [];
  const seen = new Set(askedKeys);
  for (let tries = 0; out.length < count && tries < count * 50; tries++) {
    const c = Object.fromEntries(s.facts.map((f) => [f.name, draw(f)]));
    const k = keyOf(s.facts, c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------ in words and as a tree

const num = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-IN') : String(n));

export function splitWords(s: Split, facts: readonly InterviewFact[]): string {
  const f = facts.find((x) => x.name === s.fact)!;
  if (s.kind === 'boolean') return f.label;
  if (s.kind === 'choice') return `${f.label} is “${s.value}”`;
  return `${f.label} is ${s.op === '>' ? 'more than' : 'at least'} ${num(s.at)}`;
}

export function caseWords(c: CaseFacts, facts: readonly InterviewFact[]): string {
  return facts
    .map((f) => {
      const v = c[f.name];
      return f.kind === 'boolean'
        ? `${f.label}: ${v === true ? 'yes' : 'no'}`
        : `${f.label}: ${typeof v === 'number' ? num(v) : String(v)}`;
    })
    .join('; ');
}

export interface TreeInWords {
  readonly text: string;
  readonly depth: number;
}

/** The learned tree as indented lines: "If … : … / Otherwise …". */
export function treeWords(t: Learned, facts: readonly InterviewFact[], depth = 0): TreeInWords[] {
  if (t.leaf)
    return [
      {
        text: `${t.outcome}${t.support === 0 ? ' (no answer yet)' : t.conflicting > 0 ? ` (${t.conflicting} of your ${t.support} answers here said otherwise)` : ''}`,
        depth,
      },
    ];
  return [
    { text: `If ${splitWords(t.split, facts)}:`, depth },
    ...treeWords(t.yes, facts, depth + 1),
    { text: 'Otherwise:', depth },
    ...treeWords(t.no, facts, depth + 1),
  ];
}

/** A learned check as a decision's condition. */
export const exprOf = (s: Extract<Learned, { leaf: false }>['split']): string =>
  s.kind === 'boolean'
    ? `${s.fact} == true`
    : s.kind === 'choice'
      ? `${s.fact} == '${s.value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
      : `${s.fact} ${s.op} ${s.at}`;

/** The learned tree in the executable form, with the facts as its inputs, and a note on each check that it came from the interview. */
export function asDecisionTree(s: InterviewState, t: Learned, id = 'decision'): DecisionTree {
  const nodes: Record<string, TreeNode> = {};
  let n = 0;
  const build = (x: Learned): string => {
    const nid = x.leaf ? `outcome_${++n}` : `check_${++n}`;
    if (x.leaf) nodes[nid] = { type: 'leaf', output: { outcome: x.outcome }, note: `from ${x.support} of the expert’s answers` };
    else {
      const yes = build(x.yes);
      const no = build(x.no);
      nodes[nid] = { type: 'branch', test: exprOf(x.split), then: yes, else: no, rule: 'INTERVIEW' };
    }
    return nid;
  };
  const start = build(t);
  return {
    id,
    description: s.question,
    inputs: s.facts.map((f) => ({
      name: f.name,
      type: f.kind === 'number' ? 'number' : f.kind === 'boolean' ? 'boolean' : 'string',
      description: f.label,
      ...(f.kind === 'choice' ? { enum: [...f.values!] } : {}),
    })),
    start,
    nodes,
  };
}

export interface InterviewView {
  readonly state: InterviewState;
  readonly next?: {
    readonly caseId: string;
    readonly facts: CaseFacts;
    readonly words: string;
    readonly phase: 'learning' | 'check';
    /** A double check: what the expert said for this case, and what they said for cases like it. */
    readonly confirming?: { readonly said: string; readonly usual: string };
  };
  readonly progress: { readonly asked: number; readonly answered: number; readonly skipped: number; readonly minutes: number };
  readonly tree?: { readonly words: readonly TreeInWords[]; readonly checks: number; readonly conflicting: number };
  readonly check?: {
    readonly asked: number;
    readonly answered: number;
    readonly agreed: number;
    readonly agreement: number | null;
    readonly disagreements: readonly { readonly caseId: string; readonly words: string; readonly expert: string; readonly xo: string }[];
  };
}

const countChecks = (t: Learned): number => (t.leaf ? 0 : 1 + countChecks(t.yes) + countChecks(t.no));
const countConflicts = (t: Learned): number => (t.leaf ? t.conflicting : countConflicts(t.yes) + countConflicts(t.no));

export function viewOf(s: InterviewState): InterviewView {
  const tree = learnedFrom(s);
  const pending = s.cases.find((c) => c.answer === undefined);
  const learning = s.cases.filter((c) => c.phase === 'learning' && c.confirms === undefined);
  const checks = s.cases.filter((c) => c.phase === 'check');
  const checked = answered(s, 'check');
  const agreed = checked.filter((c) => c.predicted === c.answer).length;
  // XO's own answer to a check case is kept back until the expert has answered it
  const shown: InterviewState = {
    ...s,
    cases: s.cases.map((c) => (c.answer === undefined && c.predicted !== undefined ? (({ predicted: _p, ...rest }) => rest)(c) : c)),
  };
  return {
    state: shown,
    ...(pending !== undefined
      ? {
          next: {
            caseId: pending.caseId,
            facts: pending.facts,
            words: caseWords(pending.facts, s.facts),
            phase: pending.phase,
            ...(pending.confirms !== undefined ? { confirming: { said: pending.confirms.said, usual: pending.confirms.usual } } : {}),
          },
        }
      : {}),
    progress: {
      asked: learning.length,
      answered: learning.filter((c) => c.answer !== undefined && c.answer !== 'skip').length,
      skipped: learning.filter((c) => c.answer === 'skip').length,
      minutes: Math.round(s.answeringSeconds / 60),
    },
    ...(tree !== undefined
      ? { tree: { words: treeWords(tree, s.facts), checks: countChecks(tree), conflicting: countConflicts(tree) } }
      : {}),
    ...(checks.length > 0
      ? {
          check: {
            asked: checks.length,
            answered: checked.length,
            agreed,
            agreement: checked.length === 0 ? null : agreed / checked.length,
            disagreements: checked
              .filter((c) => c.predicted !== c.answer)
              .map((c) => ({ caseId: c.caseId, words: caseWords(c.facts, s.facts), expert: c.answer, xo: c.predicted ?? '' })),
          },
        }
      : {}),
  };
}

/** Asks the next learning question (if none is waiting), so the expert always has one in front of them. */
export function withNextQuestion(s: InterviewState): InterviewState {
  if (s.cases.some((c) => c.answer === undefined) || s.cases.length >= INTERVIEW_LIMITS.cases) return s;
  const c = nextLearningCase(s);
  if (c === undefined) return s;
  return { ...s, cases: [...s.cases, { caseId: `q${s.cases.length + 1}`, facts: c, phase: 'learning' }] };
}

/**
 * Records an answer to the waiting question. A learning answer that goes against at least three agreeing answers about cases like it
 * is asked once more ("for cases like this you said …; is this one different?"): a slip is caught, a real exception kept.
 */
export function answer(s: InterviewState, caseId: string, outcome: string, now: Date, lastAt?: string): InterviewState {
  const c = s.cases.find((x) => x.caseId === caseId);
  if (c === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such question');
  if (c.answer !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this question is already answered');
  if (outcome !== 'skip' && !s.outcomes.includes(outcome)) bad(`the answer is one of: ${s.outcomes.join(', ')}, or skip`);
  const gap = lastAt === undefined ? 0 : Math.min(INTERVIEW_LIMITS.gapSeconds, Math.max(0, (now.getTime() - Date.parse(lastAt)) / 1000));
  const at = now.toISOString();
  let cases = s.cases.map((x) => (x.caseId === caseId ? { ...x, answer: outcome, answeredAt: at } : x));
  if (c.confirms !== undefined && outcome !== 'skip')
    // the second answer stands for the first
    cases = cases.map((x) => (x.caseId === c.confirms!.of ? { ...x, answer: outcome } : x));
  else if (c.phase === 'learning' && c.confirms === undefined && outcome !== 'skip') {
    const others = answered({ ...s, cases: s.cases.filter((x) => x.caseId !== caseId) }, 'learning');
    if (others.length >= CONFIRM_SUPPORT) {
      const t = learnTree(s.facts, s.outcomes, others);
      let leaf = t;
      while (!leaf.leaf) leaf = holds(leaf.split, c.facts) ? leaf.yes : leaf.no;
      if (leaf.outcome !== outcome && leaf.support >= CONFIRM_SUPPORT && leaf.conflicting === 0)
        cases = [
          ...cases,
          {
            caseId: `q${cases.length + 1}`,
            facts: c.facts,
            phase: 'learning',
            confirms: { of: caseId, said: outcome, usual: leaf.outcome },
          },
        ];
    }
  }
  return { ...s, answeringSeconds: s.answeringSeconds + gap, cases };
}

/** Puts `count` fresh cases in front of the expert, each with XO's answer kept back until they answer. */
export function startCheck(s: InterviewState, count: number): InterviewState {
  const tree = learnedFrom(s);
  if (tree === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'answer some cases first: there is no decision to check yet');
  if (count < 1 || count > INTERVIEW_LIMITS.checkCases) bad(`check on 1 to ${INTERVIEW_LIMITS.checkCases} cases`);
  // a learning question still waiting is withdrawn: checking comes after learning
  const kept = s.cases.filter((c) => !(c.phase === 'learning' && c.answer === undefined));
  const fresh = checkCases({ ...s, cases: kept }, count);
  if (fresh.length === 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'every case has been asked: there is none left to check on');
  return {
    ...s,
    cases: [
      ...kept,
      ...fresh.map((c, i): AskedCase => ({
        caseId: `c${kept.length + i + 1}`,
        facts: c,
        phase: 'check',
        predicted: predict(tree, c).outcome,
      })),
    ],
  };
}

// ------------------------------------------------------------------------------------------------------------ store

/** One interview per draft, kept beside it; every change is serialised and guarded by its revision. */
export class InterviewStore {
  private readonly dir: string;
  private static queue = new Map<string, Promise<unknown>>();

  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, 'authoring', 'interviews');
  }

  private file(draftId: string): string {
    if (!/^drf_[a-f0-9]{24}$/.test(draftId)) throw new XoError(ErrorCode.NOT_FOUND, 'no such draft');
    return join(this.dir, `${draftId}.json`);
  }

  async get(draftId: string): Promise<InterviewState | undefined> {
    try {
      return JSON.parse(await readFile(this.file(draftId), 'utf8')) as InterviewState;
    } catch (e) {
      if (e instanceof XoError) throw e;
      return undefined;
    }
  }

  /** Applies `fn` to the interview (undefined when there is none yet); refused (412) when `expectedRevision` is not the current one. */
  async change(
    draftId: string,
    expectedRevision: number | undefined,
    fn: (s: InterviewState | undefined) => Omit<InterviewState, 'revision'>,
  ): Promise<InterviewState> {
    const key = `${this.dir}/${draftId}`;
    const run = (InterviewStore.queue.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const cur = await this.get(draftId);
        if (expectedRevision !== undefined && expectedRevision !== (cur?.revision ?? 0))
          throw new XoError(
            ErrorCode.PRECONDITION_FAILED,
            `the interview changed since you opened it (now revision ${cur?.revision ?? 0}); reload it first`,
          );
        const next = { ...fn(cur), revision: (cur?.revision ?? 0) + 1 } as InterviewState;
        await mkdir(this.dir, { recursive: true });
        const tmp = `${this.file(draftId)}.${randomBytes(6).toString('hex')}.tmp`;
        await writeFile(tmp, JSON.stringify(next));
        await rename(tmp, this.file(draftId));
        return next;
      });
    InterviewStore.queue.set(key, run);
    return run;
  }
}
