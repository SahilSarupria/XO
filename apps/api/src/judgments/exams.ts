/**
 * ADR 0100 — the business's own exam, sat by any model it can reach: the questions and answers of its own approved work, asked in the
 * same words and batches as the work itself, through the same governed path (residency, masking, the plan's metering). A model need
 * not be chosen in Settings to be examined; that is the point: it is examined before it is chosen.
 *
 * An exam run keeps, per question, only whether the answer was right. The questions stay where they were, with their runs.
 */
import { randomBytes } from 'node:crypto';
import {
  DEFAULT_EXAM_POLICY,
  examOf,
  independenceOf,
  mark,
  questionId,
  decideByRules,
  scoreExam,
  type Exam,
  type ExamPolicy,
  type ExamScore,
  type Independence,
  type JudgmentStep,
  type ModelRef,
  type QuestionResult,
  type WorkflowUse,
} from '@xo/judgments';
import { ErrorCode, XoError } from '@xo/errors';
import { asPipeline, type AnyBoundPlan } from '@xo/understanding';
import type { CapabilityUse } from '@xo/capability-registry';
import { reachableModels, type GovernedDeps } from '../chat/governed.js';
import { modelJudge } from '../goals/judge.js';
import { modelUseOf, pricesFrom } from '../learning/decisions.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import type { ModelChoice, WorkspaceSettings } from '../settings/workspace-settings.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';
import { judgedRuns, knownSteps, readMemory, readRules } from './store.js';

const POLICY = 'judgments/exam-policy.json';
export const EXAM_LIMITS = { questions: 60, models: 4, chunk: 8, failuresInARow: 3, staleMs: 5 * 60_000, keep: 50 } as const;

export interface ExamPaper {
  readonly provider: string;
  readonly model: string;
  readonly status: 'waiting' | 'running' | 'finished';
  readonly results: readonly QuestionResult[];
  readonly score?: ExamScore;
  readonly tokens: { readonly input: number; readonly output: number };
  /** In millionths of the instance's price currency; absent when no price is configured for the model. */
  readonly costMicros?: number;
  readonly latencyMs: number;
  /** Why it did not finish. */
  readonly problem?: string;
}
export interface ExamRun {
  readonly schema: 'xo.model-exam.v1';
  readonly examRunId: string;
  /** The questions and answers it was made of: the same id is the same exam. */
  readonly examId: string;
  readonly questions: number;
  readonly corrected: number;
  readonly leftOut: Exam['leftOut'];
  readonly policy: ExamPolicy;
  readonly by: string;
  readonly startedAt: string;
  readonly heartbeatAt: string;
  readonly finishedAt?: string;
  readonly status: 'running' | 'finished' | 'stopped';
  readonly papers: readonly ExamPaper[];
}

type Where = Pick<GovernedDeps, 'workspace' | 'dataConfig'>;
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const EXAM_RUN = /^xr_[0-9a-f]{24}$/;
const keyOf = (id: string) => {
  if (!EXAM_RUN.test(id)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not an exam run id');
  return `judgments/exams/${id}.json`;
};
const ACTIVE = new Set<string>();
const shown = (r: ExamRun): ExamRun =>
  r.status === 'running' && !ACTIVE.has(r.examRunId) && Date.now() - Date.parse(r.heartbeatAt) > EXAM_LIMITS.staleMs
    ? { ...r, status: 'stopped' }
    : r;

export async function readExamPolicy(c: Where): Promise<ExamPolicy> {
  return { ...DEFAULT_EXAM_POLICY, ...((await readDoc<Partial<ExamPolicy>>(store(c), POLICY)) ?? {}) };
}
export async function writeExamPolicy(c: Where, p: ExamPolicy): Promise<void> {
  await updateDoc<ExamPolicy>(store(c), c.workspace.workspaceId, POLICY, () => p);
}

/** The exam as the workspace's history makes it now, and the steps its questions come from. */
export async function currentExam(c: Where): Promise<{ readonly exam: Exam; readonly steps: ReadonlyMap<string, JudgmentStep> }> {
  const runs = await judgedRuns(c);
  const steps = await knownSteps(c, runs);
  return {
    exam: examOf(
      steps,
      runs.flatMap((r) => r.cases),
      EXAM_LIMITS.questions,
    ),
    steps,
  };
}

export async function listExams(c: Where): Promise<ExamRun[]> {
  return (await listDocs<ExamRun>(store(c), 'judgments/exams')).map(shown).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
export async function readExam(c: Where, id: string): Promise<ExamRun | undefined> {
  const r = await readDoc<ExamRun>(store(c), keyOf(id));
  return r === undefined ? undefined : shown(r);
}

const same = (a: ModelRef, b: ModelRef) => a.provider === b.provider && a.model === b.model;
/** The latest finished paper of each model, newest first. */
export function latestPapers(exams: readonly ExamRun[]): (ExamPaper & { readonly at: string; readonly examId: string })[] {
  const out: (ExamPaper & { at: string; examId: string })[] = [];
  for (const e of exams)
    for (const p of e.papers)
      if (p.score !== undefined && !out.some((o) => same(o, p))) out.push({ ...p, at: e.finishedAt ?? e.startedAt, examId: e.examId });
  return out;
}

/** Why XO cannot ask this model anything, or undefined when it can. */
export async function unreachable(deps: GovernedDeps, m: ModelChoice): Promise<string | undefined> {
  const settings = await new FsSettingsStore(store(deps), deps.workspace.workspaceId).get();
  try {
    reachableModels({ ...settings, model: { primary: m, fallback: null } }, deps.providerFor);
    return undefined;
  } catch (e) {
    return e instanceof XoError ? e.message : 'it cannot be reached';
  }
}

/** Starts an exam for each model (in the background). 412 when there is nothing to ask, or a model cannot be reached at all. */
export async function startExam(deps: GovernedDeps, i: { readonly models: readonly ModelChoice[]; readonly by: string }): Promise<ExamRun> {
  const { exam, steps } = await currentExam(deps);
  if (exam.questions.length === 0)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'there is nothing to examine a model on yet: approve or correct a run that sorts rows or reads details from documents, and its answers become the exam',
    );
  for (const m of i.models) {
    const why = await unreachable(deps, m);
    if (why !== undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, `${m.provider}/${m.model} cannot sit the exam: ${why}`);
  }
  if ((await listExams(deps)).some((r) => r.status === 'running'))
    throw new XoError(ErrorCode.ALREADY_EXISTS, 'an exam is already going; wait for it to finish');
  const at = new Date().toISOString();
  const run: ExamRun = {
    schema: 'xo.model-exam.v1',
    examRunId: `xr_${randomBytes(12).toString('hex')}`,
    examId: exam.id,
    questions: exam.questions.length,
    corrected: exam.questions.filter((q) => q.state === 'corrected').length,
    leftOut: exam.leftOut,
    policy: await readExamPolicy(deps),
    by: i.by,
    startedAt: at,
    heartbeatAt: at,
    status: 'running',
    papers: i.models.map((m) => ({ ...m, status: 'waiting', results: [], tokens: { input: 0, output: 0 }, latencyMs: 0 })),
  };
  ACTIVE.add(run.examRunId);
  await updateDoc<ExamRun>(store(deps), deps.workspace.workspaceId, keyOf(run.examRunId), () => run);
  void sit(deps, run, exam, steps)
    .catch(() => undefined)
    .finally(() => ACTIVE.delete(run.examRunId));
  return run;
}

async function sit(deps: GovernedDeps, start: ExamRun, exam: Exam, steps: ReadonlyMap<string, JudgmentStep>): Promise<void> {
  let run = start;
  const save = (papers: readonly ExamPaper[], patch: Partial<ExamRun> = {}) => {
    run = { ...run, ...patch, papers, heartbeatAt: new Date().toISOString() };
    return updateDoc<ExamRun>(store(deps), deps.workspace.workspaceId, keyOf(run.examRunId), () => run);
  };
  const prices = pricesFrom(deps.env);
  // questions of one step are asked together, as the work asks them
  const chunks: { step: JudgmentStep; at: number[] }[] = [];
  const by = new Map<string, number[]>();
  exam.questions.forEach((q, n) => by.set(q.step, [...(by.get(q.step) ?? []), n]));
  for (const [id, at] of by)
    for (let k = 0; k < at.length; k += EXAM_LIMITS.chunk) chunks.push({ step: steps.get(id)!, at: at.slice(k, k + EXAM_LIMITS.chunk) });
  for (let n = 0; n < run.papers.length; n++) {
    let paper: ExamPaper = { ...run.papers[n]!, status: 'running' };
    const put = (p: ExamPaper) => {
      paper = p;
      return save(run.papers.map((x, k) => (k === n ? p : x)));
    };
    await put(paper);
    let failures = 0;
    let priced = true;
    let cost = 0;
    for (const { step, at } of chunks) {
      let problem: string | undefined;
      const usage: Parameters<typeof modelUseOf>[0][number][] = [];
      const answers = await modelJudge({
        ...deps,
        candidate: { provider: paper.provider, model: paper.model },
        onAnswer: (a) => usage.push(a.usage),
        onProblem: (why) => (problem = why),
      })({
        ...step,
        items: at.map((k) => {
          const q = exam.questions[k]!;
          return { key: k, fields: q.fields, ...(q.text !== undefined ? { text: q.text } : {}) };
        }),
      });
      // a call that failed says nothing about the model's answers; a row a model left out of its answer is a wrong answer
      const asked = problem === undefined ? at : at.filter((k) => answers.has(k));
      const results = asked.map((k) => mark(exam.questions[k]!, step.into, answers.get(k) ?? {}));
      const use = modelUseOf(usage, prices);
      if (use !== undefined && use.priced !== true) priced = false;
      cost += use?.costMicros ?? 0;
      await put({
        ...paper,
        results: [...paper.results, ...results],
        tokens: { input: paper.tokens.input + (use?.inputTokens ?? 0), output: paper.tokens.output + (use?.outputTokens ?? 0) },
        latencyMs: paper.latencyMs + (use?.latencyMs ?? 0),
        ...(problem !== undefined ? { problem } : {}),
      });
      failures = problem === undefined ? 0 : failures + 1;
      if (failures >= EXAM_LIMITS.failuresInARow) break;
    }
    await put({
      ...paper,
      status: 'finished',
      score: scoreExam(paper.results, exam.questions.length, run.policy),
      ...(priced && paper.results.length > 0 ? { costMicros: cost } : {}),
    });
  }
  await save(run.papers, { status: 'finished', finishedAt: new Date().toISOString() });
  const old = (await listExams(deps)).slice(EXAM_LIMITS.keep);
  for (const r of old) await store(deps).delete(keyOf(r.examRunId));
}

/**
 * Whether these model choices may be given the work. With the rule on, and enough questions to examine on, a model newly chosen must
 * have passed: its latest paper says so. The model already doing the work is not turned away by switching the rule on.
 */
export async function refuseUnexamined(c: Where, before: WorkspaceSettings['model'], next: WorkspaceSettings['model']): Promise<void> {
  const policy = await readExamPolicy(c);
  if (!policy.required) return;
  const had = [before.primary, before.fallback].filter((m): m is ModelChoice => m !== null);
  const fresh = [next.primary, next.fallback].filter((m): m is ModelChoice => m !== null && !had.some((h) => same(h, m)));
  if (fresh.length === 0) return;
  const { exam } = await currentExam(c);
  if (exam.questions.length < policy.minQuestions) return;
  const papers = latestPapers(await listExams(c));
  for (const m of fresh) {
    const p = papers.find((x) => same(x, m));
    if (p?.score?.verdict === 'passed') continue;
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `${m.provider}/${m.model} has not passed this workspace's own exam (${
        p?.score === undefined ? 'it has not sat it' : `${p.score.right} of ${p.score.asked} right`
      }; the pass mark is ${Math.round(policy.passMark * 100)}%). Examine it first, or a manager can switch this rule off`,
      { context: { reason: 'exam_not_passed' } },
    );
  }
}

/** What each workflow in use would do if the model, or every model, went away: from its last run and what is settled now. */
export async function independenceReport(
  c: Where,
  workflows: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly plan?: AnyBoundPlan;
    readonly uses?: readonly CapabilityUse[];
  }[],
): Promise<Independence> {
  const settings = await new FsSettingsStore(store(c), c.workspace.workspaceId).get();
  const runs = await judgedRuns(c);
  const rules = (await readRules(c)).filter((r) => r.state === 'approved');
  const memories = new Map<string, Awaited<ReturnType<typeof readMemory>>>();
  const uses: WorkflowUse[] = [];
  for (const w of workflows) {
    // an installed XO's own judgments are made by a model and are examined by that XO's test suite (X3), not here
    if ((w.uses ?? []).some((u) => u.capability.startsWith('judgments.'))) {
      uses.push({ workflowId: w.workflowId, name: w.name, questions: 0, withoutModel: 0, expertJudges: true });
      continue;
    }
    const judges = w.plan !== undefined && asPipeline(w.plan).stages.some((s) => s.op === 'judge');
    if (!judges) {
      uses.push({ workflowId: w.workflowId, name: w.name, questions: 0, withoutModel: 0 });
      continue;
    }
    const last = runs.find((r) => r.workflowId === w.workflowId);
    if (last === undefined) {
      uses.push({ workflowId: w.workflowId, name: w.name, questions: 0, withoutModel: 0, notRunYet: true });
      continue;
    }
    let without = 0;
    for (const x of last.cases) {
      const memory = memories.get(x.step) ?? (await readMemory(c, x.step));
      memories.set(x.step, memory);
      const shape = last.steps[x.step]!;
      if (
        memory[questionId(x.step, x)] !== undefined ||
        (shape.task === 'classify' &&
          decideByRules(
            rules.filter((r) => r.step === x.step),
            shape.into,
            x,
          ) !== undefined)
      )
        without++;
    }
    uses.push({ workflowId: w.workflowId, name: w.name, questions: last.cases.length, withoutModel: without });
  }
  const passed = latestPapers(await listExams(c)).filter((p) => p.score?.verdict === 'passed');
  return independenceOf({
    workflows: uses,
    ...(settings.model.primary !== null ? { inUse: settings.model.primary } : {}),
    passed: passed.map((p) => ({ provider: p.provider, model: p.model })),
  });
}
