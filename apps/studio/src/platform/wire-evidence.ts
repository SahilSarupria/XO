/**
 * What a generated run can prove about itself (ADR 0048, RX-1b/e), and what a workflow's runs teach (G-7, ADR 0058; UW-15,
 * ADR 0044): the plain explanation of each step, what the run was bound to when it was admitted, a check that its journal still
 * replays to the same outcome under the same definition, the corrections people keep making, and how often it needs a person.
 */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';

export function parseExplanation(v: unknown): { text: string } {
  return { text: str(obj(v, 'body')['text'], 'text') };
}

export interface RunManifestView {
  readonly admittedAt: string;
  readonly workflowName: string;
  readonly certificateId: string;
  readonly componentSha256: string;
  readonly inputDigest: string;
  readonly knowledgeStateId?: string;
  readonly packs: readonly { readonly namespace: string; readonly version: string }[];
  readonly initiator: string;
  /** False when the stored manifest no longer matches its digest: it was changed after the run was admitted. */
  readonly digestOk: boolean;
}
export function parseRunManifest(v: unknown): RunManifestView {
  const o = obj(v, 'body');
  const m = obj(o['manifest'], 'manifest');
  const k = m['knowledge'] === undefined ? undefined : obj(m['knowledge'], 'manifest.knowledge');
  const stateId = k !== undefined ? optStr(k['stateId'], 'manifest.knowledge.stateId') : undefined;
  const init = obj(m['initiator'], 'manifest.initiator');
  return {
    admittedAt: str(m['admittedAt'], 'manifest.admittedAt'),
    workflowName: str(m['workflowName'], 'manifest.workflowName'),
    certificateId: str(obj(m['certificate'], 'manifest.certificate')['certificateId'], 'manifest.certificate.certificateId'),
    componentSha256: str(m['componentSha256'], 'manifest.componentSha256'),
    inputDigest: str(m['inputDigest'], 'manifest.inputDigest'),
    ...(stateId !== undefined ? { knowledgeStateId: stateId } : {}),
    packs: arr(m['packs'] ?? [], 'manifest.packs').map((x, i) => {
      const p = obj(x, `manifest.packs[${i}]`);
      return {
        namespace: str(p['namespace'], `manifest.packs[${i}].namespace`),
        version: str(p['version'], `manifest.packs[${i}].version`),
      };
    }),
    initiator: `${str(init['kind'], 'manifest.initiator.kind')}:${str(init['id'], 'manifest.initiator.id')}`,
    digestOk: bool(o['digestOk'], 'digestOk'),
  };
}

export interface RunReplayView {
  readonly reproducible: boolean;
  readonly reasons: readonly string[];
  readonly journalEntries: number;
  readonly state: string;
  readonly steps: readonly { readonly step: string; readonly state: string; readonly attempts: number }[];
}
export function parseRunReplay(v: unknown): RunReplayView {
  const o = obj(v, 'body');
  const r = obj(o['replayed'], 'replayed');
  return {
    reproducible: bool(o['reproducible'], 'reproducible'),
    reasons: strArr(o['reasons'] ?? [], 'reasons'),
    journalEntries: num(o['journalEntries'], 'journalEntries'),
    state: str(r['state'], 'replayed.state'),
    steps: arr(r['steps'] ?? [], 'replayed.steps').map((x, i) => {
      const s = obj(x, `replayed.steps[${i}]`);
      return {
        step: str(s['step'], `replayed.steps[${i}].step`),
        state: str(s['state'], `replayed.steps[${i}].state`),
        attempts: num(s['attempts'] ?? 0, `replayed.steps[${i}].attempts`),
      };
    }),
  };
}

type Scalar = string | number | boolean | null;
const scalar = (v: unknown, path: string): Scalar => {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  throw new Error(`${path}: not a scalar`);
};
export interface InsightView {
  readonly insightId: string;
  readonly field: string;
  readonly from: Scalar;
  readonly to: Scalar;
  readonly corrections: number;
  readonly runs: number;
  readonly records: number;
  readonly people: number;
  readonly conflicting: number;
  readonly contradicted: number;
  /** Seen by enough runs, records and people, without contradiction, to propose as a rule. */
  readonly independent: boolean;
  readonly reasons: readonly string[];
}
export interface InsightsView {
  readonly minimum: { readonly runs: number; readonly records: number };
  readonly insights: readonly InsightView[];
}
export function parseInsights(v: unknown): InsightsView {
  const o = obj(v, 'body');
  const m = obj(o['minimum'], 'minimum');
  return {
    minimum: { runs: num(m['runs'], 'minimum.runs'), records: num(m['records'], 'minimum.records') },
    insights: arr(o['insights'], 'insights').map((x, i) => {
      const n = obj(x, `insights[${i}]`);
      const e = obj(n['evidence'], `insights[${i}].evidence`);
      return {
        insightId: str(n['insightId'], `insights[${i}].insightId`),
        field: str(n['field'], `insights[${i}].field`),
        from: scalar(n['from'], `insights[${i}].from`),
        to: scalar(n['to'], `insights[${i}].to`),
        corrections: num(e['corrections'], `insights[${i}].evidence.corrections`),
        runs: num(e['runs'], `insights[${i}].evidence.runs`),
        records: num(e['records'], `insights[${i}].evidence.records`),
        people: num(e['people'], `insights[${i}].evidence.people`),
        conflicting: num(n['conflicting'] ?? 0, `insights[${i}].conflicting`),
        contradicted: num(n['contradicted'] ?? 0, `insights[${i}].contradicted`),
        independent: bool(n['independent'], `insights[${i}].independent`),
        reasons: strArr(n['reasons'] ?? [], `insights[${i}].reasons`),
      };
    }),
  };
}
export function parseProposedInsight(v: unknown): { changeSetId: string } {
  return { changeSetId: str(obj(obj(v, 'body')['changeSet'], 'changeSet')['changeSetId'], 'changeSet.changeSetId') };
}

export interface ExceptionsView {
  readonly windowDays: number;
  readonly runs: number;
  readonly runsNeedingPerson: number;
  readonly runRate: number | null;
  readonly items: number;
  readonly itemsNeedingPerson: number;
  readonly itemRate: number | null;
  readonly queue: readonly {
    readonly runId: string;
    readonly kind: 'approval' | 'escalation';
    readonly step: string;
    readonly at: string;
  }[];
}
export function parseExceptions(v: unknown): ExceptionsView {
  const o = obj(v, 'body');
  const s = obj(o['stats'], 'stats');
  const rate = (x: unknown, p: string) => (x === null ? null : num(x, p));
  return {
    windowDays: num(s['windowDays'], 'stats.windowDays'),
    runs: num(s['runs'], 'stats.runs'),
    runsNeedingPerson: num(s['runsNeedingPerson'], 'stats.runsNeedingPerson'),
    runRate: rate(s['runRate'], 'stats.runRate'),
    items: num(s['items'], 'stats.items'),
    itemsNeedingPerson: num(s['itemsNeedingPerson'], 'stats.itemsNeedingPerson'),
    itemRate: rate(s['itemRate'], 'stats.itemRate'),
    queue: arr(o['queue'], 'queue').map((x, i) => {
      const q = obj(x, `queue[${i}]`);
      const kind = str(q['kind'], `queue[${i}].kind`);
      return {
        runId: str(q['runId'], `queue[${i}].runId`),
        kind: kind === 'escalation' ? 'escalation' : 'approval',
        step: str(q['step'], `queue[${i}].step`),
        at: str(q['at'], `queue[${i}].at`),
      };
    }),
  };
}
