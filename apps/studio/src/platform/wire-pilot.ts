/** E4: a desk's pilot — the team's baseline, what people recorded, the survey, and the report against the baseline. */
import { arr, num, obj, str } from './wire';
import { parseScorecard, type CriterionView } from './wire-desk';

export interface PilotBaselineView {
  readonly from: string;
  readonly to: string;
  readonly source: string;
  readonly monthEndHours: number;
  readonly daysToClose: number;
  readonly errorsCaught: number;
  readonly errorsMade: number;
  readonly unexplainedBalance?: number;
  readonly dsoDays?: number;
  readonly hourlyCost?: number;
  readonly by: string;
  readonly at: string;
}

export interface PilotEntryView {
  readonly kind: string;
  readonly at: string;
  readonly by: string;
  readonly period?: string;
  /** In words, for the list of what was recorded. */
  readonly words: string;
}

export interface PilotView {
  readonly baseline: PilotBaselineView | null;
  readonly versions: number;
  readonly entries: readonly PilotEntryView[];
  readonly reports: number;
  readonly satisfaction: {
    readonly answers: number;
    readonly mean: number | null;
    readonly mine: { readonly score: number; readonly comment?: string } | null;
  };
}

export interface ComparisonView {
  readonly measure: string;
  readonly unit: string;
  readonly baseline?: number;
  readonly measured?: number;
  readonly change?: number;
  readonly better: boolean | null;
  readonly basis: string;
}

export type ExitDecision = 'convert' | 'extend' | 'stop' | 'not_decided';

export interface PilotReportView {
  readonly from: string;
  readonly to: string;
  readonly hasBaseline: boolean;
  readonly comparison: readonly ComparisonView[];
  readonly criteria: readonly CriterionView[];
  readonly mustMet: number;
  readonly mustFailed: number;
  readonly mustNotMeasured: number;
  readonly shouldMissed: number;
  readonly exit: { readonly decision: ExitDecision; readonly why: string; readonly rule: string };
  readonly toRecord: readonly string[];
}

const optNum = (v: unknown, at: string): number | undefined => (v === undefined || v === null ? undefined : num(v, at));
const n = (k: string, v: number | undefined) => (v === undefined ? {} : { [k]: v });

function parseBaselineView(v: unknown): PilotBaselineView {
  const b = obj(v, 'baseline');
  return {
    from: str(b['from'], 'baseline.from'),
    to: str(b['to'], 'baseline.to'),
    source: str(b['source'], 'baseline.source'),
    monthEndHours: num(b['monthEndHours'], 'baseline.monthEndHours'),
    daysToClose: num(b['daysToClose'], 'baseline.daysToClose'),
    errorsCaught: num(b['errorsCaught'], 'baseline.errorsCaught'),
    errorsMade: num(b['errorsMade'], 'baseline.errorsMade'),
    ...n('unexplainedBalance', optNum(b['unexplainedBalance'], 'baseline.unexplainedBalance')),
    ...n('dsoDays', optNum(b['dsoDays'], 'baseline.dsoDays')),
    ...n('hourlyCost', optNum(b['hourlyCost'], 'baseline.hourlyCost')),
    by: str(b['by'], 'baseline.by'),
    at: str(b['at'], 'baseline.at'),
  };
}

function entryWords(e: Record<string, unknown>): string {
  switch (e['kind']) {
    case 'time':
      return `${String(e['hours'])} hours on ${String(e['period'])}${typeof e['note'] === 'string' ? ` (${e['note']})` : ''}`;
    case 'month_closed':
      return `${String(e['period'])} closed on ${String(e['closedOn'])}`;
    case 'running_cost':
      return `Running cost for ${String(e['period'])}: ${String(e['amount'])}`;
    case 'evaluation':
      return e['measure'] === 'field_accuracy'
        ? `Labelled month ${String(e['period'])}: ${String(e['right'])} of ${String(e['checked'])} fields read right, ${String(e['missesReported'])} misses reported`
        : `Labelled month ${String(e['period'])}: ${String(e['falseMatches'])} false of ${String(e['matches'])} matches`;
    case 'core_check':
      return `Release check at ${String(e['commit']).slice(0, 12)}: ${e['passed'] === true ? 'nothing made for this customer in the core' : 'the core was changed for this customer'}`;
    default:
      return String(e['kind']);
  }
}

export function parsePilot(v: unknown): PilotView {
  const b = obj(v, 'body');
  const s = obj(b['satisfaction'], 'satisfaction');
  const mine = s['mine'] === null || s['mine'] === undefined ? null : obj(s['mine'], 'satisfaction.mine');
  return {
    baseline: b['baseline'] === null || b['baseline'] === undefined ? null : parseBaselineView(b['baseline']),
    versions: arr(b['baselines'] ?? [], 'baselines').length,
    entries: arr(b['entries'] ?? [], 'entries').map((x, i) => {
      const e = obj(x, `entries[${i}]`);
      return {
        kind: str(e['kind'], `entries[${i}].kind`),
        at: str(e['at'], `entries[${i}].at`),
        by: str(e['by'], `entries[${i}].by`),
        ...(typeof e['period'] === 'string' ? { period: e['period'] } : {}),
        words: entryWords(e),
      };
    }),
    reports: arr(b['reports'] ?? [], 'reports').length,
    satisfaction: {
      answers: num(s['answers'], 'satisfaction.answers'),
      mean: optNum(s['mean'], 'satisfaction.mean') ?? null,
      mine:
        mine === null
          ? null
          : {
              score: num(mine['score'], 'satisfaction.mine.score'),
              ...(typeof mine['comment'] === 'string' ? { comment: mine['comment'] } : {}),
            },
    },
  };
}

const EXITS: readonly ExitDecision[] = ['convert', 'extend', 'stop', 'not_decided'];

export function parsePilotReport(v: unknown): PilotReportView {
  const b = obj(v, 'body');
  const card = parseScorecard(b);
  const s = obj(b['summary'], 'summary');
  const exit = obj(b['exit'], 'exit');
  const decision = str(exit['decision'], 'exit.decision') as ExitDecision;
  return {
    from: card.from,
    to: card.to,
    hasBaseline: b['baseline'] !== null && b['baseline'] !== undefined,
    comparison: arr(b['comparison'] ?? [], 'comparison').map((x, i) => {
      const c = obj(x, `comparison[${i}]`);
      const better = c['better'];
      return {
        measure: str(c['measure'], 'measure'),
        unit: str(c['unit'], 'unit'),
        ...n('baseline', optNum(c['baseline'], 'baseline')),
        ...n('measured', optNum(c['measured'], 'measured')),
        ...n('change', optNum(c['change'], 'change')),
        better: better === true ? true : better === false ? false : null,
        basis: str(c['basis'], 'basis'),
      };
    }),
    criteria: card.criteria,
    mustMet: card.mustMet,
    mustFailed: card.mustFailed,
    mustNotMeasured: card.mustNotMeasured,
    shouldMissed: num(s['shouldMissed'], 'summary.shouldMissed'),
    exit: {
      decision: EXITS.includes(decision) ? decision : 'not_decided',
      why: str(exit['why'], 'exit.why'),
      rule: str(exit['rule'], 'exit.rule'),
    },
    toRecord: arr(b['toRecord'] ?? [], 'toRecord').map((x, i) => str(x, `toRecord[${i}]`)),
  };
}
