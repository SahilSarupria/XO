/**
 * C11 — writing back to a business's own database, previewed, applied and reversed, end to end through the API.
 *
 * The club keeps its members in an SQLite file (in the instance's database directory). A manager declares it as an integration and
 * three statements (find, add, remove), each fulfilling one of XO's capability contracts, and checks each: a change is run with a
 * sample and rolled back, so the manager sees what it would do and nothing changes. A goal in plain words is designed and run: before
 * the approval XO tries each row's change and rolls it back, so the approval says what each would do and leaves out the member the
 * database already has (it refuses a duplicate). Approved, the rows are added once and read back; when a person cancels a run part
 * way, what it added is removed by the id the database gave and read back gone, and nothing more is started.
 *
 * The same statements run against PostgreSQL in sql-write.test.ts when `XO_TEST_POSTGRES_WRITE_URL` is set.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';

const MEMBERS =
  'Member ID,Full Name,Email\nM-1001,Asha Rao,asha@mail.example\nM-1002,Ben Ortiz,ben@mail.example\nM-1003,Chen Wei,chen@mail.example\nM-1004,Dina Shah,dina@mail.example\n';

type Sqlite = { exec(s: string): void; prepare(s: string): { all(...v: unknown[]): Record<string, unknown>[] }; close(): void };
const open = async (path: string): Promise<Sqlite> => {
  const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (p: string) => Sqlite };
  return new DatabaseSync(path);
};

type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  outcome?: { headline: string; gaps: { reason: string; count: number; labels: string[] }[] };
};

async function setUp(dir: string) {
  const dbDir = join(dir, 'databases');
  await mkdir(dbDir, { recursive: true });
  const file = join(dbDir, 'club.db');
  const db = await open(file);
  db.exec(`CREATE TABLE members (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, name TEXT);
           INSERT INTO members (ref, name) VALUES ('M-1002', 'Ben Ortiz');`);
  db.close();
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'data'),
    credentials: { masterKey: randomBytes(32), clients: { google: undefined, microsoft: undefined }, redirectUri: 'https://xo.example/cb' },
    env: { XO_DATABASE_DIR: dbDir },
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  return { server, base, file, dir: join(dir, 'data', ws) };
}

const rows = async (file: string) => {
  const db = await open(file);
  try {
    return db.prepare('SELECT id, ref, name FROM members ORDER BY id').all();
  } finally {
    db.close();
  }
};

async function declare(server: TestServer, base: string) {
  // where it is: a file in the instance's database directory, never one outside it
  const outside = await server.request('POST', `${base}/integrations`, {
    name: 'Elsewhere',
    system: 'crm',
    database: { engine: 'sqlite', connection: '../data/x.db' },
  });
  assert.equal(outside.status, 400, outside.bodyText);
  const missing = await server.request('POST', `${base}/integrations`, {
    name: 'Nope',
    system: 'crm',
    database: { engine: 'sqlite', connection: 'nope.db' },
  });
  assert.equal(missing.status, 400);
  assert.match(missing.bodyText, /no database file “nope.db”/);
  const pgLocal = await server.request('POST', `${base}/integrations`, {
    name: 'Local PG',
    system: 'crm',
    database: { engine: 'postgres', connection: 'postgres://xo:pw@127.0.0.1:5432/club' },
  });
  assert.equal(pgLocal.status, 400, 'a database on this network is refused unless the operator allows it');
  const added = await server.request('POST', `${base}/integrations`, {
    name: 'Club DB',
    system: 'crm',
    database: { engine: 'sqlite', connection: 'club.db' },
  });
  assert.equal(added.status, 201, added.bodyText);
  const integration = added.json<{ integration: { integrationId: string; database: { engine: string; where: string }; host: string } }>()
    .integration;
  assert.deepEqual(integration.database, { engine: 'sqlite', where: 'club.db' });
  assert.ok(!added.bodyText.includes('databases/club.db'), 'where the file is on the server is never shown');
  const I = `${base}/integrations/${integration.integrationId}`;
  const put = async (b: Record<string, unknown>, status = 201) => {
    const r = await server.request('PUT', `${I}/operations`, b);
    assert.equal(r.status, status, r.bodyText);
    return status === 201
      ? r.json<{ operation: { operationId: string; method: string } }>().operation.operationId
      : r.json<{ error: { message: string } }>().error.message;
  };
  // what XO refuses: a whole-table change, two statements, HTTP fields, an input the contract has not
  assert.match(
    await put(
      {
        capability: 'records.record.delete',
        label: 'Remove all',
        statement: { sql: 'DELETE FROM members', params: [] },
        outputs: { Deleted: 'succeeded' },
      },
      400,
    ),
    /says which rows it changes/,
  );
  assert.match(
    await put(
      {
        capability: 'records.record.create',
        label: 'Sneaky',
        statement: { sql: 'INSERT INTO members (ref) VALUES (?); DROP TABLE members', params: ['{reference}'] },
        outputs: {},
      },
      400,
    ),
    /more than one statement/,
  );
  assert.match(
    await put(
      {
        capability: 'records.record.find',
        label: 'Find',
        path: '/x',
        query: { a: '{reference}' },
        statement: { sql: 'SELECT id FROM members WHERE ref = ?', params: ['{reference}'] },
        outputs: {},
      },
      400,
    ),
    /"query" is for a system reached over HTTP/,
  );
  assert.match(
    await put(
      {
        capability: 'records.record.find',
        label: 'Find',
        statement: { sql: 'SELECT id FROM members WHERE ref = ?', params: ['{colour}'] },
        outputs: {},
      },
      400,
    ),
    /\{colour\} is not an input/,
  );
  const find = (await put({
    capability: 'records.record.find',
    label: 'Find member',
    statement: { sql: 'SELECT id, ref FROM members WHERE ref = ?', params: ['{reference}'] },
    outputs: { 'Record id': '/id', 'Record found': 'exists:/id' },
  })) as string;
  const create = (await put({
    capability: 'records.record.create',
    label: 'Add member',
    statement: { sql: 'INSERT INTO members (ref, name) VALUES (?, ?) RETURNING id', params: ['{reference}', '{name}'] },
    outputs: { 'Record id': '/id' },
  })) as string;
  const remove = (await put({
    capability: 'records.record.delete',
    label: 'Remove member',
    statement: { sql: 'DELETE FROM members WHERE id = ?', params: ['{reference}'] },
    outputs: { Deleted: 'succeeded' },
  })) as string;
  return { I, find, create, remove };
}

async function check(server: TestServer, I: string, ops: { find: string; create: string; remove: string }, file: string) {
  const read = await server.request('POST', `${I}/operations/${ops.find}/verify`, { sample: { reference: 'M-1002' } });
  assert.equal(read.status, 200, read.bodyText);
  assert.equal(read.json<{ verified: boolean }>().verified, true, 'a find is checked by reading');
  // a change is run with the sample and rolled back: the manager sees what it would do, and nothing changes
  const before = await rows(file);
  const ask = await server.request('POST', `${I}/operations/${ops.create}/verify`, { sample: { reference: 'M-9999', name: 'Sample' } });
  const a = ask.json<{
    verified: boolean;
    digest: string;
    why: string;
    request: { body: { statement: string; values: unknown[] } };
    preview: { rows: number; words: string; returned?: Record<string, unknown>; ok: boolean };
  }>();
  assert.equal(a.verified, false);
  assert.deepEqual(a.request.body, {
    statement: 'INSERT INTO members (ref, name) VALUES (?, ?) RETURNING id',
    values: ['M-9999', 'Sample'],
  });
  assert.deepEqual([a.preview.rows, a.preview.words, a.preview.ok], [1, 'would change 1 row', true]);
  assert.equal(typeof a.preview.returned?.['id'], 'number');
  assert.match(a.why, /nothing was changed: XO ran it with the sample and rolled it back \(it would change 1 row\)/);
  assert.deepEqual(await rows(file), before, 'the check changed nothing');
  const dup = (
    await server.request('POST', `${I}/operations/${ops.create}/verify`, { sample: { reference: 'M-1002', name: 'Ben' } })
  ).json<{
    preview: { ok: boolean; words: string };
  }>();
  assert.equal(dup.preview.ok, false);
  assert.match(dup.preview.words, /the database refused the statement \(SQLITE_\d+\)/);
  assert.equal(
    (
      await server.request('POST', `${I}/operations/${ops.create}/verify`, {
        sample: { reference: 'M-9999', name: 'Sample' },
        confirm: a.digest,
      })
    ).status,
    200,
  );
  const del = (await server.request('POST', `${I}/operations/${ops.remove}/verify`, { sample: { reference: '999' } })).json<{
    digest: string;
    preview: { rows: number; words: string };
  }>();
  assert.deepEqual([del.preview.rows, del.preview.words], [0, 'would change no row']);
  assert.equal(
    (await server.request('POST', `${I}/operations/${ops.remove}/verify`, { sample: { reference: '999' }, confirm: del.digest })).status,
    200,
  );
  assert.deepEqual(await rows(file), before);
}

async function design(server: TestServer, base: string) {
  assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
  const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Add a record in Club DB for each member' });
  assert.equal(made.status, 201, made.bodyText);
  const d = made.json<{
    designs: {
      designId: string;
      digest: string;
      trace: { capabilities?: { uses: { capability: string; means: { name: string } }[] } };
      component: { workflows: { cancellation: { onCancel: string } }[] };
    }[];
  }>().designs[0]!;
  assert.deepEqual(
    (d.trace.capabilities?.uses ?? []).map((u) => [u.capability, u.means.name]),
    [['records.record.create', 'Club DB']],
    JSON.stringify(d.trace),
  );
  assert.equal(d.component.workflows[0]!.cancellation.onCancel, 'compensate', 'an added row can be removed again');
  const approved = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
    digest: d.digest,
    acknowledgeWarnings: true,
  });
  assert.equal(approved.status, 201, approved.bodyText);
  return `${base}/constructed-workflows/${approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
}

test('C11: a database write is previewed for each row, applied once, read back, and not done again', async () => {
  await withTempDir('xo-c11-', async (dir) => {
    const { server, base, file } = await setUp(dir);
    try {
      const { I, ...ops } = await declare(server, base);
      await check(server, I, ops, file);
      const W = await design(server, base);
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      assert.equal(run.state, 'waiting', JSON.stringify(run));
      const a = run.waitingFor[0]!;
      // the approval says what each change would do, tried and rolled back; the member the database has is left out, and why
      assert.match(
        a.summary,
        /Tried in Club DB and rolled back: 3 changes, each would change 1 row; nothing changes until this is approved\./,
      );
      assert.match(a.summary, /Ben Ortiz \(tried in “Club DB”: the database refused the statement \(SQLITE_\d+\)\)/);
      assert.equal((await rows(file)).length, 1, 'nothing was added before the approval');
      const done = (
        await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
      ).json<{ run: Run }>().run;
      assert.equal(done.state, 'completed', JSON.stringify(done));
      assert.deepEqual(
        (await rows(file)).map((r) => r['ref']),
        ['M-1002', 'M-1001', 'M-1003', 'M-1004'],
      );
      // another run does nothing again
      const again = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      if (again.state === 'waiting')
        assert.doesNotMatch(again.waitingFor[0]!.summary, /Tried in Club DB and rolled back: \d+ change/, 'nothing left to add');
      assert.equal((await rows(file)).length, 4);
    } finally {
      await server.stop();
      const { closeDatabaseDrivers } = await import('../src/capabilities/database-integrations.js');
      await closeDatabaseDrivers();
    }
  });
});

test('C11: a person cancels a run part way; what it added is removed by the id the database gave, and read back gone', async () => {
  await withTempDir('xo-c11-cancel-', async (dir) => {
    const { server, base, file, dir: wsDir } = await setUp(dir);
    try {
      const { I, ...ops } = await declare(server, base);
      await check(server, I, ops, file);
      const W = await design(server, base);
      const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
      const a = run.waitingFor[0]!;
      // another writer holds the file: XO's first change waits for it (on its own thread; this one runs on)
      const other = await open(file);
      other.exec('BEGIN IMMEDIATE');
      const approving = server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
      // once XO has recorded that it started the first change (it is waiting for the file), a person cancels the run
      const ledgerHas = async () => {
        const { readdir } = await import('node:fs/promises');
        const files = (await readdir(wsDir, { recursive: true }).catch(() => [] as string[])).filter((f) =>
          f.endsWith('capability-ledger.jsonl'),
        );
        for (const f of files) if ((await readFile(join(wsDir, f), 'utf8')).includes('"type":"started"')) return true;
        return false;
      };
      for (let i = 0; i < 200 && !(await ledgerHas()); i++) await new Promise((r) => setTimeout(r, 25));
      assert.ok(await ledgerHas(), 'XO started the first change');
      const cancel = await server.request('POST', `${W}/runs/${a.runId}/cancel`, { reason: 'wrong list of members' });
      assert.ok(cancel.status === 200 || cancel.status === 202, cancel.bodyText);
      other.exec('ROLLBACK');
      other.close();
      await approving;
      let final: Run | undefined;
      for (let i = 0; i < 100; i++) {
        final = (await server.request('GET', `${W}/runs/${a.runId}`)).json<{ run: Run }>().run;
        if (['cancelled', 'compensated', 'failed', 'completed'].includes(final.state)) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(final?.state, 'compensated', JSON.stringify(final));
      // the row it added was removed again, and the rest were never started
      assert.deepEqual(
        (await rows(file)).map((r) => r['ref']),
        ['M-1002'],
        'only the member the database already had is left',
      );
      const gaps = Object.fromEntries((final?.outcome?.gaps ?? []).map((g) => [g.reason, g.labels]));
      assert.deepEqual(gaps['made, then undone when the run was cancelled'], ['Asha Rao'], JSON.stringify(final?.outcome));
      assert.deepEqual(gaps['not made (the run was cancelled first)'], ['Chen Wei', 'Dina Shah'], JSON.stringify(final?.outcome));
    } finally {
      await server.stop();
      const { closeDatabaseDrivers } = await import('../src/capabilities/database-integrations.js');
      await closeDatabaseDrivers();
    }
  });
});
