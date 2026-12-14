// RT7: the open-runs index a reader (the control inbox) lists instead of walking every run.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunStore } from '../src/index.js';

test('RT7: a run is open from its creation until it finishes; an escalated one until it is settled', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xo-open-'));
  try {
    const s = new RunStore(dir);
    for (const id of ['run_a', 'run_b', 'run_c']) {
      assert.equal(await s.create(id), true);
      await s.append(id, 'run_started', {});
    }
    assert.deepEqual(await s.listOpen(), ['run_a', 'run_b', 'run_c']);
    await s.append('run_a', 'run_finished', { state: 'completed' });
    await s.append('run_b', 'run_finished', { state: 'escalated' });
    assert.deepEqual(await s.listOpen(), ['run_b', 'run_c'], 'an escalated run stays until a person is done with it');
    await s.settle('run_b');
    assert.deepEqual(await s.listOpen(), ['run_c']);
    assert.equal(await s.create('run_a'), false, 'a finished run is not reopened by a repeated start');
    assert.deepEqual(await s.listOpen(), ['run_c']);
    assert.deepEqual(await s.list(), ['run_a', 'run_b', 'run_c'], 'the journals are all still there');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('RT7: a store written before the index builds it once from the journals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xo-open-'));
  try {
    const s = new RunStore(dir);
    for (const [id, end] of [
      ['run_x', 'completed'],
      ['run_y', undefined],
      ['run_z', 'escalated'],
    ] as const) {
      await s.create(id);
      await s.append(id, 'run_started', {});
      if (end !== undefined) await s.append(id, 'run_finished', { state: end });
    }
    // as if written before: no index
    await rm(join(dir, '.open'), { recursive: true, force: true });
    assert.deepEqual(await new RunStore(dir).listOpen(), ['run_y', 'run_z']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('RT7: with 20,000 finished runs, listing the open ones reads only those', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xo-open-'));
  try {
    const s = new RunStore(dir);
    await s.listOpen(); // the index exists from the start
    // finished runs: their directories exist and are not in the index
    for (let i = 0; i < 20_000; i += 500) await Promise.all(Array.from({ length: 500 }, (_, k) => mkdir(join(dir, `run_done_${i + k}`))));
    for (const id of ['run_open_1', 'run_open_2']) await s.create(id);
    const t0 = performance.now();
    const open = await s.listOpen();
    const ms = performance.now() - t0;
    assert.deepEqual(open, ['run_open_1', 'run_open_2']);
    assert.ok(ms < 100, `listed in ${ms.toFixed(1)} ms`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
