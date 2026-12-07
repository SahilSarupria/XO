/**
 * Understanding workstream, Phases 7 and 8 (ADR 0079) — relating a reported dataset to its reference, asking for what is
 * missing, and reconciling record by record.
 *
 * - **Relationship.** Which reference column and which reported column carry the same identifiers is proposed from their overlap,
 *   with counts. A person confirms it once per workflow; until then nothing is reconciled and the coverage says why.
 * - **Missing input.** A reported document none of whose records appear in the reference is "not reconciled: no reference", with
 *   the specific input that would let XO reconcile it. It is never counted as clean.
 * - **Results.** Every record in a document that has its reference is classified (matched, underpaid, overpaid, missing from the
 *   reported data, unexpected in it, ambiguous), decimal-safe, each pointing at its source rows and the mapping that read them.
 *   Totals are labelled with their coverage.
 *
 * The mode is inferred from structure: a document placed as the blueprint's reported schema (one row per record, no payment event)
 * is reconciled here; one placed as a receipt goes to the ledger's payment matching as before.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Blueprint, ReconcileSide } from '@xo/blueprints';
import type { DocumentSchema } from '@xo/document-fields';
import {
  fromMinor,
  keyOf,
  overlapOf,
  proposeJoins,
  reconcile,
  toMinor,
  type CompareRow,
  type JoinProposal,
  type Reconciliation,
} from '@xo/understanding';
import type { StoredReading } from '../document-fields/store.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface RelationshipDecision {
  readonly referenceColumn: string;
  readonly reportedColumn: string;
  readonly by: string;
  readonly at: string;
}

export interface ReferenceRequest {
  readonly sourceId: string;
  readonly filename: string;
  /** Who the document is from, when its rows name a party; otherwise its file name. */
  readonly forWhat: string;
  readonly records: number;
}

export interface ReconciliationRecord {
  readonly extensionId: string;
  readonly at: string;
  readonly mode: string;
  readonly referenceName: string;
  /** The relationship used, or the proposals waiting for a person. */
  readonly relationship:
    | {
        readonly status: 'confirmed';
        readonly referenceColumn: string;
        readonly reportedColumn: string;
        readonly by: string;
        readonly at: string;
      }
    | {
        readonly status: 'awaiting_confirmation';
        readonly proposals: readonly JoinProposal[];
        readonly declared: { readonly referenceColumn: string; readonly reportedColumn: string };
      }
    | { readonly status: 'no_reference' | 'no_reported' };
  readonly documents: {
    readonly reference: number;
    readonly reported: number;
    readonly reconciled: number;
    readonly awaitingReference: number;
  };
  readonly records: { readonly reported: number; readonly reconciled: number };
  /** One sentence a person reads first: what this covers. */
  readonly coverageLabel: string;
  readonly requests: readonly ReferenceRequest[];
  /** The single request sentence ("Supply the reference covering: …"), when any reference is missing. */
  readonly request?: string;
  readonly result?: Reconciliation & { readonly toleranceUsed: number };
}

interface DocRows {
  readonly sourceId: string;
  readonly filename: string;
  readonly reading: StoredReading;
}

function rowsOf(d: DocRows, table: string, side: ReconcileSide, keyColumn: string): CompareRow[] {
  const out: CompareRow[] = [];
  (d.reading.tables[table] ?? []).forEach((row, i) => {
    const key = row[keyColumn]?.value;
    if (key === undefined || String(key).trim() === '') return;
    const amount = row[side.amount]?.value;
    const party = side.party !== undefined ? row[side.party]?.value : undefined;
    out.push({
      key: keyOf(String(key)),
      ...(typeof amount === 'number' ? { amount: toMinor(amount) } : {}),
      ...(party !== undefined ? { party: String(party) } : {}),
      ref: {
        sourceId: d.sourceId,
        row: row[keyColumn]?.at?.row ?? i + 1,
        ...(d.reading.mapping !== undefined ? { mapping: d.reading.mapping.id } : {}),
      },
    });
  });
  return out;
}

const columnValues = (docs: readonly DocRows[], table: string, column: string): (string | undefined)[] =>
  docs.flatMap((d) => (d.reading.tables[table] ?? []).map((r) => (r[column] === undefined ? undefined : String(r[column]!.value))));

/** Identifier-like columns of a schema table: the candidates for a join key. */
const keyColumns = (s: DocumentSchema, table: string): string[] =>
  s.tables
    .find((t) => t.name === table)
    ?.columns.filter((c) => c.type === 'identifier' || c.type === 'text')
    .map((c) => c.name) ?? [];

export function reconcileDocuments(i: {
  readonly extensionId: string;
  readonly blueprint: Blueprint;
  readonly schemas: readonly DocumentSchema[];
  readonly reference: readonly DocRows[];
  readonly reported: readonly DocRows[];
  readonly relationship?: RelationshipDecision;
  readonly toleranceMinor?: number;
  readonly at: string;
}): ReconciliationRecord | undefined {
  const spec = i.blueprint.reconcile;
  if (spec === undefined) return undefined;
  const refSchema = i.schemas.find((s) => s.id === spec.reference.schema);
  const repSchema = i.schemas.find((s) => s.id === spec.reported.schema);
  if (refSchema === undefined || repSchema === undefined) return undefined;
  const referenceName = spec.referenceName ?? `the ${refSchema.label.toLowerCase()}`;
  const mode = `record by record: each ${repSchema.label.toLowerCase()} row (one per record, no payment event) against ${referenceName}`;
  const reportedRecords = i.reported.reduce((s, d) => s + (d.reading.tables[spec.reported.table]?.length ?? 0), 0);
  const base = {
    extensionId: i.extensionId,
    at: i.at,
    mode,
    referenceName,
    documents: { reference: i.reference.length, reported: i.reported.length, reconciled: 0, awaitingReference: 0 },
    records: { reported: reportedRecords, reconciled: 0 },
  };
  const forWhat = (d: DocRows): string => {
    const party = spec.reported.party;
    const names =
      party === undefined
        ? []
        : [
            ...new Set(
              (d.reading.tables[spec.reported.table] ?? [])
                .map((r) => r[party]?.value)
                .filter((v) => v !== undefined)
                .map(String),
            ),
          ];
    return names.length === 1 ? names[0]! : d.filename;
  };
  const requestsFor = (docs: readonly DocRows[]): ReferenceRequest[] =>
    docs.map((d) => ({
      sourceId: d.sourceId,
      filename: d.filename,
      forWhat: forWhat(d),
      records: d.reading.tables[spec.reported.table]?.length ?? 0,
    }));
  const sentence = (req: readonly ReferenceRequest[]): string | undefined =>
    req.length === 0
      ? undefined
      : `${req.length} of ${i.reported.length} reported document${i.reported.length === 1 ? '' : 's'} have no reference data. Supply ${referenceName} covering: ${[...new Set(req.map((r) => r.forWhat))].join(', ')}.`;
  if (i.reported.length === 0)
    return {
      ...base,
      relationship: { status: 'no_reported' },
      coverageLabel: `Nothing to reconcile yet: no ${repSchema.label.toLowerCase()} has been placed.`,
      requests: [],
    };
  if (i.reference.length === 0) {
    const requests = requestsFor(i.reported);
    return {
      ...base,
      documents: { ...base.documents, awaitingReference: i.reported.length },
      relationship: { status: 'no_reference' },
      coverageLabel: `Reconciled 0 of ${reportedRecords} records: ${referenceName} has not been supplied.`,
      requests,
      request: sentence(requests)!,
    };
  }
  const declared = { referenceColumn: spec.reference.key, reportedColumn: spec.reported.key };
  if (i.relationship === undefined) {
    const proposals = proposeJoins(
      {
        rows: 0,
        columns: Object.fromEntries(
          keyColumns(refSchema, spec.reference.table).map((c) => [c, columnValues(i.reference, spec.reference.table, c)]),
        ),
      },
      {
        rows: 0,
        columns: Object.fromEntries(
          keyColumns(repSchema, spec.reported.table).map((c) => [c, columnValues(i.reported, spec.reported.table, c)]),
        ),
      },
      { reference: keyColumns(refSchema, spec.reference.table), reported: keyColumns(repSchema, spec.reported.table) },
    ).slice(0, 3);
    return {
      ...base,
      relationship: { status: 'awaiting_confirmation', proposals, declared },
      coverageLabel: `Reconciled 0 of ${reportedRecords} records: a person has not yet confirmed how these records and ${referenceName} relate.`,
      requests: [],
    };
  }
  const rc = i.relationship.referenceColumn;
  const pc = i.relationship.reportedColumn;
  const refValues = columnValues(i.reference, spec.reference.table, rc);
  const covered: DocRows[] = [];
  const uncovered: DocRows[] = [];
  for (const d of i.reported) (overlapOf(refValues, columnValues([d], spec.reported.table, pc)).matched > 0 ? covered : uncovered).push(d);
  const requests = requestsFor(uncovered);
  const referenceRows = i.reference.flatMap((d) => rowsOf(d, spec.reference.table, spec.reference, rc));
  const reportedRows = covered.flatMap((d) => rowsOf(d, spec.reported.table, spec.reported, pc));
  const tol = Math.max(0, i.toleranceMinor ?? 0);
  const result = reconcile(referenceRows, reportedRows, { tolerance: tol });
  const reconciledRecords = result.results
    .filter((r) => r.reportedRows.length > 0 && r.category !== 'ambiguous')
    .reduce((s, r) => s + r.reportedRows.length, 0);
  const label = `Reconciled ${reconciledRecords} of ${reportedRecords} reported records${uncovered.length > 0 ? `; ${uncovered.length} document${uncovered.length === 1 ? '' : 's'} not reconciled: no reference` : ''}${result.counts.ambiguous > 0 ? `; ${result.counts.ambiguous} ambiguous, held for a person` : ''}.${tol > 0 ? ` Amounts within ${fromMinor(tol)} count as matched (accepted by a person).` : ' Amounts must agree exactly after rounding to the paisa/cent.'}`;
  // with no column that says whose each reference row is, "only in the reference" cannot be read as owed (ADR 0080)
  const unscoped =
    spec.reference.party === undefined && result.counts.missing_from_reported > 0
      ? ` ${result.counts.missing_from_reported} record${result.counts.missing_from_reported === 1 ? ' is' : 's are'} only in ${referenceName}; nothing in it says whose they are, so they may belong to parties that sent nothing.`
      : '';
  return {
    ...base,
    documents: { ...base.documents, reconciled: covered.length, awaitingReference: uncovered.length },
    records: { reported: reportedRecords, reconciled: reconciledRecords },
    relationship: { status: 'confirmed', referenceColumn: rc, reportedColumn: pc, by: i.relationship.by, at: i.relationship.at },
    coverageLabel: label + unscoped,
    requests,
    ...(sentence(requests) !== undefined ? { request: sentence(requests)! } : {}),
    result: { ...result, toleranceUsed: tol },
  };
}

const file = (w: WorkspaceRecord, dc: WorkspaceDataConfig, extensionId: string) =>
  join(dc.dataRootDir, w.workspaceId, 'extensions', 'results', `${extensionId}.json`);

export async function putReconciliation(w: WorkspaceRecord, dc: WorkspaceDataConfig, r: ReconciliationRecord): Promise<void> {
  await mkdir(join(dc.dataRootDir, w.workspaceId, 'extensions', 'results'), { recursive: true });
  await writeFile(file(w, dc, r.extensionId), JSON.stringify(r));
}

export async function getReconciliation(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  extensionId: string,
): Promise<ReconciliationRecord | undefined> {
  if (!/^ext_[0-9a-f]{20}$/.test(extensionId)) return undefined;
  return readFile(file(w, dc, extensionId), 'utf8')
    .then((t) => JSON.parse(t) as ReconciliationRecord)
    .catch(() => undefined);
}
