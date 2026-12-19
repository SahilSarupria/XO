/**
 * G-5 — "Understand my business", as Studio reads it: the processes XO read from the workspace's documents (steps, who does them,
 * what they touch, how often), the automation candidates ranked from them with their reasons, and what was not looked at. A
 * candidate is a question, never a workflow: composing it goes through the one compose path. G-5b: a `decisions` candidate decides
 * each record of a table by reviewed rules, in shadow (a decision run).
 */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';
import { formatNumber } from '../domain/locale';

const numOrNull = (v: unknown, path: string): number | null => (v === null || v === undefined ? null : num(v, path));

export interface ProcessStepView {
  readonly capabilityId: string;
  readonly name: string;
  readonly understood: boolean;
  readonly who: {
    readonly role: string;
    readonly derivation: string;
    /** K16: where the role is among the organisation's own people (a team column's value, or a list of them). */
    readonly inOrganisation?: { readonly list: string; readonly column?: string; readonly value?: string; readonly people: number };
  } | null;
  readonly effect: string;
  readonly section: readonly string[];
  readonly pages: readonly number[];
}
export interface TouchView {
  readonly connectionId: string;
  readonly proposalId: string;
  readonly label: string;
  readonly status: string;
  readonly sharedWords: readonly string[];
  readonly items: number | null;
  readonly itemNoun: string | null;
  readonly cadence: { readonly perDay: number; readonly basis: string } | null;
  readonly columns: readonly string[];
  /** K16: what the organisation calls the table's records. */
  readonly thing?: string;
}
/** K16: a list or kind of documents of the organisation the process's own words name. */
export interface NamedView {
  readonly name: string;
  readonly words: readonly string[];
  /** derived | guessed | learned | confirmed */
  readonly from: string;
  /** Records in a list; files of a kind of documents. */
  readonly count: number;
  /** A kind of documents' owner list. */
  readonly belongTo?: string;
}
export interface ProcessView {
  readonly processId: string;
  readonly title: string;
  readonly sourceId: string;
  readonly steps: readonly ProcessStepView[];
  readonly people: readonly string[];
  readonly touches: readonly TouchView[];
  readonly lists: readonly NamedView[];
  readonly documentKinds: readonly NamedView[];
  readonly howOften: string;
  readonly rules?: { readonly readingId: string; readonly inputs: readonly string[] };
}
export interface CandidateView {
  readonly candidateId: string;
  readonly processId: string;
  readonly kind: 'workflow' | 'decisions';
  readonly rank: number;
  readonly title: string;
  readonly composable: boolean;
  readonly blockers: readonly string[];
  readonly actions: { readonly perDay: number | null; readonly perBatch: number; readonly basis: string };
  readonly risk: { readonly level: 'low' | 'medium' | 'high'; readonly reasons: readonly string[] };
  readonly goal: string;
  readonly decisions?: {
    readonly readingId: string;
    readonly table: { readonly connectionId: string; readonly proposalId: string; readonly label: string } | null;
    readonly columns: readonly { readonly input: string; readonly column: string | null }[];
  };
}
export interface BusinessMapView {
  readonly processes: readonly ProcessView[];
  readonly candidates: readonly CandidateView[];
  readonly unplaced: readonly { readonly connectionId: string; readonly proposalId: string; readonly label: string }[];
  readonly notScanned: readonly string[];
}

export function parseBusinessMap(v: unknown): BusinessMapView {
  const m = obj(v, 'body');
  return {
    processes: arr(m['processes'], 'processes').map((x, i) => {
      const p = obj(x, `processes[${i}]`);
      const rules = p['rules'] === undefined ? undefined : obj(p['rules'], `processes[${i}].rules`);
      const how = obj(p['howOften'], `processes[${i}].howOften`);
      return {
        processId: str(p['processId'], 'processId'),
        title: str(p['title'], 'title'),
        sourceId: str(p['sourceId'], 'sourceId'),
        steps: arr(p['steps'], 'steps').map((y, j) => {
          const s = obj(y, `steps[${j}]`);
          const who = s['who'] === null || s['who'] === undefined ? null : obj(s['who'], 'who');
          const ev = obj(s['evidence'] ?? {}, 'evidence');
          return {
            capabilityId: str(s['capabilityId'], 'capabilityId'),
            name: str(s['name'], 'name'),
            understood: bool(s['understood'], 'understood'),
            who:
              who === null
                ? null
                : {
                    role: str(who['role'], 'who.role'),
                    derivation: str(who['derivation'], 'who.derivation'),
                    ...(who['inOrganisation'] !== undefined
                      ? (() => {
                          const o = obj(who['inOrganisation'], 'who.inOrganisation');
                          const column = optStr(o['column'], 'inOrganisation.column');
                          const value = optStr(o['value'], 'inOrganisation.value');
                          return {
                            inOrganisation: {
                              list: str(o['list'], 'inOrganisation.list'),
                              ...(column !== undefined ? { column } : {}),
                              ...(value !== undefined ? { value } : {}),
                              people: num(o['people'], 'inOrganisation.people'),
                            },
                          };
                        })()
                      : {}),
                  },
            effect: str(s['effect'], 'effect'),
            section: ev['section'] === undefined ? [] : strArr(ev['section'], 'evidence.section'),
            pages: ev['pages'] === undefined ? [] : arr(ev['pages'], 'evidence.pages').map((n, k) => num(n, `pages[${k}]`)),
          };
        }),
        people: strArr(p['people'] ?? [], 'people'),
        touches: arr(p['touches'] ?? [], 'touches').map((y, j) => {
          const t = obj(y, `touches[${j}]`);
          const c = t['cadence'] === null || t['cadence'] === undefined ? null : obj(t['cadence'], 'cadence');
          return {
            connectionId: str(t['connectionId'], 'connectionId'),
            proposalId: str(t['proposalId'], 'proposalId'),
            label: str(t['label'], 'label'),
            status: str(t['status'], 'status'),
            sharedWords: strArr(t['sharedWords'] ?? [], 'sharedWords'),
            items: numOrNull(t['items'], 'items'),
            itemNoun: optStr(t['itemNoun'] ?? undefined, 'itemNoun') ?? null,
            cadence: c === null ? null : { perDay: num(c['perDay'], 'cadence.perDay'), basis: str(c['basis'], 'cadence.basis') },
            columns: t['columns'] === undefined ? [] : strArr(t['columns'], 'columns'),
            ...(t['thing'] !== undefined ? { thing: str(obj(t['thing'], 'thing')['name'], 'thing.name') } : {}),
          };
        }),
        lists: arr(p['lists'] ?? [], 'lists').map((y, j) => {
          const l = obj(y, `lists[${j}]`);
          return {
            name: str(l['name'], 'lists.name'),
            words: strArr(l['words'] ?? [], 'lists.words'),
            from: str(l['from'], 'lists.from'),
            count: num(l['records'], 'lists.records'),
          };
        }),
        documentKinds: arr(p['documentKinds'] ?? [], 'documentKinds').map((y, j) => {
          const d = obj(y, `documentKinds[${j}]`);
          const belongTo = optStr(d['belongTo'], 'documentKinds.belongTo');
          return {
            name: str(d['name'], 'documentKinds.name'),
            words: strArr(d['words'] ?? [], 'documentKinds.words'),
            from: str(d['from'], 'documentKinds.from'),
            count: num(d['files'], 'documentKinds.files'),
            ...(belongTo !== undefined ? { belongTo } : {}),
          };
        }),
        howOften: str(how['statement'], 'howOften.statement'),
        ...(rules !== undefined
          ? {
              rules: {
                readingId: str(rules['readingId'], 'rules.readingId'),
                inputs: arr(rules['inputs'] ?? [], 'rules.inputs').map((y, j) => str(obj(y, `inputs[${j}]`)['name'], 'input.name')),
              },
            }
          : {}),
      };
    }),
    candidates: arr(m['candidates'], 'candidates').map((x, i) => {
      const c = obj(x, `candidates[${i}]`);
      const a = obj(c['actions'], 'actions');
      const r = obj(c['risk'], 'risk');
      const level = str(r['level'], 'risk.level');
      const d = c['decisions'] === undefined ? undefined : obj(c['decisions'], 'decisions');
      const table = d === undefined || d['table'] === null || d['table'] === undefined ? null : obj(d['table'], 'decisions.table');
      return {
        candidateId: str(c['candidateId'], 'candidateId'),
        processId: str(c['processId'], 'processId'),
        kind: str(c['kind'], 'kind') === 'decisions' ? 'decisions' : 'workflow',
        rank: num(c['rank'], 'rank'),
        title: str(c['title'], 'title'),
        composable: bool(c['composable'], 'composable'),
        blockers: strArr(c['blockers'] ?? [], 'blockers'),
        actions: {
          perDay: numOrNull(a['perDay'], 'actions.perDay'),
          perBatch: num(a['perBatch'], 'actions.perBatch'),
          basis: str(a['basis'], 'actions.basis'),
        },
        risk: {
          level: level === 'high' ? 'high' : level === 'medium' ? 'medium' : 'low',
          reasons: strArr(r['reasons'] ?? [], 'risk.reasons'),
        },
        goal: str(obj(c['goal'], 'goal')['text'], 'goal.text'),
        ...(d !== undefined
          ? {
              decisions: {
                readingId: str(d['readingId'], 'decisions.readingId'),
                table:
                  table === null
                    ? null
                    : {
                        connectionId: str(table['connectionId'], 'table.connectionId'),
                        proposalId: str(table['proposalId'], 'table.proposalId'),
                        label: str(table['label'], 'table.label'),
                      },
                columns: arr(d['columns'] ?? [], 'decisions.columns').map((y, j) => {
                  const col = obj(y, `columns[${j}]`);
                  return { input: str(col['input'], 'input'), column: typeof col['column'] === 'string' ? col['column'] : null };
                }),
              },
            }
          : {}),
      };
    }),
    unplaced: arr(m['unplaced'] ?? [], 'unplaced').map((x, i) => {
      const u = obj(x, `unplaced[${i}]`);
      return {
        connectionId: str(u['connectionId'], 'connectionId'),
        proposalId: str(u['proposalId'], 'proposalId'),
        label: str(u['label'], 'label'),
      };
    }),
    notScanned: strArr(m['notScanned'] ?? [], 'notScanned'),
  };
}

export interface DecisionRunView {
  readonly decisionRunId: string;
  readonly table: string;
  readonly rows: number;
  readonly byDecision: Readonly<Record<string, number>>;
  readonly decisions: readonly {
    readonly row: number;
    readonly decision: string;
    readonly target: string | null;
    readonly reason: string | null;
    readonly rules: readonly string[];
    readonly missing: readonly string[];
  }[];
  readonly at: string;
}
export function parseDecisionRun(v: unknown): DecisionRunView {
  const r = obj(v, 'decisionRun');
  return {
    decisionRunId: str(r['decisionRunId'], 'decisionRunId'),
    table: str(obj(r['table'], 'table')['label'], 'table.label'),
    rows: num(r['rows'], 'rows'),
    byDecision: Object.fromEntries(
      Object.entries(obj(r['byDecision'] ?? {}, 'byDecision')).map(([k, n]) => [k, num(n, `byDecision.${k}`)]),
    ),
    decisions: arr(r['decisions'], 'decisions').map((x, i) => {
      const d = obj(x, `decisions[${i}]`);
      return {
        row: num(d['row'], 'row'),
        decision: str(d['decision'], 'decision'),
        target: typeof d['target'] === 'string' ? d['target'] : null,
        reason: typeof d['reason'] === 'string' ? d['reason'] : null,
        rules: strArr(d['rules'] ?? [], 'rules'),
        missing: d['missing'] === undefined ? [] : strArr(d['missing'], 'missing'),
      };
    }),
    at: str(r['at'], 'at'),
  };
}

/** What composing a candidate gave: a decision run (shadow), a workflow definition, or the one question the platform asks. */
export type ComposedCandidate =
  | { readonly kind: 'decisions'; readonly run: DecisionRunView }
  | { readonly kind: 'workflow'; readonly definitionId: string }
  | { readonly kind: 'question'; readonly question: string };
export function parseComposedCandidate(v: unknown): ComposedCandidate {
  const o = obj(v, 'body');
  if (o['decisionRun'] !== undefined) return { kind: 'decisions', run: parseDecisionRun(o['decisionRun']) };
  if (o['definition'] === null || o['definition'] === undefined) {
    const sel = o['selection'] === undefined ? {} : obj(o['selection'], 'selection');
    return {
      kind: 'question',
      question:
        optStr(sel['question'], 'selection.question') ?? optStr(sel['reason'], 'selection.reason') ?? 'The goal did not select a workflow.',
    };
  }
  return { kind: 'workflow', definitionId: str(obj(o['definition'], 'definition')['definitionId'], 'definition.definitionId') };
}

/** G-3b — a manual's rules as XO read them: each rule with where it came from, and the decision sentences still open. */
export interface ProposedStepView {
  readonly kind: 'gate' | 'assign' | 'finish';
  readonly when?: string;
  readonly decision?: string;
  readonly target?: string;
  readonly reason?: string;
  readonly set?: Readonly<Record<string, string>>;
  readonly amount?: string;
}
export interface ClauseProposalView {
  readonly quote: string;
  readonly facts: readonly {
    readonly name: string;
    readonly type: string;
    readonly description: string;
    readonly enum?: readonly string[];
  }[];
  readonly step: ProposedStepView;
  readonly more?: readonly ProposedStepView[];
}
export interface RuleReadingView {
  readonly readingId: string;
  readonly sourceId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly mode: string;
  readonly decisionSentences: number;
  readonly recognizedSentences: number;
  readonly acceptedFromModel: number;
  readonly open: readonly {
    readonly sentence: string;
    readonly section: string;
    readonly reasons: readonly string[];
    readonly proposal?: ClauseProposalView;
  }[];
  readonly rules: readonly {
    readonly id: string;
    readonly kind: string;
    readonly origin: string;
    readonly sentence?: string;
    readonly when?: string | null;
    readonly outcome?: { readonly decision: string; readonly target?: string; readonly reason: string };
    readonly set?: Readonly<Record<string, string>>;
  }[];
  readonly treeBuilt: boolean;
  /** What the decision reads (a shadow matching run maps each to a matcher fact). */
  readonly inputs: readonly { readonly name: string; readonly type: string }[];
  readonly heldApprovals: boolean;
  readonly treeProblems: readonly string[];
  readonly ledger: { readonly accepted: number; readonly rejected: number };
}
const strRecord = (v: unknown, path: string): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(obj(v, path)).map(([k, x]) => [k, str(x, `${path}.${k}`)]));
function parseStep(v: unknown, path: string): ProposedStepView {
  const s = obj(v, path);
  const kind = str(s['kind'], `${path}.kind`);
  return {
    kind: kind === 'assign' ? 'assign' : kind === 'finish' ? 'finish' : 'gate',
    ...(typeof s['when'] === 'string' ? { when: s['when'] } : {}),
    ...(typeof s['decision'] === 'string' ? { decision: s['decision'] } : {}),
    ...(typeof s['target'] === 'string' ? { target: s['target'] } : {}),
    ...(typeof s['reason'] === 'string' ? { reason: s['reason'] } : {}),
    ...(typeof s['amount'] === 'string' ? { amount: s['amount'] } : {}),
    ...(s['set'] !== undefined ? { set: strRecord(s['set'], `${path}.set`) } : {}),
  };
}
function parseProposal(v: unknown, path: string): ClauseProposalView {
  const p = obj(v, path);
  return {
    quote: str(p['quote'], `${path}.quote`),
    facts: arr(p['facts'] ?? [], `${path}.facts`).map((x, i) => {
      const f = obj(x, `${path}.facts[${i}]`);
      return {
        name: str(f['name'], 'fact.name'),
        type: str(f['type'], 'fact.type'),
        description: str(f['description'] ?? '', 'fact.description'),
        ...(f['enum'] !== undefined ? { enum: strArr(f['enum'], 'fact.enum') } : {}),
      };
    }),
    step: parseStep(p['step'], `${path}.step`),
    ...(p['more'] !== undefined ? { more: arr(p['more'], `${path}.more`).map((x, i) => parseStep(x, `${path}.more[${i}]`)) } : {}),
  };
}
export function parseRuleReading(v: unknown): RuleReadingView {
  const r = obj(obj(v, 'body')['reading'], 'reading');
  const ledger = obj(r['ledger'] ?? {}, 'ledger');
  return {
    readingId: str(r['readingId'], 'readingId'),
    sourceId: str(r['sourceId'], 'sourceId'),
    createdAt: str(r['createdAt'], 'createdAt'),
    updatedAt: str(r['updatedAt'], 'updatedAt'),
    mode: str(r['mode'] ?? 'local', 'mode'),
    decisionSentences: num(r['decisionSentences'] ?? 0, 'decisionSentences'),
    recognizedSentences: num(r['recognizedSentences'] ?? 0, 'recognizedSentences'),
    acceptedFromModel: num(r['acceptedFromModel'] ?? 0, 'acceptedFromModel'),
    open: arr(r['open'], 'open').map((x, i) => {
      const o = obj(x, `open[${i}]`);
      return {
        sentence: str(o['sentence'], 'sentence'),
        section: str(o['section'] ?? '', 'section'),
        reasons: strArr(o['reasons'] ?? [], 'reasons'),
        ...(o['proposal'] !== undefined ? { proposal: parseProposal(o['proposal'], `open[${i}].proposal`) } : {}),
      };
    }),
    rules: arr(r['rules'], 'rules').map((x, i) => {
      const s = obj(x, `rules[${i}]`);
      const out = s['outcome'] === undefined ? undefined : obj(s['outcome'], 'outcome');
      return {
        id: str(s['id'], 'id'),
        kind: str(s['kind'], 'kind'),
        origin: str(s['origin'] ?? 'pattern', 'origin'),
        ...(typeof s['sentence'] === 'string' ? { sentence: s['sentence'] } : {}),
        ...(s['when'] !== undefined ? { when: typeof s['when'] === 'string' ? s['when'] : null } : {}),
        ...(out !== undefined
          ? {
              outcome: {
                decision: str(out['decision'], 'outcome.decision'),
                ...(typeof out['target'] === 'string' ? { target: out['target'] } : {}),
                reason: str(out['reason'] ?? '', 'outcome.reason'),
              },
            }
          : {}),
        ...(s['set'] !== undefined ? { set: strRecord(s['set'], 'set') } : {}),
      };
    }),
    treeBuilt: bool(r['treeBuilt'], 'treeBuilt'),
    inputs: arr(r['inputs'] ?? [], 'inputs').map((x, i) => {
      const o = obj(x, `inputs[${i}]`);
      return { name: str(o['name'], 'input.name'), type: str(o['type'] ?? '', 'input.type') };
    }),
    heldApprovals: bool(r['heldApprovals'], 'heldApprovals'),
    treeProblems: strArr(r['treeProblems'] ?? [], 'treeProblems'),
    ledger: { accepted: num(ledger['accepted'] ?? 0, 'ledger.accepted'), rejected: num(ledger['rejected'] ?? 0, 'ledger.rejected') },
  };
}
export function parseRuleReadingDecided(v: unknown): {
  readonly reading: RuleReadingView;
  readonly refused: readonly { readonly sentence: string; readonly reasons: readonly string[] }[];
} {
  const o = obj(v, 'body');
  return {
    reading: parseRuleReading(v),
    refused: arr(o['refused'] ?? [], 'refused').map((x, i) => {
      const r = obj(x, `refused[${i}]`);
      return { sentence: str(r['sentence'], 'sentence'), reasons: strArr(r['reasons'] ?? [], 'reasons') };
    }),
  };
}
export interface RuleReadingSummary {
  readonly readingId: string;
  readonly sourceId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly acceptedFromModel: number;
  /** null: its source can no longer be read */
  readonly open: number | null;
}
export function parseRuleReadings(v: unknown): RuleReadingSummary[] {
  return arr(obj(v, 'body')['readings'], 'readings').map((x, i) => {
    const r = obj(x, `readings[${i}]`);
    return {
      readingId: str(r['readingId'], 'readingId'),
      sourceId: str(r['sourceId'], 'sourceId'),
      title: str(r['title'] ?? '', 'title'),
      createdAt: str(r['createdAt'], 'createdAt'),
      updatedAt: str(r['updatedAt'], 'updatedAt'),
      acceptedFromModel: num(r['acceptedFromModel'] ?? 0, 'acceptedFromModel'),
      open: r['open'] === null ? null : num(r['open'], 'open'),
    };
  });
}

/** G-8 — a shadow matching run: received rows decided by a reviewed reading's tree against expected rows; nothing is settled. */
export interface MatchingRunSummary {
  readonly runId: string;
  readonly readingId: string;
  readonly createdAt: string;
  readonly rows: number;
  readonly settled: number;
  readonly exceptions: number;
  readonly byDecision: Readonly<Record<string, number>>;
  readonly score?: {
    readonly falseMatches: number;
    readonly missedMatches: number;
    readonly settledRight: number;
    readonly labelled: number;
    readonly unlabelled: number;
  };
  readonly openExceptions: number;
}
export interface MatchingDecision {
  readonly receivedId: string;
  readonly expectedId: string | null;
  readonly decision: string;
  readonly target: string | null;
  readonly reason: string | null;
  readonly settled: boolean;
  readonly evidence: string;
  readonly date: string;
  readonly amount: number;
  readonly reference: string | null;
  readonly party: string | null;
}
export interface MatchingResolution {
  readonly action: 'settle' | 'return' | 'leave';
  readonly expectedId?: string;
  readonly note?: string;
  readonly by: string;
  readonly at: string;
}
export interface MatchingRunView extends MatchingRunSummary {
  readonly decisions: readonly MatchingDecision[];
  readonly expectedIds: readonly string[];
  readonly resolutions: Readonly<Record<string, MatchingResolution>>;
}
function parseRunSummary(r: Record<string, unknown>): MatchingRunSummary {
  const s = obj(r['summary'], 'summary');
  const sc = r['score'] === undefined ? undefined : obj(r['score'], 'score');
  return {
    runId: str(r['runId'], 'runId'),
    readingId: str(r['readingId'], 'readingId'),
    createdAt: str(r['createdAt'], 'createdAt'),
    rows: num(s['rows'], 'summary.rows'),
    settled: num(s['settled'], 'summary.settled'),
    exceptions: num(s['exceptions'], 'summary.exceptions'),
    byDecision: Object.fromEntries(Object.entries(obj(s['byDecision'] ?? {}, 'summary.byDecision')).map(([k, n]) => [k, num(n, k)])),
    ...(sc !== undefined
      ? {
          score: {
            falseMatches: num(sc['falseMatches'], 'score.falseMatches'),
            missedMatches: num(sc['missedMatches'], 'score.missedMatches'),
            settledRight: num(sc['settledRight'], 'score.settledRight'),
            labelled: num(sc['labelled'], 'score.labelled'),
            unlabelled: num(sc['unlabelled'], 'score.unlabelled'),
          },
        }
      : {}),
    openExceptions: num(r['openExceptions'], 'openExceptions'),
  };
}
export function parseMatchingRuns(v: unknown): MatchingRunSummary[] {
  return arr(obj(v, 'body')['runs'], 'runs').map((x, i) => parseRunSummary(obj(x, `runs[${i}]`)));
}
export function parseMatchingRun(v: unknown): MatchingRunView {
  const r = obj(obj(v, 'body')['run'], 'run');
  const nullable = (x: unknown) => (typeof x === 'string' ? x : null);
  return {
    ...parseRunSummary(r),
    decisions: arr(r['decisions'], 'decisions').map((x, i) => {
      const d = obj(x, `decisions[${i}]`);
      return {
        receivedId: str(d['receivedId'], 'receivedId'),
        expectedId: nullable(d['expectedId']),
        decision: str(d['decision'], 'decision'),
        target: nullable(d['target']),
        reason: nullable(d['reason']),
        settled: bool(d['settled'], 'settled'),
        evidence: str(d['evidence'] ?? '', 'evidence'),
        date: str(d['date'] ?? '', 'date'),
        amount: num(d['amount'] ?? 0, 'amount'),
        reference: nullable(d['reference']),
        party: nullable(d['party']),
      };
    }),
    expectedIds: strArr(r['expectedIds'] ?? [], 'expectedIds'),
    resolutions: Object.fromEntries(
      Object.entries(obj(r['resolutions'] ?? {}, 'resolutions')).map(([k, x]) => {
        const o = obj(x, `resolutions.${k}`);
        const action = str(o['action'], 'action');
        return [
          k,
          {
            action: action === 'settle' ? 'settle' : action === 'return' ? 'return' : 'leave',
            ...(typeof o['expectedId'] === 'string' ? { expectedId: o['expectedId'] } : {}),
            ...(typeof o['note'] === 'string' ? { note: o['note'] } : {}),
            by: str(o['by'] ?? '', 'by'),
            at: str(o['at'] ?? '', 'at'),
          } satisfies MatchingResolution,
        ];
      }),
    ),
  };
}

/** Phase 1.2 (ADR 0069) — typed fields read out of a document against a schema, each with the words that say it. */
export interface DocumentSchemaSummary {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly description: string;
}
export function parseDocumentSchemas(v: unknown): DocumentSchemaSummary[] {
  return arr(obj(v, 'body')['schemas'], 'schemas').map((x, i) => {
    const s = obj(x, `schemas[${i}]`);
    return {
      id: str(s['id'], 'id'),
      version: num(s['version'], 'version'),
      label: str(s['label'] ?? s['id'], 'label'),
      description: str(s['description'] ?? '', 'description'),
    };
  });
}
export interface ReadValueView {
  readonly value: string;
  readonly quote: string;
  readonly via: string;
}
export interface FieldReadingView {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly status: 'read' | 'needs_review';
  readonly readAt: string;
  readonly fields: readonly (ReadValueView & { readonly name: string })[];
  readonly tables: readonly {
    readonly name: string;
    readonly rows: readonly Readonly<Record<string, ReadValueView>>[];
    readonly held: number;
  }[];
  readonly notRead: readonly {
    readonly field: string;
    readonly table?: string;
    readonly row?: number;
    readonly reason: string;
    readonly detail?: string;
  }[];
  readonly failedChecks: readonly { readonly id: string; readonly detail?: string }[];
  readonly rowsUsable: boolean;
  readonly modelCalls: number;
}
function readValue(v: unknown, path: string): ReadValueView {
  const o = obj(v, path);
  const value = o['value'];
  return {
    value: typeof value === 'number' ? formatNumber(value, { maximumFractionDigits: 6 }) : str(value, `${path}.value`),
    quote: str(o['quote'] ?? '', `${path}.quote`),
    via: str(o['via'] ?? '', `${path}.via`),
  };
}
export function parseFieldReadings(v: unknown): FieldReadingView[] {
  return arr(obj(v, 'body')['readings'], 'readings').map((x, i) => {
    const r = obj(x, `readings[${i}]`);
    const held = r['heldRows'] === undefined ? {} : obj(r['heldRows'], 'heldRows');
    return {
      schemaId: str(r['schemaId'], 'schemaId'),
      schemaVersion: num(r['schemaVersion'], 'schemaVersion'),
      status: str(r['status'], 'status') === 'read' ? 'read' : 'needs_review',
      readAt: str(r['readAt'] ?? '', 'readAt'),
      fields: Object.entries(obj(r['fields'] ?? {}, 'fields')).map(([name, f]) => ({ name, ...readValue(f, `fields.${name}`) })),
      tables: Object.entries(obj(r['tables'] ?? {}, 'tables')).map(([name, rows]) => ({
        name,
        rows: arr(rows, `tables.${name}`).map((row, j) =>
          Object.fromEntries(
            Object.entries(obj(row, `tables.${name}[${j}]`)).map(([k, c]) => [k, readValue(c, `tables.${name}[${j}].${k}`)]),
          ),
        ),
        held: Array.isArray(held[name]) ? (held[name] as unknown[]).length : 0,
      })),
      notRead: arr(r['notRead'] ?? [], 'notRead').map((y, j) => {
        const n = obj(y, `notRead[${j}]`);
        return {
          field: str(n['field'], 'field'),
          ...(typeof n['table'] === 'string' ? { table: n['table'] } : {}),
          ...(typeof n['row'] === 'number' ? { row: n['row'] } : {}),
          reason: str(n['reason'], 'reason'),
          ...(typeof n['detail'] === 'string' ? { detail: n['detail'] } : {}),
        };
      }),
      failedChecks: arr(r['checks'] ?? [], 'checks')
        .map((y, j) => obj(y, `checks[${j}]`))
        .filter((c) => c['outcome'] === 'failed')
        .map((c) => ({ id: str(c['id'], 'check.id'), ...(typeof c['detail'] === 'string' ? { detail: c['detail'] } : {}) })),
      rowsUsable: r['rowsUsable'] === true,
      modelCalls: num(r['modelCalls'] ?? 0, 'modelCalls'),
    };
  });
}

/** ADR 0092/0093 — what a goal needs, and the means this workspace has for each; nothing is built. */
export interface MeansCandidate {
  readonly capability: string;
  readonly title: string;
  readonly state: string;
  readonly providerName?: string;
  readonly why?: string;
  readonly gaps: readonly string[];
}
export interface GoalNeedsView {
  readonly rows?: { readonly list: string; readonly columns: readonly string[] };
  readonly needs: readonly {
    readonly clause: string;
    readonly byModel: boolean;
    readonly chosen?: MeansCandidate;
    readonly alternative?: MeansCandidate;
    readonly candidates: readonly MeansCandidate[];
    readonly proposed?: string;
  }[];
  readonly unread: readonly string[];
  readonly refused: readonly { readonly clause: string; readonly why: string }[];
}
function meansCandidate(v: unknown, path: string): MeansCandidate {
  const c = obj(v, path);
  const means = c['means'] === undefined ? undefined : obj(c['means'], `${path}.means`);
  return {
    capability: str(c['capability'], `${path}.capability`),
    title: str(c['title'] ?? c['capability'], `${path}.title`),
    state: str(c['state'], `${path}.state`),
    ...(means !== undefined && typeof means['providerName'] === 'string' ? { providerName: means['providerName'] } : {}),
    ...(means !== undefined && typeof means['why'] === 'string' ? { why: means['why'] } : {}),
    gaps: strArr(c['gaps'] ?? [], `${path}.gaps`),
  };
}
export function parseGoalNeeds(v: unknown): GoalNeedsView {
  const o = obj(v, 'body');
  const rows = o['rows'] === undefined ? undefined : obj(o['rows'], 'rows');
  return {
    ...(rows !== undefined
      ? {
          rows: {
            list: str(rows['list'], 'rows.list'),
            columns: arr(rows['columns'] ?? [], 'rows.columns').map((x, i) => str(obj(x, `columns[${i}]`)['header'], 'header')),
          },
        }
      : {}),
    needs: arr(o['needs'], 'needs').map((x, i) => {
      const d = obj(x, `needs[${i}]`);
      const n = obj(d['need'], `needs[${i}].need`);
      return {
        clause: str(n['clause'], 'need.clause'),
        byModel: n['proposed'] !== undefined,
        ...(d['chosen'] !== undefined ? { chosen: meansCandidate(d['chosen'], 'chosen') } : {}),
        ...(d['alternative'] !== undefined ? { alternative: meansCandidate(d['alternative'], 'alternative') } : {}),
        candidates: arr(d['candidates'] ?? [], 'candidates').map((y, j) => meansCandidate(y, `candidates[${j}]`)),
        ...(typeof d['proposed'] === 'string' ? { proposed: d['proposed'] } : {}),
      };
    }),
    unread: strArr(o['unread'] ?? [], 'unread'),
    refused: arr(o['refused'] ?? [], 'refused').map((x, i) => {
      const r = obj(x, `refused[${i}]`);
      return { clause: str(r['clause'], 'clause'), why: str(r['why'], 'why') };
    }),
  };
}
