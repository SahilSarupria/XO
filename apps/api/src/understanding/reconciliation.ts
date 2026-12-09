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
import type { Blueprint, ReconcileSide, ReconcileSpec } from '@xo/blueprints';
import type { DocumentSchema } from '@xo/document-fields';
import {
  explainDifference,
  fromMinor,
  keyOf,
  patternOf,
  overlapOf,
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
import { heldInWords, usableRows } from '../document-fields/usable.js';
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
}

/** How a letter to the party names the two sides. */
const LETTER_NAMES = { referenceName: 'our records', reportedName: 'your statement' } as const;

interface DocRows {
  readonly sourceId: string;
  readonly filename: string;
  readonly reading: StoredReading;
  /** A person accepted the reading as it is: its held rows are used too. */
  readonly accepted?: boolean;
  /** Who it is from, by its file name. */
  readonly issuer?: string;
}

function rowsOf(d: DocRows, table: string, side: ReconcileSide, keyColumn: string): CompareRow[] {
  const out: CompareRow[] = [];
  usableRows(d.reading, table, d.accepted).forEach(({ row, index: i }) => {
    const key = row[keyColumn]?.value;
    if (key === undefined || String(key).trim() === '') return;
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
  });
  return out;
}

const columnValues = (docs: readonly DocRows[], table: string, column: string): (string | undefined)[] =>
  docs.flatMap((d) =>
    usableRows(d.reading, table, d.accepted).map(({ row: r }) => (r[column] === undefined ? undefined : String(r[column]!.value))),
  );

/** Each record's other amounts (minor units), by key, where the key is on one row only. */
function amountsByKey(docs: readonly DocRows[], table: string, key: string, column: string): Map<string, number> {
  const seen = new Map<string, number | null>();
  for (const d of docs)
    for (const { row } of usableRows(d.reading, table, d.accepted)) {
      const k = row[key]?.value;
      const v = row[column]?.value;
      if (k === undefined) continue;
      const kk = keyOf(String(k));
      seen.set(kk, seen.has(kk) || typeof v !== 'number' ? null : toMinor(v));
    }
  return new Map([...seen].filter((e): e is [string, number] => e[1] !== null));
}

/** Two documents with the same records, row for row: one file saved twice (the same statement as .xlsx and .xlsb). */
function signatureOf(d: DocRows, table: string, key: string, amount: string): string {
  return usableRows(d.reading, table, d.accepted)
    .map(({ row }) => `${row[key]?.value ?? ''}|${row[amount]?.value ?? ''}`)
    .sort()
    .join('\n');
}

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
  /** Disputed records: a person's take precedence over a reply's for the same key. */
  readonly disputes?: readonly Dispute[];
}): ReconciliationRecord | undefined {
  const spec = i.blueprint.reconcile;
  if (spec === undefined) return undefined;
  const sp: ReconcileSpec = spec;
  const refSchema = i.schemas.find((s) => s.id === spec.reference.schema);
  const repSchema = i.schemas.find((s) => s.id === spec.reported.schema);
  if (refSchema === undefined || repSchema === undefined) return undefined;
  const referenceName = spec.referenceName ?? `the ${refSchema.label.toLowerCase()}`;
  const reportedName = spec.reportedName ?? `the ${repSchema.label.toLowerCase()}`;
  const partyLabel =
    spec.reported.party === undefined
      ? undefined
      : repSchema.tables.find((t) => t.name === spec.reported.table)?.columns.find((c) => c.name === spec.reported.party)?.label;
  const mode = `record by record: each ${repSchema.label.toLowerCase()} row (one per record, no payment event) against ${referenceName}`;
  // one file saved twice is one document: the later copy is counted once, and said
  const duplicates: { sourceId: string; filename: string; sameAs: string }[] = [];
  const firstBySignature = new Map<string, DocRows>();
  const reported: DocRows[] = [];
  for (const d of i.reported) {
    const sig = signatureOf(d, spec.reported.table, spec.reported.key, spec.reported.amount);
    const first = sig === '' ? undefined : firstBySignature.get(sig);
    if (first !== undefined) duplicates.push({ sourceId: d.sourceId, filename: d.filename, sameAs: first.filename });
    else {
      if (sig !== '') firstBySignature.set(sig, d);
      reported.push(d);
    }
  }
  const held = [...i.reference.map((d) => [d, spec.reference.table] as const), ...reported.map((d) => [d, spec.reported.table] as const)]
    .map(([d, t]) => ({ sourceId: d.sourceId, filename: d.filename, what: d.accepted === true ? undefined : heldInWords(d.reading, t) }))
    .filter((x): x is { sourceId: string; filename: string; what: string } => x.what !== undefined);
  const extras = {
    ...(duplicates.length > 0 ? { duplicates } : {}),
    ...(held.length > 0 ? { held } : {}),
  };
  const rowsIn = (d: DocRows) => usableRows(d.reading, spec.reported.table, d.accepted).length;
  const reportedRecords = reported.reduce((s, d) => s + rowsIn(d), 0);
  const base = {
    extensionId: i.extensionId,
    at: i.at,
    mode,
    referenceName,
    reportedName,
    ...(partyLabel !== undefined ? { partyLabel } : {}),
    ...((repSchema.currency ?? refSchema.currency) !== undefined ? { currency: (repSchema.currency ?? refSchema.currency)! } : {}),
    documents: { reference: i.reference.length, reported: reported.length, reconciled: 0, awaitingReference: 0 },
    records: { reported: reportedRecords, reconciled: 0 },
  };
  const forWhat = (d: DocRows): string => {
    const party = spec.reported.party;
    const names =
      party === undefined
        ? []
        : [
            ...new Set(
              usableRows(d.reading, spec.reported.table, d.accepted)
                .map(({ row: r }) => r[party]?.value)
                .filter((v) => v !== undefined)
                .map(String),
            ),
          ];
    return names.length === 1 ? names[0]! : (d.issuer ?? d.filename);
  };
  // a document with no reference is placed under its party with its totals: shown, not dropped (ADR 0083)
  const placedParties = (docs: readonly DocRows[]): PartyView[] => {
    const by = new Map<string, DocRows[]>();
    for (const d of docs) by.set(forWhat(d), [...(by.get(forWhat(d)) ?? []), d]);
    return [...by].map(([party, ds]) => ({
      party,
      documents: ds.map((d) => ({ sourceId: d.sourceId, filename: d.filename })),
      reconciled: false,
      records: ds.reduce((s, d) => s + rowsIn(d), 0),
      reportedTotal: ds.reduce(
        (s, d) =>
          s +
          usableRows(d.reading, spec.reported.table, d.accepted).reduce((t, { row }) => {
            const v = row[spec.reported.amount]?.value;
            return t + (typeof v === 'number' ? toMinor(v) : 0);
          }, 0),
        0,
      ),
      matched: 0,
      differences: [],
      disputed: 0,
      shortTotal: 0,
      overTotal: 0,
    }));
  };
  const requestsFor = (docs: readonly DocRows[]): ReferenceRequest[] =>
    docs.map((d) => ({
      sourceId: d.sourceId,
      filename: d.filename,
      forWhat: forWhat(d),
      records: rowsIn(d),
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
  if (i.reference.length === 0) {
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
          keyColumns(repSchema, spec.reported.table).map((c) => [c, columnValues(reported, spec.reported.table, c)]),
        ),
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
  const refValues = columnValues(i.reference, spec.reference.table, rc);
  const covered: DocRows[] = [];
  const uncovered: DocRows[] = [];
  for (const d of reported) (overlapOf(refValues, columnValues([d], spec.reported.table, pc)).matched > 0 ? covered : uncovered).push(d);
  const requests = requestsFor(uncovered);
  const referenceRows = i.reference.flatMap((d) => rowsOf(d, spec.reference.table, spec.reference, rc));
  const reportedRows = covered.flatMap((d) => rowsOf(d, spec.reported.table, spec.reported, pc));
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
    const note = (docs: readonly DocRows[], table: string, column: string, detailColumn?: string) => {
      for (const d of docs)
        for (const { row } of usableRows(d.reading, table, d.accepted)) {
          const k = row[column]?.value;
          if (k === undefined) continue;
          if (!written.has(keyOf(String(k)))) written.set(keyOf(String(k)), String(k));
          // a record told apart by its detail is written as both ("P-1 / E-2")
          const dv = detailColumn !== undefined ? row[detailColumn]?.value : undefined;
          if (dv !== undefined && String(dv).trim() !== '')
            written.set(`${keyOf(String(k))}/${keyOf(String(dv))}`, `${String(k)} / ${String(dv)}`);
        }
    };
    note(covered, sp.reported.table, pc, sp.reported.detail);
    note(i.reference, sp.reference.table, rc, sp.reference.detail);
    const companions = (sp.compare ?? []).map((c) => ({
      label: c.label,
      expected: amountsByKey(i.reference, sp.reference.table, rc, c.reference),
      reported: amountsByKey(covered, sp.reported.table, pc, c.reported),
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
