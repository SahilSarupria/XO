/**
 * O3 — the knowledge base on PostgreSQL in the production path: the instance start-up the container runs (`startInstance`), with
 * `XO_KNOWLEDGE_STORE=postgres`. Runs when `XO_TEST_POSTGRES_URL` names a database (CI sets it); skipped, with the reason, otherwise.
 * Each test gets a database of its own, created empty and dropped at the end.
 *
 * The rest of the API suite runs on PostgreSQL in CI's `postgres-path` job (the same tests, with `XO_KNOWLEDGE_STORE=postgres`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pg } from '@xo/knowledge-store-postgres';
import { LocalFsBlobStore } from '@xo/storage';
import { SettingsInvalidError } from '@xo/instance';
import { startInstance } from '../src/instance/start.js';
import { generateApiKey, hashApiKey } from '../src/auth/api-key.js';
import { FsApiKeyStore } from '../src/auth/fs-api-key-store.js';

const PG = process.env['XO_TEST_POSTGRES_URL'];
const skip = PG === undefined ? 'XO_TEST_POSTGRES_URL is not set' : false;

const silent = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silent;
  },
} as never;

const TEXT = '# Refunds\n\nAcme Corp handles refunds.\n\nIf the refund amount exceeds 500, the refund must be denied.\n';

/** Runs `fn` against a new, empty database (dropped afterwards, its connections ended first). */
async function withDatabase<T>(fn: (url: string, admin: pg.Pool) => Promise<T>): Promise<T> {
  const admin = new pg.Pool({ connectionString: PG, max: 2 });
  const name = `xo_o3_${randomBytes(5).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(PG!);
  url.pathname = `/${name}`;
  try {
    return await fn(url.toString(), admin);
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
}

async function withRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'xo-o3-'));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function instanceEnv(root: string, url: string): NodeJS.ProcessEnv {
  return {
    XO_DATA_DIR: join(root, 'data'),
    XO_TRUST_MODE: 'development',
    XO_SCHEDULER: 'off',
    XO_OCR: 'off',
    XO_AUDIT_ANCHOR_DIR: join(root, 'anchors'),
    XO_KNOWLEDGE_STORE: 'postgres',
    XO_KNOWLEDGE_DATABASE_URL: url,
    XO_KNOWLEDGE_DATABASE_POOL: '4',
  };
}

async function issueKey(apiKeysDir: string): Promise<string> {
  const key = generateApiKey();
  const r = await new FsApiKeyStore(new LocalFsBlobStore(apiKeysDir)).create({
    keyHash: hashApiKey(key),
    identityId: 'owner',
    principalKind: 'service',
    createdAt: new Date().toISOString(),
  });
  if (!r.ok) throw r.error;
  return key;
}

const connectionsOf = async (admin: pg.Pool, url: string): Promise<number> =>
  Number(
    (
      await admin.query<{ n: string }>(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = $1 AND application_name = 'xo'`, [
        new URL(url).pathname.slice(1),
      ])
    ).rows[0]!.n,
  );

async function eventually(check: () => Promise<boolean>, what: string, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) assert.fail(what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test(
  'O3: the instance makes the knowledge schema before it serves, keeps knowledge in PostgreSQL, reports it ready, and closes its pool',
  { skip },
  async () => {
    await withDatabase(async (url, admin) => {
      await withRoot(async (root) => {
        const env = instanceEnv(root, url);
        const instance = await startInstance({ env, logger: silent, listen: { port: 0, host: '127.0.0.1' } });
        let stopped = false;
        try {
          const db = new pg.Pool({ connectionString: url, max: 1 });
          try {
            const schema = await db.query<{ version: string }>('SELECT version FROM kb_schema');
            assert.equal(Number(schema.rows[0]?.version), 2, 'the schema exists before the first request');

            const key = await issueKey(env['API_KEYS_DIR']!);
            const call = async (method: string, path: string, body?: unknown) => {
              const res = await fetch(`${instance.url}${path}`, {
                method,
                headers: {
                  authorization: `Bearer ${key}`,
                  ...(body !== undefined && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}),
                },
                ...(body !== undefined ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {}),
              });
              const text = await res.text();
              return { status: res.status, text, json: <T>() => JSON.parse(text) as T };
            };

            const readyz = await call('GET', '/readyz');
            assert.equal(readyz.status, 200, readyz.text);
            assert.deepEqual(
              readyz.json<{ checks: { name: string; ok: boolean }[] }>().checks.find((c) => c.name === 'knowledge-store'),
              { name: 'knowledge-store', ok: true },
            );
            const ready = (await call('GET', '/ready')).json<{ checks: { name: string; detail?: string }[] }>();
            assert.equal(ready.checks.find((c) => c.name === 'knowledge-store')?.detail, 'PostgreSQL answers, schema 2');

            // A change set proposed from a compiled source and approved: the knowledge lands in the database, not the data folder
            const ws = (await call('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
            const src = (await call('POST', `/workspaces/${ws}/sources?filename=refunds.md`, Buffer.from(TEXT))).json<{
              sourceId: string;
            }>();
            const compiled = await call('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`);
            assert.equal(compiled.status, 201, compiled.text);
            const proposed = await call(
              'POST',
              `/workspaces/${ws}/compilations/${compiled.json<{ compilationId: string }>().compilationId}/knowledge-change-sets`,
            );
            assert.equal(proposed.status, 201, proposed.text);
            const cs = proposed.json<{ changeSet: { changeSetId: string } }>().changeSet.changeSetId;
            const approved = await call('POST', `/workspaces/${ws}/knowledge/change-sets/${cs}/approve`, { reason: 'matches the policy' });
            assert.equal(approved.status, 200, approved.text);
            const stateId = approved.json<{ state: { stateId: string } }>().state.stateId;

            const head = await db.query<{ state_id: string }>('SELECT state_id FROM kb_heads WHERE tenant = $1', [ws]);
            assert.equal(head.rows[0]?.state_id, stateId, 'the head pointer is the database row');
            const records = await db.query<{ n: string }>('SELECT count(*) AS n FROM kb_records WHERE tenant = $1', [ws]);
            assert.ok(Number(records.rows[0]!.n) > 0);
            const verified = await call('GET', `/workspaces/${ws}/knowledge/states/${stateId}/verify`);
            assert.equal(verified.status, 200, verified.text);
            assert.ok((await connectionsOf(admin, url)) > 0);
          } finally {
            await db.end();
          }

          await instance.stop();
          stopped = true;
          await eventually(async () => (await connectionsOf(admin, url)) === 0, 'stopping the instance closes its connections');
        } finally {
          if (!stopped) await instance.stop();
        }
      });
    });
  },
);

test(
  'O3: a knowledge database that goes away does not end the process; readiness says so, and says so again when it returns',
  { skip },
  async () => {
    await withDatabase(async (url, admin) => {
      await withRoot(async (root) => {
        const instance = await startInstance({ env: instanceEnv(root, url), logger: silent, listen: { port: 0, host: '127.0.0.1' } });
        try {
          const readyz = async () =>
            (await fetch(`${instance.url}/readyz`)).json() as Promise<{ status: string; checks: { name: string; ok: boolean }[] }>;
          assert.equal((await readyz()).status, 'ready');
          const name = new URL(url).pathname.slice(1);
          // Every connection the pool holds is ended by the database (as in a restart or a failover). Unhandled, the pool's error
          // event would end this process, and the test with it.
          await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [
            name,
          ]);
          await new Promise((r) => setTimeout(r, 200));
          assert.equal((await readyz()).status, 'ready', 'the pool opens a new connection for the next query');

          await admin.query(`ALTER DATABASE ${name} WITH ALLOW_CONNECTIONS false`);
          await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [
            name,
          ]);
          const down = await readyz();
          assert.equal(down.status, 'not-ready');
          assert.deepEqual(
            down.checks.find((c) => c.name === 'knowledge-store'),
            { name: 'knowledge-store', ok: false },
          );

          await admin.query(`ALTER DATABASE ${name} WITH ALLOW_CONNECTIONS true`);
          assert.equal((await readyz()).status, 'ready');
        } finally {
          await instance.stop();
        }
      });
    });
  },
);

test('O3: start-up stops, with the reason and without the password, when the knowledge database cannot be used', { skip }, async () => {
  await withRoot(async (root) => {
    const unreachable = 'postgres://xo:s3cret-pw@127.0.0.1:1/xo_none';
    await assert.rejects(
      startInstance({ env: instanceEnv(root, unreachable), logger: silent, listen: { port: 0, host: '127.0.0.1' } }),
      (e: Error) => {
        assert.match(e.message, /^the knowledge database \(XO_KNOWLEDGE_DATABASE_URL\) cannot be used: /);
        assert.doesNotMatch(e.message, /s3cret-pw/);
        return true;
      },
    );
    await assert.rejects(
      startInstance({
        env: { ...instanceEnv(root, PG!), XO_KNOWLEDGE_DATABASE_POOL: '0' },
        logger: silent,
        listen: { port: 0, host: '127.0.0.1' },
      }),
      (e: unknown) => e instanceof SettingsInvalidError && e.problems.some((p) => p.name === 'XO_KNOWLEDGE_DATABASE_POOL'),
    );
  });
});
