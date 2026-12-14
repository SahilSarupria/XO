// O8: incremental backups, and a consistent backup of a running instance, restore identically in a drill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireInstanceLock, createBackup, createInstance, restoreBackup, verifyBackup } from '../src/index.js';

const V = '0.1.0-test';
type Db = { exec(sql: string): void; prepare(sql: string): { all(): unknown[] }; close(): void };
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => Db };

/** Every file under a folder with its SHA-256 (the instance's lock aside): two folders hold the same when these are equal. */
async function tree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const visit = async (rel: string) => {
    for (const n of (await readdir(join(dir, rel))).sort()) {
      const r = rel === '' ? n : `${rel}/${n}`;
      if (r === 'instance.lock') continue;
      const s = await stat(join(dir, r));
      if (s.isDirectory()) await visit(r);
      else
        out[r] = createHash('sha256')
          .update(await readFile(join(dir, r)))
          .digest('hex');
    }
  };
  await visit('');
  return out;
}

test('O8: a full backup and two incrementals restore exactly what a full backup at the same moment does; a broken chain is refused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xo-o8-'));
  try {
    const data = join(root, 'data');
    await createInstance(data, { xoVersion: V });
    await mkdir(join(data, 'workspace-data', 'ws1'), { recursive: true });
    for (let i = 0; i < 50; i++) await writeFile(join(data, 'workspace-data', 'ws1', `f${i}.json`), JSON.stringify({ i }));
    await writeFile(join(data, 'workspace-data', 'ws1', 'journal.jsonl'), 'one\n');
    const full = await createBackup({ dataDir: data, outFile: join(root, 'b0.tar.gz'), xoVersion: V });
    assert.equal(full.manifest.kind, 'full');

    // day 1: one file changed, one added, the journal grew, one removed
    await new Promise((r) => setTimeout(r, 15));
    await writeFile(join(data, 'workspace-data', 'ws1', 'f3.json'), JSON.stringify({ i: 3, changed: true }));
    await writeFile(join(data, 'workspace-data', 'ws1', 'new.json'), '{}');
    await appendFile(join(data, 'workspace-data', 'ws1', 'journal.jsonl'), 'two\n');
    await rm(join(data, 'workspace-data', 'ws1', 'f7.json'));
    const inc1 = await createBackup({ dataDir: data, outFile: join(root, 'b1.tar.gz'), xoVersion: V, base: full.file });
    assert.equal(inc1.manifest.kind, 'incremental');
    const carried = inc1.manifest.files.filter((f) => f.inBase !== true).map((f) => f.path.replace('data/workspace-data/ws1/', ''));
    assert.deepEqual(
      carried.filter((p) => !p.startsWith('data/')).sort(),
      ['f3.json', 'journal.jsonl', 'new.json'],
      'only what changed is stored',
    );
    assert.ok(inc1.archiveBytes < full.archiveBytes);
    assert.equal((await verifyBackup(inc1.file)).ok, true);

    // day 2: another change, on top of the incremental
    await new Promise((r) => setTimeout(r, 15));
    await writeFile(join(data, 'workspace-data', 'ws1', 'f9.json'), JSON.stringify({ i: 9, again: true }));
    const inc2 = await createBackup({ dataDir: data, outFile: join(root, 'b2.tar.gz'), xoVersion: V, base: inc1.file });
    const fresh = await createBackup({ dataDir: data, outFile: join(root, 'full-now.tar.gz'), xoVersion: V });

    // the drill: the chain and a full backup of the same moment restore to the same files
    await restoreBackup({ file: inc2.file, bases: [full.file, inc1.file], dataDir: join(root, 'from-chain') });
    await restoreBackup({ file: fresh.file, dataDir: join(root, 'from-full') });
    const a = await tree(join(root, 'from-chain'));
    assert.deepEqual(a, await tree(join(root, 'from-full')));
    assert.deepEqual(a, await tree(data));
    assert.ok(!('workspace-data/ws1/f7.json' in a), 'a removed file stays removed');

    // an incremental alone, or a chain out of order, is refused before anything is written
    await assert.rejects(
      restoreBackup({ file: inc2.file, dataDir: join(root, 'x1') }),
      /incremental backup: give the backups it builds on/,
    );
    await assert.rejects(restoreBackup({ file: inc2.file, bases: [full.file], dataDir: join(root, 'x2') }), /does not build on/);
    await assert.rejects(stat(join(root, 'x1')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('O8: a backup of a running instance is a snapshot: a database is copied whole, a file appended to meanwhile is cut at the snapshot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xo-o8-'));
  try {
    const data = join(root, 'data');
    await createInstance(data, { xoVersion: V });
    const lock = await acquireInstanceLock(data, { purpose: 'instance' }); // the instance runs
    const dbPath = join(data, 'workspace-data', 'store.sqlite');
    await mkdir(join(data, 'workspace-data'), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (n INTEGER); BEGIN;');
    for (let i = 0; i < 500; i++) db.exec(`INSERT INTO t VALUES (${i})`);
    db.exec('COMMIT;');
    const big = join(data, 'workspace-data', 'audit.jsonl');
    await writeFile(big, 'x'.repeat(5 * 1024 * 1024) + '\n'); // a large file XO appends to
    // keep writing while the backup runs: the database in a transaction now and then, the log appended to
    let writing = true;
    const writer = (async () => {
      let n = 500;
      while (writing) {
        db.exec(`INSERT INTO t VALUES (${n++})`);
        await appendFile(big, `line ${n}\n`);
        await new Promise((r) => setTimeout(r, 1));
      }
    })();
    const b = await createBackup({ dataDir: data, outFile: join(root, 'live.tar.gz'), xoVersion: V, live: true });
    writing = false;
    await writer;
    db.close();
    await lock.release();
    assert.equal(b.manifest.consistency, 'snapshot');
    assert.ok(!b.manifest.files.some((f) => /-wal$|-shm$/.test(f.path)), 'the database is one file in the backup');
    assert.equal((await readdir(data)).filter((n) => n.startsWith('.xo-snapshot-')).length, 0, 'the snapshot is cleared away');
    await restoreBackup({ file: b.file, dataDir: join(root, 'restored') });
    const copy = new DatabaseSync(join(root, 'restored', 'workspace-data', 'store.sqlite'));
    const rows = copy.prepare('SELECT COUNT(*) AS n FROM t').all() as { n: number }[];
    copy.prepare('PRAGMA integrity_check').all();
    copy.close();
    assert.ok(rows[0]!.n >= 500, 'every committed row up to the snapshot');
    const log = await readFile(join(root, 'restored', 'workspace-data', 'audit.jsonl'), 'utf8');
    assert.ok(log.endsWith('\n'), 'the appended log is cut at a line it had');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
