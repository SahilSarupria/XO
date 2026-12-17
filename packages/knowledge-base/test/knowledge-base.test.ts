/** The BKB conformance suite (helpers/conformance.ts) on files and on SQLite; PostgreSQL runs it in @xo/knowledge-store-postgres. */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FsKnowledgeStore, KnowledgeBase, SqlKnowledgeStore, sqliteDriver } from '../src/index.js';
import { knowledgeConformance, now, type KbMaker } from './helpers/conformance.js';

function makeKb(store: 'file' | 'sqlite'): KbMaker {
  return async (tenant = 't1', root?: string) => {
    const dir = root ?? (await mkdtemp(join(tmpdir(), 'bkb-')));
    if (store === 'file') return { kb: new KnowledgeBase(await FsKnowledgeStore.open(dir, tenant), now), root: dir };
    const driver = await sqliteDriver(join(dir, 'knowledge.sqlite'));
    return { kb: new KnowledgeBase(await SqlKnowledgeStore.open(driver, tenant, { ownsDriver: true }), now), root: dir };
  };
}

for (const store of ['file', 'sqlite'] as const) knowledgeConformance(store, makeKb(store));
