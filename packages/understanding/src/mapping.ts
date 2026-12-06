/**
 * Phase 6 — which column of a document holds which column of a schema, in tiers, each with its evidence:
 *
 *   1. `alias`: the header is one of the column's names (label, name or alias), exactly as the field reader compares them;
 *   2. `words`: the header shares meaningful words with one of its names (abbreviations spelt out, the pack's synonyms folded);
 *   3. `shape`: no name fits, but the values look like the column's type (an amount column for a money column);
 *   4. `model`: optional, done by the host for leftover columns only (see `ModelMappingRequest`); never here.
 *
 * The result is a proposal. A person confirms it; only a confirmed mapping is used to read, and it is remembered (Phase 5).
 */
import type { FieldDef, TableDef } from '@xo/document-fields';
import { canonicalWords, headerKey, wordSimilarity, wordsOf, type Vocabulary } from './text.js';
import { shapeFit } from './shapes.js';
import type { ColumnProfile, DocumentProfile, TableProfile } from './profile.js';

export type MappingTier = 'alias' | 'words' | 'shape' | 'model' | 'person';

export interface ColumnCandidate {
  /** The document's header, as written. */
  readonly header: string;
  readonly index: number;
  readonly tier: MappingTier;
  /** 0..1. A ranking aid, not a probability. */
  readonly confidence: number;
  /** In plain words: why. */
  readonly evidence: readonly string[];
}

export interface ColumnMapping {
  readonly column: string;
  readonly label: string;
  readonly required: boolean;
  /** The proposed header, if any. */
  readonly proposed?: ColumnCandidate;
  /** Other headers that could hold it, best first (at most three). */
  readonly alternatives: readonly ColumnCandidate[];
}

export interface TableMapping {
  readonly table: string;
  /** Which of the document's tables (its index in the profile) and its header row. */
  readonly documentTable: number;
  readonly headerRow: number;
  readonly columns: readonly ColumnMapping[];
  /** Every required column has a proposal. */
  readonly complete: boolean;
  /** Mean confidence over required columns (0 for each without a proposal). */
  readonly score: number;
}

export interface FieldMapping {
  readonly field: string;
  readonly label: string;
  readonly required: boolean;
  readonly proposed?: {
    readonly label: string;
    readonly tier: MappingTier;
    readonly confidence: number;
    readonly evidence: readonly string[];
  };
}

const names = (f: FieldDef): string[] => [f.label, f.name.replace(/_/g, ' '), ...(f.aliases ?? [])];

/** How well one header names a field, and how. */
export function headerFit(
  header: string,
  f: FieldDef,
  canon: ReadonlyMap<string, string>,
): { score: number; tier: 'alias' | 'words'; evidence: string } | undefined {
  const key = headerKey(header);
  const exact = names(f).find((n) => headerKey(n) === key);
  if (exact !== undefined) return { score: 1, tier: 'alias', evidence: `“${header}” is a name for ${f.label}` };
  const hw = wordsOf(header, canon);
  let best: { score: number; name: string } | undefined;
  for (const n of names(f)) {
    const s = wordSimilarity(hw, wordsOf(n, canon));
    if (s > 0 && (best === undefined || s > best.score)) best = { score: s, name: n };
  }
  if (best === undefined || best.score < 0.34) return undefined;
  return { score: Math.min(0.95, best.score), tier: 'words', evidence: `“${header}” shares words with “${best.name}”` };
}

/** Every header's fit for one column of a schema, best first. */
export function candidatesFor(f: FieldDef, columns: readonly ColumnProfile[], canon: ReadonlyMap<string, string>): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  for (const c of columns) {
    const shapeScore = c.dominant === 'mixed' || c.dominant === 'empty' ? 0 : shapeFit(f.type, c.dominant);
    const share = c.dominant === 'mixed' || c.dominant === 'empty' ? 0 : (c.shapes[c.dominant] ?? 0);
    const shapeWords =
      shapeScore > 0
        ? `${Math.round(share * 100)}% of its values look like ${c.dominant === 'decimal' || c.dominant === 'integer' ? 'numbers' : c.dominant + 's'}`
        : `its values do not look like a ${f.type}`;
    const h = headerFit(c.header, f, canon);
    if (h !== undefined) {
      // a name that fits with values that do not is held back: a "Date" header over amounts is not the date
      const conf = h.score * (0.65 + 0.35 * shapeScore) * (shapeScore === 0 && c.filled > 0 && f.type !== 'text' ? 0.4 : 1);
      out.push({ header: c.header, index: c.index, tier: h.tier, confidence: round(conf), evidence: [h.evidence, shapeWords] });
    } else if (shapeScore >= 0.6 && c.filled > 0) {
      out.push({
        header: c.header,
        index: c.index,
        tier: 'shape',
        confidence: round(0.35 * shapeScore * share),
        evidence: [`no name fits; ${shapeWords}`],
      });
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence || a.index - b.index);
}

/** The best mapping of one table of a schema onto one table of a document: each document column used at most once. */
export function mapTable(t: TableDef, profile: TableProfile, vocabulary?: Vocabulary): TableMapping {
  const canon = canonicalWords(vocabulary);
  const all = t.columns.map((f) => ({ f, cands: candidatesFor(f, profile.columns, canon) }));
  // greedy by confidence across the whole table, so the strongest evidence claims its header first
  const pairs = all.flatMap(({ f, cands }) => cands.map((c) => ({ f, c }))).sort((a, b) => b.c.confidence - a.c.confidence);
  const taken = new Set<number>();
  const chosen = new Map<string, ColumnCandidate>();
  for (const { f, c } of pairs) {
    if (chosen.has(f.name) || taken.has(c.index) || c.confidence < 0.15) continue;
    chosen.set(f.name, c);
    taken.add(c.index);
  }
  const columns: ColumnMapping[] = all.map(({ f, cands }) => {
    const proposed = chosen.get(f.name);
    return {
      column: f.name,
      label: f.label,
      required: f.required === true,
      ...(proposed !== undefined ? { proposed } : {}),
      alternatives: cands.filter((c) => c.index !== proposed?.index).slice(0, 3),
    };
  });
  const required = columns.filter((c) => c.required);
  const scored = required.length > 0 ? required : columns;
  const score = scored.length === 0 ? 0 : scored.reduce((s, c) => s + (c.proposed?.confidence ?? 0), 0) / scored.length;
  return {
    table: t.name,
    documentTable: profile.table,
    headerRow: profile.headerRow,
    columns,
    complete: required.every((c) => c.proposed !== undefined),
    score: round(score),
  };
}

/** A schema's single fields (a statement's date, its total): found among a document's labels and the details above its tables. */
export function mapFields(fields: readonly FieldDef[], doc: DocumentProfile, vocabulary?: Vocabulary): FieldMapping[] {
  const canon = canonicalWords(vocabulary);
  const labels = [...doc.labels, ...doc.tables.flatMap((t) => t.details)];
  return fields.map((f) => {
    let best: FieldMapping['proposed'];
    for (const l of labels) {
      const h = headerFit(l.label, f, canon);
      if (h === undefined) continue;
      const fit = shapeFit(f.type, l.shape);
      const conf = round(h.score * (0.6 + 0.4 * fit) * (fit === 0 && f.type !== 'text' ? 0.4 : 1));
      if (best === undefined || conf > best.confidence) best = { label: l.label, tier: h.tier, confidence: conf, evidence: [h.evidence] };
    }
    return { field: f.name, label: f.label, required: f.required === true, ...(best !== undefined ? { proposed: best } : {}) };
  });
}

/** The column map a confirmed table mapping reads with: column name to the document's header. */
export function columnMapOf(m: TableMapping): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const c of m.columns) if (c.proposed !== undefined) out[c.column] = c.proposed.header;
  return out;
}

/**
 * Tier 4: what a host may send a model for the columns no other tier mapped. Headers and value shapes only, never a cell value,
 * so the request carries no customer data. The answer is a proposal like any other.
 */
export interface ModelMappingRequest {
  readonly columns: readonly { readonly name: string; readonly label: string; readonly type: string; readonly description?: string }[];
  readonly headers: readonly { readonly header: string; readonly shape: string; readonly filled: number }[];
}
export function modelMappingRequest(t: TableDef, profile: TableProfile, m: TableMapping): ModelMappingRequest | undefined {
  const missing = m.columns.filter((c) => c.proposed === undefined);
  if (missing.length === 0) return undefined;
  const used = new Set(m.columns.flatMap((c) => (c.proposed !== undefined ? [c.proposed.index] : [])));
  const headers = profile.columns.filter((c) => !used.has(c.index));
  if (headers.length === 0) return undefined;
  return {
    columns: missing.map((c) => {
      const f = t.columns.find((x) => x.name === c.column)!;
      return { name: f.name, label: f.label, type: f.type, ...(f.description !== undefined ? { description: f.description } : {}) };
    }),
    headers: headers.map((c) => ({ header: c.header, shape: c.dominant, filled: c.filled })),
  };
}

/** A model's answer (`{ column: header }`), kept only where the header exists, is unused and its values fit the type. */
export function applyModelAnswer(
  t: TableDef,
  profile: TableProfile,
  m: TableMapping,
  answer: Readonly<Record<string, unknown>>,
): TableMapping {
  const used = new Set(m.columns.flatMap((c) => (c.proposed !== undefined ? [c.proposed.index] : [])));
  const columns = m.columns.map((c) => {
    if (c.proposed !== undefined) return c;
    const h = answer[c.column];
    if (typeof h !== 'string') return c;
    const col = profile.columns.find((x) => x.key === headerKey(h) && !used.has(x.index));
    const f = t.columns.find((x) => x.name === c.column)!;
    // the model's word is kept only where the values do not contradict the type (text is never an amount, an amount never a date)
    if (col === undefined || col.dominant === 'mixed' || col.dominant === 'empty' || shapeFit(f.type, col.dominant) === 0) return c;
    used.add(col.index);
    return {
      ...c,
      proposed: {
        header: col.header,
        index: col.index,
        tier: 'model' as const,
        confidence: 0.5,
        evidence: [`a model proposed “${col.header}”; its values do not contradict a ${f.type}`],
      },
    };
  });
  const required = columns.filter((c) => c.required);
  const scored = required.length > 0 ? required : columns;
  return {
    ...m,
    columns,
    complete: required.every((c) => c.proposed !== undefined),
    score: round(scored.reduce((s, c) => s + (c.proposed?.confidence ?? 0), 0) / Math.max(1, scored.length)),
  };
}

const round = (n: number): number => Math.round(n * 1000) / 1000;
