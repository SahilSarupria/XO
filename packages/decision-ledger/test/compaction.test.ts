/**
 * RT14 — the decision ledger over years: compaction moves old records into a compressed segment per year and the rest into a
 * recent one; reading gives every record once, in the order appended, before and after, and records appended during a compaction
 * are kept. Three years of decisions read back in well under ten seconds, much smaller on disk.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FileDecisionLedger } from '../src/store.js';
import type { LedgerRecord } from '../src/types.js';

const day = (d: number) => new Date(Date.UTC(2024, 0, 1) + d * 86_400_000);
function records(from: number, to: number, perDay: number): LedgerRecord[] {
  const out: LedgerRecord[] = [];
  for (let d = from; d < to; d++)
    for (let i = 0; i < perDay; i++) {
      const at = new Date(day(d).getTime() + i * 1000).toISOString();
      const id = `dec_${d.toString(16).padStart(4, '0')}${i.toString(16).padStart(4, '0')}`;
      out.push({
        type: 'decision',
        id,
        at,
        kind: 'placement',
        scope: 'wf_1',
        subject: `sub_${i}`,
        tier: 'rule',
        decided: true,
        answer: 'yes',
      });
      if (i % 10 === 0) out.push({ type: 'outcome', id: `out_${id.slice(4)}`, at, decision: id, outcome: 'confirmed' });
    }
  return out;
}

describe('decision ledger compaction (RT14)', () => {
  it('keeps every record, in order, across years; what is appended during a compaction is kept; reading stays fast', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-dl-'));
    try {
      const file = join(dir, 'decisions.jsonl');
      const l = new FileDecisionLedger(file);
      const all = records(0, 3 * 365, 120);
      for (let k = 0; k < all.length; k += 5000) await l.append(all.slice(k, k + 5000));
      const before = await l.read();
      assert.equal(before.records.length, all.length);
      const bytesBefore = (await stat(file)).size;

      const cut = day(3 * 365 - 1).toISOString();
      const r = await l.compact(cut);
      assert.ok(r.archived > 0 && r.recent > 0, JSON.stringify(r));
      // appended after: kept, after everything else
      const later = records(3 * 365, 3 * 365 + 1, 5);
      await l.append(later);
      const after = await l.read();
      assert.equal(after.skipped, 0);
      assert.deepEqual(after.records, [...all, ...later]);
      const names = (await readdir(dir)).sort();
      assert.deepEqual(
        names.filter((n) => n.endsWith('.gz')).map((n) => n.replace(/recent-\d+/, 'recent')),
        ['decisions.jsonl.2024.gz', 'decisions.jsonl.2025.gz', 'decisions.jsonl.2026.gz', 'decisions.jsonl.recent.gz'],
      );
      let onDisk = 0;
      for (const n of names) onDisk += (await stat(join(dir, n))).size;
      assert.ok(onDisk < bytesBefore / 5, `${onDisk} bytes on disk after, ${bytesBefore} before`);

      // compacting again takes the recent segment into its year as it gets old, and loses nothing
      await l.compact(day(3 * 365 + 2).toISOString());
      assert.deepEqual((await l.read()).records, [...all, ...later]);

      // a compaction cut short (its taken file left behind) is still read, once, and taken up by the next
      await l.append(records(3 * 365 + 1, 3 * 365 + 2, 3));
      await rename(file, join(dir, 'decisions.jsonl.compacting-0000000000001'));
      const expected = [...all, ...later, ...records(3 * 365 + 1, 3 * 365 + 2, 3)];
      assert.deepEqual((await l.read()).records, expected);
      await l.compact(day(3 * 365 + 5).toISOString());
      assert.deepEqual((await l.read()).records, expected);
      assert.ok(!(await readdir(dir)).some((n) => n.includes('compacting')));

      const t = performance.now();
      await l.read();
      assert.ok(performance.now() - t < 10_000, 'three years read back in under ten seconds');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
