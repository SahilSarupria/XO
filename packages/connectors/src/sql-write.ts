/**
 * C11 — writing back to a business's own database: one prepared statement at a time, in its own transaction, never more rows than
 * it may change, and previewed by running it and rolling it back.
 *
 * As for reads (database.ts), a workflow never sends SQL: a manager declares each statement once, and a run only supplies the
 * values of its placeholders, bound by the driver. A write statement is one INSERT, UPDATE or DELETE (an UPDATE or DELETE has a
 * WHERE), with no DDL, session, file or extension words, and may end with RETURNING. Each call runs in a transaction: when it would
 * change more rows than the statement may (one, unless declared), it is rolled back and refused, so nothing changed. A dry run
 * (`commit: false`) runs the very statement with the very values and rolls back, which is how a manager and an approver see what it
 * would do. A dry run runs the database's triggers too, and advances a sequence; it changes no row.
 *
 * Drivers: SQLite (`node:sqlite`) on a worker thread, so a slow statement never stalls the server and a statement that runs too long
 * is stopped (the worker is ended, which rolls the transaction back); PostgreSQL (`pg`), connected to an address checked as any
 * other egress is (no private address unless the operator allows it), with a statement timeout.
 *
 * Whether a call that timed out or lost its connection during COMMIT happened cannot be known: such an error says so
 * (`maybeDone`), and XO treats it as an unknown outcome for a person, never retried.
 */
import { Socket } from 'node:net';
import { Worker } from 'node:worker_threads';
import { readOnlySqlProblem, type SqlValue } from './database.js';
import { assertConnectable, pinnedLookup } from './net.js';
import { ConnectorError } from './types.js';

export type SqlEngine = 'sqlite' | 'postgres';

/** What one statement did: the rows it returned (a read's rows, a write's RETURNING) and how many rows it changed. */
export interface SqlOutcome {
  readonly rows: readonly Readonly<Record<string, SqlValue>>[];
  readonly rowCount: number;
  /** False for a dry run, and for a write refused because it would change too many rows. */
  readonly committed: boolean;
}

export interface SqlCall {
  readonly sql: string;
  readonly values: readonly SqlValue[];
  readonly kind: 'read' | 'write';
  /** A write's most rows changed (default 1); a read's most rows returned (default 1000). */
  readonly maxRows?: number;
  /** False: run and roll back (a preview). */
  readonly commit: boolean;
  readonly timeoutMs?: number;
}

export interface SqlWriteDriver {
  readonly engine: SqlEngine;
  run(call: SqlCall): Promise<SqlOutcome>;
  close(): Promise<void>;
}

/** A statement failed: `maybeDone` when it may have been committed (a timeout or a lost connection during COMMIT). */
export class SqlCallError extends ConnectorError {
  constructor(
    code: 'FAILED' | 'TIMEOUT' | 'DENIED',
    message: string,
    readonly maybeDone: boolean,
  ) {
    super(code, message, maybeDone ? undefined : 'none');
    this.name = 'SqlCallError';
  }
}

const WRITE_FORBIDDEN = new Set(
  (
    'drop alter create truncate grant revoke copy call exec execute merge replace upsert attach detach pragma vacuum reindex analyze ' +
    'reset lock unlock begin commit rollback savepoint release load import export use handler do prepare deallocate listen notify refresh cluster ' +
    'pg_sleep sleep benchmark load_extension readfile writefile lo_import lo_export dblink pg_read_file pg_read_binary_file pg_ls_dir pg_terminate_backend pg_cancel_backend ' +
    'pg_advisory_lock pg_advisory_xact_lock set_config nextval setval'
  ).split(' '),
);

/** Text and comments taken out (as database.ts does), so keyword checks run on code only; undefined when it cannot be read with certainty. */
function codeOnly(sql: string): string | undefined {
  let out = '';
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!;
    const n = sql[i + 1];
    if (c === '-' && n === '-') {
      const e = sql.indexOf('\n', i);
      i = e === -1 ? sql.length : e + 1;
      out += ' ';
    } else if (c === '/' && n === '*') {
      const e = sql.indexOf('*/', i + 2);
      if (e === -1) return undefined;
      i = e + 2;
      out += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (;;) {
        if (j >= sql.length || sql[j] === '\\') return undefined;
        if (sql[j] === c) {
          if (sql[j + 1] === c) j += 2;
          else break;
        } else j++;
      }
      i = j + 1;
      out += c === "'" ? ' _text_ ' : ' _id_ ';
    } else if ((c === '$' && /[A-Za-z_$]/.test(n ?? '')) || c === '[') return undefined;
    else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * Why a statement is not one safe row-level write, or undefined. One INSERT, UPDATE or DELETE; an UPDATE or DELETE names the rows
 * it changes (WHERE); no second statement, no DDL, session, file, lock or sequence words; placeholders in the engine's style
 * (`?` for SQLite, `$1…$n` for PostgreSQL) and as many as the declared parameters.
 */
export function writeSqlProblem(sql: string, paramCount: number, engine: SqlEngine): string | undefined {
  if (typeof sql !== 'string' || sql.trim().length === 0 || sql.length > 8192)
    return 'sql must be a non-empty string of at most 8192 characters';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(sql)) return 'sql contains control characters';
  const code = codeOnly(sql);
  if (code === undefined) return 'the statement holds a comment, quoted text or quoting XO cannot read with certainty';
  const body = code.trim().replace(/;\s*$/, '');
  if (body.includes(';')) return 'more than one statement';
  const words: string[] = body.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? [];
  const verb = words[0];
  if (verb !== 'insert' && verb !== 'update' && verb !== 'delete') return 'a write is one INSERT, UPDATE or DELETE';
  if ((verb === 'update' || verb === 'delete') && !words.includes('where'))
    return `an ${verb.toUpperCase()} says which rows it changes (WHERE): XO never changes a whole table`;
  if (verb === 'insert' && words.includes('select')) return 'an INSERT takes its values, not the rows of a SELECT';
  // a second write hidden in a sub-statement (WITH … AS (DELETE …)) is not one row-level write
  if (words.slice(1).some((w) => w === 'insert' || w === 'update' || w === 'delete' || w === 'with'))
    return 'a write is one INSERT, UPDATE or DELETE, with no other write inside it';
  const bad = words.find((w) => WRITE_FORBIDDEN.has(w));
  if (bad !== undefined) return `contains "${bad}", which a write-back statement may not use`;
  return placeholderProblem(body, paramCount, engine);
}

/** Why a read statement does not suit the engine: database.ts's read rules, and the engine's placeholder style. */
export function readSqlProblem(sql: string, paramCount: number, engine: SqlEngine): string | undefined {
  const p = readOnlySqlProblem(sql, paramCount);
  if (p !== undefined) return p;
  const code = codeOnly(sql);
  return code === undefined ? 'the statement cannot be read with certainty' : placeholderProblem(code, paramCount, engine);
}

function placeholderProblem(code: string, paramCount: number, engine: SqlEngine): string | undefined {
  const q = code.match(/\?/g)?.length ?? 0;
  const dollars = [...code.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
  if (engine === 'sqlite') {
    if (dollars.length > 0) return 'SQLite statements use ? placeholders';
    if (q !== paramCount) return `${q} placeholder(s) for ${paramCount} parameter(s)`;
  } else {
    if (q > 0) return 'PostgreSQL statements use $1, $2… placeholders';
    const distinct = [...new Set(dollars)].sort((a, b) => a - b);
    if (distinct.length !== paramCount || distinct.some((d, i) => d !== i + 1))
      return `the placeholders must be exactly $1..$${paramCount}`;
  }
  return undefined;
}

const plainValue = (v: unknown): SqlValue => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return `<${v.byteLength} bytes>`;
  return JSON.stringify(v);
};
const plainRow = (r: Record<string, unknown>): Record<string, SqlValue> =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plainValue(v)]));

/** The driver's own message never leaves: it can hold the connection string or the values. Only its code does. */
function coarse(e: unknown, what: string): string {
  const code = (e as { code?: unknown } | null)?.code;
  return `${what}${typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? ` (${code})` : ''}`;
}

// ---------------------------------------------------------------------------------------------------------------------------
// SQLite, on a worker thread

/** The worker: one connection to one file; one call at a time, each in its own transaction. Plain JavaScript (an eval'd worker). */
const SQLITE_WORKER = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
let db;
try {
  db = new DatabaseSync(workerData.path, { readOnly: false, open: true });
  db.exec('PRAGMA busy_timeout = ' + Number(workerData.busyTimeoutMs));
  db.exec('PRAGMA foreign_keys = ON');
} catch (e) {
  parentPort.postMessage({ id: 0, error: { stage: 'open', code: e && e.code, errcode: e && e.errcode } });
}
parentPort.on('message', (m) => {
  if (!db) return parentPort.postMessage({ id: m.id, error: { stage: 'open' } });
  let stage = 'begin';
  try {
    db.exec(m.kind === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN');
    stage = 'statement';
    const rows = db.prepare(m.sql).all(...m.values);
    const rowCount = m.kind === 'write' ? Number(db.prepare('SELECT changes() AS n').get().n) : rows.length;
    const keep = m.kind === 'write' ? rowCount <= m.maxRows && m.commit : false;
    stage = keep ? 'commit' : 'rollback';
    db.exec(keep ? 'COMMIT' : 'ROLLBACK');
    parentPort.postMessage({ id: m.id, rows: rows.slice(0, m.maxRows + 1), rowCount, committed: keep });
  } catch (e) {
    try { if (db.isTransaction) db.exec('ROLLBACK'); } catch (_) {}
    parentPort.postMessage({ id: m.id, error: { stage, code: e && e.code, errcode: e && e.errcode, errstr: e && e.errstr } });
  }
});
`;

interface Pending {
  readonly resolve: (o: SqlOutcome) => void;
  readonly reject: (e: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly call: SqlCall;
}

/**
 * SQLite on a worker thread: the server's thread never waits for the file. `busyTimeoutMs` is how long a write waits for another
 * writer's lock; a call running past its timeout ends the worker (SQLite rolls back what it had not committed) and a new one starts.
 */
export function sqliteWriteDriver(path: string, opts: { readonly busyTimeoutMs?: number } = {}): SqlWriteDriver {
  let worker: Worker | undefined;
  let seq = 0;
  const pending = new Map<number, Pending>();
  const queue: (() => void)[] = [];
  let busy = false;
  const start = (): Worker => {
    const w = new Worker(SQLITE_WORKER, {
      eval: true,
      workerData: { path, busyTimeoutMs: opts.busyTimeoutMs ?? 5000 },
      // node:sqlite is still marked experimental in Node 22: its warning would be printed once per worker
      execArgv: ['--disable-warning=ExperimentalWarning'],
    });
    w.unref();
    w.on(
      'message',
      (m: {
        id: number;
        rows?: Record<string, unknown>[];
        rowCount?: number;
        committed?: boolean;
        error?: { stage: string; code?: string; errcode?: number };
      }) => {
        if (m.id === 0) return; // an open failure: each call says it
        const p = pending.get(m.id);
        if (p === undefined) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error !== undefined) {
          const e = m.error;
          const sqliteCode = typeof e.errcode === 'number' ? `SQLITE_${e.errcode}` : e.code;
          // a failure during COMMIT may leave it done (the file was written); before it, the transaction was rolled back
          p.reject(
            new SqlCallError(
              'FAILED',
              coarse(
                { code: sqliteCode },
                e.stage === 'open' ? 'the database file could not be opened' : `the database refused the statement`,
              ),
              e.stage === 'commit',
            ),
          );
        } else {
          const rows = (m.rows ?? []).map(plainRow);
          p.resolve({ rows, rowCount: m.rowCount ?? rows.length, committed: m.committed === true });
        }
        next();
      },
    );
    w.on('error', () => undefined);
    w.on('exit', () => {
      if (worker === w) worker = undefined;
      for (const [id, p] of pending) {
        pending.delete(id);
        clearTimeout(p.timer);
        p.reject(new SqlCallError('FAILED', 'the database worker stopped', p.call.kind === 'write' && p.call.commit));
      }
      busy = false;
      next();
    });
    return w;
  };
  const next = () => {
    busy = false;
    const go = queue.shift();
    if (go !== undefined) go();
  };
  return {
    engine: 'sqlite',
    run: (call) =>
      new Promise<SqlOutcome>((resolve, reject) => {
        const go = () => {
          busy = true;
          const w = (worker ??= start());
          const id = ++seq;
          const timer = setTimeout(() => {
            pending.delete(id);
            // ended mid-statement: SQLite rolls back what was not committed, but a COMMIT may have been under way
            reject(new SqlCallError('TIMEOUT', 'the statement ran too long and was stopped', call.kind === 'write' && call.commit));
            void w.terminate();
          }, call.timeoutMs ?? 15_000);
          pending.set(id, { resolve, reject, timer, call });
          w.postMessage({
            id,
            sql: call.sql,
            // SQLite has no true and false: 1 and 0
            values: call.values.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)),
            kind: call.kind,
            maxRows: call.maxRows ?? (call.kind === 'write' ? 1 : 1000),
            commit: call.commit,
          });
        };
        if (busy) queue.push(go);
        else go();
      }),
    close: async () => {
      const w = worker;
      worker = undefined;
      if (w !== undefined) await w.terminate();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// PostgreSQL

interface PgClient {
  connect(): Promise<void>;
  query(q: { text: string; values?: readonly SqlValue[] } | string): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  end(): Promise<void>;
  on(event: 'error', f: (e: Error) => void): void;
}
interface PgModule {
  Client: new (config: Record<string, unknown>) => PgClient;
}

/**
 * PostgreSQL through `pg`, one connection per call (closed after it), to an address checked like any egress: the host's DNS answer is
 * checked and connected to at once (no rebinding), and a private address is refused unless `allowPrivate`. `ssl` follows the
 * connection string's `sslmode` (`require` and stricter verify the certificate).
 */
export function postgresWriteDriver(connectionString: string, opts: { readonly allowPrivate?: boolean } = {}): SqlWriteDriver {
  const problem = postgresUrlProblem(connectionString);
  if (problem !== undefined) throw new SqlCallError('DENIED', problem, false);
  const u = new URL(connectionString);
  const host = decodeURIComponent(u.hostname);
  const sslmode = u.searchParams.get('sslmode') ?? 'prefer';
  const lookup = pinnedLookup(opts.allowPrivate === true ? { allowPrivate: true } : {});
  class PinnedSocket extends Socket {
    override connect(...args: unknown[]): this {
      const [port, h] = args as [number, string];
      return super.connect({ port, host: h, lookup: lookup as never });
    }
  }
  return {
    engine: 'postgres',
    run: async (call) => {
      try {
        assertConnectable(host, opts.allowPrivate);
      } catch {
        throw new SqlCallError('DENIED', 'XO could not connect to the database: its address is on a private network', false);
      }
      let mod: PgModule;
      try {
        const specifier = 'pg';
        const loaded = (await import(specifier)) as { default?: PgModule } & PgModule;
        mod = loaded.default ?? loaded;
      } catch {
        throw new SqlCallError('FAILED', 'this instance has no PostgreSQL driver (the pg package)', false);
      }
      const client = new mod.Client({
        host,
        port: u.port === '' ? 5432 : Number(u.port),
        database: decodeURIComponent(u.pathname.replace(/^\//, '')),
        user: decodeURIComponent(u.username),
        password: decodeURIComponent(u.password),
        connectionTimeoutMillis: 10_000,
        ssl:
          sslmode === 'disable'
            ? false
            : sslmode === 'require' || sslmode === 'verify-ca' || sslmode === 'verify-full'
              ? { rejectUnauthorized: true, servername: host }
              : undefined,
        stream: () => new PinnedSocket(),
        application_name: 'xo',
      });
      client.on('error', () => undefined);
      const timeout = call.timeoutMs ?? 15_000;
      let stage: 'connect' | 'begin' | 'statement' | 'commit' | 'rollback' = 'connect';
      try {
        await client.connect();
        stage = 'begin';
        await client.query(call.kind === 'write' ? 'BEGIN' : 'BEGIN READ ONLY');
        await client.query(`SET LOCAL statement_timeout = ${Math.max(100, Math.floor(timeout))}`);
        await client.query(`SET LOCAL lock_timeout = ${Math.max(100, Math.floor(timeout))}`);
        stage = 'statement';
        const r = await client.query({ text: call.sql, values: call.values });
        const max = call.maxRows ?? (call.kind === 'write' ? 1 : 1000);
        const rowCount = call.kind === 'write' ? (r.rowCount ?? 0) : r.rows.length;
        const keep = call.kind === 'write' && call.commit && rowCount <= max;
        stage = keep ? 'commit' : 'rollback';
        await client.query(keep ? 'COMMIT' : 'ROLLBACK');
        return { rows: r.rows.slice(0, max + 1).map(plainRow), rowCount, committed: keep };
      } catch (e) {
        if (stage === 'statement') await client.query('ROLLBACK').catch(() => undefined);
        const code = (e as { code?: string } | null)?.code;
        const timedOut = code === '57014' || code === '55P03';
        throw new SqlCallError(
          timedOut ? 'TIMEOUT' : 'FAILED',
          coarse(
            e,
            stage === 'connect'
              ? 'XO could not connect to the database'
              : timedOut
                ? 'the statement ran too long and was stopped'
                : 'the database refused the statement',
          ),
          stage === 'commit' && call.kind === 'write',
        );
      } finally {
        await client.end().catch(() => undefined);
      }
    },
    close: async () => undefined,
  };
}

/** Why a PostgreSQL connection string is not one XO connects with, or undefined. */
export function postgresUrlProblem(raw: string): string | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'it is not a postgres:// connection string';
  }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return 'it starts with postgres://';
  if (u.hostname === '') return 'it names the database’s host';
  if (u.pathname.replace(/^\//, '') === '') return 'it names the database (postgres://…/name)';
  if (u.username === '') return 'it names the database user XO connects as';
  for (const k of u.searchParams.keys())
    if (k !== 'sslmode') return `“${k}” is not a setting XO takes in the connection string (only sslmode)`;
  const mode = u.searchParams.get('sslmode');
  if (mode !== null && !['disable', 'prefer', 'require', 'verify-ca', 'verify-full'].includes(mode))
    return 'sslmode is disable, prefer, require, verify-ca or verify-full';
  return undefined;
}

/**
 * One call, with XO's rules whatever the driver: a write changing more rows than it may is refused (and was rolled back); a write
 * changing none is said (`rowCount: 0`), never treated as done.
 */
export async function runSql(driver: SqlWriteDriver, call: SqlCall): Promise<SqlOutcome> {
  const out = await driver.run(call);
  const max = call.maxRows ?? (call.kind === 'write' ? 1 : 1000);
  if (call.kind === 'write' && out.rowCount > max)
    throw new SqlCallError('DENIED', `it would change ${out.rowCount} rows, more than the ${max} it may; nothing was changed`, false);
  if (call.kind === 'read' && out.rows.length > max)
    throw new SqlCallError('DENIED', `it found more than ${max} rows; refusing to read a partial answer`, false);
  return out;
}
