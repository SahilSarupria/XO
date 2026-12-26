/**
 * ADR 0100 — judgments that become the business's own, the exam any model sits, and what would happen without one.
 *
 *   GET  /workspaces/:ws/judgments                                   what is remembered, the rules, and how much still needs a model
 *   GET  /workspaces/:ws/judgments/runs/:runId                       each answer of a run: who gave it, and what a person made of it
 *   POST /workspaces/:ws/judgments/runs/:runId/cases/:caseId         { answers? }  it is right, or this is the right one
 *   GET  /workspaces/:ws/judgments/look-back                         past answers that disagree with what was settled since
 *   POST /workspaces/:ws/judgments/look-back                         { right?: caseIds, leave?: caseIds }
 *   POST /workspaces/:ws/judgments/rules/:ruleId                     { action: approve | decline | retire }
 *   GET  /workspaces/:ws/model-exams                                 the exam as it stands, its rule, and every run of it
 *   POST /workspaces/:ws/model-exams                                 { models: [{ provider, model }] }  each sits it (202)
 *   GET  /workspaces/:ws/model-exams/:examRunId                      one run, question by question (right or not)
 *   PUT  /workspaces/:ws/model-exams/policy                          { passMark?, minQuestions?, required? }
 *   GET  /workspaces/:ws/model-independence                          what each workflow would do if the model went away
 */
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { proposeRules, ruleInWords, settledQuestions, stepId, truthOf, type LearnedRule } from '@xo/judgments';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  currentExam,
  EXAM_LIMITS,
  independenceReport,
  latestPapers,
  listExams,
  readExam,
  readExamPolicy,
  startExam,
  writeExamPolicy,
} from '../judgments/exams.js';
import {
  judgedRuns,
  judgmentMonths,
  knownSteps,
  leavePast,
  memorySteps,
  pastToPutRight,
  putPastRight,
  readJudgedRun,
  readRules,
  settleCase,
  updateRules,
} from '../judgments/store.js';
import { decisionLedger } from '../learning/decisions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { constructedWorkflowsStore } from './constructed-workflow-routes.js';
import { extensionStore } from '../extensions/extensions.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export function registerJudgmentRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly providerFactory?: ProviderFactory; readonly residency?: ResidencyPolicy } = {},
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const base = '/workspaces/:workspaceId';
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const may = async (req: ApiRequest, level: 'read' | 'author' | 'review' | 'manage', action?: string) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return w;
  };

  const rulesOf = async (w: WorkspaceRecord) => {
    const c = { workspace: w, dataConfig };
    const [runs, kept] = await Promise.all([judgedRuns(c), readRules(c)]);
    const cases = runs.flatMap((r) => r.cases);
    const steps = await knownSteps(c, runs);
    const known = new Set(kept.map((r) => r.id));
    const proposed = [...steps]
      .filter(([, s]) => s.task === 'classify' && s.labels !== undefined)
      .flatMap(([id, s]) => proposeRules(id, s.into, s.labels!, cases, known));
    return { runs, cases, steps, kept, proposed };
  };

  router.get(`${base}/judgments`, async (req) => {
    const w = await may(req, 'read');
    const c = { workspace: w, dataConfig };
    const { cases, steps, kept, proposed } = await rulesOf(w);
    const memory = await memorySteps(c);
    const { records } = await decisionLedger(w, dataConfig).read();
    const words = (r: LearnedRule) => ruleInWords(r);
    return json(200, {
      months: judgmentMonths(records),
      steps: [...steps].map(([id, s]) => {
        const settled = settledQuestions(cases.filter((x) => x.step === id));
        const held = Object.values(memory.find((m) => stepId(m.step) === id)?.entries ?? {});
        return {
          step: id,
          task: s.task,
          instruction: s.instruction,
          into: s.into,
          labels: s.labels ?? null,
          remembered: held.length,
          // approved as part of a whole run, or looked at one by one
          lookedAt: held.filter((h) => h.how !== 'approved').length,
          corrected: held.filter((h) => h.how === 'corrected').length,
          inExam: s.task === 'classify' || s.task === 'extract' ? settled.length : 0,
        };
      }),
      rules: kept.map((r) => ({ ...r, inWords: words(r) })),
      proposed: proposed.map((r) => ({ ...r, inWords: words(r) })),
    });
  });

  router.get(`${base}/judgments/runs/:runId`, async (req) => {
    const w = await may(req, 'read');
    const run = await readJudgedRun({ workspace: w, dataConfig }, req.params['runId'] ?? '');
    if (run === undefined) throw new NotFoundError('this run made no judgments that XO kept');
    const rules = await readRules({ workspace: w, dataConfig });
    return json(200, {
      runId: run.runId,
      workflowId: run.workflowId,
      at: run.at,
      steps: run.steps,
      cases: run.cases.map((x) => ({
        id: x.id,
        step: x.step,
        row: x.row,
        fields: x.fields,
        hasDocument: x.text !== undefined || x.textLeftOut === true,
        answer: x.answer,
        state: x.state,
        standing: truthOf(x) ?? null,
        by:
          x.by === undefined
            ? { who: 'nobody' }
            : x.by.tier === 'memory'
              ? { who: 'you', how: 'an answer you approved before' }
              : x.by.tier === 'rule'
                ? { who: 'you', how: inWordsOf(rules, x.by.rule) }
                : { who: 'model', how: x.by.model ?? 'the model' },
      })),
    });
  });

  // ---- ADR 0107: the past, held against what was settled since
  const LOOK_BACK_SHOWN = 300;
  const lookBackView = async (w: WorkspaceRecord) => {
    const c = { workspace: w, dataConfig };
    const { found, runs } = await pastToPutRight(c);
    const rules = await readRules(c);
    const workflows = new Map((await constructedWorkflowsStore(w, dataConfig).list()).map((x) => [x.workflowId, x.name] as const));
    const of = new Map(runs.map((r) => [r.runId, r] as const));
    return {
      // how far back XO can look: the runs it still keeps
      looked: { runs: runs.length, answers: runs.reduce((n, r) => n + r.cases.length, 0), since: runs.at(-1)?.at ?? null },
      total: found.length,
      found: found.slice(0, LOOK_BACK_SHOWN).map((f) => {
        const run = of.get(f.runId)!;
        return {
          caseId: f.caseId,
          runId: f.runId,
          at: f.at,
          workflowId: run.workflowId,
          workflow: workflows.get(run.workflowId) ?? 'A workflow',
          row: f.row,
          fields: f.fields,
          then: f.then,
          now: f.now,
          why: f.because.kind === 'settled' ? 'you settled the same question since' : inWordsOf(rules, f.because.rule),
          was: f.was,
        };
      }),
    };
  };
  router.get(`${base}/judgments/look-back`, async (req) => json(200, await lookBackView(await may(req, 'read'))));
  router.post(`${base}/judgments/look-back`, async (req) => {
    const w = await may(req, 'review', 'put past answers right');
    const b = await body(req);
    const ids = (k: 'right' | 'leave'): ReadonlySet<string> => {
      const v = b[k];
      if (v === undefined) return new Set();
      if (!Array.isArray(v) || v.length > 1000 || v.some((x) => typeof x !== 'string')) return bad(`"${k}" lists answers`);
      return new Set(v as string[]);
    };
    const [right, leave] = [ids('right'), ids('leave')];
    if (right.size === 0 && leave.size === 0) bad('say which answers to put right, or to leave');
    if ([...right].some((x) => leave.has(x))) bad('an answer is put right or left, not both');
    const c = { workspace: w, dataConfig };
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const done = { putRight: await putPastRight(c, right, by, at), left: await leavePast(c, leave, by, at) };
    await recordAudit(req, w, dataConfig, {
      event: 'judgment.past_settled',
      result: 'succeeded',
      target: { kind: 'judgments', id: 'look-back' },
      detail: done,
    });
    return json(200, { ...done, ...(await lookBackView(w)) });
  });

  router.post(`${base}/judgments/runs/:runId/cases/:caseId`, async (req) => {
    const w = await may(req, 'review', 'settle an answer');
    const b = await body(req);
    const answers = b['answers'];
    if (
      answers !== undefined &&
      (typeof answers !== 'object' || answers === null || Object.values(answers).some((v) => typeof v !== 'string' || v.length > 5000))
    )
      bad('"answers" gives the right value for each column');
    const c = { workspace: w, dataConfig };
    const r = await settleCase(
      c,
      req.params['runId'] ?? '',
      req.params['caseId'] ?? '',
      answers as Record<string, string> | undefined,
      callerIdentityId(req),
      new Date().toISOString(),
    );
    // the same question may have been answered the other way before
    const before = answers === undefined ? 0 : (await pastToPutRight(c)).found.filter((f) => f.question === r.case.question).length;
    await recordAudit(req, w, dataConfig, {
      event: 'judgment.settled',
      result: 'succeeded',
      target: { kind: 'run', id: req.params['runId'] ?? '' },
      detail: { caseId: r.case.id, state: r.case.state, before, ...(r.stoppedRule !== undefined ? { stoppedRule: r.stoppedRule } : {}) },
    });
    return json(200, {
      case: { id: r.case.id, state: r.case.state, standing: truthOf(r.case) ?? null },
      stoppedRule: r.stoppedRule ?? null,
      from: 'the next run: this one is not changed',
      before,
    });
  });

  router.post(`${base}/judgments/rules/:ruleId`, async (req) => {
    const w = await may(req, 'review', 'decide a learned rule');
    const b = await body(req);
    const action = b['action'];
    if (action !== 'approve' && action !== 'decline' && action !== 'retire') return bad('"action" is approve, decline or retire');
    const c = { workspace: w, dataConfig };
    const id = req.params['ruleId'] ?? '';
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const { kept, proposed } = await rulesOf(w);
    const had = kept.find((r) => r.id === id);
    const fresh = proposed.find((r) => r.id === id);
    if (had === undefined && fresh === undefined) throw new NotFoundError('no such rule');
    if (action === 'retire' && had?.state !== 'approved') bad('only a rule in use can be switched off');
    if (action === 'decline' && had?.state === 'approved') bad('this rule is in use: retire it');
    const state = action === 'approve' ? 'approved' : action === 'decline' ? 'declined' : 'retired';
    const rules = await updateRules(c, (all) => {
      const next = { ...(had ?? pick(fresh!)), state, decidedAt: at, decidedBy: by } as const;
      return [...all.filter((r) => r.id !== id), next];
    });
    // a rule in use may show that past answers were wrong
    const before =
      action !== 'approve' ? 0 : (await pastToPutRight(c)).found.filter((f) => f.because.kind === 'rule' && f.because.rule === id).length;
    await recordAudit(req, w, dataConfig, {
      event: 'judgment.rule_decided',
      result: 'succeeded',
      target: { kind: 'judgment-rule', id },
      detail: { action, before },
    });
    const r = rules.find((x) => x.id === id)!;
    return json(200, { rule: { ...r, inWords: ruleInWords(r) }, before });
  });

  router.get(`${base}/model-exams`, async (req) => {
    const w = await may(req, 'read');
    const c = { workspace: w, dataConfig };
    const { exam, steps } = await currentExam(c);
    const exams = await listExams(c);
    return json(200, {
      exam: {
        examId: exam.id,
        questions: exam.questions.length,
        corrected: exam.questions.filter((q) => q.state === 'corrected').length,
        steps: [...new Set(exam.questions.map((q) => q.step))].map((s) => ({
          step: s,
          instruction: steps.get(s)!.instruction,
          questions: exam.questions.filter((q) => q.step === s).length,
        })),
        leftOut: exam.leftOut,
      },
      policy: await readExamPolicy(c),
      models: latestPapers(exams).map(({ results: _r, ...p }) => ({ ...p, sameExam: p.examId === exam.id })),
      runs: exams.map((r) => ({ ...r, papers: r.papers.map(({ results: _r, ...p }) => p) })),
      note: 'Answers approved with a whole run were given by the model of the day, so that model scores high on them; the corrected ones are where it was wrong.',
    });
  });

  router.post(`${base}/model-exams`, async (req) => {
    const w = await may(req, 'author', 'examine models on the workspace’s own answers');
    const b = await body(req);
    const given = b['models'];
    if (!Array.isArray(given) || given.length === 0 || given.length > EXAM_LIMITS.models)
      return bad(`"models" lists 1 to ${EXAM_LIMITS.models} models, each { provider, model }`);
    const models = given.map((m: unknown) => {
      const o = (typeof m === 'object' && m !== null ? m : {}) as Record<string, unknown>;
      const provider = o['provider'];
      const model = o['model'];
      if (
        typeof provider !== 'string' ||
        !/^[a-z][a-z0-9-]{1,40}$/.test(provider) ||
        typeof model !== 'string' ||
        !/^[A-Za-z0-9][\w.:/@-]{0,127}$/.test(model)
      )
        return bad('each model is { provider, model }');
      return { provider, model };
    });
    if (new Set(models.map((m) => `${m.provider}/${m.model}`)).size !== models.length) bad('a model is listed twice');
    const run = await startExam({ workspace: w, dataConfig, env, providerFor }, { models, by: callerIdentityId(req) });
    await recordAudit(req, w, dataConfig, {
      event: 'model_exam.started',
      result: 'succeeded',
      target: { kind: 'model-exam', id: run.examRunId },
      detail: { questions: run.questions, models: models.length, providers: [...new Set(models.map((m) => m.provider))].join(',') },
    });
    return json(202, { run });
  });

  router.get(`${base}/model-exams/:examRunId`, async (req) => {
    const w = await may(req, 'read');
    const run = await readExam({ workspace: w, dataConfig }, req.params['examRunId'] ?? '');
    if (run === undefined) throw new NotFoundError('no such exam run');
    return json(200, { run });
  });

  router.add('PUT', `${base}/model-exams/policy`, async (req) => {
    const w = await may(req, 'manage', 'set what a model must pass');
    const b = await body(req);
    const c = { workspace: w, dataConfig };
    const cur = await readExamPolicy(c);
    for (const k of Object.keys(b)) if (!['passMark', 'minQuestions', 'required'].includes(k)) bad(`unknown field "${k.slice(0, 40)}"`);
    const passMark = b['passMark'] ?? cur.passMark;
    const minQuestions = b['minQuestions'] ?? cur.minQuestions;
    const required = b['required'] ?? cur.required;
    if (typeof passMark !== 'number' || !(passMark >= 0.5 && passMark <= 1)) return bad('"passMark" is a share from 0.5 to 1');
    if (typeof minQuestions !== 'number' || !Number.isInteger(minQuestions) || minQuestions < 5 || minQuestions > EXAM_LIMITS.questions)
      return bad(`"minQuestions" is a whole number from 5 to ${EXAM_LIMITS.questions}`);
    if (typeof required !== 'boolean') return bad('"required" is true or false');
    const policy = { passMark, minQuestions, required };
    await writeExamPolicy(c, policy);
    await recordAudit(req, w, dataConfig, {
      event: 'model_exam.policy_set',
      result: 'succeeded',
      target: { kind: 'workspace', id: w.workspaceId },
      detail: { passMark, minQuestions, required },
    });
    return json(200, { policy });
  });

  router.get(`${base}/model-independence`, async (req) => {
    const w = await may(req, 'read');
    const built = (await constructedWorkflowsStore(w, dataConfig).list()).filter((x) => x.replacedBy === undefined);
    // a workflow made from a pattern or a pack runs on rules; a layout it does not know is a question for a person
    const installed = await extensionStore(w, dataConfig).list();
    return json(
      200,
      await independenceReport({ workspace: w, dataConfig }, [
        ...built.map((x) => ({
          workflowId: x.workflowId,
          name: x.name,
          ...(x.trace.plan !== undefined ? { plan: x.trace.plan } : {}),
          ...(x.trace.capabilities !== undefined ? { uses: x.trace.capabilities.uses } : {}),
        })),
        ...installed.map((x) => ({ workflowId: x.extensionId, name: x.name })),
      ]),
    );
  });
}

const inWordsOf = (rules: readonly LearnedRule[], id: string): string => {
  const r = rules.find((x) => x.id === id);
  return r === undefined ? 'a rule you approved' : ruleInWords(r);
};
const pick = (r: LearnedRule & { covers: number; checkedOn: number }) => ({
  id: r.id,
  step: r.step,
  when: r.when,
  column: r.column,
  then: r.then,
  covers: r.covers,
  checkedOn: r.checkedOn,
});
