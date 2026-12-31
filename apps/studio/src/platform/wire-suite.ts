/**
 * X3 — an XO's own test suite, run on the workspace's model with the XO and without it (`…/library/packages/{id}/suite-runs`).
 * A summary is what the Library shows next to an XO; a run is every task with both answers.
 */
import { arr, bool, num, obj, str } from './wire';

export type SuiteRunStatus = 'running' | 'finished' | 'stopped' | 'failed';
const STATUSES: readonly SuiteRunStatus[] = ['running', 'finished', 'stopped', 'failed'];

export interface SuiteRunSummary {
  readonly runId: string;
  readonly status: SuiteRunStatus;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  /** provider/model */
  readonly model: string;
  readonly progress: { readonly done: number; readonly of: number };
  /** Finished, every task asked. */
  readonly complete: boolean;
  /** Tasks both ways answered, not already in the XO: what the percentages are of. */
  readonly scored: number;
  readonly withXo: number | null;
  readonly alone: number | null;
  readonly reproduced: { readonly sameAnswers: number; readonly of: number; readonly sameScores: boolean } | null;
  /** Why a run stopped early or failed. */
  readonly why: string | null;
}

const optNum = (v: unknown, p: string): number | null => (v === null || v === undefined ? null : num(v, p));
const optText = (v: unknown, p: string): string | null => (v === null || v === undefined ? null : str(v, p));

function status(v: unknown, p: string): SuiteRunStatus {
  const s = str(v, p);
  return (STATUSES as readonly string[]).includes(s) ? (s as SuiteRunStatus) : 'failed';
}

export function parseSuiteRunSummary(v: unknown, p = 'run'): SuiteRunSummary {
  const o = obj(v, p);
  const pr = obj(o['progress'], `${p}.progress`);
  const rp = o['reproduced'];
  return {
    runId: str(o['runId'], `${p}.runId`),
    status: status(o['status'], `${p}.status`),
    startedAt: str(o['startedAt'], `${p}.startedAt`),
    finishedAt: optText(o['finishedAt'], `${p}.finishedAt`),
    model: str(o['model'], `${p}.model`),
    progress: { done: num(pr['done'], `${p}.progress.done`), of: num(pr['of'], `${p}.progress.of`) },
    complete: bool(o['complete'], `${p}.complete`),
    scored: num(o['scored'], `${p}.scored`),
    withXo: optNum(o['withXo'], `${p}.withXo`),
    alone: optNum(o['alone'], `${p}.alone`),
    reproduced:
      rp === null || rp === undefined
        ? null
        : (() => {
            const r = obj(rp, `${p}.reproduced`);
            return {
              sameAnswers: num(r['sameAnswers'], `${p}.reproduced.sameAnswers`),
              of: num(r['of'], `${p}.reproduced.of`),
              sameScores: bool(r['sameScores'], `${p}.reproduced.sameScores`),
            };
          })(),
    why: optText(o['why'], `${p}.why`),
  };
}

/** A summary that may be absent (`null` in the body). */
export function parseOptionalSuiteRunSummary(v: unknown, p: string): SuiteRunSummary | null {
  return v === null || v === undefined ? null : parseSuiteRunSummary(v, p);
}

export function parseSuiteRunList(v: unknown): SuiteRunSummary[] {
  return arr(obj(v, 'body')['runs'], 'runs').map((r, i) => parseSuiteRunSummary(r, `runs[${i}]`));
}

export function parseSuiteRunStarted(v: unknown): { readonly run: SuiteRunSummary; readonly note: string } {
  const o = obj(v, 'body');
  return { run: parseSuiteRunSummary(o['run'], 'run'), note: str(o['note'], 'note') };
}

export interface SuiteArm {
  readonly correct: boolean | null;
  readonly fields: { readonly right: number; readonly of: number } | null;
  /** What happened when it was not a plain answer: held back by the XO's rules, unreadable, or the call failed. */
  readonly note: string | null;
  readonly failed: boolean;
}

export interface SuiteTaskResult {
  readonly id: string;
  readonly category: string;
  readonly alone: SuiteArm;
  readonly withXo: SuiteArm;
  readonly seen: boolean;
}

export interface SuiteRunDetail {
  readonly summary: SuiteRunSummary;
  readonly suiteName: string | null;
  readonly methodology: string | null;
  readonly tasks: number;
  readonly asked: number;
  readonly unusable: number;
  readonly results: readonly SuiteTaskResult[];
  readonly notScored: readonly { readonly id: string; readonly why: string }[];
  readonly byCategory: readonly { readonly category: string; readonly scored: number; readonly alone: number; readonly withXo: number }[];
  /** X13: the XO's weight adapter for this model, applied (`appliedAs`) or not and why (older runs, or none: null). */
  readonly adapter: {
    readonly id: string;
    readonly baseModel: string;
    readonly appliedAs: string | null;
    readonly notApplied: string | null;
  } | null;
}

function parseArm(v: unknown, p: string): SuiteArm {
  const o = obj(v, p);
  const f = o['fields'];
  const fo = f === undefined || f === null ? undefined : obj(f, `${p}.fields`);
  const note =
    typeof o['withheld'] === 'string'
      ? `held back by the XO’s rules: ${o['withheld']}`
      : o['unreadable'] === true
        ? 'the reply was not an answer in the shape asked'
        : typeof o['error'] === 'string'
          ? o['error']
          : null;
  return {
    correct: typeof o['correct'] === 'boolean' ? o['correct'] : null,
    fields: fo === undefined ? null : { right: num(fo['right'], `${p}.fields.right`), of: num(fo['of'], `${p}.fields.of`) },
    note,
    failed: typeof o['error'] === 'string',
  };
}

/** One run in full (GET …/suite-runs/{runId}), summarised the way the list summarises it. */
export function parseSuiteRunDetail(v: unknown): SuiteRunDetail {
  const r = obj(obj(v, 'body')['run'], 'run');
  const suite = obj(r['suite'], 'run.suite');
  const model = obj(r['model'], 'run.model');
  const scores = r['scores'] === undefined || r['scores'] === null ? undefined : obj(r['scores'], 'run.scores');
  const arm = (k: 'alone' | 'withXo') => (scores === undefined ? undefined : obj(scores[k], `run.scores.${k}`));
  const rp = r['reproduced'] === undefined || r['reproduced'] === null ? undefined : obj(r['reproduced'], 'run.reproduced');
  const summary: SuiteRunSummary = {
    runId: str(r['runId'], 'run.runId'),
    status: status(r['status'], 'run.status'),
    startedAt: str(r['startedAt'], 'run.startedAt'),
    finishedAt: optText(r['finishedAt'], 'run.finishedAt'),
    model: `${str(model['provider'], 'run.model.provider')}/${str(model['model'], 'run.model.model')}`,
    progress: (() => {
      const pr = obj(r['progress'], 'run.progress');
      return { done: num(pr['done'], 'run.progress.done'), of: num(pr['of'], 'run.progress.of') };
    })(),
    complete: r['status'] === 'finished' && r['stoppedBecause'] === undefined,
    scored: scores === undefined ? 0 : num(scores['scored'], 'run.scores.scored'),
    withXo: optNum(arm('withXo')?.['percent'], 'run.scores.withXo.percent'),
    alone: optNum(arm('alone')?.['percent'], 'run.scores.alone.percent'),
    reproduced:
      rp === undefined
        ? null
        : {
            sameAnswers: num(rp['sameAnswers'], 'run.reproduced.sameAnswers'),
            of: num(rp['of'], 'run.reproduced.of'),
            sameScores: bool(rp['sameScores'], 'run.reproduced.sameScores'),
          },
    why: optText(r['stoppedBecause'] ?? r['failedBecause'], 'run.why'),
  };
  const cats = scores === undefined ? {} : obj(scores['byCategory'], 'run.scores.byCategory');
  const ad = model['adapter'] === undefined || model['adapter'] === null ? undefined : obj(model['adapter'], 'run.model.adapter');
  return {
    summary,
    adapter:
      ad === undefined
        ? null
        : {
            id: str(ad['id'], 'run.model.adapter.id'),
            baseModel: str(ad['baseModel'], 'run.model.adapter.baseModel'),
            appliedAs: optText(ad['as'], 'run.model.adapter.as'),
            notApplied: optText(ad['notApplied'], 'run.model.adapter.notApplied'),
          },
    suiteName: optText(suite['name'], 'run.suite.name'),
    methodology: optText(suite['methodology'], 'run.suite.methodology'),
    tasks: num(suite['tasks'], 'run.suite.tasks'),
    asked: num(suite['asked'], 'run.suite.asked'),
    unusable: num(suite['unusable'], 'run.suite.unusable'),
    results: arr(r['results'], 'run.results').map((x, i) => {
      const p = `run.results[${i}]`;
      const o = obj(x, p);
      return {
        id: str(o['id'], `${p}.id`),
        category: str(o['category'], `${p}.category`),
        alone: parseArm(o['alone'], `${p}.alone`),
        withXo: parseArm(o['withXo'], `${p}.withXo`),
        seen: o['seen'] === true,
      };
    }),
    notScored:
      scores === undefined
        ? []
        : arr(scores['notScored'], 'run.scores.notScored').map((x, i) => {
            const o = obj(x, `run.scores.notScored[${i}]`);
            return { id: str(o['id'], `run.scores.notScored[${i}].id`), why: str(o['why'], `run.scores.notScored[${i}].why`) };
          }),
    byCategory: Object.entries(cats).map(([category, c]) => {
      const o = obj(c, `run.scores.byCategory.${category}`);
      return {
        category,
        scored: num(o['scored'], `${category}.scored`),
        alone: num(o['alone'], `${category}.alone`),
        withXo: num(o['withXo'], `${category}.withXo`),
      };
    }),
  };
}
