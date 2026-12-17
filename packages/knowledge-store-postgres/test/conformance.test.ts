/**
 * O3: the BKB conformance suite (the one files and SQLite pass, `@xo/knowledge-base` test/helpers/conformance.ts) on PostgreSQL.
 * Runs when `XO_TEST_POSTGRES_URL` names a database; skipped, with the reason, otherwise.
 *
 * Each knowledge base the suite asks for gets its own schema (a new `root`), so the suite's fixed tenant names never meet rows of
 * an earlier run; a second tenant in the same root shares that schema, as tenants share the one database in production. The
 * schemas are dropped when the file ends.
 */
import { randomBytes } from 'node:crypto';
import { after, describe } from 'node:test';
// The suite and the store it checks come from one module (the suite asserts error classes by identity); the driver is this package's.
import { KnowledgeBase, SqlKnowledgeStore } from '../../knowledge-base/src/index.js';
import { knowledgeConformance, now, type KbMaker } from '../../knowledge-base/test/helpers/conformance.js';
import { pg, postgresDriver } from '../src/index.js';

const URL = process.env['XO_TEST_POSTGRES_URL'];
const pools = new Map<string, pg.Pool>();

after(async () => {
  for (const pool of pools.values()) await pool.end();
  if (URL === undefined || pools.size === 0) return;
  const admin = new pg.Pool({ connectionString: URL, max: 1 });
  for (const schema of pools.keys()) await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin.end();
});

const makeKb: KbMaker = async (tenant = 't1', root?: string) => {
  const schema = root ?? `bkb_${randomBytes(6).toString('hex')}`;
  let pool = pools.get(schema);
  if (pool === undefined) {
    const admin = new pg.Pool({ connectionString: URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: URL, max: 4, options: `-c search_path=${schema}`, idleTimeoutMillis: 1000 });
    pools.set(schema, pool);
  }
  return { kb: new KnowledgeBase(await SqlKnowledgeStore.open(postgresDriver(pool), tenant), now), root: schema };
};

if (URL === undefined) describe('[postgres] the BKB conformance suite', { skip: 'XO_TEST_POSTGRES_URL is not set' }, () => undefined);
else knowledgeConformance('postgres', makeKb);
