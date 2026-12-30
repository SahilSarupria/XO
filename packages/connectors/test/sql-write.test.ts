/**
 * C11 — row-level writes to a business's own database: the statements XO takes, a dry run that changes nothing, a write that would
 * change too many rows refused and rolled back, SQLite on a worker thread (a lock another writer holds does not stall this thread),
 * and PostgreSQL when `XO_TEST_POSTGRES_WRITE_URL` names a database XO may create a table in.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  postgresUrlProblem,
  postgresWriteDriver,
  readSqlProblem,
  runSql,
  SqlCallError,
  sqliteWriteDriver,
  writeSqlProblem,
} from '../src/index.js';

test('C11: the write statements XO takes, and the ones it refuses', () => {
  const ok = (sql: string, n: number, engine: 'sqlite' | 'postgres' = 'sqlite') =>
    assert.equal(writeSqlProblem(sql, n, engine), undefined, sql);
  ok('INSERT INTO members (ref, name) VALUES (?, ?) RETURNING id', 2);
  ok('UPDATE members SET status = ? WHERE ref = ?', 2);
  ok("DELETE FROM members WHERE ref = ? AND note <> 'keep;me'", 1);
  ok('INSERT INTO members (ref) VALUES ($1) RETURNING id', 1, 'postgres');
  ok('UPDATE "Members" SET "Status" = $2 WHERE "Ref" = $1', 2, 'postgres');
  const no = (sql: string, n: number, why: RegExp, engine: 'sqlite' | 'postgres' = 'sqlite') =>
    assert.match(writeSqlProblem(sql, n, engine) ?? '', why, sql);
  no('UPDATE members SET status = ?', 1, /says which rows it changes \(WHERE\)/);
  no('DELETE FROM members', 0, /never changes a whole table/);
  no('SELECT * FROM members WHERE ref = ?', 1, /one INSERT, UPDATE or DELETE/);
  no('INSERT INTO a (x) VALUES (?); DROP TABLE a', 1, /more than one statement/);
  no('INSERT INTO a (x) SELECT x FROM b WHERE y = ?', 1, /not the rows of a SELECT/);
  no('WITH gone AS (DELETE FROM a WHERE x = ? RETURNING *) INSERT INTO b SELECT * FROM gone', 1, /one INSERT, UPDATE or DELETE/);
  no('UPDATE a SET x = (SELECT nextval(?)) WHERE y = 1', 1, /nextval/);
  ok('UPDATE a SET x = ? WHERE y = 1 -- a comment the database ignores; DROP TABLE a', 1);
  no('UPDATE a SET x = ? WHERE y = 1 /* unterminated', 1, /cannot read with certainty/);
  no('UPDATE a SET x = ? WHERE y = ?', 1, /2 placeholder\(s\) for 1 parameter/);
  no('UPDATE a SET x = $1 WHERE y = $2', 2, /SQLite statements use \? placeholders/);
  no('UPDATE a SET x = ? WHERE y = ?', 2, /PostgreSQL statements use \$1/, 'postgres');
  no('UPDATE a SET x = $1 WHERE y = $3', 2, /exactly \$1..\$2/, 'postgres');
  no("UPDATE a SET x = 'it\\'s' WHERE y = ?", 1, /cannot read with certainty/);
  no('UPDATE a SET x = $$text$$ WHERE y = $1', 1, /cannot read with certainty/, 'postgres');
  assert.equal(readSqlProblem('SELECT id FROM members WHERE ref = ?', 1, 'sqlite'), undefined);
  assert.match(readSqlProblem('SELECT id FROM members WHERE ref = $1', 1, 'sqlite') ?? '', /\? placeholders/);
  assert.match(readSqlProblem('DELETE FROM members WHERE ref = ?', 1, 'sqlite') ?? '', /SELECT or WITH/);
});

test('C11: connection strings XO connects with', () => {
  assert.equal(postgresUrlProblem('postgres://xo:pw@db.example.com:5432/club?sslmode=require'), undefined);
  assert.match(postgresUrlProblem('mysql://x@h/d') ?? '', /postgres:\/\//);
  assert.match(postgresUrlProblem('postgres://h/d') ?? '', /user/);
  assert.match(postgresUrlProblem('postgres://u@h/') ?? '', /names the database/);
  assert.match(postgresUrlProblem('postgres://u@h/d?options=-c%20role%3Dadmin') ?? '', /only sslmode/);
  assert.match(postgresUrlProblem('postgres://u@h/d?sslmode=maybe') ?? '', /sslmode is/);
  assert.throws(() => postgresWriteDriver('postgres://u@h/'), SqlCallError);
});

async function sqliteFile(dir: string): Promise<string> {
  const { DatabaseSync } = (await import('node:sqlite' as string)) as {
    DatabaseSync: new (p: string) => { exec(s: string): void; close(): void };
  };
  const path = join(dir, 'club.db');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE members (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, name TEXT, status TEXT);
           INSERT INTO members (ref, name, status) VALUES ('M-1', 'Asha', 'new'), ('M-2', 'Ben', 'new');`);
  db.close();
  return path;
}

test('C11: SQLite: a dry run changes nothing, a write commits, too many rows are refused, the worker carries on', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xo-c11-sqlite-'));
  const driver = sqliteWriteDriver(await sqliteFile(dir), { busyTimeoutMs: 200 });
  try {
    const count = async () =>
      (await runSql(driver, { sql: 'SELECT COUNT(*) AS n FROM members WHERE ? = ?', values: [1, 1], kind: 'read', commit: false }))
        .rows[0]!['n'];
    const insert = {
      sql: 'INSERT INTO members (ref, name) VALUES (?, ?) RETURNING id, ref',
      values: ['M-3', 'Chen'],
      kind: 'write' as const,
    };
    const dry = await runSql(driver, { ...insert, commit: false });
    assert.deepEqual([dry.rowCount, dry.committed, dry.rows[0]!['ref']], [1, false, 'M-3'], 'a dry run says what it would do');
    assert.equal(await count(), 2, '…and changes nothing');
    const done = await runSql(driver, { ...insert, commit: true });
    assert.deepEqual([done.rowCount, done.committed], [1, true]);
    assert.equal(await count(), 3);
    // an UPDATE matching two rows is refused, and rolled back
    await assert.rejects(
      runSql(driver, { sql: "UPDATE members SET status = ? WHERE status = 'new'", values: ['old'], kind: 'write', commit: true }),
      (e: unknown) => e instanceof SqlCallError && /would change 2 rows, more than the 1/.test(e.message) && !e.maybeDone,
    );
    const status = await runSql(driver, { sql: 'SELECT status FROM members WHERE ref = ?', values: ['M-1'], kind: 'read', commit: false });
    assert.equal(status.rows[0]!['status'], 'new', 'nothing was changed');
    // matching no row: said, not done
    const none = await runSql(driver, {
      sql: 'UPDATE members SET status = ? WHERE ref = ?',
      values: ['x', 'M-404'],
      kind: 'write',
      commit: true,
    });
    assert.equal(none.rowCount, 0);
    // a refused statement (a constraint) is a failure that surely did not happen; the worker goes on
    await assert.rejects(
      runSql(driver, { ...insert, commit: true }),
      (e: unknown) =>
        e instanceof SqlCallError && /refused the statement \(SQLITE_\d+\)/.test(e.message) && !e.maybeDone && !e.message.includes('M-3'),
    );
    assert.equal(await count(), 3);
    // another writer holds the file: this thread is not stalled, and the write waits, then is refused (nothing done)
    const { DatabaseSync } = (await import('node:sqlite' as string)) as {
      DatabaseSync: new (p: string) => { exec(s: string): void; close(): void };
    };
    const other = new DatabaseSync(join(dir, 'club.db'));
    other.exec('BEGIN IMMEDIATE');
    let ticks = 0;
    const tick = setInterval(() => ticks++, 10);
    await assert.rejects(
      runSql(driver, { sql: 'UPDATE members SET status = ? WHERE ref = ?', values: ['busy', 'M-1'], kind: 'write', commit: true }),
      (e: unknown) => e instanceof SqlCallError && !e.maybeDone,
    );
    clearInterval(tick);
    assert.ok(ticks >= 5, `this thread kept running while the write waited (${ticks} ticks)`);
    other.exec('ROLLBACK');
    other.close();
    // a statement past its time is stopped (the worker ends; a new one serves the next call)
    await assert.rejects(
      runSql(driver, {
        sql: 'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < ?) SELECT COUNT(*) AS c FROM n',
        values: [500_000_000],
        kind: 'read',
        commit: false,
        timeoutMs: 200,
      }),
      (e: unknown) => e instanceof SqlCallError && e.code === 'TIMEOUT',
    );
    assert.equal(await count(), 3, 'a new worker serves the next call');
  } finally {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const PG = process.env['XO_TEST_POSTGRES_WRITE_URL'];
test(
  'C11: PostgreSQL: dry run, commit, too many rows, a private address refused unless allowed',
  { skip: PG === undefined ? 'XO_TEST_POSTGRES_WRITE_URL is not set' : false },
  async () => {
    assert.ok(PG !== undefined);
    await assert.rejects(
      runSql(postgresWriteDriver(PG), { sql: 'SELECT 1 AS x WHERE $1 = $1', values: [1], kind: 'read', commit: false }),
      (e: unknown) => e instanceof SqlCallError && /could not connect/.test(e.message),
      'a private address is refused unless the operator allows it',
    );
    const driver = postgresWriteDriver(PG, { allowPrivate: true });
    const t = `c11_${process.pid}`;
    const { default: pg } = (await import('pg' as string)) as {
      default: {
        Client: new (c: { connectionString: string }) => {
          connect(): Promise<void>;
          query(s: string): Promise<{ rows: Record<string, unknown>[] }>;
          end(): Promise<void>;
        };
      };
    };
    const admin = new pg.Client({ connectionString: PG });
    await admin.connect();
    try {
      await admin.query(`CREATE TABLE ${t} (id SERIAL PRIMARY KEY, ref TEXT UNIQUE NOT NULL, status TEXT)`);
      await admin.query(`INSERT INTO ${t} (ref, status) VALUES ('M-1', 'new'), ('M-2', 'new')`);
      const n = async () => Number((await admin.query(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0]!['n']);
      const insert = { sql: `INSERT INTO ${t} (ref) VALUES ($1) RETURNING id, ref`, values: ['M-3'], kind: 'write' as const };
      const dry = await runSql(driver, { ...insert, commit: false });
      assert.deepEqual([dry.rowCount, dry.committed, dry.rows[0]!['ref']], [1, false, 'M-3']);
      assert.equal(await n(), 2);
      assert.equal((await runSql(driver, { ...insert, commit: true })).committed, true);
      assert.equal(await n(), 3);
      await assert.rejects(
        runSql(driver, { sql: `UPDATE ${t} SET status = $1 WHERE status = 'new'`, values: ['old'], kind: 'write', commit: true }),
        /would change 2 rows/,
      );
      assert.equal((await admin.query(`SELECT COUNT(*) AS n FROM ${t} WHERE status = 'old'`)).rows[0]!['n'], '0');
      await assert.rejects(
        runSql(driver, { ...insert, commit: true }),
        (e: unknown) => e instanceof SqlCallError && /\(23505\)/.test(e.message) && !e.maybeDone,
      );
    } finally {
      await admin.query(`DROP TABLE IF EXISTS ${t}`).catch(() => undefined);
      await admin.end();
    }
  },
);
