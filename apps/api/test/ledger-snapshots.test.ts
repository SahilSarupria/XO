/**
 * RT14 — a standing ledger keeps a snapshot of its log; its state is drawn from it (the same as from the whole log), and a log
 * that no longer matches the snapshot is drawn from the log alone. Housekeeping keeps the snapshots and compacts the decisions.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ledgerState, type LedgerEvent, type LedgerPolicy } from '@xo/ledger';
import { FsLedgerStore, newLedgerId } from '../src/ledgers/store.js';
import { housekeeping } from '../src/workflow-controls/scheduler.js';
import { withTempDir } from './test-helpers.js';

const policy: LedgerPolicy = { currency: 'INR', tolerance: 1 };
const day = (d: number) => new Date(Date.UTC(2025, 0, 1) + d * 86_400_000).toISOString().slice(0, 10);
const events = (from: number, to: number): LedgerEvent[] =>
  Array.from({ length: to - from }, (_, k) => {
    const d = from + k;
    return {
      type: 'expected.recorded',
      at: `${day(Math.floor(d / 10))}T10:00:00Z`,
      item: {
        id: `exp:${d}`,
        reference: `R-${d}`,
        party: 'Party',
        amount: 100 + (d % 7),
        dueDate: day(Math.floor(d / 10) + 30),
        evidence: [{ sourceId: 'src_1' }],
      },
    } as LedgerEvent;
  });

test('RT14: the state from a kept snapshot equals the state from the whole log; a changed log is not read through an old snapshot', async () => {
  await withTempDir('xo-rt14-', async (dir) => {
    const store = new FsLedgerStore(dir);
    const id = newLedgerId();
    await store.create({ ledgerId: id, name: 'Dues', policy, intake: {}, createdAt: '2025-01-01T00:00:00Z', createdBy: 'me' });
    const log = events(0, 3000); // 300 days
    await appendFile(join(dir, id, 'events.jsonl'), log.map((e) => `${JSON.stringify(e)}\n`).join(''));
    assert.equal(await store.compact(id, day(299), 5000), undefined, 'fewer new events than asked: none kept');
    // today is day 299: what came in today (its ten events) is not in the snapshot
    const snap = await store.compact(id, day(299));
    assert.ok(snap !== undefined && snap.count === 2990, `${snap?.count}`);
    assert.equal(snap.through, day(298));
    for (const asOf of [day(298), day(299), day(400), day(100)])
      assert.deepEqual((await store.stateAt(id, policy, asOf)).summary, ledgerState(log, policy, asOf).summary, asOf);
    assert.ok((await store.snapshot(id)) !== undefined);
    // a log rewritten under the snapshot (never done by XO): the snapshot no longer holds, and the log alone is read
    const lines = (await readFile(join(dir, id, 'events.jsonl'), 'utf8')).split('\n');
    lines[2989] = JSON.stringify({ ...log[2989], item: { ...(log[2989] as { item: object }).item, amount: 5 } });
    await writeFile(join(dir, id, 'events.jsonl'), lines.join('\n'));
    assert.equal(await store.snapshot(id), undefined);
    const now = await store.stateAt(id, policy, day(400));
    assert.notDeepEqual(now.summary, ledgerState(log, policy, day(400)).summary, 'the changed log is what is read');
  });
});

test('RT14: housekeeping keeps each ledger’s snapshot and compacts the decision ledger, once a day', async () => {
  await withTempDir('xo-rt14-hk-', async (root) => {
    const ws = `ws_${'a'.repeat(32)}`;
    const store = new FsLedgerStore(join(root, ws, 'ledgers'));
    const id = newLedgerId();
    await store.create({ ledgerId: id, name: 'Dues', policy, intake: {}, createdAt: '2025-01-01T00:00:00Z', createdBy: 'me' });
    await appendFile(
      join(root, ws, 'ledgers', id, 'events.jsonl'),
      events(0, 2000)
        .map((e) => `${JSON.stringify(e)}\n`)
        .join(''),
    );
    await mkdir(join(root, ws, 'learning'), { recursive: true });
    const decision = (d: number) =>
      JSON.stringify({
        type: 'decision',
        id: `dec_${d}`,
        at: `${day(d)}T10:00:00.000Z`,
        kind: 'placement',
        scope: 'wf_1',
        subject: `s_${d}`,
        tier: 'rule',
        decided: true,
      });
    await writeFile(join(root, ws, 'learning', 'decisions.jsonl'), Array.from({ length: 400 }, (_, d) => decision(d)).join('\n') + '\n');
    await housekeeping({ dataConfig: { dataRootDir: root } as never }, new Date(`${day(400)}T12:00:00Z`), true);
    assert.ok((await store.snapshot(id)) !== undefined, 'the ledger keeps a snapshot');
    const files = (await readdir(join(root, ws, 'learning'))).sort();
    assert.deepEqual(files, ['decisions.jsonl.2025.gz', 'decisions.jsonl.2026.gz']);
  });
});
