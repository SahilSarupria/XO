/**
 * Understanding workstream (ADR 0079) — the seam between what XO understands about a document and the workflow that uses
 * it. For each document a workflow extension receives, in order:
 *
 *   1. a person's placement for it (they said what it is and how its columns map);
 *   2. a remembered layout (Phase 5) that fits it: applied visibly, by the knowledge claim that holds it; drift is a question;
 *   3. the pack's routing (by name, subject, sender or words), as before;
 *   4. otherwise a QUESTION (Phase 3): the roles it could be, ranked, each with its evidence and proposed column mapping (Phase 4/6),
 *      or "no proposal" with why. Never a guess, never a dead end.
 *
 * A document routed by name that turns out not to have what its schema needs is a question too, not an empty reading. Nothing here
 * decides by itself what a first-time document is: a person confirms, and the confirmation is remembered.
 */
import { proposeDocumentKinds, type CanonicalSource } from '@xo/compiler';
import { relationshipsOf, routeDocument, type Blueprint, type DocumentShape } from '@xo/blueprints';
import type { DocumentInput, DocumentReading, DocumentSchema } from '@xo/document-fields';
import {
  DEFAULT_LAYOUT_THRESHOLD,
  fingerprintOf,
  issuerOf,
  layoutSimilarity,
  matchLayout,
  profileDocument,
  proposeRoles,
  type DocumentProfile,
  type RoleHint,
  type RoleProposal,
} from '@xo/understanding';
import type { StoredLayout } from './layouts.js';

/**
 * The columns of each schema table that say who a row is from or owed by (the party of a ledger rule or of a reconciliation side).
 * When a document has no column for one, its sender, by its file name, fills it, visibly (`issuerOf`).
 */
export function issuerColumnsOf(b: Blueprint): Record<string, Record<string, string[]>> {
  const out: Record<string, Record<string, string[]>> = {};
  const add = (schemaId: string, table: string, column: string) => {
    const t = ((out[schemaId] ??= {})[table] ??= []);
    if (!t.includes(column)) t.push(column);
  };
  for (const [schemaId, rule] of Object.entries(b.ledger?.intake ?? {}))
    if (rule.party !== undefined && 'column' in rule.party) {
      const table = rule.as === 'expected' ? rule.table : rule.table;
      if (table !== undefined) add(schemaId, table, rule.party.column);
    }
  for (const r of relationshipsOf(b))
    for (const side of [r.spec.reference, r.spec.reported]) if (side.party !== undefined) add(side.schema, side.table, side.party);
  return out;
}

/** Who a document is from, by its file name among the batch's, the pack's vocabulary words being words about documents. */
export function issuerFor(b: Blueprint, filename: string, siblings: readonly string[]): string | undefined {
  const words = Object.entries(b.vocabulary ?? {})
    .flatMap(([k, v]) => [k, ...v])
    .flatMap((w) => w.toLowerCase().split(/[^a-z0-9]+/));
  return issuerOf(filename, siblings, words);
}

/** The values a reading fills from the document's sender: its issuer columns the mapping does not map. */
export function issuerConstants(
  b: Blueprint,
  schemaId: string,
  issuer: string | undefined,
  filename: string,
  columnMaps?: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Record<string, Record<string, { value: string; from: string }>> | undefined {
  if (issuer === undefined) return undefined;
  const out: Record<string, Record<string, { value: string; from: string }>> = {};
  for (const [table, columns] of Object.entries(issuerColumnsOf(b)[schemaId] ?? {}))
    for (const c of columns)
      if (columnMaps?.[table]?.[c] === undefined) (out[table] ??= {})[c] = { value: issuer, from: `the file name “${filename}”` };
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface Placement {
  readonly sourceId: string;
  readonly schemaId: string;
  readonly columnMaps?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly fieldLabels?: Readonly<Record<string, string>>;
  readonly by: string;
  readonly at: string;
  /** The knowledge claim that remembers this layout, when one was recorded. */
  readonly layoutClaimId?: string;
}

export interface Question {
  readonly sourceId: string;
  readonly filename: string;
  /** `role`: what is this document? `drift`: a remembered layout changed; confirm again. */
  readonly kind: 'role' | 'drift';
  readonly why: string;
  /** Best first; empty when nothing fits (then `why` says so). */
  readonly proposals: readonly RoleProposal[];
  /** When the pack's routing placed it by name and its contents did not fit. */
  readonly routedAs?: string;
  readonly layoutClaimId?: string;
  /** The document's tables, by their headers (structure, never a value): what a person can choose a column from. */
  readonly documentTables?: readonly { readonly headers: readonly string[]; readonly records: number }[];
  readonly at: string;
}

/** The headers of each of a document's tables, for a person choosing columns (structure only). */
export const documentTablesOf = (profile: DocumentProfile): NonNullable<Question['documentTables']> =>
  profile.tables.slice(0, 10).map((t) => ({ headers: t.columns.slice(0, 80).map((c) => c.header), records: t.records }));

export interface Unreadable {
  readonly sourceId: string;
  readonly filename: string;
  readonly why: string;
  readonly at: string;
}

export interface Placed {
  readonly schemaId: string;
  readonly how: 'person' | 'layout' | 'routing';
  readonly mapping?: {
    readonly id: string;
    readonly how: 'person' | 'layout';
    readonly columnMaps?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly fieldLabels?: Readonly<Record<string, string>>;
  };
  readonly layout?: {
    readonly claimId: string;
    readonly similarity: number;
    readonly added: readonly string[];
    readonly dropped: readonly string[];
  };
}

export interface Opened {
  readonly shape: DocumentShape;
  readonly input: DocumentInput;
  readonly canonical: CanonicalSource;
}

/** The weak hints for each schema: the pack's routing words and the compiler's kind proposals. */
export function hintsFor(b: Blueprint, opened: Opened): Record<string, RoleHint> {
  const low = (s: string) => s.toLowerCase();
  const kinds = proposeDocumentKinds(opened.canonical);
  const out: Record<string, RoleHint> = {};
  for (const [schemaId, r] of Object.entries(b.routing)) {
    const evidence: string[] = [];
    let score = 0;
    const name = low(opened.shape.filename);
    const w = r.filename?.find((x) => name.includes(low(x)));
    if (w !== undefined) {
      score += 0.4;
      evidence.push(`its file name has “${w}”`);
    }
    const subject = opened.shape.email?.subject;
    const sw = subject === undefined ? undefined : r.subject?.find((x) => low(subject).includes(low(x)));
    if (sw !== undefined) {
      score += 0.4;
      evidence.push(`its email subject has “${sw}”`);
    }
    for (const k of kinds)
      if (r.kinds?.includes(k.kind)) {
        score += 0.4 * k.score;
        evidence.push(
          `XO's document-kind cues propose “${k.label.toLowerCase()}” (${k.evidence
            .map((e) => e.where)
            .slice(0, 2)
            .join(', ')})`,
        );
        break;
      }
    if (score > 0) out[schemaId] = { score: Math.min(1, score), evidence };
  }
  return out;
}

/** What a document is, and how to read it; or the question to ask. */
export function decidePlacement(i: {
  readonly blueprint: Blueprint;
  readonly schemas: readonly DocumentSchema[];
  readonly sourceId: string;
  readonly opened: Opened;
  readonly placements: readonly Placement[];
  readonly layouts: readonly StoredLayout[];
  readonly at: string;
  /** Who the document is from, by its file name, when that says. */
  readonly issuer?: string;
  /** A person said it was placed wrongly: ask again, and use no layout, name or earlier answer to place it (ADR 0084). */
  readonly reopened?: boolean;
  /** E5: who a document of that name is from (as `issuer` is found), to tell a sender's changed layout from a new document. */
  readonly issuerOfName?: (filename: string) => string | undefined;
}): { readonly placed: Placed; readonly profile: DocumentProfile } | { readonly question: Question; readonly profile: DocumentProfile } {
  const profile = profileDocument(i.opened.input);
  if (i.reopened === true) {
    const q = roleQuestion(
      i.sourceId,
      i.opened.shape.filename,
      profile,
      proposeRoles(profile, i.schemas, {
        ...(i.blueprint.vocabulary !== undefined ? { vocabulary: i.blueprint.vocabulary } : {}),
        hints: hintsFor(i.blueprint, i.opened),
        ...(i.issuer !== undefined ? { issuer: i.issuer, issuerColumns: issuerColumnsOf(i.blueprint) } : {}),
      }),
      i.at,
    );
    return { profile, question: { ...q, why: `A person said XO placed it wrongly. ${q.why}` } };
  }
  const p = i.placements.find((x) => x.sourceId === i.sourceId && i.schemas.some((s) => s.id === x.schemaId));
  if (p !== undefined)
    return {
      profile,
      placed: {
        schemaId: p.schemaId,
        how: 'person',
        mapping: {
          id: p.layoutClaimId ?? `placement:${p.sourceId}:${p.at}`,
          how: 'person',
          ...(p.columnMaps !== undefined ? { columnMaps: p.columnMaps } : {}),
          ...(p.fieldLabels !== undefined ? { fieldLabels: p.fieldLabels } : {}),
        },
      },
    };
  // a remembered layout, for one of this blueprint's schemas
  let apply: Placed | undefined;
  let drift: { why: string; claimId: string; similarity: number } | undefined;
  let senderChanged: { sentence: string; claimId: string } | undefined;
  for (const l of i.layouts) {
    if (!i.schemas.some((s) => s.id === l.layout.schemaId)) continue;
    const m = matchLayout(l.layout, profile, l.threshold ?? DEFAULT_LAYOUT_THRESHOLD);
    if (m.decision === 'apply' && (apply?.layout === undefined || m.similarity > apply.layout.similarity))
      apply = {
        schemaId: l.layout.schemaId,
        how: 'layout',
        mapping: {
          id: l.claimId,
          how: 'layout',
          columnMaps: l.layout.columnMaps,
          ...(l.layout.fieldLabels !== undefined ? { fieldLabels: l.layout.fieldLabels } : {}),
        },
        layout: { claimId: l.claimId, similarity: m.similarity, added: m.added, dropped: m.dropped },
      };
    else if (m.decision === 'drift' && (drift === undefined || m.similarity > drift.similarity))
      drift = { why: m.why, claimId: l.claimId, similarity: m.similarity };
  }
  if (apply !== undefined) return { profile, placed: apply };
  // E5: the same sender's documents were read with columns a person confirmed, and this one's header is not like them: its layout
  // changed (renamed or reordered columns). Placed by its name instead, it would be read by guesswork or not at all
  if (drift === undefined && i.issuer !== undefined && i.issuerOfName !== undefined)
    for (const l of i.layouts)
      if (
        i.schemas.some((s) => s.id === l.layout.schemaId) &&
        l.sourceName !== undefined &&
        l.sourceName !== i.opened.shape.filename &&
        i.issuerOfName(l.sourceName) === i.issuer
      ) {
        senderChanged = {
          sentence: `Documents from ${i.issuer} were read with columns a person confirmed on “${l.sourceName}”, but this one’s columns are different`,
          claimId: l.claimId,
        };
        break;
      }
  const proposals = () =>
    proposeRoles(profile, i.schemas, {
      ...(i.blueprint.vocabulary !== undefined ? { vocabulary: i.blueprint.vocabulary } : {}),
      hints: hintsFor(i.blueprint, i.opened),
      ...(i.issuer !== undefined ? { issuer: i.issuer, issuerColumns: issuerColumnsOf(i.blueprint) } : {}),
    });
  if (drift !== undefined || senderChanged !== undefined)
    return {
      profile,
      question: {
        sourceId: i.sourceId,
        filename: i.opened.shape.filename,
        kind: 'drift',
        why: `${drift !== undefined ? `It looks like a layout a person confirmed before, but ${drift.why}` : senderChanged!.sentence}. XO does not apply a mapping that may be stale.`,
        proposals: proposals(),
        layoutClaimId: drift?.claimId ?? senderChanged!.claimId,
        documentTables: documentTablesOf(profile),
        at: i.at,
      },
    };
  // a constructed design names its documents by layout (ADR 0080): the header of the documents it was built from
  for (const s of i.schemas)
    for (const l of i.blueprint.routing[s.id]?.layouts ?? [])
      if (profile.tables.some((t) => layoutSimilarity(l.keys, fingerprintOf(t).keys) >= DEFAULT_LAYOUT_THRESHOLD))
        return { profile, placed: { schemaId: s.id, how: 'routing' } };
  const routed = routeDocument(i.opened.shape, i.blueprint.routing);
  if (routed !== undefined && i.schemas.some((s) => s.id === routed)) return { profile, placed: { schemaId: routed, how: 'routing' } };
  return { profile, question: roleQuestion(i.sourceId, i.opened.shape.filename, profile, proposals(), i.at) };
}

/** The question for a document no rule placed. */
export function roleQuestion(
  sourceId: string,
  filename: string,
  profile: DocumentProfile,
  proposals: readonly RoleProposal[],
  at: string,
  routedAs?: { readonly schemaId: string; readonly label: string; readonly missing: string },
): Question {
  const tables = profile.tables.length;
  const records = profile.tables.reduce((s, t) => s + t.records, 0);
  const shape =
    tables === 0
      ? 'it has no table XO could find a header for'
      : `it has ${tables === 1 ? 'a table' : `${tables} tables`} with ${records} record${records === 1 ? '' : 's'}`;
  const why =
    routedAs !== undefined
      ? `Its name or subject suggested a ${routedAs.label.toLowerCase()}, but ${routedAs.missing} by the names XO knows. ${
          proposals[0]?.schemaId === routedAs.schemaId
            ? 'Confirm the columns XO proposes for it, or say it is something else.'
            : proposals.length > 0
              ? 'Here is what it could be instead.'
              : 'Nothing else fits either.'
        }`
      : proposals.length > 0
        ? `No rule placed it: ${shape}. Here is what it could be, best first. Confirm one (and its columns), or set it aside.`
        : `No rule placed it and nothing this workflow reads fits it: ${shape}. Set it aside, or supply it in another form.`;
  return {
    sourceId,
    filename,
    kind: 'role',
    why,
    proposals,
    ...(routedAs !== undefined ? { routedAs: routedAs.schemaId } : {}),
    documentTables: documentTablesOf(profile),
    at,
  };
}

/**
 * E5: required columns of a table that was read, found in none of its rows: the document has no column by any name XO knows for
 * them (a sender renamed its columns, say). Its rows would all be held, and a reconciliation would call every record missing.
 */
export function missingRequiredColumns(reading: DocumentReading, schema: DocumentSchema): string[] {
  const out: string[] = [];
  for (const t of schema.tables) {
    const rows = reading.tables[t.name];
    if (rows === undefined || rows.length === 0) continue;
    for (const c of t.columns)
      if (c.required === true && rows.every((r) => r[c.name] === undefined)) out.push(`no ${c.label.toLowerCase()} column could be found`);
  }
  return out;
}

/**
 * What a reading lacks that its schema needs by structure (a whole table, a required field, a required column of a table it has):
 * undefined when it has it all.
 */
export function structuralMiss(reading: DocumentReading, schema: DocumentSchema): string | undefined {
  const missing: string[] = [];
  for (const t of schema.tables) {
    const needed = (t.minRows ?? 0) > 0 || t.columns.some((c) => c.required === true);
    if (needed && reading.tables[t.name] === undefined) missing.push(`no table of ${t.label.toLowerCase()} could be read`);
  }
  for (const f of schema.fields)
    if (f.required === true && reading.fields[f.name] === undefined) missing.push(`no ${f.label.toLowerCase()} could be read`);
  missing.push(...missingRequiredColumns(reading, schema));
  return missing.length === 0 ? undefined : missing.join(', ');
}
