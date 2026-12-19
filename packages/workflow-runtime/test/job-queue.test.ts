/**
 * RT6 — a batch spread over worker processes: its items go on a durable queue, workers in separate processes (sharing the store,
 * with leases) drive them, none is done twice, the batch adds them up when the last ends, and two workers drain it about twice as
 * fast as one. A worker that dies has its jobs taken up again.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FsJobQueue } from '../src/index.js';
import { processRunner } from './fixtures/queue-batch.js';

const WORKER = fileURLToPath(new URL('./fixtures/queue-worker.ts', import.meta.url));
const ITEMS = Number(process.env['XO_QUEUE_ITEMS'] ?? 600);
const CALL_MS = 100;

function worker(dir: string, name: string, concurrency: number): Promise<{ worker: string; done: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', WORKER, dir, name, String(CALL_MS), String(concurrency)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.on('exit', (code) =>
      code === 0 ? resolve(JSON.parse(out.trim().split('\n').at(-1)!)) : reject(new Error(`worker ${name} exited ${code}`)),
    );
  });
}

async function drain(workers: number): Promise<{ ms: number; dir: string; done: number[] }> {
  const dir = await mkdtemp(join(tmpdir(), `xo-rt6-${workers}-`));
  const { runner } = processRunner(dir, 'starter', CALL_MS, true);
  const started = await runner.start({ inputs: { items: Array.from({ length: ITEMS }, (_, k) => ({ k: `i${k}` })) }, runId: 'run_batch' });
  assert.equal(started.state, 'waiting', 'the batch waits for its workers');
  assert.equal((await new FsJobQueue(join(dir, 'queue')).counts()).ready, ITEMS);
  const t = performance.now();
  const results = await Promise.all(Array.from({ length: workers }, (_, w) => worker(dir, `w${w}`, 8)));
  return { ms: performance.now() - t, dir, done: results.map((r) => r.done) };
}

async function doneLines(dir: string): Promise<{ keys: string[]; ms: number }> {
  const keys: string[] = [];
  const at: number[] = [];
  for (const f of (await readdir(dir)).filter((n) => n.startsWith('done-')))
    for (const l of (await readFile(join(dir, f), 'utf8')).split('\n').filter((x) => x !== '')) {
      const [k, t] = l.split(' ');
      keys.push(k!);
      at.push(Number(t));
    }
  // how long the items took, from the first done to the last (a process's start-up and its idle wait at the end are not work)
  return { keys, ms: Math.max(...at) - Math.min(...at) };
}

describe('RT6: a durable queue and workers that scale out', () => {
  it(`two worker processes drain ${ITEMS} items, none done twice, the batch is added up once; and faster than one`, async () => {
    const one = await drain(1);
    const two = await drain(2);
    const spans: number[] = [];
    for (const r of [one, two]) {
      const { keys, ms } = await doneLines(r.dir);
      spans.push(ms);
      assert.equal(keys.length, ITEMS, 'every item done');
      assert.equal(new Set(keys).size, ITEMS, 'none done twice');
      const { runner } = processRunner(r.dir, 'checker', CALL_MS, true);
      const batch = await runner.status('run_batch');
      assert.equal(batch.state, 'completed', JSON.stringify(batch).slice(0, 300));
      assert.equal((batch.outputs as { completed: number }).completed, ITEMS);
      const c = await new FsJobQueue(join(r.dir, 'queue')).counts();
      assert.deepEqual(c, { ready: 0, claimed: 0, dead: 0 });
    }
    assert.ok(
      two.done.every((n) => n > 0),
      `both workers worked: ${two.done.join(', ')}`,
    );
    const speedup = spans[0]! / spans[1]!;
    process.stdout.write(`# speedup ${speedup.toFixed(2)} (one ${Math.round(spans[0]!)} ms, two ${Math.round(spans[1]!)} ms)\n`);
    assert.ok(speedup >= 1.7, `two workers ${Math.round(spans[1]!)} ms, one ${Math.round(spans[0]!)} ms: ${speedup.toFixed(2)} times`);
  });

  it('a job whose worker stopped heartbeating goes back to the queue; one that keeps failing is given up, with why', async () => {
    let now = 1_000_000;
    const dir = await mkdtemp(join(tmpdir(), 'xo-rt6-q-'));
    const q = new FsJobQueue(dir, { leaseMs: 1000, maxAttempts: 2, now: () => now });
    assert.equal(
      await q.enqueue([
        { id: 'j1', workflowId: 'w', runId: 'r1' },
        { id: 'j1', workflowId: 'w', runId: 'r1' },
      ]),
      1,
      'queued once',
    );
    const [a] = await q.claim('A', 5);
    assert.equal(a?.id, 'j1');
    assert.deepEqual(await q.claim('B', 5), [], 'one worker at a time');
    assert.equal(await q.enqueue([{ id: 'j1', workflowId: 'w', runId: 'r1' }]), 0, 'not queued again while it is taken');
    now += 500;
    await q.heartbeat(a!);
    now += 900;
    assert.equal(await q.reclaim(), 0, 'it heartbeat less than a lease ago');
    now += 5000; // A died: no more heartbeats
    assert.equal(await q.reclaim(), 1);
    const [b] = await q.claim('B', 5);
    assert.equal(b?.id, 'j1');
    assert.equal(await q.release(b!, 'the system was down'), 'retry');
    assert.deepEqual(await q.claim('B', 5), [], 'waits before it is taken again');
    now += 2000;
    const [c] = await q.claim('B', 5);
    assert.equal(await q.release(c!, 'the system was down'), 'dead');
    assert.deepEqual(await q.counts(), { ready: 0, claimed: 0, dead: 1 });
    assert.match(await readFile(join(dir, 'dead', 'j1.json'), 'utf8'), /the system was down/);
  });
});
