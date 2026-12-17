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
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAIN_RELATIONSHIP, relationshipsOf, type Blueprint, type ReconcileSide, type ReconcileSpec } from '@xo/blueprints';
import type { DocumentSchema, ReadValue } from '@xo/document-fields';
import {
  explainDifference,
  fromMinor,
  keyOf,
  patternOf,
  proposeJoins,
  reconcile,
  toMinor,
  type CompareRow,
  type Explanation,
  type JoinProposal,
  type Reconciliation,
} from '@xo/understanding';
import type { QueryLine } from '@xo/ledger';
import type { StoredReading } from '../document-fields/store.js';
import { heldInWords, usableReading, usableRows } from '../document-fields/usable.js';
import type { ExtensionRecord, RelationshipDecisions } from '../extensions/extensions.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface RelationshipDecision {
  readonly referenceColumn: string;
  readonly reportedColumn: string;
  readonly by: string;
  readonly at: string;
  /** Decided once (ADR 0084): confirmed in another workflow reading the same documents, and used here as it was. */
  readonly from?: string;
}

export interface ReferenceRequest {
  readonly sourceId: string;
  readonly filename: string;
  /** Who the document is from, when its rows name a party; otherwise its file name. */
  readonly forWhat: string;
  readonly records: number;
}

/** One record that differs, for a person and for a letter: as written, with both amounts and why they differ. */
export interface DifferenceLine {
  readonly key: string;
  /** The identifier as the documents write it. */
  readonly reference: string;
  readonly category: 'underpaid' | 'overpaid' | 'missing_from_reported' | 'unexpected_in_reported';
  /** In minor units. */
  readonly expected?: number;
  readonly reported?: number;
  readonly why?: Explanation;
  /** Why, worded for a letter to the party ("our records", "your statement"), without the figures the letter shows anyway. */
  readonly letterReason?: string;
  /**
   * The record is disputed: a person marked it, or the party's reply to the letter about it disputes it. Who and why; it stays a
   * difference (its amounts do not change) until the documents agree.
   */
  readonly disputed?: { readonly from: 'person' | 'reply'; readonly why: string; readonly at: string; readonly by?: string };
}

/** A dispute on a record, by its key: a person's, or what a party's reply said. */
export interface Dispute {
  readonly key: string;
  readonly from: 'person' | 'reply';
  readonly why: string;
  readonly at: string;
  readonly by?: string;
}

/** What the reconciliation says about one party: its documents, its totals, and every difference with its explanation. */
export interface PartyView {
  readonly party: string;
  readonly documents: readonly { readonly sourceId: string; readonly filename: string }[];
  /** Whether this party's records could be checked: its reference is there. */
  readonly reconciled: boolean;
  readonly records: number;
  /** Minor units: what its documents report, in total. */
  readonly reportedTotal: number;
  readonly matched: number;
  readonly differences: readonly DifferenceLine[];
  /** How many of its differences are disputed. */
  readonly disputed: number;
  /** Minor units: what the reference says is due beyond what was reported (short and missing records). */
  readonly shortTotal: number;
  /** Minor units: what was reported beyond the reference (records reported higher). */
  readonly overTotal: number;
  /** What most of its differences have in common, when they share something. */
  readonly pattern?: string;
  /** The same, worded for a letter to the party. */
  readonly letterPattern?: string;
}

export interface ReconciliationRecord {
  readonly extensionId: string;
  /** G16: which of the workflow's relationships this is; absent for the first (`reconcile`). */
  readonly relationshipId?: string;
  /** What a further relationship reconciles, in words ("Bank credits against the register"). */
  readonly relationshipName?: string;
  readonly at: string;
  readonly mode: string;
  readonly referenceName: string;
  /** What the reported documents are called ("the monthly statement"). */
  readonly reportedName?: string;
  /** What a party is called, from its column's label ("Supplier"); absent when no column names the party. */
  readonly partyLabel?: string;
  /** The currency amounts are in (an ISO code), when the schemas say. */
  readonly currency?: string;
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
  readonly records: { readonly reported: number; readonly reconciled: number; readonly disputed?: number };
  /** One sentence a person reads first: what this covers. */
  readonly coverageLabel: string;
  readonly requests: readonly ReferenceRequest[];
  /** The single request sentence ("Supply the reference covering: …"), when any reference is missing. */
  readonly request?: string;
  readonly result?: Reconciliation & { readonly toleranceUsed: number };
  /** By party, reconciled or not: a party with no reference is placed and totalled, never dropped. */
  readonly parties?: readonly PartyView[];
  /** Documents with exactly the same records as another (one file saved twice in two formats): counted once. */
  readonly duplicates?: readonly { readonly sourceId: string; readonly filename: string; readonly sameAs: string }[];
  /** Rows held for a person, and totals left out, per document. */
  readonly held?: readonly { readonly sourceId: string; readonly filename: string; readonly what: string }[];
  /**
   * G16: what this run did beside the last: the documents read and summarised (new or changed) and those reused unread, and
   * which records are new, changed or gone since the last result. Absent on a first result.
   */
  readonly sinceLast?: SinceLast;
}

export interface SinceLast {
  readonly documents: { readonly read: number; readonly reused: number; readonly removed: number };
  /** Compared with the last result of the same relationship; absent when either was not reconciled. */
  readonly records?: { readonly new: number; readonly changed: number; readonly unchanged: number; readonly gone: number };
  /** In one sentence, for a person. */
  readonly sentence: string;
}

/** What a person decided on one relationship of a workflow: the first's on the record itself, a further one's by its id. */
export function decisionsOf(ext: ExtensionRecord, relationshipId: string): RelationshipDecisions {
  if (relationshipId === MAIN_RELATIONSHIP)
    return {
      ...(ext.relationship !== undefined ? { relationship: ext.relationship } : {}),
      ...(ext.tolerance !== undefined ? { tolerance: ext.tolerance } : {}),
    };
  return ext.alsoDecisions?.[relationshipId] ?? {};
}

/** The record with one relationship's decisions replaced (a decision left out is cleared). */
export function withDecisions(ext: ExtensionRecord, relationshipId: string, d: RelationshipDecisions): ExtensionRecord {
  if (relationshipId === MAIN_RELATIONSHIP) {
    const { relationship: _r, tolerance: _t, ...rest } = ext;
    return {
      ...rest,
      ...(d.relationship !== undefined ? { relationship: d.relationship } : {}),
      ...(d.tolerance !== undefined ? { tolerance: d.tolerance } : {}),
    };
  }
  const { [relationshipId]: _old, ...others } = ext.alsoDecisions ?? {};
  const kept = d.relationship !== undefined || d.tolerance !== undefined ? { [relationshipId]: d } : {};
  const all = { ...others, ...kept };
  const { alsoDecisions: _a, ...rest } = ext;
  return Object.keys(all).length > 0 ? { ...rest, alsoDecisions: all } : rest;
}

/** How a letter to the party names the two sides. */
const LETTER_NAMES = { referenceName: 'our records', reportedName: 'your statement' } as const;

/** A placed document with its stored reading, as a relationship reads it. */
export interface DocRows {
  readonly sourceId: string;
  readonly filename: string;
  readonly reading: StoredReading;
  /** A person accepted the reading as it is: its held rows are used too. */
  readonly accepted?: boolean;
  /** Who it is from, by its file name. */
  readonly issuer?: string;
}

/**
 * G16 — one document as one relationship uses it, summarised once from its reading. A re-run reuses the summary of every
 * document whose fingerprint is unchanged (its reading, how it is used, and the relationship's columns) without loading its
 * reading again: only new and changed documents are read and summarised.
 */
export interface DocSummary {
  readonly sourceId: string;
  readonly filename: string;
  /** What it was summarised from. The same fingerprint gives the same summary. */
  readonly fingerprint: string;
  /** False when its reading cannot be used yet (it waits for a person): it takes no part, and is reused as such. */
  readonly usable: boolean;
  /** Rows used, of the relationship's table. */
  readonly records: number;
  /** Equal for two documents with the same records row for row (one file saved twice); empty with no rows. */
  readonly signature: string;
  /** Rows held for a person and totals left out, in words, unless a person accepted the reading. */
  readonly held?: string;
  /** Who it is from: the one party its rows name, else its sender by file name, else its file name. */
  readonly forWhat: string;
  /** Minor units: the amounts of its rows, in total. */
  readonly total: number;
  /** By the confirmed key column: its rows to compare, the keys as compared, how each key is written, its other amounts. */
  readonly rows?: readonly CompareRow[];
  readonly keys?: readonly string[];
  readonly written?: readonly (readonly [string, string | null])[];
  readonly companions?: Readonly<Record<string, readonly (readonly [string, number | null])[]>>;
  /** While no relationship is confirmed: the values of every identifier column, for proposing one. */
  readonly candidates?: Readonly<Record<string, readonly (string | null)[]>>;
}

/** What a side is summarised with: its spec, the key column the relationship uses (none until confirmed), other amounts. */
export interface SummaryPlan {
  readonly side: ReconcileSide;
  readonly keyColumn?: string;
  readonly companions: readonly string[];
  /** Identifier columns, read while no relationship is confirmed. */
  readonly candidates?: readonly string[];
}

/** How each side of a relationship is summarised, given its decision. Part of every document's fingerprint. */
export function summaryPlans(
  spec: ReconcileSpec,
  schemas: readonly DocumentSchema[],
  relationship?: Pick<RelationshipDecision, 'referenceColumn' | 'reportedColumn'>,
): { readonly reference: SummaryPlan; readonly reported: SummaryPlan } {
  const schemaOf = (id: string) => schemas.find((s) => s.id === id);
  const plan = (side: ReconcileSide, key: string | undefined, companions: readonly string[]): SummaryPlan => {
    const s = schemaOf(side.schema);
    return {
      side,
      ...(key !== undefined ? { keyColumn: key } : {}),
      companions,
      ...(key === undefined && s !== undefined ? { candidates: keyColumns(s, side.table) } : {}),
    };
  };
  return {
    reference: plan(
      spec.reference,
      relationship?.referenceColumn,
      (spec.compare ?? []).map((c) => c.reference),
    ),
    reported: plan(
      spec.reported,
      relationship?.reportedColumn,
      (spec.compare ?? []).map((c) => c.reported),
    ),
  };
}

/** The part of a fingerprint that comes from the plan: a new decision or a changed spec summarises every document again. */
export const planDigest = (p: SummaryPlan): string => createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 24);

const valueOf = (row: Readonly<Record<string, ReadValue>>, column: string): string | null =>
  row[column] === undefined ? null : String(row[column]!.value);

/** A document summarised for one side of a relationship. */
export function summarise(d: DocRows, plan: SummaryPlan, fingerprint: string): DocSummary {
  const { side } = plan;
  const usable = usableReading(d.reading, d.accepted === true);
  const used = usable ? usableRows(d.reading, side.table, d.accepted) : [];
  const parties =
    side.party === undefined
      ? []
      : [
          ...new Set(
            used
              .map(({ row }) => row[side.party!]?.value)
              .filter((v) => v !== undefined)
              .map(String),
          ),
        ];
  const sig = used
    .map(({ row }) => `${row[side.key]?.value ?? ''}|${row[side.amount]?.value ?? ''}`)
    .sort()
    .join('\n');
  const held = d.accepted === true || !usable ? undefined : heldInWords(d.reading, side.table);
  const base = {
    sourceId: d.sourceId,
    filename: d.filename,
    fingerprint,
    usable,
    records: used.length,
    signature: sig === '' ? '' : createHash('sha256').update(sig).digest('hex'),
    ...(held !== undefined ? { held } : {}),
    forWhat: parties.length === 1 ? parties[0]! : (d.issuer ?? d.filename),
    total: used.reduce((t, { row }) => {
      const v = row[side.amount]?.value;
      return t + (typeof v === 'number' ? toMinor(v) : 0);
    }, 0),
  };
  if (!usable) return base;
  if (plan.keyColumn === undefined)
    return {
      ...base,
      candidates: Object.fromEntries((plan.candidates ?? []).map((c) => [c, used.map(({ row }) => valueOf(row, c))])),
    };
  const kc = plan.keyColumn;
  const companions: Record<string, (readonly [string, number | null])[]> = {};
  for (const c of plan.companions) {
    const list: (readonly [string, number | null])[] = [];
    for (const { row } of used) {
      const k = row[kc]?.value;
      if (k === undefined) continue;
      const v = row[c]?.value;
      list.push([keyOf(String(k)), typeof v === 'number' ? toMinor(v) : null]);
    }
    companions[c] = list;
  }
  return {
    ...base,
    rows: rowsOf(d, used, side, kc),
    keys: [
      ...new Set(
        used
          .map(({ row }) => valueOf(row, kc))
          .filter((v): v is string => v !== null)
          .map(keyOf)
          .filter((k) => k.length >= 2),
      ),
    ],
    written: used
      .filter(({ row }) => row[kc]?.value !== undefined)
      .map(({ row }) => {
        const dv = side.detail !== undefined ? row[side.detail]?.value : undefined;
        return [String(row[kc]!.value), dv !== undefined && String(dv).trim() !== '' ? String(dv) : null] as const;
      }),
    companions,
  };
}

function rowsOf(
  d: DocRows,
  used: readonly { readonly row: Readonly<Record<string, ReadValue>>; readonly index: number }[],
  side: ReconcileSide,
  keyColumn: string,
): CompareRow[] {
  const out: CompareRow[] = [];
  for (const { row, index: i } of used) {
    const key = row[keyColumn]?.value;
    if (key === undefined || String(key).trim() === '') continue;
    const amount = row[side.amount]?.value;
    const party = (side.party !== undefined ? row[side.party]?.value : undefined) ?? d.issuer;
    const detail = side.detail !== undefined ? row[side.detail]?.value : undefined;
    out.push({
      key: keyOf(String(key)),
      ...(typeof amount === 'number' ? { amount: toMinor(amount) } : {}),
      ...(party !== undefined ? { party: String(party) } : {}),
      ...(detail !== undefined && String(detail).trim() !== '' ? { detail: keyOf(String(detail)) } : {}),
      ref: {
        sourceId: d.sourceId,
        row: row[keyColumn]?.at?.row ?? i + 1,
        ...(d.reading.mapping !== undefined ? { mapping: d.reading.mapping.id } : {}),
      },
    });
  }
  return out;
}

/** Each record's other amounts (minor units), by key, where the key is on one row only across the documents. */
function amountsByKey(docs: readonly DocSummary[], column: string): Map<string, number> {
  const seen = new Map<string, number | null>();
  for (const d of docs) for (const [kk, v] of d.companions?.[column] ?? []) seen.set(kk, seen.has(kk) || v === null ? null : v);
  return new Map([...seen].filter((e): e is [string, number] => e[1] !== null));
}

/** Identifier-like columns of a schema table: the candidates for a join key. */
const keyColumns = (s: DocumentSchema, table: string): string[] =>
  s.tables
    .find((t) => t.name === table)
    ?.columns.filter((c) => c.type === 'identifier' || c.type === 'text')
    .map((c) => c.name) ?? [];

/** Summarises readings and reconciles them: for a caller that holds every reading (no reuse). */
export function reconcileReadings(
  i: Omit<Parameters<typeof reconcileDocuments>[0], 'reference' | 'reported'> & {
    readonly reference: readonly DocRows[];
    readonly reported: readonly DocRows[];
  },
): ReconciliationRecord | undefined {
  const plans = summaryPlans(i.spec, i.schemas, i.relationship);
  return reconcileDocuments({
    ...i,
    reference: i.reference.map((d) => summarise(d, plans.reference, '')),
    reported: i.reported.map((d) => summarise(d, plans.reported, '')),
  });
}

export function reconcileDocuments(i: {
  readonly extensionId: string;
  /** The relationship reconciled: the blueprint's `reconcile`, or one of its `alsoReconcile` with its id and name. */
  readonly spec: ReconcileSpec;
  readonly relationshipId?: string;
  readonly relationshipName?: string;
  readonly schemas: readonly DocumentSchema[];
  /** Summarised with `summaryPlans(spec, schemas, relationship)`. Unusable ones take no part. */
  readonly reference: readonly DocSummary[];
  readonly reported: readonly DocSummary[];
  readonly relationship?: RelationshipDecision;
  readonly toleranceMinor?: number;
  readonly at: string;
  /** Disputed records: a person's take precedence over a reply's for the same key. */
  readonly disputes?: readonly Dispute[];
}): ReconciliationRecord | undefined {
  const spec = i.spec;
  const sp: ReconcileSpec = spec;
  const refSchema = i.schemas.find((s) => s.id === spec.reference.schema);
  const repSchema = i.schemas.find((s) => s.id === spec.reported.schema);
  if (refSchema === undefined || repSchema === undefined) return undefined;
  const referenceDocs = i.reference.filter((d) => d.usable);
  const referenceName = spec.referenceName ?? `the ${refSchema.label.toLowerCase()}`;
  const reportedName = spec.reportedName ?? `the ${repSchema.label.toLowerCase()}`;
  const partyLabel =
    spec.reported.party === undefined
      ? undefined
      : repSchema.tables.find((t) => t.name === spec.reported.table)?.columns.find((c) => c.name === spec.reported.party)?.label;
  const mode = `record by record: each ${repSchema.label.toLowerCase()} row (one per record, no payment event) against ${referenceName}`;
  // one file saved twice is one document: the later copy is counted once, and said
  const duplicates: { sourceId: string; filename: string; sameAs: string }[] = [];
  const firstBySignature = new Map<string, DocSummary>();
  const reported: DocSummary[] = [];
  for (const d of i.reported.filter((x) => x.usable)) {
    const first = d.signature === '' ? undefined : firstBySignature.get(d.signature);
    if (first !== undefined) duplicates.push({ sourceId: d.sourceId, filename: d.filename, sameAs: first.filename });
    else {
      if (d.signature !== '') firstBySignature.set(d.signature, d);
      reported.push(d);
    }
  }
  const held = [...referenceDocs, ...reported]
    .filter((d) => d.held !== undefined)
    .map((d) => ({ sourceId: d.sourceId, filename: d.filename, what: d.held! }));
  const extras = {
    ...(duplicates.length > 0 ? { duplicates } : {}),
    ...(held.length > 0 ? { held } : {}),
  };
  const reportedRecords = reported.reduce((s, d) => s + d.records, 0);
  const base = {
    extensionId: i.extensionId,
    ...(i.relationshipId !== undefined ? { relationshipId: i.relationshipId } : {}),
    ...(i.relationshipName !== undefined ? { relationshipName: i.relationshipName } : {}),
    at: i.at,
    mode,
    referenceName,
    reportedName,
    ...(partyLabel !== undefined ? { partyLabel } : {}),
    ...((repSchema.currency ?? refSchema.currency) !== undefined ? { currency: (repSchema.currency ?? refSchema.currency)! } : {}),
    documents: { reference: referenceDocs.length, reported: reported.length, reconciled: 0, awaitingReference: 0 },
    records: { reported: reportedRecords, reconciled: 0 },
  };
  const forWhat = (d: DocSummary): string => d.forWhat;
  // a document with no reference is placed under its party with its totals: shown, not dropped (ADR 0083)
  const placedParties = (docs: readonly DocSummary[]): PartyView[] => {
    const by = new Map<string, DocSummary[]>();
    for (const d of docs) by.set(forWhat(d), [...(by.get(forWhat(d)) ?? []), d]);
    return [...by].map(([party, ds]) => ({
      party,
      documents: ds.map((d) => ({ sourceId: d.sourceId, filename: d.filename })),
      reconciled: false,
      records: ds.reduce((s, d) => s + d.records, 0),
      reportedTotal: ds.reduce((s, d) => s + d.total, 0),
      matched: 0,
      differences: [],
      disputed: 0,
      shortTotal: 0,
      overTotal: 0,
    }));
  };
  const requestsFor = (docs: readonly DocSummary[]): ReferenceRequest[] =>
    docs.map((d) => ({
      sourceId: d.sourceId,
      filename: d.filename,
      forWhat: forWhat(d),
      records: d.records,
    }));
  const sentence = (req: readonly ReferenceRequest[]): string | undefined =>
    req.length === 0
      ? undefined
      : `${req.length} of ${reported.length} reported document${reported.length === 1 ? '' : 's'} have nothing to check against yet: each is placed under its sender with its totals below. Add ${referenceName} covering ${[...new Set(req.map((r) => r.forWhat))].join(', ')} to reconcile ${req.length === 1 ? 'it' : 'them'}.`;
  if (reported.length === 0)
    return {
      ...base,
      relationship: { status: 'no_reported' },
      coverageLabel: `Nothing to reconcile yet: no ${repSchema.label.toLowerCase()} has been placed.`,
      requests: [],
      ...extras,
    };
  if (referenceDocs.length === 0) {
    const requests = requestsFor(reported);
    return {
      ...base,
      documents: { ...base.documents, awaitingReference: reported.length },
      relationship: { status: 'no_reference' },
      coverageLabel: `Reconciled 0 of ${reportedRecords} records: ${referenceName} has not been supplied. Each document is placed under its sender with its totals.`,
      requests,
      request: sentence(requests)!,
      parties: placedParties(reported),
      ...extras,
    };
  }
  const declared = { referenceColumn: spec.reference.key, reportedColumn: spec.reported.key };
  if (i.relationship === undefined) {
    const values = (docs: readonly DocSummary[], column: string) =>
      docs.flatMap((d) => (d.candidates?.[column] ?? []).map((v) => (v === null ? undefined : v)));
    const proposals = proposeJoins(
      {
        rows: 0,
        columns: Object.fromEntries(keyColumns(refSchema, spec.reference.table).map((c) => [c, values(referenceDocs, c)])),
      },
      {
        rows: 0,
        columns: Object.fromEntries(keyColumns(repSchema, spec.reported.table).map((c) => [c, values(reported, c)])),
      },
      { reference: keyColumns(refSchema, spec.reference.table), reported: keyColumns(repSchema, spec.reported.table) },
    ).slice(0, 3);
    return {
      ...base,
      relationship: { status: 'awaiting_confirmation', proposals, declared },
      coverageLabel: `Reconciled 0 of ${reportedRecords} records: a person has not yet confirmed how these records and ${referenceName} relate.`,
      requests: [],
      ...extras,
    };
  }
  const rc = i.relationship.referenceColumn;
  const pc = i.relationship.reportedColumn;
  const refKeys = new Set(referenceDocs.flatMap((d) => d.keys ?? []));
  const covered: DocSummary[] = [];
  const uncovered: DocSummary[] = [];
  for (const d of reported) ((d.keys ?? []).some((k) => refKeys.has(k)) ? covered : uncovered).push(d);
  const requests = requestsFor(uncovered);
  const referenceRows = referenceDocs.flatMap((d) => d.rows ?? []);
  const reportedRows = covered.flatMap((d) => d.rows ?? []);
  const tol = Math.max(0, i.toleranceMinor ?? 0);
  const result = reconcile(referenceRows, reportedRows, { tolerance: tol });
  const reconciledRecords = result.results
    .filter((r) => r.reportedRows.length > 0 && r.category !== 'ambiguous')
    .reduce((s, r) => s + r.reportedRows.length, 0);
  const parties = [...partyViews(), ...placedParties(uncovered)];
  const disputedCount = parties.reduce((n, p) => n + p.disputed, 0);
  const label = `Reconciled ${reconciledRecords} of ${reportedRecords} reported records${uncovered.length > 0 ? `; ${uncovered.length} document${uncovered.length === 1 ? '' : 's'} from ${new Set(uncovered.map(forWhat)).size} sender${new Set(uncovered.map(forWhat)).size === 1 ? '' : 's'} with nothing to check against yet, placed and totalled` : ''}${result.counts.ambiguous > 0 ? `; ${result.counts.ambiguous} ambiguous, held for a person` : ''}${disputedCount > 0 ? `; ${disputedCount} disputed` : ''}.${tol > 0 ? ` Amounts within ${fromMinor(tol)} count as matched (accepted by a person).` : ' Amounts must agree exactly after rounding to the paisa/cent.'}`;
  // with no column that says whose each reference row is, "only in the reference" cannot be read as owed (ADR 0080)
  const unscoped =
    spec.reference.party === undefined && result.counts.missing_from_reported > 0
      ? ` ${result.counts.missing_from_reported} record${result.counts.missing_from_reported === 1 ? ' is' : 's are'} only in ${referenceName}; nothing in it says whose they are, so they may belong to parties that sent nothing.`
      : '';
  return {
    ...base,
    documents: { ...base.documents, reconciled: covered.length, awaitingReference: uncovered.length },
    records: { reported: reportedRecords, reconciled: reconciledRecords, ...(disputedCount > 0 ? { disputed: disputedCount } : {}) },
    relationship: { status: 'confirmed', referenceColumn: rc, reportedColumn: pc, by: i.relationship.by, at: i.relationship.at },
    coverageLabel: label + unscoped,
    requests,
    ...(sentence(requests) !== undefined ? { request: sentence(requests)! } : {}),
    result: { ...result, toleranceUsed: tol },
    parties,
    ...extras,
  };

  /** The reconciled parties, each difference explained: the arithmetic only, and a pattern where most share one. */
  function partyViews(): PartyView[] {
    const written = new Map<string, string>();
    const note = (docs: readonly DocSummary[]) => {
      for (const d of docs)
        for (const [k, dv] of d.written ?? []) {
          if (!written.has(keyOf(k))) written.set(keyOf(k), k);
          // a record told apart by its detail is written as both ("P-1 / E-2")
          if (dv !== null) written.set(`${keyOf(k)}/${keyOf(dv)}`, `${k} / ${dv}`);
        }
    };
    note(covered);
    note(referenceDocs);
    const companions = (sp.compare ?? []).map((c) => ({
      label: c.label,
      expected: amountsByKey(referenceDocs, c.reference),
      reported: amountsByKey(covered, c.reported),
    }));
    // whose each record is: the sender of the statement it is on; a record only in the reference goes to the sender its
    // reference party is matched with elsewhere (the register may spell out a name the file abbreviates)
    const reportedParty = new Map<string, string>();
    for (const r of reportedRows) if (r.party !== undefined) reportedParty.set(r.key, r.party);
    const referenceParty = new Map<string, string>();
    for (const r of referenceRows) if (r.party !== undefined) referenceParty.set(r.key, r.party);
    const alias = new Map<string, string>();
    for (const [k, rp] of referenceParty) {
      const sender = reportedParty.get(k);
      if (sender !== undefined && !alias.has(keyOf(rp))) alias.set(keyOf(rp), sender);
    }
    const partyOf = (key: string): string | undefined =>
      reportedParty.get(key) ??
      (referenceParty.has(key) ? (alias.get(keyOf(referenceParty.get(key)!)) ?? referenceParty.get(key)) : undefined);
    const by = new Map<string, PartyView & { differences: DifferenceLine[]; documents: { sourceId: string; filename: string }[] }>();
    const viewOf = (party: string) => {
      let v = by.get(keyOf(party));
      if (v === undefined) {
        v = {
          party,
          documents: [],
          reconciled: true,
          records: 0,
          reportedTotal: 0,
          matched: 0,
          differences: [],
          disputed: 0,
          shortTotal: 0,
          overTotal: 0,
        };
        by.set(keyOf(party), v);
      }
      return v;
    };
    for (const d of covered) {
      const v = viewOf(forWhat(d));
      v.documents.push({ sourceId: d.sourceId, filename: d.filename });
    }
    const letterWhy = new Map<string, Explanation>();
    // a person's dispute replaces a reply's for the same record: sorted so it is set last
    const disputeOf = new Map<string, NonNullable<DifferenceLine['disputed']>>();
    for (const x of [...(i.disputes ?? [])].sort((a, b) => (a.from === b.from ? 0 : a.from === 'reply' ? -1 : 1)))
      disputeOf.set(keyOf(x.key), { from: x.from, why: x.why, at: x.at, ...(x.by !== undefined ? { by: x.by } : {}) });
    const mutable = (v: PartyView) => v as { -readonly [K in keyof PartyView]: PartyView[K] };
    for (const r of result.results) {
      const party = partyOf(r.key) ?? r.party;
      if (party === undefined) continue;
      const v = mutable(viewOf(party));
      if (r.reportedRows.length > 0) v.records += r.reportedRows.length;
      if (r.reported !== undefined) v.reportedTotal += r.reported;
      if (r.category === 'matched') v.matched++;
      if (r.category === 'matched' || r.category === 'ambiguous') continue;
      const explain = (names: { referenceName: string; reportedName: string }) =>
        explainDifference(r, {
          ...names,
          ...(sp.factors !== undefined ? { factors: sp.factors } : {}),
          companions: companions.map((c) => ({
            label: c.label,
            ...(c.expected.has(r.key) ? { expected: c.expected.get(r.key)! } : {}),
            ...(c.reported.has(r.key) ? { reported: c.reported.get(r.key)! } : {}),
          })),
        });
      const why = explain({ referenceName, reportedName });
      const forLetter = explain(LETTER_NAMES);
      if (forLetter !== undefined) letterWhy.set(r.key, forLetter);
      (v.differences as DifferenceLine[]).push({
        key: r.key,
        reference: written.get(r.key) ?? r.key,
        category: r.category,
        ...(r.expected !== undefined ? { expected: r.expected } : {}),
        ...(r.reported !== undefined ? { reported: r.reported } : {}),
        ...(why !== undefined ? { why } : {}),
        ...(forLetter !== undefined ? { letterReason: forLetter.reason } : {}),
        ...(disputeOf.has(r.key) ? { disputed: disputeOf.get(r.key)! } : {}),
      });
      if (disputeOf.has(r.key)) v.disputed++;
      if (r.category === 'underpaid') v.shortTotal += -(r.difference ?? 0);
      if (r.category === 'missing_from_reported') v.shortTotal += r.expected ?? 0;
      if (r.category === 'overpaid') v.overTotal += r.difference ?? 0;
    }
    return [...by.values()].map((v) => {
      const pattern = patternOf(
        v.differences.map((x) => x.why).filter((x): x is Explanation => x !== undefined),
        { referenceName, reportedName },
      );
      const letterPattern = patternOf(
        v.differences
          .filter((x) => x.category !== 'unexpected_in_reported' && x.why?.kind !== 'rounding')
          .map((x) => letterWhy.get(x.key))
          .filter((x): x is Explanation => x !== undefined),
        LETTER_NAMES,
      );
      return { ...v, ...(pattern !== undefined ? { pattern } : {}), ...(letterPattern !== undefined ? { letterPattern } : {}) };
    });
  }
}

/** The records each reconciled party is asked about: short, not reported, or reported higher; in currency units. */
export function queryLinesOf(r: ReconciliationRecord): { party: string; lines: QueryLine[]; pattern?: string }[] {
  const major = (n: number | undefined) => (n === undefined ? undefined : Number(fromMinor(n)));
  return (r.parties ?? [])
    .filter((p) => p.reconciled)
    .map((p) => ({
      party: p.party,
      lines: p.differences
        // a record only on the statement is for our own register to catch up with; a rounding is not worth a letter, and
        // neither is a record our own register shows nothing due on
        .filter(
          (x) =>
            x.category !== 'unexpected_in_reported' &&
            x.why?.kind !== 'rounding' &&
            !(x.category === 'missing_from_reported' && (x.expected ?? 0) === 0),
        )
        .map((x): QueryLine => {
          const expected = major(x.expected);
          const stated = major(x.reported);
          const kind = x.category === 'missing_from_reported' ? 'not_reported' : x.category === 'overpaid' ? 'over' : 'short';
          return {
            reference: x.reference,
            kind,
            ...(expected !== undefined ? { expected } : {}),
            ...(stated !== undefined ? { stated } : {}),
            short: kind === 'over' ? 0 : Math.round(((expected ?? 0) - (stated ?? 0)) * 100) / 100,
            ...(x.letterReason !== undefined && x.why?.kind !== 'not_reported' ? { why: x.letterReason } : {}),
          };
        }),
      ...(p.letterPattern !== undefined ? { pattern: p.letterPattern } : {}),
    }));
}

const resultsDir = (w: WorkspaceRecord, dc: WorkspaceDataConfig) => join(dc.dataRootDir, w.workspaceId, 'extensions', 'results');
const RELATIONSHIP_ID = /^[a-z][a-z0-9_]{0,39}$/;
const EXTENSION_ID = /^ext_[0-9a-f]{20}$/;
/** The first relationship keeps the file it always had; a further one is stored beside it. */
const file = (w: WorkspaceRecord, dc: WorkspaceDataConfig, extensionId: string, relationshipId?: string) =>
  join(
    resultsDir(w, dc),
    relationshipId === undefined || relationshipId === MAIN_RELATIONSHIP ? `${extensionId}.json` : `${extensionId}~${relationshipId}.json`,
  );
const summariesFile = (w: WorkspaceRecord, dc: WorkspaceDataConfig, extensionId: string, relationshipId?: string) =>
  join(resultsDir(w, dc), `${extensionId}~${relationshipId ?? MAIN_RELATIONSHIP}.summaries.json`);

/** Written whole or not at all: a reader never sees half a file. */
async function writeAtomically(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, text);
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

export async function putReconciliation(w: WorkspaceRecord, dc: WorkspaceDataConfig, r: ReconciliationRecord): Promise<void> {
  await mkdir(resultsDir(w, dc), { recursive: true });
  await writeAtomically(file(w, dc, r.extensionId, r.relationshipId), JSON.stringify(r));
}

/** The latest result of one relationship of a workflow: its first (`reconcile`) when no relationship is named. */
export async function getReconciliation(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  extensionId: string,
  relationshipId?: string,
): Promise<ReconciliationRecord | undefined> {
  if (!EXTENSION_ID.test(extensionId)) return undefined;
  if (relationshipId !== undefined && !RELATIONSHIP_ID.test(relationshipId)) return undefined;
  return readFile(file(w, dc, extensionId, relationshipId), 'utf8')
    .then((t) => JSON.parse(t) as ReconciliationRecord)
    .catch(() => undefined);
}

/** The latest result of every relationship the workflow's blueprint reconciles, its first first. */
export async function getReconciliations(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  ext: { readonly extensionId: string; readonly blueprint: Blueprint },
): Promise<ReconciliationRecord[]> {
  const out: ReconciliationRecord[] = [];
  for (const r of relationshipsOf(ext.blueprint)) {
    const rec = await getReconciliation(w, dc, ext.extensionId, r.id);
    if (rec !== undefined) out.push(rec);
  }
  return out;
}

/** The summaries the last run left for one relationship, by source id: reused for every document whose fingerprint is unchanged. */
export async function getSummaries(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  extensionId: string,
  relationshipId?: string,
): Promise<Map<string, DocSummary>> {
  if (!EXTENSION_ID.test(extensionId)) return new Map();
  try {
    const t = JSON.parse(await readFile(summariesFile(w, dc, extensionId, relationshipId), 'utf8')) as {
      readonly version: number;
      readonly summaries: readonly DocSummary[];
    };
    return t.version === SUMMARIES_VERSION ? new Map(t.summaries.map((x) => [x.sourceId, x])) : new Map();
  } catch {
    return new Map();
  }
}
const SUMMARIES_VERSION = 1;

export async function putSummaries(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  extensionId: string,
  relationshipId: string | undefined,
  summaries: readonly DocSummary[],
): Promise<void> {
  await mkdir(resultsDir(w, dc), { recursive: true });
  await writeAtomically(summariesFile(w, dc, extensionId, relationshipId), JSON.stringify({ version: SUMMARIES_VERSION, summaries }));
}

/** Removes the stored results and summaries of relationships the workflow no longer reconciles. */
export async function pruneReconciliations(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  ext: { readonly extensionId: string; readonly blueprint: Blueprint },
): Promise<void> {
  const keep = new Set(relationshipsOf(ext.blueprint).map((r) => r.id));
  const names = await readdir(resultsDir(w, dc)).catch(() => [] as string[]);
  for (const n of names) {
    const m = new RegExp(`^${ext.extensionId}~([a-z][a-z0-9_]{0,39})(\\.summaries)?\\.json$`).exec(n);
    if (m !== null && !keep.has(m[1]!)) await rm(join(resultsDir(w, dc), n), { force: true });
  }
}

/**
 * What changed since the last result of the same relationship: documents read or reused, and records by key. A record is
 * unchanged when its category, both amounts and the rows it came from are the same.
 */
export function sinceLastOf(
  previous: ReconciliationRecord | undefined,
  next: ReconciliationRecord,
  documents: SinceLast['documents'],
): SinceLast | undefined {
  if (previous === undefined) return undefined;
  const sig = (r: Reconciliation['results'][number]) =>
    JSON.stringify([r.category, r.expected ?? null, r.reported ?? null, r.reference, r.reportedRows]);
  let records: SinceLast['records'];
  if (previous.result !== undefined && next.result !== undefined) {
    const before = new Map(previous.result.results.map((r) => [r.key, sig(r)]));
    const after = new Map(next.result.results.map((r) => [r.key, sig(r)]));
    let added = 0;
    let changed = 0;
    let unchanged = 0;
    for (const [k, v] of after) {
      const b = before.get(k);
      if (b === undefined) added++;
      else if (b === v) unchanged++;
      else changed++;
    }
    records = { new: added, changed, unchanged, gone: [...before.keys()].filter((k) => !after.has(k)).length };
  }
  const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
  const docs = `${n(documents.read, 'document')} read, ${n(documents.reused, 'document')} reused unread${documents.removed > 0 ? `, ${n(documents.removed, 'document')} no longer used` : ''}`;
  const recs =
    records === undefined
      ? ''
      : `; ${n(records.new, 'record')} new, ${records.changed} changed, ${records.gone} gone, ${records.unchanged} unchanged`;
  return { documents, ...(records !== undefined ? { records } : {}), sentence: `Since the last run: ${docs}${recs}.` };
}
