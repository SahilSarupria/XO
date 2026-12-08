import { fitsType, planDatabase } from './plan.js';
import { sqlIdentifier } from './identifiers.js';
import type { Cell, DatabasePlan, SourceTable, SqlType, TablePlan } from './types.js';

/**
 * What a model may see of a table: its headers and, per column, how many values have each SHAPE. Never a value, so no cell text, amount,
 * name or identifier reaches a model through this summary. A test asserts that.
 */
export type ValueShape = 'empty' | 'integer' | 'decimal' | 'date' | 'boolean' | 'text' | 'long_text';

export interface ColumnShape {
  readonly header: string;
  readonly index: number;
  readonly shapes: Readonly<Record<ValueShape, number>>;
  readonly inferredType: SqlType;
  readonly nullable: boolean;
  readonly unique: boolean;
}

export interface ShapeSummary {
  readonly source: string;
  readonly rowCount: number;
  readonly columns: readonly ColumnShape[];
}

const DATE = /^\d{4}-\d{2}-\d{2}([T ][0-9:.+-Z]*)?$/;
const INTEGER = /^-?(0|[1-9][0-9]{0,14})$/;
const DECIMAL = /^-?(0|[1-9][0-9]{0,14})\.[0-9]{1,12}$/;

function shapeOf(v: Cell): ValueShape {
  if (v === null || v === '') return 'empty';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'decimal';
  if (INTEGER.test(v)) return 'integer';
  if (DECIMAL.test(v)) return 'decimal';
  if (DATE.test(v)) return 'date';
  if (/^(true|false|yes|no)$/i.test(v)) return 'boolean';
  return v.length > 60 ? 'long_text' : 'text';
}

export function shapeSummary(tables: readonly SourceTable[]): ShapeSummary[] {
  const plan = planDatabase(tables);
  return tables.map((t, ti) => {
    const planned = plan.tables[ti]!;
    return {
      source: t.source,
      rowCount: t.rows.length,
      columns: t.header.map((header, index) => {
        const counts: Record<ValueShape, number> = { empty: 0, integer: 0, decimal: 0, date: 0, boolean: 0, text: 0, long_text: 0 };
        for (const r of t.rows) counts[shapeOf(index < r.length ? (r[index] ?? null) : null)] += 1;
        const col = planned.columns[index]!;
        return { header, index, shapes: counts, inferredType: col.type, nullable: col.nullable, unique: col.unique };
      }),
    };
  });
}

/** What a model returns: renamings, types and keys for the planned database. Every field is optional except the source names. */
export interface Proposal {
  readonly tables: readonly {
    readonly source: string;
    readonly name?: string;
    readonly columns: readonly {
      readonly source: string;
      readonly name?: string;
      readonly type?: SqlType;
      readonly primaryKey?: boolean;
    }[];
  }[];
}

export interface ProposalProblem {
  readonly where: string;
  readonly reason: string;
}

/** A model is any function that turns shape summaries into a proposal. Its output is untrusted until `applyProposal` accepts it. */
export interface ProposalModel {
  propose(summaries: readonly ShapeSummary[]): Promise<unknown>;
}

const TYPES: readonly SqlType[] = ['INTEGER', 'REAL', 'TEXT'];
const SAFE = /^[a-z][a-z0-9_]{0,59}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Every reason the proposal cannot be applied to the data. An empty list means it can. Never throws on bad input. */
export function checkProposal(plan: DatabasePlan, tables: readonly SourceTable[], raw: unknown): ProposalProblem[] {
  const problems: ProposalProblem[] = [];
  if (!isRecord(raw) || !Array.isArray(raw['tables'])) return [{ where: 'proposal', reason: 'must be an object with a tables list' }];
  for (const key of Object.keys(raw)) if (key !== 'tables') problems.push({ where: 'proposal', reason: `unknown field ${key}` });
  const bySource = new Map(tables.map((t, i) => [t.source, { t, planned: plan.tables[i]! }]));
  const seenSources = new Set<string>();
  const tableNames = new Set<string>();
  for (const entry of raw['tables'] as unknown[]) {
    if (!isRecord(entry) || typeof entry['source'] !== 'string') {
      problems.push({ where: 'proposal table', reason: 'needs a source' });
      continue;
    }
    const source = entry['source'];
    const where = `table ${source}`;
    const found = bySource.get(source);
    if (found === undefined) {
      problems.push({ where, reason: 'not a table XO read' });
      continue;
    }
    if (seenSources.has(source)) problems.push({ where, reason: 'proposed twice' });
    seenSources.add(source);
    for (const key of Object.keys(entry))
      if (!['source', 'name', 'columns'].includes(key)) problems.push({ where, reason: `unknown field ${key}` });
    const name = entry['name'] ?? found.planned.name;
    if (typeof name !== 'string' || !SAFE.test(name) || sqlIdentifier(name, new Set(), 'x') !== name)
      problems.push({ where, reason: 'table name must be a plain lower-case identifier' });
    else if (tableNames.has(name)) problems.push({ where, reason: `table name ${name} is used twice` });
    else tableNames.add(name);
    const columns = entry['columns'];
    if (columns !== undefined && !Array.isArray(columns)) {
      problems.push({ where, reason: 'columns must be a list' });
      continue;
    }
    const colNames = new Set<string>();
    const keys: string[] = [];
    for (const c of (columns as unknown[] | undefined) ?? []) {
      if (!isRecord(c) || typeof c['source'] !== 'string') {
        problems.push({ where, reason: 'a column needs a source' });
        continue;
      }
      const cWhere = `${where} / ${c['source']}`;
      const col = found.planned.columns.find((x) => x.source === c['source']);
      if (col === undefined) {
        problems.push({ where: cWhere, reason: 'not a header of this table' });
        continue;
      }
      for (const key of Object.keys(c))
        if (!['source', 'name', 'type', 'primaryKey'].includes(key)) problems.push({ where: cWhere, reason: `unknown field ${key}` });
      const cname = c['name'] ?? col.name;
      if (typeof cname !== 'string' || !SAFE.test(cname) || sqlIdentifier(cname, new Set(), 'x') !== cname)
        problems.push({ where: cWhere, reason: 'column name must be a plain lower-case identifier' });
      else if (colNames.has(cname)) problems.push({ where: cWhere, reason: `column name ${cname} is used twice` });
      else colNames.add(cname);
      const values = found.t.rows.map((r) => (col.index < r.length ? (r[col.index] ?? null) : null));
      if (c['type'] !== undefined) {
        if (!TYPES.includes(c['type'] as SqlType)) problems.push({ where: cWhere, reason: 'type must be INTEGER, REAL or TEXT' });
        else {
          const type = c['type'] as SqlType;
          const bad = values.filter((v) => !fitsType(v, type)).length;
          if (bad > 0) problems.push({ where: cWhere, reason: `${bad} value(s) would not keep their value as ${type}` });
        }
      }
      if (c['primaryKey'] !== undefined) {
        if (typeof c['primaryKey'] !== 'boolean') problems.push({ where: cWhere, reason: 'primaryKey must be true or false' });
        else if (c['primaryKey']) {
          const present = values.filter((v) => v !== null).map(String);
          if (present.length !== values.length || new Set(present).size !== present.length)
            problems.push({ where: cWhere, reason: 'a primary key must be present and unique in every row' });
          keys.push(cname as string);
        }
      }
    }
    if (keys.length > 1) problems.push({ where, reason: 'only one primary key per table' });
  }
  return problems;
}

/** Apply a proposal if every check passes; otherwise return the reasons and change nothing. The planned names of unproposed tables and columns stay. */
export function applyProposal(
  plan: DatabasePlan,
  tables: readonly SourceTable[],
  raw: unknown,
): { ok: true; plan: DatabasePlan } | { ok: false; problems: ProposalProblem[] } {
  const problems = checkProposal(plan, tables, raw);
  if (problems.length > 0) return { ok: false, problems };
  const proposal = raw as Proposal;
  const next: TablePlan[] = plan.tables.map((planned, ti) => {
    const src = tables[ti]!;
    const entry = proposal.tables.find((e) => e.source === src.source);
    if (entry === undefined) return planned;
    const columns = planned.columns.map((col) => {
      const c = entry.columns?.find((x) => x.source === col.source);
      if (c === undefined) return col;
      const type = c.type ?? col.type;
      return { ...col, name: c.name ?? col.name, type };
    });
    const keyCol = entry.columns?.find((c) => c.primaryKey === true);
    const primaryKey =
      keyCol !== undefined ? (keyCol.name ?? planned.columns.find((x) => x.source === keyCol.source)!.name) : planned.primaryKey;
    const out: TablePlan = { name: entry.name ?? planned.name, source: planned.source, columns, rowCount: planned.rowCount };
    return primaryKey !== undefined ? { ...out, primaryKey } : out;
  });
  return {
    ok: true,
    plan: {
      tables: next,
      notes: [...plan.notes, 'a model proposed names, types or keys; each was checked against the data before it was applied'],
    },
  };
}
