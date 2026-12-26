/**
 * ADR 0100 — where a workspace keeps the judgments its people stand behind.
 *
 *   judgments/runs/<runId>.json     every row a run's judgment steps answered, how, and what a person made of it. It holds the rows'
 *                                   values, so it goes when the run goes (retention `runs`) and is searched and corrected with
 *                                   everything else about a person (S3).
 *   judgments/memory/<step>.json    the answers people stand behind, by the digest of the question. No value of a question is in it.
 *   judgments/rules.json            the rules a person approved, declined, or that stopped because one of their answers was wrong.
 *
 * The decision ledger gets one record per answer (ids and counts only), which is what shows over the years how much of the work
 * still needs a model.
 */
import { randomBytes } from 'node:crypto';
import {
  lookBack,
  remember,
  stepId,
  truthOf,
  type Answer,
  type JudgedCase,
  type JudgmentStep,
  type LearnedRule,
  type Memory,
  type PastAnswer,
} from '@xo/judgments';
import { settle, type DecisionRecord, type LedgerRecord, type OutcomeRecord } from '@xo/decision-ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { decisionLedger } from '../learning/decisions.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const JUDGMENT = 'judgment';
export const RUN_ID = /^run_[0-9a-f]{8,64}$/;

export interface JudgedRun {
  readonly schema: 'xo.judged-run.v1';
  readonly runId: string;
  readonly workflowId: string;
  readonly at: string;
  readonly steps: Readonly<Record<string, JudgmentStep>>;
  readonly cases: readonly JudgedCase[];
}

interface MemoryDoc {
  readonly schema: 'xo.judgment-memory.v1';
  readonly step: JudgmentStep;
  readonly entries: Memory;
}

export type RuleState =
  | 'approved'
  | 'declined'
  /** A person corrected an answer it gave: it decides nothing until a person approves it again. */
  | 'stopped'
  /** A person switched it off. */
  | 'retired';
export interface KeptRule extends LearnedRule {
  readonly state: RuleState;
  readonly covers: number;
  readonly checkedOn: number;
  readonly decidedAt: string;
  readonly decidedBy: string;
  /** ADR 0114: a lesson taken from the firm that looks after this business. */
  readonly from?: { readonly linkId: string; readonly firm: string };
}
interface RulesDoc {
  readonly schema: 'xo.judgment-rules.v1';
  readonly rules: readonly KeptRule[];
}

type Where = { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig };
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const runKey = (runId: string): string => {
  if (!RUN_ID.test(runId)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not a run id');
  return `judgments/runs/${runId}.json`;
};
const memoryKey = (step: string): string => {
  if (!/^js_[0-9a-f]{24}$/.test(step)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not a judgment step id');
  return `judgments/memory/${step}.json`;
};
const RULES = 'judgments/rules.json';

export const readJudgedRun = (c: Where, runId: string) => readDoc<JudgedRun>(store(c), runKey(runId));
export const readMemory = async (c: Where, step: string): Promise<Memory> =>
  (await readDoc<MemoryDoc>(store(c), memoryKey(step)))?.entries ?? {};
export const memorySteps = (c: Where) => listDocs<MemoryDoc>(store(c), 'judgments/memory');
export const readRules = async (c: Where): Promise<readonly KeptRule[]> => (await readDoc<RulesDoc>(store(c), RULES))?.rules ?? [];

/** The runs kept here, newest first (at most `max`). */
export async function judgedRuns(c: Where, max = 400): Promise<JudgedRun[]> {
  return (await listDocs<JudgedRun>(store(c), 'judgments/runs')).sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
}

/** Every step the workspace has asked, with the words it asks in. */
export async function knownSteps(c: Where, runs: readonly JudgedRun[]): Promise<Map<string, JudgmentStep>> {
  const out = new Map<string, JudgmentStep>();
  for (const r of runs) for (const [id, s] of Object.entries(r.steps)) out.set(id, s);
  return out;
}

/** Adds one step's answers to a run's record (a run may have several such steps, and a step repeated after a restart is kept once). */
export async function keepJudged(
  c: Where,
  i: {
    readonly runId: string;
    readonly workflowId: string;
    readonly step: string;
    readonly shape: JudgmentStep;
    readonly cases: readonly JudgedCase[];
  },
  decisions: readonly DecisionRecord[],
): Promise<void> {
  let added = false;
  await updateDoc<JudgedRun>(store(c), c.workspace.workspaceId, runKey(i.runId), (cur) => {
    if (cur?.steps[i.step] !== undefined) return undefined;
    added = true;
    return {
      schema: 'xo.judged-run.v1',
      runId: i.runId,
      workflowId: i.workflowId,
      at: cur?.at ?? new Date().toISOString(),
      steps: { ...(cur?.steps ?? {}), [i.step]: i.shape },
      cases: [...(cur?.cases ?? []), ...i.cases],
    };
  });
  if (added) await decisionLedger(c.workspace, c.dataConfig).append(decisions);
}

const scopeOf = (step: string) => `judgment:${step}`;
export const decisionIdOf = (caseId: string) => `jd.${caseId}`;

/** What each case is in the decision ledger: a rule or a remembered answer is approved knowledge; a model's answer is a proposal. */
export function judgmentRecord(c: JudgedCase, at: string, model?: DecisionRecord['model']): DecisionRecord {
  const by = c.by;
  return {
    type: 'decision',
    id: decisionIdOf(c.id),
    at,
    kind: JUDGMENT,
    scope: scopeOf(c.step),
    subject: c.id,
    tier: by === undefined ? 'person' : by.tier === 'model' ? 'model' : 'knowledge',
    decided: by !== undefined,
    ...(by?.tier === 'rule' ? { knowledge: [by.rule] } : by?.tier === 'memory' ? { knowledge: [c.question] } : {}),
    ...(by?.tier === 'model' && model !== undefined ? { model } : {}),
    fingerprint: c.question,
  };
}

async function learn(c: Where, run: JudgedRun, cases: readonly JudgedCase[]): Promise<void> {
  const by = new Map<string, JudgedCase[]>();
  for (const x of cases) by.set(x.step, [...(by.get(x.step) ?? []), x]);
  for (const [step, list] of by) {
    const shape = run.steps[step];
    if (shape === undefined) continue;
    await updateDoc<MemoryDoc>(store(c), c.workspace.workspaceId, memoryKey(step), (cur) => ({
      schema: 'xo.judgment-memory.v1',
      step: shape,
      entries: remember(cur?.entries ?? {}, list),
    }));
  }
}

const outcomeOf = (x: JudgedCase, at: string, how: 'confirmed' | 'corrected'): OutcomeRecord => ({
  type: 'outcome',
  id: `jo.${x.id}.${Date.parse(at)}.${randomBytes(4).toString('hex')}`,
  at,
  decision: decisionIdOf(x.id),
  outcome: how,
  ...(how === 'corrected' ? { answer: 'corrected' } : {}),
  compiled: x.question,
});

/** A person approved the run: every answer in it nobody has corrected is now the business's own. Returns how many. */
export async function approveJudged(c: Where, runId: string, by: string, at: string): Promise<number> {
  if (!RUN_ID.test(runId)) return 0;
  let changed: JudgedCase[] = [];
  const run = await updateDoc<JudgedRun>(store(c), c.workspace.workspaceId, runKey(runId), (cur) => {
    if (cur === undefined) return undefined;
    changed = [];
    const cases = cur.cases.map((x) => {
      if (x.state !== 'open' || Object.keys(x.answer).length === 0) return x;
      const next: JudgedCase = { ...x, state: 'approved', settledAt: at, settledBy: by };
      changed.push(next);
      return next;
    });
    return changed.length === 0 ? undefined : { ...cur, cases };
  });
  if (run === undefined || changed.length === 0) return 0;
  await learn(c, run, changed);
  await decisionLedger(c.workspace, c.dataConfig).append(changed.map((x) => outcomeOf(x, at, 'confirmed')));
  return changed.length;
}

/**
 * A person looked at one answer: it is right (`answer` absent), or this is the right one. What they say is used from the next run on;
 * the run it came from is not changed. A rule that gave a wrong answer stops at once.
 */
export async function settleCase(
  c: Where,
  runId: string,
  caseId: string,
  answer: Answer | undefined,
  by: string,
  at: string,
): Promise<{ readonly case: JudgedCase; readonly stoppedRule?: string }> {
  let settled: JudgedCase | undefined;
  const run = await updateDoc<JudgedRun>(store(c), c.workspace.workspaceId, runKey(runId), (cur) => {
    const x = cur?.cases.find((y) => y.id === caseId);
    if (cur === undefined || x === undefined) throw new NotFoundError('no such answer on this run');
    const shape = cur.steps[x.step]!;
    if (answer === undefined) {
      const truth = truthOf(x) ?? x.answer;
      if (Object.keys(truth).length === 0)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'nobody answered this one; say what the answer is');
      settled = { ...x, ...(x.state === 'corrected' ? {} : { state: 'checked' as const }), settledAt: at, settledBy: by };
    } else {
      const right: Record<string, string> = {};
      for (const k of shape.into) {
        const v = (answer[k] ?? '').trim();
        const label = shape.labels?.find((l) => l.toLowerCase() === v.toLowerCase());
        if (shape.task === 'classify' && v !== '' && label === undefined)
          throw new XoError(ErrorCode.INVALID_ARGUMENT, `"${k}" must be one of: ${(shape.labels ?? []).join(', ')}`);
        right[k] = label ?? v;
      }
      settled = { ...x, state: 'corrected', right, settledAt: at, settledBy: by };
    }
    return { ...cur, cases: cur.cases.map((y) => (y.id === caseId ? settled! : y)) };
  });
  const x = settled!;
  await learn(c, run!, [x]);
  await decisionLedger(c.workspace, c.dataConfig).append([outcomeOf(x, at, answer === undefined ? 'confirmed' : 'corrected')]);
  if (answer === undefined || x.by?.tier !== 'rule') return { case: x };
  const rule = x.by.rule;
  let stopped = false;
  await updateRules(c, (rules) =>
    rules.map((r) => {
      if (r.id !== rule || r.state !== 'approved') return r;
      stopped = true;
      return { ...r, state: 'stopped', decidedAt: at, decidedBy: by };
    }),
  );
  return { case: x, ...(stopped ? { stoppedRule: rule } : {}) };
}

export async function updateRules(c: Where, compute: (rules: readonly KeptRule[]) => readonly KeptRule[]): Promise<readonly KeptRule[]> {
  const doc = await updateDoc<RulesDoc>(store(c), c.workspace.workspaceId, RULES, (cur) => ({
    schema: 'xo.judgment-rules.v1',
    rules: compute(cur?.rules ?? []),
  }));
  return doc?.rules ?? [];
}

export interface MonthOfJudgments {
  readonly month: string;
  readonly judgments: number;
  readonly byModel: number;
  readonly byYou: number;
  readonly unanswered: number;
  /** Of `judgments`, the share a model was needed for (0 to 1). */
  readonly modelShare: number;
}

/** How much of the judging still needed a model, month by month, from the decision ledger (kept for years). */
export function judgmentMonths(records: readonly LedgerRecord[]): MonthOfJudgments[] {
  const by = new Map<string, { m: number; y: number; u: number }>();
  for (const s of settle(records)) {
    const d = s.decision;
    if (d.kind !== JUDGMENT) continue;
    const e = by.get(d.at.slice(0, 7)) ?? { m: 0, y: 0, u: 0 };
    if (!d.decided) e.u++;
    else if (d.tier === 'model') e.m++;
    else e.y++;
    by.set(d.at.slice(0, 7), e);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, e]) => {
      const n = e.m + e.y + e.u;
      return { month, judgments: n, byModel: e.m, byYou: e.y, unanswered: e.u, modelShare: Math.round(((e.m + e.u) / n) * 1000) / 1000 };
    });
}

// ---- looking back (ADR 0107) ----------------------------------------------------------------------------------------------------

interface LeftDoc {
  readonly schema: 'xo.judgments-left.v1';
  /** Past answers a person said to leave as they are, newest last. */
  readonly cases: readonly { readonly caseId: string; readonly at: string; readonly by: string }[];
}
const LEFT = 'judgments/left-as-is.json';
const LEFT_KEPT = 5000;

/** Past answers that disagree with what people settled since. Only runs still kept here can be looked at. */
export async function pastToPutRight(c: Where): Promise<{ readonly found: PastAnswer[]; readonly runs: readonly JudgedRun[] }> {
  const [runs, memory, rules, left] = await Promise.all([judgedRuns(c), memorySteps(c), readRules(c), readDoc<LeftDoc>(store(c), LEFT)]);
  const found = lookBack(
    runs,
    new Map(memory.map((m) => [stepId(m.step), m.entries])),
    rules.filter((r) => r.state === 'approved'),
    new Set((left?.cases ?? []).map((x) => x.caseId)),
  );
  return { found, runs };
}

/** Records that these past answers were wrong, with what is right now. What a run already did is not changed. */
export async function putPastRight(c: Where, wanted: ReadonlySet<string>, by: string, at: string): Promise<number> {
  const { found } = await pastToPutRight(c);
  const byRun = new Map<string, Map<string, Answer>>();
  for (const f of found)
    if (wanted.has(f.caseId)) byRun.set(f.runId, (byRun.get(f.runId) ?? new Map<string, Answer>()).set(f.caseId, f.now));
  let n = 0;
  for (const [runId, right] of byRun) {
    let changed: JudgedCase[] = [];
    const run = await updateDoc<JudgedRun>(store(c), c.workspace.workspaceId, runKey(runId), (cur) => {
      if (cur === undefined) return undefined;
      changed = [];
      const cases = cur.cases.map((x) => {
        // one a person looked at in the meantime is theirs
        if (!right.has(x.id) || (x.state !== 'open' && x.state !== 'approved')) return x;
        const next: JudgedCase = { ...x, state: 'corrected', right: right.get(x.id)!, settledAt: at, settledBy: by };
        changed.push(next);
        return next;
      });
      return changed.length === 0 ? undefined : { ...cur, cases };
    });
    if (run === undefined || changed.length === 0) continue;
    n += changed.length;
    await learn(c, run, changed);
    await decisionLedger(c.workspace, c.dataConfig).append(changed.map((x) => outcomeOf(x, at, 'corrected')));
  }
  return n;
}

/** These past answers stay as they are, and are not shown again. */
export async function leavePast(c: Where, caseIds: ReadonlySet<string>, by: string, at: string): Promise<number> {
  const { found } = await pastToPutRight(c);
  const leave = found.filter((f) => caseIds.has(f.caseId));
  if (leave.length === 0) return 0;
  await updateDoc<LeftDoc>(store(c), c.workspace.workspaceId, LEFT, (cur) => ({
    schema: 'xo.judgments-left.v1',
    cases: [...(cur?.cases ?? []), ...leave.map((f) => ({ caseId: f.caseId, at, by }))].slice(-LEFT_KEPT),
  }));
  return leave.length;
}
