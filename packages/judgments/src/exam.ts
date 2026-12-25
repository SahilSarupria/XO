/**
 * The business's own exam for a model: questions from its own work, with the answers its people stand behind. Any model, from any
 * provider or none, sits the same exam before it does the work.
 *
 * What it can and cannot say. An answer approved with a whole run was given by the model of the day, so that model scores high on it
 * by construction; answers a person corrected are where that model was wrong. Both are reported apart. Summaries and drafts have no
 * single right answer and are never in an exam.
 */
import { createHash } from 'node:crypto';
import { settledQuestions } from './rules.js';
import { truthOf, type Answer, type JudgedCase, type JudgmentStep, type JudgmentTask } from './types.js';

export interface ExamPolicy {
  /** The share of answers that must be right (0 to 1). */
  readonly passMark: number;
  /** Fewer questions than this say nothing: no pass and no fail. */
  readonly minQuestions: number;
  /** Refuse to give a model the work until it has passed (once there are enough questions). */
  readonly required: boolean;
}
export const DEFAULT_EXAM_POLICY: ExamPolicy = { passMark: 0.95, minQuestions: 20, required: false };

export interface Exam {
  /** The same questions with the same answers have the same id. */
  readonly id: string;
  readonly questions: readonly JudgedCase[];
  /** Answers not in the exam, by why. */
  readonly leftOut: { readonly noSingleAnswer: number; readonly documentTooLong: number; readonly overTheLimit: number };
}

export const examinable = (task: JudgmentTask): boolean => task === 'classify' || task === 'extract';

/**
 * At most `max` questions: every corrected answer first (where a model was wrong before), then the rest taken in turn from each
 * step and answer, newest first, so a common label does not crowd out a rare one. The same history gives the same exam.
 */
export function examOf(steps: ReadonlyMap<string, JudgmentStep>, cases: readonly JudgedCase[], max = 60): Exam {
  const settled = settledQuestions(cases);
  const asks = settled.filter((c) => examinable(steps.get(c.step)?.task ?? 'draft'));
  const short = asks.filter((c) => c.textLeftOut !== true);
  const picked: JudgedCase[] = short.filter((c) => c.state === 'corrected').reverse();
  const groups = new Map<string, JudgedCase[]>();
  for (const c of [...short].reverse()) {
    if (c.state === 'corrected') continue;
    const step = steps.get(c.step)!;
    const k = step.task === 'classify' ? JSON.stringify([c.step, truthOf(c)]) : c.step;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const queues = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  for (let i = 0; picked.length < max && queues.some((q) => i < q.length); i++)
    for (const q of queues) if (picked.length < max && q[i] !== undefined) picked.push(q[i]!);
  const questions = picked.slice(0, max);
  const id = createHash('sha256')
    .update(JSON.stringify(questions.map((c) => [c.question, truthOf(c)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))))
    .digest('hex')
    .slice(0, 24);
  return {
    id: `jx_${id}`,
    questions,
    leftOut: {
      noSingleAnswer: settled.length - asks.length,
      documentTooLong: asks.length - short.length,
      overTheLimit: short.length - questions.length,
    },
  };
}

const plain = (s: string): string =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s.,;:'"“”‘’()[\]]+/g, ' ')
    .trim();
const NUMBER = /^(₹|\$|€|£|¥|rs\.?|inr|usd|eur|gbp)?\s*(-?\d[\d,]*(?:\.\d+)?)\s*(%|\/-)?$/i;
const UNIT: Readonly<Record<string, string>> = { '₹': 'inr', rs: 'inr', $: 'usd', '€': 'eur', '£': 'gbp', '¥': 'jpy' };
function numberOf(s: string): { readonly n: number; readonly unit?: string; readonly percent: boolean } | undefined {
  const m = NUMBER.exec(s.trim());
  if (m === null) return undefined;
  const unit = m[1]?.toLowerCase().replace('.', '');
  return { n: Number(m[2]!.replace(/,/g, '')), ...(unit !== undefined ? { unit: UNIT[unit] ?? unit } : {}), percent: m[3] === '%' };
}
/**
 * The same answer: the same words whatever the case, spacing and punctuation, or the same number however it is written (a currency
 * one side left out is not a difference; two different ones are).
 */
export function sameAnswer(a: string, b: string): boolean {
  const x = numberOf(a);
  const y = numberOf(b);
  if (x !== undefined && y !== undefined)
    return x.n === y.n && x.percent === y.percent && (x.unit === undefined || y.unit === undefined || x.unit === y.unit);
  return plain(a) === plain(b);
}

export interface QuestionResult {
  readonly caseId: string;
  readonly right: boolean;
  /** It gave a value where the business's answer is that there is none. */
  readonly madeUp: boolean;
  readonly answered: boolean;
  /** This is one a person had to correct before. */
  readonly corrected: boolean;
}

export function mark(c: JudgedCase, into: readonly string[], answer: Answer | undefined): QuestionResult {
  const truth = truthOf(c) ?? {};
  const given = answer ?? {};
  return {
    caseId: c.id,
    right: answer !== undefined && into.every((k) => sameAnswer(truth[k] ?? '', given[k] ?? '')),
    madeUp: into.some((k) => (truth[k] ?? '').trim() === '' && (given[k] ?? '').trim() !== ''),
    answered: answer !== undefined && Object.values(given).some((v) => v.trim() !== ''),
    corrected: c.state === 'corrected',
  };
}

export type Verdict = 'passed' | 'failed' | 'too_few_questions' | 'did_not_finish';

export interface ExamScore {
  readonly asked: number;
  readonly right: number;
  readonly madeUp: number;
  readonly unanswered: number;
  readonly share: number;
  /** With this many questions, the true share is above this 19 times in 20 (Wilson). */
  readonly atLeast: number;
  readonly onCorrected: { readonly right: number; readonly of: number };
  readonly verdict: Verdict;
}

/** The low end of the 95% Wilson interval for `right` of `of`. */
export function atLeast(right: number, of: number): number {
  if (of === 0) return 0;
  const z = 1.96;
  const p = right / of;
  const n = of;
  const low = (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return Math.max(0, low);
}

/** `questions`: how many the exam has; fewer results than that means the model did not finish it, and it has not passed. */
export function scoreExam(results: readonly QuestionResult[], questions: number, policy: ExamPolicy): ExamScore {
  const right = results.filter((r) => r.right).length;
  const share = results.length === 0 ? 0 : right / results.length;
  const hard = results.filter((r) => r.corrected);
  const verdict: Verdict =
    questions < policy.minQuestions
      ? 'too_few_questions'
      : results.length < questions
        ? 'did_not_finish'
        : share >= policy.passMark
          ? 'passed'
          : 'failed';
  return {
    asked: results.length,
    right,
    madeUp: results.filter((r) => r.madeUp).length,
    unanswered: results.filter((r) => !r.answered).length,
    share: Math.round(share * 1000) / 1000,
    atLeast: Math.round(atLeast(right, results.length) * 1000) / 1000,
    onCorrected: { right: hard.filter((r) => r.right).length, of: hard.length },
    verdict,
  };
}
