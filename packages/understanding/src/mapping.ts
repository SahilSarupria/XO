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
import { GENERIC_WORDS, canonicalWords, headerKey, sharedWords, wordSimilarity, wordsOf, type Vocabulary } from './text.js';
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
  /**
   * No header names it and the document's sender fills it (a statement names no sender: it is the sender's own). Only for
   * columns the caller says may be filled that way, and only when no header says it clearly.
   */
  readonly fromIssuer?: true;
}

export interface MapTableOptions {
  /** Columns that say who a row is from or for: proposed only on clear evidence, otherwise left to the document's sender. */
  readonly issuerColumns?: readonly string[];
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

const QUALIFIERS: ReadonlySet<string> = new Set([
  'previous',
  'prev',
  'old',
  'last',
  'earlier',
  'former',
  'past',
  'original',
  'parent',
  'other',
]);

/** How much a column filled from the document's sender counts towards a table's fit. */
export const ISSUER_CONFIDENCE = 0.8;

// judged on the header's words, so "comm_disc_rate" and "TOTAL_COMM" read as "comm disc rate" and "total comm"
const RATE = { test: (h: string) => h.includes('%') || /\b(?:rate|percent|percentage|pct|perct|percntage|ratio)\b/.test(headerKey(h)) };
const TOTAL = { test: (h: string) => /\b(?:total|net|gross|overall|final|payable)\b/.test(headerKey(h)) };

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
    const nw = wordsOf(n, canon);
    // sharing only words like "name" or "amount" says what kind of value a header holds, not what it is about
    if (sharedWords(hw, nw).every((w) => GENERIC_WORDS.has(w))) continue;
    // "Previous Supplier" is about another supplier than "Supplier": a header that qualifies the name says something else
    if (hw.some((w) => QUALIFIERS.has(w) && !nw.includes(w))) continue;
    const s = wordSimilarity(hw, nw);
    if (s > 0 && (best === undefined || s > best.score)) best = { score: s, name: n };
  }
  if (best === undefined || best.score < 0.34) return undefined;
  return { score: Math.min(0.95, best.score), tier: 'words', evidence: `“${header}” shares words with “${best.name}”` };
}

/** Every header's fit for one column of a schema, best first. */
export function candidatesFor(f: FieldDef, columns: readonly ColumnProfile[], canon: ReadonlyMap<string, string>): ColumnCandidate[] {
  const out: ColumnCandidate[] = [];
  for (const c of columns) {
    // a rate or a percentage is never an amount of money ("Total Fee Rate", "Tax %")
    if (f.type === 'money' && RATE.test(c.header)) continue;
    const shapeScore = c.dominant === 'mixed' || c.dominant === 'empty' ? 0 : shapeFit(f.type, c.dominant);
    const share = c.dominant === 'mixed' || c.dominant === 'empty' ? 0 : (c.shapes[c.dominant] ?? 0);
    const shapeWords =
      shapeScore > 0
        ? `${Math.round(share * 100)}% of its values look like ${c.dominant === 'decimal' || c.dominant === 'integer' ? 'numbers' : c.dominant + 's'}`
        : `its values do not look like a ${f.type}`;
    const h = headerFit(c.header, f, canon);
    if (h !== undefined) {
      // a name that fits with values that do not is held back: a "Date" header over amounts is not the date
      // a total of an amount beats its parts ("Total Fee Amt" over "Base Fee"); a column filled in few rows is a weaker fit
      const total = f.type === 'money' && TOTAL.test(c.header) ? 1.15 : 1;
      const conf = Math.min(
        0.99,
        h.score *
          (0.65 + 0.35 * shapeScore) *
          (shapeScore === 0 && c.filled > 0 && f.type !== 'text' ? 0.4 : 1) *
          total *
          (0.6 + 0.4 * c.filled),
      );
      out.push({ header: c.header, index: c.index, tier: h.tier, confidence: round(conf), evidence: [h.evidence, shapeWords] });
    } else if (shapeScore >= 0.6 && c.filled > 0 && f.type !== 'text') {
      // any column of words looks like text: the shape of its values says nothing about which text it is
      out.push({
        header: c.header,
        index: c.index,
        tier: 'shape',
        confidence: round(0.35 * shapeScore * share),
        evidence: [`no name fits; ${shapeWords}`],
      });
    }
  }
  // An amount column that is, row by row, the total of columns that fit the field is the field's total: it beats its parts,
  // whatever its own name says ("TOTAL_AMT" of "BASE_AMT" and "BONUS_AMT", "Fee Value" of its slabs).
  if (f.type === 'money')
    for (const c of columns) {
      if (c.totalOf === undefined || RATE.test(c.header)) continue;
      const parts = out.filter((x) => c.totalOf!.includes(x.index) && x.tier !== 'shape');
      if (parts.length === 0) continue;
      const best = parts.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      const own = out.find((x) => x.index === c.index);
      const names = c.totalOf.map((i) => columns.find((x) => x.index === i)?.header ?? '').filter(Boolean);
      const total: ColumnCandidate = {
        header: c.header,
        index: c.index,
        tier: own !== undefined && own.tier !== 'shape' ? own.tier : best.tier,
        confidence: round(Math.min(0.99, Math.max(own?.confidence ?? 0, best.confidence) * 1.2)),
        evidence: [...(own?.evidence ?? []), `the total of ${names.map((n) => `“${n}”`).join(' and ')}, row by row`],
      };
      const at = out.findIndex((x) => x.index === c.index);
      if (at >= 0) out[at] = total;
      else out.push(total);
    }
  return out.sort((a, b) => b.confidence - a.confidence || a.index - b.index);
}

/** The best mapping of one table of a schema onto one table of a document: each document column used at most once. */
export function mapTable(t: TableDef, profile: TableProfile, vocabulary?: Vocabulary, o: MapTableOptions = {}): TableMapping {
  const canon = canonicalWords(vocabulary);
  const issuer = new Set(o.issuerColumns ?? []);
  // a column of names shared by many kinds of party ("Office Name", "Previous Supplier") is not who the row is from:
  // only an alias or close words say that
  const clear = (c: ColumnCandidate) => c.tier === 'alias' || (c.tier === 'words' && c.confidence >= 0.6);
  const all = t.columns.map((f) => {
    const cands = candidatesFor(f, profile.columns, canon);
    return { f, cands: issuer.has(f.name) ? cands.filter(clear) : cands };
  });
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
      ...(proposed === undefined && issuer.has(f.name) ? { fromIssuer: true as const } : {}),
    };
  });
  const required = columns.filter((c) => c.required);
  const scored = required.length > 0 ? required : columns;
  // a column the sender fills is as good as a header that names it well
  const score =
    scored.length === 0
      ? 0
      : scored.reduce((s, c) => s + (c.proposed?.confidence ?? (c.fromIssuer === true ? ISSUER_CONFIDENCE : 0)), 0) / scored.length;
  return {
    table: t.name,
    documentTable: profile.table,
    headerRow: profile.headerRow,
    columns,
    complete: required.every((c) => c.proposed !== undefined || c.fromIssuer === true),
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
    complete: required.every((c) => c.proposed !== undefined || c.fromIssuer === true),
    score: round(scored.reduce((s, c) => s + (c.proposed?.confidence ?? 0), 0) / Math.max(1, scored.length)),
  };
}

const round = (n: number): number => Math.round(n * 1000) / 1000;
