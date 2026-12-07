/**
 * Phase 4 — what a document is, by its structure: each candidate role (a schema from pack data) is scored by how well the
 * document's tables and details can be mapped onto it (Phase 6), and by the weak hints a host may add (file-name words, an email's
 * subject, the compiler's kind proposals). The result is a ranked list of PROPOSALS with their evidence. Nothing here places a
 * document: a person confirms a first-time role; only a remembered, confirmed layout is applied without asking (Phase 5).
 */
import type { DocumentSchema } from '@xo/document-fields';
import { ISSUER_CONFIDENCE, mapFields, mapTable, type FieldMapping, type TableMapping } from './mapping.js';
import type { DocumentProfile } from './profile.js';
import type { Vocabulary } from './text.js';

export interface RoleHint {
  /** 0..1: how strongly the hints point at this role. */
  readonly score: number;
  readonly evidence: readonly string[];
}

export interface RoleProposal {
  readonly schemaId: string;
  readonly label: string;
  /** What a document in this role is, in the pack's words: how a person tells two close roles apart. */
  readonly description?: string;
  /** 0..1: a ranking aid, not a probability. */
  readonly score: number;
  /** `strong`: every required column and field found by name and well ahead of the next role. Still a proposal. */
  readonly strength: 'strong' | 'weak';
  readonly tables: readonly TableMapping[];
  readonly fields: readonly FieldMapping[];
  /** In plain words: what the document has and lacks for this role. */
  readonly evidence: readonly string[];
  /** What it would still need (required columns or fields with no proposal). */
  readonly missing: readonly string[];
}

export interface RoleOptions {
  readonly vocabulary?: Vocabulary;
  readonly hints?: Readonly<Record<string, RoleHint>>;
  /**
   * By schema id and table: columns that say who a row is from, filled from the document's sender when no header clearly names
   * them (see `mapTable`). Only when `issuer` says who the sender is.
   */
  readonly issuerColumns?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  /** The document's sender, from its file name (`issuerOf`). */
  readonly issuer?: string;
  /** Below this score a role is not proposed (default 0.3). */
  readonly minScore?: number;
}

/** Every role the document could be, best first; empty when none reaches the minimum (the caller says why). */
export function proposeRoles(doc: DocumentProfile, schemas: readonly DocumentSchema[], o: RoleOptions = {}): RoleProposal[] {
  const scored: (Omit<RoleProposal, 'strength'> & { readonly structural: number })[] = [];
  for (const s of schemas) {
    const tables: TableMapping[] = [];
    for (const t of s.tables) {
      let best: TableMapping | undefined;
      for (const p of doc.tables) {
        const issuerColumns = o.issuer !== undefined ? o.issuerColumns?.[s.id]?.[t.name] : undefined;
        const m = mapTable(t, p, o.vocabulary, issuerColumns !== undefined ? { issuerColumns } : {});
        if (best === undefined || m.score > best.score) best = m;
      }
      if (best !== undefined) tables.push(best);
    }
    const fields = mapFields(s.fields, doc, o.vocabulary);
    const parts: number[] = [];
    const missing: string[] = [];
    for (const t of s.tables) {
      const m = tables.find((x) => x.table === t.name);
      if (m === undefined) {
        parts.push(0);
        missing.push(`a table of ${t.label.toLowerCase()}`);
        continue;
      }
      for (const c of m.columns.filter((x) => x.required)) {
        parts.push(c.proposed?.confidence ?? (c.fromIssuer === true ? ISSUER_CONFIDENCE : 0));
        if (c.proposed === undefined && c.fromIssuer !== true) missing.push(c.label);
      }
    }
    for (const f of fields.filter((x) => x.required)) {
      parts.push(f.proposed?.confidence ?? 0);
      if (f.proposed === undefined) missing.push(f.label);
    }
    const structural = parts.length === 0 ? 0 : parts.reduce((a, b) => a + b, 0) / parts.length;
    const hint = o.hints?.[s.id];
    const score = round(0.85 * structural + 0.15 * (hint?.score ?? 0));
    const evidence: string[] = [];
    for (const m of tables) {
      const found = m.columns.filter((c) => c.proposed !== undefined);
      if (found.length > 0)
        evidence.push(
          `a table with ${found.map((c) => `${c.label.toLowerCase()} (“${c.proposed!.header}”, by ${c.proposed!.tier})`).join(', ')}`,
        );
    }
    for (const m of tables)
      for (const c of m.columns.filter((x) => x.fromIssuer === true))
        evidence.push(`${c.label.toLowerCase()} from the file name (“${o.issuer!}”): no column names it`);
    for (const f of fields) if (f.proposed !== undefined) evidence.push(`${f.label.toLowerCase()} in “${f.proposed.label}”`);
    if (missing.length > 0) evidence.push(`no ${missing.map((x) => x.toLowerCase()).join(', no ')}`);
    evidence.push(...(hint?.evidence ?? []));
    scored.push({
      schemaId: s.id,
      label: s.label,
      ...(s.description !== undefined ? { description: s.description } : {}),
      score,
      structural: round(structural),
      tables,
      fields,
      evidence,
      missing,
    });
  }
  const ranked = scored
    .filter((r) => r.score >= (o.minScore ?? 0.3))
    .sort((a, b) => b.score - a.score || a.schemaId.localeCompare(b.schemaId));
  // Two roles the structure fits almost equally (a register and a per-record statement are both one row per record): the
  // structure cannot tell them apart, so the hints do. A near tie between complete roles goes to the one the hints name,
  // and says so; the person still confirms.
  const [first, second] = ranked;
  const hint = (r: (typeof ranked)[number] | undefined) => (r === undefined ? 0 : (o.hints?.[r.schemaId]?.score ?? 0));
  if (
    first !== undefined &&
    second !== undefined &&
    first.missing.length === 0 &&
    second.missing.length === 0 &&
    first.score - second.score <= NEAR_TIE &&
    hint(second) - hint(first) >= 0.3
  ) {
    ranked[0] = {
      ...second,
      evidence: [
        ...second.evidence,
        `its structure fits ${first.label.toLowerCase()} almost as well (${first.score} against ${second.score}); ${o.hints![second.schemaId]!.evidence[0] ?? 'the hints point here'}, so this comes first`,
      ],
    };
    ranked[1] = first;
  }
  return ranked.map((r, i) => {
    const next = ranked[i + 1]?.score ?? 0;
    const named =
      r.missing.length === 0 &&
      r.tables.every((m) =>
        m.columns.every((c) => !c.required || c.fromIssuer === true || (c.proposed !== undefined && c.proposed.tier !== 'shape')),
      ) &&
      r.fields.every((f) => !f.required || f.proposed !== undefined);
    const { structural, ...rest } = r;
    // a role that came first only by its hints is never strong
    const tie = i === 0 && Math.abs(r.score - next) <= NEAR_TIE;
    return { ...rest, strength: i === 0 && !tie && named && structural >= 0.7 && r.score - next >= 0.15 ? 'strong' : 'weak' };
  });
}

/** How close two roles' scores are for the structure to count as unable to tell them apart. */
export const NEAR_TIE = 0.1;

const round = (n: number): number => Math.round(n * 1000) / 1000;
