import { existsSync, unlinkSync } from 'node:fs';
import { createStatements, fitsType, planDatabase } from './plan.js';
import { quoted } from './identifiers.js';
import type { Cell, DatabasePlan, SourceTable, SqlType } from './types.js';

/** The synchronous SQLite API, as much of it as the writer uses. Loaded lazily, like the read-only driver in `@xo/connectors`. */
interface Statement {
  run(...values: (string | number | null)[]): unknown;
  all(...values: never[]): Record<string, unknown>[];
}
interface Db {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}
interface SqliteModule {
  DatabaseSync: new (path: string) => Db;
}

export interface TableCheck {
  readonly name: string;
  readonly rows: number;
  readonly storedRows: number;
  /** Per column: how many stored cells differ from their source. Column names are planned identifiers, never values. */
  readonly mismatches: Readonly<Record<string, number>>;
}

export interface CreateResult {
  readonly path: string;
  readonly tables: readonly TableCheck[];
  /** True only when every table has every row and every cell reads back as it was read. */
  readonly ok: boolean;
  readonly notes: readonly string[];
}

export class DatabaseCreateError extends Error {
  constructor(
    readonly reason: 'exists' | 'unsafe_value' | 'write_failed' | 'driver_missing',
    message: string,
  ) {
    super(message);
    this.name = 'DatabaseCreateError';
  }
}

async function loadSqlite(): Promise<SqliteModule> {
  try {
    const specifier = 'node:sqlite';
    return (await import(specifier)) as SqliteModule;
  } catch {
    throw new DatabaseCreateError('driver_missing', 'this Node.js has no node:sqlite');
  }
}

/** The value to bind for a cell of a column of `type`. Refuses (throws) anything that would not keep its value. */
function bindable(value: Cell, type: SqlType, where: string): string | number | null {
  if (!fitsType(value, type)) {
    throw new DatabaseCreateError('unsafe_value', `${where}: a value does not fit ${type}`);
  }
  if (value === null) return null;
  if (type === 'TEXT') {
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    return String(value);
  }
  return Number(value);
}

/** The value a stored cell must read back as, for comparison. */
function expected(value: Cell, type: SqlType): string | number | null {
  if (value === null) return null;
  if (type === 'TEXT') return typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  return Number(value);
}

/**
 * Create a NEW SQLite file at `path` holding `tables`, planned by `plan` (or by `planDatabase` when omitted). Refuses an existing file.
 * Everything is written in one transaction; on any failure the file is removed. Then every stored cell is read back and compared.
 */
export async function createDatabaseFile(path: string, tables: readonly SourceTable[], plan?: DatabasePlan): Promise<CreateResult> {
  if (existsSync(path)) throw new DatabaseCreateError('exists', 'the database file already exists; XO creates new files only');
  const p = plan ?? planDatabase(tables);
  const sqlite = await loadSqlite();
  let db: Db;
  try {
    db = new sqlite.DatabaseSync(path);
  } catch (e) {
    throw new DatabaseCreateError('write_failed', `could not create the file: ${(e as Error).message}`);
  }
  const checks: TableCheck[] = [];
  try {
    db.exec('BEGIN IMMEDIATE');
    for (const sql of createStatements(p)) db.exec(sql);
    tables.forEach((src, ti) => {
      const t = p.tables[ti];
      if (t === undefined) throw new DatabaseCreateError('write_failed', 'the plan has fewer tables than the sources');
      const cols = t.columns.map((c) => quoted(c.name)).join(', ');
      const marks = t.columns.map(() => '?').join(', ');
      const insert = db.prepare(`INSERT INTO ${quoted(t.name)} (${cols}) VALUES (${marks})`);
      src.rows.forEach((row, ri) => {
        const values = t.columns.map((c) =>
          bindable(c.index < row.length ? (row[c.index] ?? null) : null, c.type, `${src.source} row ${ri + 1} / ${c.source}`),
        );
        insert.run(...values);
      });
    });
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* the transaction may already be closed by the failure */
    }
    db.close();
    if (existsSync(path)) unlinkSync(path);
    if (e instanceof DatabaseCreateError) throw e;
    throw new DatabaseCreateError('write_failed', `the write was rolled back: ${(e as Error).message}`);
  }

  // Read every stored cell back and compare it with what was read.
  try {
    tables.forEach((src, ti) => {
      const t = p.tables[ti]!;
      const stored = db
        .prepare(`SELECT ${t.columns.map((c) => quoted(c.name)).join(', ')} FROM ${quoted(t.name)} ORDER BY rowid`)
        .all() as Record<string, unknown>[];
      const mismatches: Record<string, number> = {};
      t.columns.forEach((c) => (mismatches[c.name] = 0));
      stored.forEach((row, ri) => {
        const source = src.rows[ri] ?? [];
        for (const c of t.columns) {
          const want = expected(c.index < source.length ? (source[c.index] ?? null) : null, c.type);
          const got = row[c.name] ?? null;
          if (want !== got) mismatches[c.name] = (mismatches[c.name] ?? 0) + 1;
        }
      });
      checks.push({ name: t.name, rows: src.rows.length, storedRows: stored.length, mismatches });
    });
  } finally {
    db.close();
  }
  const ok = checks.every((c) => c.rows === c.storedRows && Object.values(c.mismatches).every((n) => n === 0));
  return { path, tables: checks, ok, notes: p.notes };
}
