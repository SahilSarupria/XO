/**
 * RT7 — housekeeping: batch previews and approvals nothing can use any more are swept on schedule; what a run started with
 * (a used approval, its preview) is evidence and stays.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withTempDir } from './test-helpers.js';
import { BatchStore, batchDir } from '../src/approvals/batch-approval.js';
import { housekeeping } from '../src/workflow-controls/scheduler.js';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const day = 86_400_000;

test('RT7: unapproved and unused previews go after their grace; a used approval and its preview stay; scratch is cleared', async () => {
  await withTempDir('xo-rt7-', async (dir) => {
    const ws = 'ws_00000000000000000000000000000001';
    const defDir = join(dir, ws, 'generated-runs', 'def_1');
    const b = batchDir(defDir);
    const now = new Date('2026-12-14T00:00:00Z');
    const at = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
    const put = async (folder: string, name: string, v: unknown) => {
      await mkdir(join(b, folder), { recursive: true });
      await writeFile(join(b, folder, name), JSON.stringify(v));
    };
    const preview = (n: number, expiredAgo: number) => ({
      previewId: `pvw_${hex(n)}`,
      createdAt: at(expiredAgo + day),
      expiresAt: at(expiredAgo),
    });
    const approval = (n: number, expiredAgo: number) => ({
      payload: { approvalId: `bap_${hex(n)}`, previewId: `pvw_${hex(n)}`, expiresAt: at(expiredAgo) },
      signature: 'x',
      keyId: 'k',
    });
    // 1: never approved, expired 10 days ago: goes. 2: never approved, expired yesterday: stays (grace)
    await put('previews', `pvw_${hex(1)}.json`, preview(1, 10 * day));
    await put('changes', `pvw_${hex(1)}.json`, { previewId: `pvw_${hex(1)}` });
    await put('previews', `pvw_${hex(2)}.json`, preview(2, day));
    // 3: approved, never used, expired 40 days ago: goes with its index. 4: approved and used long ago: evidence, stays
    for (const n of [3, 4]) {
      await put('previews', `pvw_${hex(n)}.json`, preview(n, 40 * day));
      await put('approvals', `pvw_${hex(n)}.json`, approval(n, 40 * day));
      await put('approval-ids', `bap_${hex(n)}.json`, { previewId: `pvw_${hex(n)}` });
    }
    await put('consumed', `bap_${hex(4)}.json`, { approvalId: `bap_${hex(4)}`, runId: 'run_1', by: 'u', at: at(41 * day) });
    await mkdir(join(b, 'scratch', 'old'), { recursive: true });
    await utimes(join(b, 'scratch', 'old'), new Date(now.getTime() - 2 * day), new Date(now.getTime() - 2 * day));

    const r = await housekeeping({ dataConfig: { dataRootDir: dir } as never }, now, true);
    assert.deepEqual(r, { previews: 1, approvals: 1, scratch: 1 });
    assert.deepEqual((await readdir(join(b, 'previews'))).sort(), [`pvw_${hex(2)}.json`, `pvw_${hex(4)}.json`]);
    assert.deepEqual(await readdir(join(b, 'approvals')), [`pvw_${hex(4)}.json`]);
    assert.deepEqual(await readdir(join(b, 'approval-ids')), [`bap_${hex(4)}.json`]);
    assert.deepEqual(await readdir(join(b, 'changes')), []);
    assert.equal((await new BatchStore(b).getApproval(`bap_${hex(4)}`)).payload.approvalId, `bap_${hex(4)}`, 'evidence intact');
    // once a day: a second tick the same day does nothing
    assert.equal(await housekeeping({ dataConfig: { dataRootDir: dir } as never }, now), undefined);
  });
});
