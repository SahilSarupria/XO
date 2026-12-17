/**
 * Understanding workstream (ADR 0079) — what Studio reads about what XO understood: coverage (never a result shown as
 * whole when it is not), the questions XO asks with their proposals and evidence, how two datasets relate, and the reconciliation.
 * Strict where Studio relies on a field, lenient where it only shows one. Nothing here knows any industry.
 */
import { arr, num, obj, optStr, str, strArr } from './wire';

type Json = Record<string, unknown>;

export interface CoverageView {
  readonly status: 'complete' | 'incomplete' | 'empty';
  readonly headline: string;
  readonly received: number;
  readonly gaps: readonly {
    readonly sourceId: string;
    readonly filename?: string;
    readonly kind: string;
    readonly why: string;
    readonly next: string;
  }[];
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
        ...(typeof x['filename'] === 'string' ? { filename: x['filename'] } : {}),
      };
    }),
  };
}

export interface ProposalView {
  readonly schemaId: string;
  readonly label: string;
  readonly description?: string;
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
    /** No column names it: the document's sender, by its file name, fills it. */
    readonly fromIssuer?: boolean;
    /** Which of the document's tables this column is read from (an index into the question's documentTables). */
    readonly documentTable: number;
  }[];
}
export interface QuestionView {
  readonly sourceId: string;
  readonly filename: string;
  readonly kind: string;
  readonly why: string;
  readonly proposals: readonly ProposalView[];
  /** The document's tables by their headers (never a value): what a person can choose a column from. */
  readonly documentTables: readonly { readonly headers: readonly string[]; readonly records: number }[];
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
  readonly goal: string;
  readonly lastRunAt?: string;
  /** What each document became: its role (schema label) and how it was placed. */
  readonly placed: Readonly<Record<string, { readonly schemaId: string; readonly label: string; readonly how: string }>>;
  /** Which role the others are checked against, and which is checked. */
  readonly reconcileRoles?: { readonly reference: string; readonly reported: string; readonly referenceName: string };
  readonly coverage: CoverageView;
  readonly questions: readonly QuestionView[];
  readonly layoutsApplied: number;
  /** The first relationship's result. */
  readonly reconciliation?: ReconciliationView;
  /** G16: every relationship the workflow reconciles, its first first (only when there is more than one). */
  readonly relationships: readonly { readonly id: string; readonly name?: string }[];
  /** G16: the further relationships' results, in that order. */
  readonly alsoReconciliations: readonly ReconciliationView[];
}

/** One relationship's result, as a workflow's page shows it. */
export interface ReconciliationView {
  /** Which relationship (absent for the first), and what it reconciles in words. */
  readonly relationshipId?: string;
  readonly relationshipName?: string;
  /** What this run did beside the last: documents read and reused unread, records new, changed and gone. */
  readonly sinceLast?: string;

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
  readonly records: { readonly reported: number; readonly reconciled: number; readonly disputed: number };
  readonly referenceName: string;
  /** What the reported documents are called ("the monthly statement"). */
  readonly reportedName: string;
  /** What a party is called ("Supplier"), from the pack; "Sender" when nothing names it. */
  readonly partyLabel: string;
  /** The currency amounts are in (an ISO code), when known. */
  readonly currency?: string;
  /** By sender: reconciled with every difference explained, or placed and totalled while its reference is missing. */
  readonly parties: readonly PartyView[];
  readonly held: readonly { readonly filename: string; readonly what: string }[];
  readonly duplicates: readonly { readonly filename: string; readonly sameAs: string }[];
}

export interface PartyView {
  readonly party: string;
  readonly reconciled: boolean;
  readonly documents: readonly string[];
  readonly sourceIds: readonly string[];
  readonly records: number;
  /** Minor units. */
  readonly reportedTotal: number;
  readonly matched: number;
  readonly shortTotal: number;
  readonly overTotal: number;
  readonly pattern?: string;
  readonly disputed: number;
  readonly differences: readonly {
    readonly key: string;
    readonly reference: string;
    readonly category: string;
    readonly sentence?: string;
    /** Why, without the figures. */
    readonly reason?: string;
    /** What kind of difference XO found it to be (rounding, share, factor, companion, unexplained, not_reported...). */
    readonly kind?: string;
    /** Minor units. */
    readonly expected?: number;
    readonly reported?: number;
    /** Who disputes it, and why: a person, or the party's reply to its letter. */
    readonly disputed?: { readonly from: string; readonly why: string };
  }[];
}

const parseParty = (v: unknown, path: string): PartyView => {
  const p = obj(v, path);
  const pattern = optStr(p['pattern'], `${path}.pattern`);
  return {
    party: str(p['party'], `${path}.party`),
    reconciled: p['reconciled'] === true,
    documents: arr(p['documents'] ?? [], `${path}.documents`).map((d, i) => str(obj(d, `${path}.documents[${i}]`)['filename'], 'filename')),
    sourceIds: arr(p['documents'] ?? [], `${path}.documents`).map((d, i) => str(obj(d, `${path}.documents[${i}]`)['sourceId'], 'sourceId')),
    records: num(p['records'], `${path}.records`),
    reportedTotal: num(p['reportedTotal'], `${path}.reportedTotal`),
    matched: num(p['matched'], `${path}.matched`),
    shortTotal: num(p['shortTotal'], `${path}.shortTotal`),
    overTotal: num(p['overTotal'], `${path}.overTotal`),
    ...(pattern !== undefined ? { pattern } : {}),
    disputed: typeof p['disputed'] === 'number' ? p['disputed'] : 0,
    differences: arr(p['differences'] ?? [], `${path}.differences`).map((d, i) => {
      const x = obj(d, `${path}.differences[${i}]`);
      const why = x['why'] === undefined ? undefined : obj(x['why'], 'why');
      const disputed = x['disputed'] === undefined ? undefined : obj(x['disputed'], 'disputed');
      return {
        key: str(x['key'], 'key'),
        ...(disputed !== undefined ? { disputed: { from: str(disputed['from'], 'from'), why: str(disputed['why'], 'why') } } : {}),
        reference: str(x['reference'], 'reference'),
        category: str(x['category'], 'category'),
        ...(typeof x['expected'] === 'number' ? { expected: x['expected'] } : {}),
        ...(typeof x['reported'] === 'number' ? { reported: x['reported'] } : {}),
        ...(why !== undefined ? { sentence: str(why['sentence'], 'why.sentence') } : {}),
        ...(why !== undefined && typeof why['reason'] === 'string' ? { reason: why['reason'] } : {}),
        ...(why !== undefined && typeof why['kind'] === 'string' ? { kind: why['kind'] } : {}),
      };
    }),
  };
};

function parseProposal(v: unknown, path: string): ProposalView {
  const p = obj(v, path);
  const strength = p['strength'] === 'strong' ? 'strong' : 'weak';
  return {
    schemaId: str(p['schemaId'], `${path}.schemaId`),
    label: str(p['label'], `${path}.label`),
    ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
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
          documentTable: typeof tt['documentTable'] === 'number' ? tt['documentTable'] : 0,
          column: str(cc['column'], 'column'),
          label: str(cc['label'], 'label'),
          required: cc['required'] === true,
          ...(cc['fromIssuer'] === true ? { fromIssuer: true } : {}),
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
  const placed = e['placedAs'] === undefined ? {} : obj(e['placedAs'], 'placedAs');
  const roles = e['reconcileRoles'] === undefined ? undefined : obj(e['reconcileRoles'], 'reconcileRoles');
  const labels = new Map(
    arr(e['schemas'] ?? [], 'schemas').map((s, i) => {
      const x = obj(s, `schemas[${i}]`);
      return [str(x['id'], 'schema.id'), str(x['label'], 'schema.label')] as const;
    }),
  );
  const lastRunAt = optStr(e['lastRunAt'], 'extension.lastRunAt');
  return {
    extensionId: str(e['extensionId'], 'extension.extensionId'),
    name: str(e['name'], 'extension.name'),
    goal: typeof e['goal'] === 'string' ? e['goal'] : '',
    ...(lastRunAt !== undefined ? { lastRunAt } : {}),
    placed: Object.fromEntries(
      Object.entries(placed).map(([id, p]) => {
        const x = p as Json;
        const schemaId = String(x['schemaId'] ?? '');
        return [id, { schemaId, label: labels.get(schemaId) ?? schemaId, how: String(x['how'] ?? '') }];
      }),
    ),
    ...(roles !== undefined
      ? {
          reconcileRoles: {
            reference: str(roles['reference'], 'reconcileRoles.reference'),
            reported: str(roles['reported'], 'reconcileRoles.reported'),
            referenceName: str(roles['referenceName'], 'reconcileRoles.referenceName'),
          },
        }
      : {}),
    coverage: parseCoverage(e['coverage'], 'extension.coverage'),
    questions: arr(e['questions'] ?? [], 'extension.questions').map((q, i) => {
      const x = obj(q, `questions[${i}]`);
      return {
        sourceId: str(x['sourceId'], 'sourceId'),
        filename: str(x['filename'], 'filename'),
        kind: str(x['kind'], 'kind'),
        why: str(x['why'], 'why'),
        proposals: arr(x['proposals'] ?? [], 'proposals').map((p, j) => parseProposal(p, `questions[${i}].proposals[${j}]`)),
        documentTables: arr(x['documentTables'] ?? [], 'documentTables').map((t, j) => {
          const tt = obj(t, `questions[${i}].documentTables[${j}]`);
          return { headers: strArr(tt['headers'] ?? [], 'headers'), records: typeof tt['records'] === 'number' ? tt['records'] : 0 };
        }),
      };
    }),
    layoutsApplied: Object.values(placed).filter((p) => (p as Json)['how'] === 'layout').length,
    ...(r !== undefined ? { reconciliation: parseReconciliation(r, 'reconciliation') } : {}),
    relationships: arr(e['relationships'] ?? [], 'relationships').map((x, i) => {
      const o = obj(x, `relationships[${i}]`);
      const name = optStr(o['name'], `relationships[${i}].name`);
      return { id: str(o['id'], `relationships[${i}].id`), ...(name !== undefined ? { name } : {}) };
    }),
    alsoReconciliations: arr(e['alsoReconciliations'] ?? [], 'alsoReconciliations').map((x, i) =>
      parseReconciliation(obj(x, `alsoReconciliations[${i}]`), `alsoReconciliations[${i}]`),
    ),
  };
}

/** One relationship's result as the extension carries it. */
function parseReconciliation(r: Json, path: string): ReconciliationView {
  const rel = obj(r['relationship'], `${path}.relationship`);
  const tol =
    r['toleranceProposal'] === undefined || r['toleranceProposal'] === null ? undefined : obj(r['toleranceProposal'], 'toleranceProposal');
  const request = optStr(r['request'], `${path}.request`);
  const relationshipId = optStr(r['relationshipId'], `${path}.relationshipId`);
  const relationshipName = optStr(r['relationshipName'], `${path}.relationshipName`);
  const since =
    r['sinceLast'] === undefined ? undefined : optStr(obj(r['sinceLast'], `${path}.sinceLast`)['sentence'], `${path}.sinceLast.sentence`);
  return {
    ...(relationshipId !== undefined ? { relationshipId } : {}),
    ...(relationshipName !== undefined ? { relationshipName } : {}),
    ...(since !== undefined ? { sinceLast: since } : {}),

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
    records: (() => {
      const x = r['records'] === undefined ? {} : obj(r['records'], 'records');
      return {
        reported: typeof x['reported'] === 'number' ? x['reported'] : 0,
        reconciled: typeof x['reconciled'] === 'number' ? x['reconciled'] : 0,
        disputed: typeof x['disputed'] === 'number' ? x['disputed'] : 0,
      };
    })(),
    referenceName: typeof r['referenceName'] === 'string' ? r['referenceName'] : 'the reference',
    reportedName: typeof r['reportedName'] === 'string' ? r['reportedName'] : 'the documents',
    partyLabel: typeof r['partyLabel'] === 'string' && r['partyLabel'] !== '' ? r['partyLabel'] : 'Sender',
    ...(typeof r['currency'] === 'string' ? { currency: r['currency'] } : {}),
    parties: arr(r['parties'] ?? [], 'reconciliation.parties').map((p, i) => parseParty(p, `parties[${i}]`)),
    held: arr(r['held'] ?? [], 'reconciliation.held').map((h, i) => {
      const x = obj(h, `held[${i}]`);
      return { filename: str(x['filename'], 'filename'), what: str(x['what'], 'what') };
    }),
    duplicates: arr(r['duplicates'] ?? [], 'reconciliation.duplicates').map((h, i) => {
      const x = obj(h, `duplicates[${i}]`);
      return { filename: str(x['filename'], 'filename'), sameAs: str(x['sameAs'], 'sameAs') };
    }),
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

/** One reconciled record, for a person to check by hand: where each side came from (document and row). */
export interface ResultView {
  readonly key: string;
  readonly category: string;
  readonly expected?: number;
  readonly reported?: number;
  readonly difference?: number;
  readonly party?: string;
  readonly reference: readonly { readonly sourceId: string; readonly row: number }[];
  readonly reportedRows: readonly { readonly sourceId: string; readonly row: number }[];
}
const refs = (v: unknown, path: string) =>
  arr(v ?? [], path).map((x, i) => {
    const r = obj(x, `${path}[${i}]`);
    return { sourceId: str(r['sourceId'], `${path}[${i}].sourceId`), row: num(r['row'], `${path}[${i}].row`) };
  });
/** The records of one relationship's result: the first's, or a further one's by its id (G16). */
export function parseResults(v: unknown, relationshipId?: string): ResultView[] {
  const b = obj(v, 'body');
  const found =
    relationshipId === undefined
      ? b['reconciliation']
      : arr(b['alsoReconciliations'] ?? [], 'alsoReconciliations').find(
          (x) => obj(x, 'alsoReconciliation')['relationshipId'] === relationshipId,
        );
  if (found === null || found === undefined) return [];
  const rec = obj(found, 'reconciliation');
  const result = rec['result'] === undefined ? rec : obj(rec['result'], 'reconciliation.result');
  return arr(result['results'] ?? [], 'results').map((x, i) => {
    const r = obj(x, `results[${i}]`);
    const n = (k: string) => (typeof r[k] === 'number' ? { [k]: r[k] as number } : {});
    return {
      key: str(r['key'], `results[${i}].key`),
      category: str(r['category'], `results[${i}].category`),
      ...n('expected'),
      ...n('reported'),
      ...n('difference'),
      ...(typeof r['party'] === 'string' ? { party: r['party'] } : {}),
      reference: refs(r['reference'], `results[${i}].reference`),
      reportedRows: refs(r['reportedRows'], `results[${i}].reportedRows`),
    };
  });
}

/** A layout a person confirmed, which XO applies to documents that look like it until someone tells it to forget. */
export interface RememberedLayoutView {
  readonly claimId: string;
  readonly text: string;
  readonly schemaId: string;
  readonly headers: number;
  readonly recordedAt: string;
  readonly sourceName?: string;
}
export function parseLayouts(v: unknown): RememberedLayoutView[] {
  return arr(obj(v, 'body')['layouts'] ?? [], 'layouts').map((x, i) => {
    const l = obj(x, `layouts[${i}]`);
    const layout = obj(l['layout'], `layouts[${i}].layout`);
    const fp = obj(layout['fingerprint'], `layouts[${i}].layout.fingerprint`);
    return {
      claimId: str(l['claimId'], `layouts[${i}].claimId`),
      text: str(l['text'], `layouts[${i}].text`),
      schemaId: str(layout['schemaId'], `layouts[${i}].layout.schemaId`),
      headers: arr(fp['keys'] ?? [], 'keys').length,
      recordedAt: str(l['recordedAt'], `layouts[${i}].recordedAt`),
      ...(typeof l['sourceName'] === 'string' ? { sourceName: l['sourceName'] } : {}),
    };
  });
}
