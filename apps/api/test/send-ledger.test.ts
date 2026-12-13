// C7: the daily cap and the pacing of a sending connection hold across processes and across a restart.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SendGovernor } from '@xo/connectors';
import { FileSendLedger, ledgerKeyOf, sendCapacity, sendLedgerDir } from '../src/email/send-ledger.js';
import { withTempDir } from './test-helpers.js';

const run = promisify(execFile);
const WORKER = fileURLToPath(new URL('./fixtures/send-ledger-worker.ts', import.meta.url));

test('C7: two processes share one cap: together they are allowed exactly the cap, with no pacing slot given twice', async () => {
  await withTempDir('xo-c7-', async (dir) => {
    const key = ledgerKeyOf('desk@firm.example');
    const worker = () =>
      run(process.execPath, ['--import', 'tsx', WORKER, dir, key, '40', '50'], { cwd: fileURLToPath(new URL('..', import.meta.url)) });
    const [a, b] = await Promise.all([worker(), worker()]);
    const ra = JSON.parse(a.stdout) as { ok: number; slots: number[] };
    const rb = JSON.parse(b.stdout) as { ok: number; slots: number[] };
    assert.equal(ra.ok + rb.ok, 50, `${ra.ok} + ${rb.ok}`);
    const slots = [...ra.slots, ...rb.slots].sort((x, y) => x - y);
    for (let i = 1; i < slots.length; i++) assert.ok(slots[i]! - slots[i - 1]! >= 10, 'every send has its own pacing slot');
    const stored = JSON.parse(await readFile(join(dir, `${key}.json`), 'utf8')) as { count: number };
    assert.equal(stored.count, 50);
  });
});

test('C7: a restart (a new governor and ledger over the same record) keeps the count, and a provider limit stops every process', async () => {
  await withTempDir('xo-c7r-', async (dir) => {
    const ledgerDir = sendLedgerDir(dir, 'ws_c7');
    const key = ledgerKeyOf('desk@firm.example');
    const signal = new AbortController().signal;
    const limits = { dailyCap: 3, pacingMs: 0 };
    const first = new SendGovernor(limits, { ledger: new FileSendLedger(ledgerDir, key), sleep: async () => undefined });
    await first.take(signal);
    await first.take(signal);
    // the process restarts
    const second = new SendGovernor(limits, { ledger: new FileSendLedger(ledgerDir, key), sleep: async () => undefined });
    await second.take(signal);
    await assert.rejects(second.take(signal), /daily send cap was reached/);
    assert.match((await sendCapacity(dir, 'ws_c7', 400)).reason ?? '', /daily send cap was reached/);

    const other = ledgerKeyOf('other@firm.example');
    const g = new SendGovernor(
      { dailyCap: 100, pacingMs: 0 },
      { ledger: new FileSendLedger(ledgerDir, other), sleep: async () => undefined },
    );
    await g.take(signal);
    assert.equal((await sendCapacity(dir, 'ws_c7', 400)).reason, undefined, 'another connection can still send');
    await new FileSendLedger(ledgerDir, other).markProviderLimited(Date.now());
    const elsewhere = new SendGovernor({ dailyCap: 100, pacingMs: 0 }, { ledger: new FileSendLedger(ledgerDir, other) });
    await assert.rejects(elsewhere.take(signal), /provider daily limit/);
    assert.ok((await sendCapacity(dir, 'ws_c7', 400)).reason !== undefined, 'now every connection is full');
  });
});

test('C7: a new UTC day starts a fresh count', async () => {
  await withTempDir('xo-c7d-', async (dir) => {
    const l = new FileSendLedger(dir, 'k');
    const day1 = Date.parse('2026-12-01T23:59:00Z');
    assert.equal((await l.reserve(day1, { dailyCap: 1, pacingMs: 0 })).ok, true);
    assert.equal((await l.reserve(day1 + 1000, { dailyCap: 1, pacingMs: 0 })).ok, false);
    assert.equal((await l.reserve(day1 + 120_000, { dailyCap: 1, pacingMs: 0 })).ok, true, 'after midnight UTC');
  });
});
