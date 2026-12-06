/**
 * Understanding workstream (ADR 0078) — what Studio reads about what XO understood: coverage (never a result shown as
 * whole when it is not), the questions XO asks with their proposals and evidence, how two datasets relate, and the reconciliation.
 * Strict where Studio relies on a field, lenient where it only shows one. Nothing here knows any industry.
 */
import { arr, num, obj, optStr, str, strArr } from './wire';

type Json = Record<string, unknown>;

export interface CoverageView {
  readonly status: 'complete' | 'incomplete' | 'empty';
  readonly headline: string;
  readonly received: number;
  readonly gaps: readonly { readonly sourceId: string; readonly kind: string; readonly why: string; readonly next: string }[];
}
export function parseCoverage(v: unknown, path = 'coverage'): CoverageView {
  const c = obj(v, path);
  const status = str(c['status'], `${path}.status`);
  if (status !== 'complete' && status !== 'incomplete' && status !== 'empty') throw new Error(`${path}.status is ${status}`);
  return {
    status,
    headline: str(c['headline'], `${path}.headline`),
    received: typeof c['received'] === 'number' ? c['received'] : 0,
    gaps: arr(c['gaps'] ?? [], `${path}.gaps`).map((g, i) => {
      const x = obj(g, `${path}.gaps[${i}]`);
      return {
        sourceId: str(x['sourceId'], 'gap.sourceId'),
        kind: str(x['kind'], 'gap.kind'),
        why: str(x['why'], 'gap.why'),
        next: str(x['next'], 'gap.next'),
      };
    }),
  };
}

export interface ProposalView {
  readonly schemaId: string;
  readonly label: string;
  readonly score: number;
  readonly strength: 'strong' | 'weak';
  readonly evidence: readonly string[];
  readonly missing: readonly string[];
  readonly columns: readonly {
    readonly table: string;
    readonly column: string;
    readonly label: string;
    readonly required: boolean;
    readonly header?: string;
    readonly tier?: string;
  }[];
}
export interface QuestionView {
  readonly sourceId: string;
  readonly filename: string;
  readonly kind: string;
  readonly why: string;
  readonly proposals: readonly ProposalView[];
}
export interface JoinView {
  readonly referenceColumn: string;
  readonly reportedColumn: string;
  readonly matched: number;
  readonly onlyInReference: number;
  readonly onlyInReported: number;
  readonly ambiguous: number;
}
export interface ExtensionDetail {
  readonly extensionId: string;
  readonly name: string;
  readonly coverage: CoverageView;
  readonly questions: readonly QuestionView[];
  readonly layoutsApplied: number;
  readonly reconciliation?: {
    readonly relationship: {
      readonly status: string;
      readonly proposals: readonly JoinView[];
      readonly referenceColumn?: string;
      readonly reportedColumn?: string;
    };
    readonly coverageLabel: string;
    readonly request?: string;
    readonly counts?: Readonly<Record<string, number>>;
    readonly tolerance?: { readonly tolerance: number; readonly evidence: string };
  };
}

function parseProposal(v: unknown, path: string): ProposalView {
  const p = obj(v, path);
  const strength = p['strength'] === 'strong' ? 'strong' : 'weak';
  return {
    schemaId: str(p['schemaId'], `${path}.schemaId`),
    label: str(p['label'], `${path}.label`),
    score: num(p['score'], `${path}.score`),
    strength,
    evidence: strArr(p['evidence'] ?? [], `${path}.evidence`),
    missing: strArr(p['missing'] ?? [], `${path}.missing`),
    columns: arr(p['tables'] ?? [], `${path}.tables`).flatMap((t, ti) => {
      const tt = obj(t, `${path}.tables[${ti}]`);
      return arr(tt['columns'] ?? [], `${path}.tables[${ti}].columns`).map((c, ci) => {
        const cc = obj(c, `${path}.tables[${ti}].columns[${ci}]`);
        const pr = cc['proposed'] === undefined ? undefined : obj(cc['proposed'], 'proposed');
        return {
          table: str(tt['table'], 'table'),
          column: str(cc['column'], 'column'),
          label: str(cc['label'], 'label'),
          required: cc['required'] === true,
          ...(pr !== undefined ? { header: str(pr['header'], 'header'), tier: str(pr['tier'], 'tier') } : {}),
        };
      });
    }),
  };
}

const join = (v: unknown, path: string): JoinView => {
  const j = obj(v, path);
  return {
    referenceColumn: str(j['referenceColumn'], `${path}.referenceColumn`),
    reportedColumn: str(j['reportedColumn'], `${path}.reportedColumn`),
    matched: num(j['matched'], `${path}.matched`),
    onlyInReference: num(j['onlyInReference'], `${path}.onlyInReference`),
    onlyInReported: num(j['onlyInReported'], `${path}.onlyInReported`),
    ambiguous: num(j['ambiguous'], `${path}.ambiguous`),
  };
};

export function parseExtensionDetail(v: unknown): ExtensionDetail {
  const e = obj(obj(v, 'body')['extension'], 'extension');
  const r = e['reconciliation'] === undefined ? undefined : obj(e['reconciliation'], 'reconciliation');
  const rel = r === undefined ? undefined : obj(r['relationship'], 'reconciliation.relationship');
  const tol = r?.['toleranceProposal'] === undefined ? undefined : obj(r['toleranceProposal'], 'toleranceProposal');
  const placed = e['placedAs'] === undefined ? {} : obj(e['placedAs'], 'placedAs');
  const request = r === undefined ? undefined : optStr(r['request'], 'reconciliation.request');
  return {
    extensionId: str(e['extensionId'], 'extension.extensionId'),
    name: str(e['name'], 'extension.name'),
    coverage: parseCoverage(e['coverage'], 'extension.coverage'),
    questions: arr(e['questions'] ?? [], 'extension.questions').map((q, i) => {
      const x = obj(q, `questions[${i}]`);
      return {
        sourceId: str(x['sourceId'], 'sourceId'),
        filename: str(x['filename'], 'filename'),
        kind: str(x['kind'], 'kind'),
        why: str(x['why'], 'why'),
        proposals: arr(x['proposals'] ?? [], 'proposals').map((p, j) => parseProposal(p, `questions[${i}].proposals[${j}]`)),
      };
    }),
    layoutsApplied: Object.values(placed).filter((p) => (p as Json)['how'] === 'layout').length,
    ...(r !== undefined && rel !== undefined
      ? {
          reconciliation: {
            relationship: {
              status: str(rel['status'], 'relationship.status'),
              proposals: arr(rel['proposals'] ?? [], 'relationship.proposals').map((p, i) => join(p, `relationship.proposals[${i}]`)),
              ...(typeof rel['referenceColumn'] === 'string' ? { referenceColumn: rel['referenceColumn'] } : {}),
              ...(typeof rel['reportedColumn'] === 'string' ? { reportedColumn: rel['reportedColumn'] } : {}),
            },
            coverageLabel: str(r['coverageLabel'], 'reconciliation.coverageLabel'),
            ...(request !== undefined ? { request } : {}),
            ...(r['counts'] !== undefined ? { counts: obj(r['counts'], 'counts') as Record<string, number> } : {}),
            ...(tol !== undefined
              ? { tolerance: { tolerance: num(tol['tolerance'], 'tolerance'), evidence: str(tol['evidence'], 'evidence') } }
              : {}),
          },
        }
      : {}),
  };
}

/** Plain words for each result category, with no domain in them. */
export const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  matched: 'Agree',
  underpaid: 'Less than expected',
  overpaid: 'More than expected',
  missing_from_reported: 'Only in the reference',
  unexpected_in_reported: 'Not in the reference',
  ambiguous: 'Held: appears more than once',
};
