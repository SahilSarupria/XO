/**
 * C11 — a business's own database as a declared integration: XO finds, adds, changes and removes rows in it through statements a
 * manager declares once, each fulfilling one of XO's capability contracts, exactly as an HTTP integration's operations do (ADR
 * 0092). Every rule of a change holds: a person approves each run, a change is done once per row, checked afterwards (read back with
 * a declared SELECT), undone where its contract allows (an added row removed when a person cancels the run), and an outcome that
 * cannot be known goes to a person.
 *
 * What is particular to a database:
 * - A statement changes one row (or the most rows the manager declared, up to 1,000); one that would change more is rolled back
 *   and refused, so nothing changed. An UPDATE or DELETE always says which rows (WHERE).
 * - Preview: XO runs the statement with the row's values and rolls it back, so the approval says what each change would do
 *   (a row it would change, none, or a refusal by the database such as a duplicate key) before anything happens; a manager's check
 *   of a change shows the same for a sample.
 * - Where it is: PostgreSQL by a connection string (sealed, never shown again; its host is checked like any egress, a private
 *   address refused unless the operator allows it), or an SQLite file under the directory the operator set (`XO_DATABASE_DIR`):
 *   XO never opens a file outside it, and never creates one.
 * Values are bound by the driver, never put into SQL. XO keeps nothing of a row but what the run's record keeps for any system.
 */
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CapabilityContract } from '@xo/capability-registry';
import {
  ConnectorError,
  postgresUrlProblem,
  postgresWriteDriver,
  readSqlProblem,
  runSql,
  SqlCallError,
  sqliteWriteDriver,
  writeSqlProblem,
  type Json,
  type SqlEngine,
  type SqlOutcome,
  type SqlValue,
  type SqlWriteDriver,
} from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';

export const ENGINES: readonly SqlEngine[] = ['postgres', 'sqlite'];
/** The most rows one declared write may change. */
export const MAX_WRITE_ROWS = 1000;

/** A statement an operation runs: its SQL, and for each placeholder in order the input it takes (`{reference}`) or a constant. */
export interface DatabaseStatement {
  readonly sql: string;
  readonly params: readonly string[];
  /** A write: the most rows one call may change (default 1). A read: the rows it may find (default 1: a find matches one row). */
  readonly maxRows?: number;
}

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const PARAM = /^\{([^{}|]{1,60})\}$/;

/** A parameter's value for a row: the input it names (a number input as a number), or its constant (`json:"active"`). */
export function paramValue(
  t: string,
  inputs: Readonly<Record<string, string | number | undefined>>,
  types: ReadonlyMap<string, string>,
): SqlValue {
  const m = PARAM.exec(t);
  if (m !== null) {
    const v = inputs[m[1]!];
    if (v === undefined || v === '') return null;
    if (types.get(m[1]!) === 'number' && Number.isFinite(Number(v))) return Number(v);
    if (types.get(m[1]!) === 'boolean') return v === 'yes' || v === 'true' ? true : v === 'no' || v === 'false' ? false : String(v);
    return String(v);
  }
  return JSON.parse(t.slice(5)) as SqlValue;
}

/** Checks a statement against its contract and engine; returns it cleaned, or throws with what is wrong. */
export function checkStatement(st: unknown, contract: CapabilityContract, engine: SqlEngine): DatabaseStatement {
  if (typeof st !== 'object' || st === null || Array.isArray(st)) return bad('"statement" is { sql, params }');
  const s = st as Record<string, unknown>;
  if (typeof s['sql'] !== 'string') bad('"statement.sql" is the SQL, with ? (SQLite) or $1… (PostgreSQL) for each value');
  const params = s['params'] ?? [];
  if (!Array.isArray(params) || params.length > 40 || params.some((p) => typeof p !== 'string'))
    bad('"statement.params" lists, for each placeholder in order, the input it takes ({reference}) or a constant (json:"active")');
  const ps = params as string[];
  const write = contract.sideEffect !== 'none';
  const problem = write ? writeSqlProblem(s['sql'] as string, ps.length, engine) : readSqlProblem(s['sql'] as string, ps.length, engine);
  if (problem !== undefined) bad(`"statement.sql": ${problem}`);
  const inputs = new Set(contract.inputs.map((i) => i.name));
  for (const p of ps) {
    const m = PARAM.exec(p);
    if (m !== null) {
      if (!inputs.has(m[1]!)) bad(`{${m[1]}} is not an input of “${contract.title}” (its inputs: ${[...inputs].join(', ')})`);
      continue;
    }
    if (!p.startsWith('json:')) bad(`“${p}” is an input ({reference}) or a constant (json:"active")`);
    let v: unknown;
    try {
      v = JSON.parse(p.slice(5));
    } catch {
      v = undefined;
    }
    if (v !== null && typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean')
      bad(`“${p}” is not a constant (json:"text", json:3, json:true or json:null)`);
  }
  const used = new Set(ps.map((p) => PARAM.exec(p)?.[1]).filter((x): x is string => x !== undefined));
  for (const i of contract.inputs.filter((x) => x.required))
    if (!used.has(i.name)) bad(`the statement never takes “${i.name}”, which “${contract.title}” needs`);
  const maxRows = s['maxRows'];
  if (
    maxRows !== undefined &&
    (!Number.isInteger(maxRows) || (maxRows as number) < 1 || (maxRows as number) > (write ? MAX_WRITE_ROWS : 1))
  )
    bad(write ? `"statement.maxRows" is the most rows one call may change, 1 to ${MAX_WRITE_ROWS}` : '"statement.maxRows" is 1 for a find');
  return {
    sql: (s['sql'] as string).trim(),
    params: [...ps],
    ...(maxRows !== undefined && maxRows !== 1 ? { maxRows: maxRows as number } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Where the database is

/** The operator's directory for SQLite files XO may write, or nothing (then SQLite write-back is off on this instance). */
export const databaseDir = (env: Readonly<Record<string, string | undefined>>): string | undefined => {
  const d = env['XO_DATABASE_DIR'];
  return d !== undefined && d.trim() !== '' ? resolve(d) : undefined;
};

/**
 * Checks where a database is: a PostgreSQL connection string, or an SQLite file named under `XO_DATABASE_DIR` (a name, or a path
 * inside it). Returns what is kept sealed and what a person sees (the host and database, or the file's name).
 */
export async function checkConnection(
  engine: unknown,
  connection: unknown,
  env: Readonly<Record<string, string | undefined>>,
  allowPrivate: boolean,
): Promise<{ readonly engine: SqlEngine; readonly sealed: string; readonly shown: string; readonly host: string }> {
  if (!ENGINES.includes(engine as SqlEngine)) bad('"database.engine" is postgres or sqlite');
  if (typeof connection !== 'string' || connection.trim() === '' || connection.length > 2000)
    bad('"database.connection" is the connection string (PostgreSQL) or the file’s name (SQLite)');
  const conn = (connection as string).trim();
  if (engine === 'postgres') {
    const p = postgresUrlProblem(conn);
    if (p !== undefined) bad(`"database.connection": ${p}`);
    const u = new URL(conn);
    const host = decodeURIComponent(u.hostname);
    if (!allowPrivate && (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')))
      bad('"database.connection" names a host, not an address on this network');
    return { engine: 'postgres', sealed: conn, shown: `${host}/${decodeURIComponent(u.pathname.replace(/^\//, ''))}`, host };
  }
  const dir = databaseDir(env);
  if (dir === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'this instance has no directory for SQLite databases XO may write (the operator sets XO_DATABASE_DIR)',
    );
  const path = isAbsolute(conn) ? conn : join(dir, conn);
  let real: string;
  let realDir: string;
  try {
    realDir = await realpath(dir);
    real = await realpath(path);
  } catch {
    return bad(`there is no database file “${conn}” in the instance's database directory`);
  }
  const rel = relative(realDir, real);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..'))
    bad('the database file must be inside the instance’s database directory (XO_DATABASE_DIR)');
  if (!(await stat(real)).isFile()) bad(`“${conn}” is not a file`);
  return { engine: 'sqlite', sealed: real, shown: rel, host: 'this instance' };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Calling

/** SQLite drivers are kept (one worker per file) and closed when idle; a PostgreSQL call connects for itself. */
const kept = new Map<string, { driver: SqlWriteDriver; timer: ReturnType<typeof setTimeout> }>();
const IDLE_MS = 60_000;

function driverFor(engine: SqlEngine, sealed: string, allowPrivate: boolean): SqlWriteDriver {
  if (engine === 'postgres') return postgresWriteDriver(sealed, { allowPrivate });
  const k = `sqlite:${sealed}`;
  const was = kept.get(k);
  if (was !== undefined) clearTimeout(was.timer);
  const driver = was?.driver ?? sqliteWriteDriver(sealed, { busyTimeoutMs: 5000 });
  const timer = setTimeout(() => {
    kept.delete(k);
    void driver.close();
  }, IDLE_MS);
  timer.unref();
  kept.set(k, { driver, timer });
  return driver;
}

/** Closes every kept SQLite worker (an instance shutting down; tests). */
export async function closeDatabaseDrivers(): Promise<void> {
  const all = [...kept.values()];
  kept.clear();
  for (const k of all) {
    clearTimeout(k.timer);
    await k.driver.close();
  }
}

export interface DatabaseAnswer {
  readonly status: number;
  readonly ok: boolean;
  readonly body: Json;
  readonly outcome: SqlOutcome;
}

/**
 * Runs an operation's statement for one row: committed, or (`commit: false`) run and rolled back. A read answers its first row (or
 * nothing found); a write answers its RETURNING row, and a write that changed no row is a failure that surely changed nothing
 * (404). A refusal the database made, or a write that would change too many rows, surely changed nothing; a timeout or a lost
 * connection during COMMIT may have, and is said as such.
 */
export async function runStatement(
  engine: SqlEngine,
  sealed: string,
  statement: DatabaseStatement,
  values: readonly SqlValue[],
  contract: CapabilityContract,
  opts: { readonly commit: boolean; readonly allowPrivate: boolean },
): Promise<DatabaseAnswer> {
  const write = contract.sideEffect !== 'none';
  let outcome: SqlOutcome;
  try {
    outcome = await runSql(driverFor(engine, sealed, opts.allowPrivate), {
      sql: statement.sql,
      values,
      kind: write ? 'write' : 'read',
      maxRows: statement.maxRows ?? 1,
      commit: opts.commit,
    });
  } catch (e) {
    if (e instanceof SqlCallError) throw new ConnectorError(e.code, e.message, e.maybeDone ? undefined : 'none');
    throw new ConnectorError('FAILED', 'the database call failed', 'none');
  }
  const first = (outcome.rows[0] ?? {}) as Json;
  if (write && outcome.rowCount === 0) return { status: 404, ok: false, body: first, outcome };
  return { status: 200, ok: true, body: first, outcome };
}

/** What a preview says, in words: "would change 1 row", "would change no row", or the refusal. */
export const previewWords = (rowCount: number): string =>
  rowCount === 0 ? 'would change no row' : rowCount === 1 ? 'would change 1 row' : `would change ${rowCount} rows`;
