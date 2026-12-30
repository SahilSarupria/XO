/**
 * RT6 — a batch's last item is never left unnoticed. An item that ends while someone else is looking at its batch (another
 * process holds the batch, or another operation of the same runner drives it) leaves a note; whoever is looking looks again once
 * done, and a queued recheck stays until the batch has been looked at since, even when whoever was looking stops first.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ConnectorHost, MapVault, type Connector } from '@xo/connectors';
import {
  FsJobQueue,
  itemRunId,
  LeaseAuthority,
  LeasedRunStore,
  LeaseError,
  recheckJobId,
  RunStore,
  runQueueWorker,
  WorkflowRunner,
  type JobRunner,
  type RunStoreLike,
} from '../src/index.js';
import { component } from './fixtures/queue-batch.js';

/** Pauses the `skip + 1`-th read of one run's journal once it is armed, after the read, holding what it read. */
class Gate {
  armed = false;
  private skip = 0;
  private reached!: () => void;
  private release!: () => void;
  readonly reachedP: Promise<void>;
  private readonly openP: Promise<void>;
  constructor(readonly runId: string) {
    this.reachedP = new Promise((r) => (this.reached = r));
    this.openP = new Promise((r) => (this.release = r));
  }
  arm(skip: number): void {
    this.armed = true;
    this.skip = skip;
  }
  open(): void {
    this.release();
  }
  async after(runId: string): Promise<void> {
    if (!this.armed || runId !== this.runId) return;
    if (this.skip-- > 0) return;
    this.armed = false;
    this.reached();
    await this.openP;
  }
}

function gated(inner: LeasedRunStore, gate: Gate): RunStoreLike {
  return {
    create: (id) => inner.create(id),
    append: (id, t, d) => inner.append(id, t, d),
    read: async (id) => {
      const r = await inner.read(id);
      await gate.after(id);
      return r;
    },
    list: () => inner.list(),
    requestCancel: (id, r) => inner.requestCancel(id, r),
    cancelRequest: (id) => inner.cancelRequest(id),
    nudge: (id) => inner.nudge(id),
    nudges: (id) => inner.nudges(id),
    clearNudges: (id, n) => inner.clearNudges(id, n),
  };
}

/** A runner of the RT6 batch over a shared directory, as one process would have it (its own lease authority and owner). */
function runnerOver(dir: string, owner: string, gate?: Gate): WorkflowRunner {
  const c = component();
  const base = new RunStore(join(dir, 'runs'));
  const authority = new LeaseAuthority(join(dir, 'leases'), base, Date.now, { crossProcess: {} });
  const leased = new LeasedRunStore(authority, base);
  const sim: Connector = {
    kind: 'http',
    operations: { call: { sideEffect: 'write', execute: async () => ({ ok: true }) } },
  } as unknown as Connector;
  return new WorkflowRunner({
    component: c,
    workflowId: 'batch',
    store: gate === undefined ? leased : gated(leased, gate),
    lease: {
      client: authority,
      owner,
      ttlMs: 30_000,
      attach: (id, tok) => leased.attach(id, owner, tok),
      detach: (id) => leased.detach(id),
    },
    connectors: new ConnectorHost({
      component: c,
      policy: { connectors: { sim: { grant: ['call'] } } },
      implementations: { sim },
      vault: new MapVault({}),
    }),
    queue: new FsJobQueue(join(dir, 'queue')),
  });
}

const BATCH = 'run_look';
const items = [{ k: 'a' }, { k: 'b' }];

describe('RT6: an item that ends while its batch is being looked at is not missed', () => {
  it('another process holds the batch: the item leaves a note, the holder looks again and the batch completes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-look-'));
    const gate = new Gate(itemRunId(BATCH, 1));
    const a = runnerOver(dir, 'a', gate);
    const b = runnerOver(dir, 'b');
    assert.equal((await a.start({ inputs: { items }, runId: BATCH })).state, 'waiting', 'its items wait for workers');
    assert.equal((await b.resume(itemRunId(BATCH, 0))).state, 'completed');

    // A looks at the batch and has read the second item (not ended yet) when the item ends. Its first read of that item is the
    // one that decides whether to queue it again; the second is the one the batch is added up from.
    gate.arm(1);
    const look = a.resume(BATCH);
    await gate.reachedP;
    assert.equal((await b.resume(itemRunId(BATCH, 1))).state, 'completed');
    assert.equal(await b.bringUpToDate(BATCH), undefined, 'A holds the batch: the look is left to it');
    assert.equal(await b.needsALook(BATCH), true, 'a note is left for it');
    gate.open();

    const r = await look;
    assert.equal(r.state, 'completed', 'A looked again: what the batch is now, not what its first look left it as');
    assert.equal((await b.status(BATCH)).state, 'completed');
    assert.equal((r.outputs as { completed: number }).completed, 2);
    assert.equal(await b.needsALook(BATCH), false, 'the note was taken by the look that saw it');
  });

  it('the same runner is driving the batch: the item that ended is seen by its next look', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-look-'));
    const gate = new Gate(itemRunId(BATCH, 1));
    const a = runnerOver(dir, 'a', gate);
    await a.start({ inputs: { items }, runId: BATCH });
    await a.resume(itemRunId(BATCH, 0));
    gate.arm(1);
    const look = a.resume(BATCH);
    await gate.reachedP;
    assert.equal((await a.resume(itemRunId(BATCH, 1))).state, 'completed');
    assert.equal(await a.bringUpToDate(BATCH), undefined, 'already being driven by this runner: left to that drive');
    gate.open();
    assert.equal((await look).state, 'completed');
    assert.equal(await a.needsALook(BATCH), false);
  });

  it('notes from several callers never overwrite each other; a look takes only those it saw; none is kept for no run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-look-'));
    const runs = new RunStore(join(dir, 'runs'));
    await runs.create('run_x');
    await runs.nudge('run_x');
    await runs.nudge('run_x');
    const seen = await runs.nudges('run_x');
    assert.equal(seen.length, 2, 'notes from several callers never overwrite each other');
    await runs.nudge('run_x');
    await runs.clearNudges('run_x', seen);
    assert.equal((await runs.nudges('run_x')).length, 1, 'a note left after the look began stays for the next look');
    await runs.nudge('run_nobody');
    assert.deepEqual(await runs.nudges('run_nobody'), [], 'a note for a run that does not exist is not kept');
    assert.deepEqual((await readdir(join(dir, 'runs'))).sort(), ['.open', 'run_x'], 'and makes no run directory');
  });
});

describe('RT6: the queue keeps a batch to look at until it has been looked at', () => {
  it('a recheck that finds the batch busy waits a little and tries again; it is never dropped', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-recheck-'));
    const queue = new FsJobQueue(dir);
    let pending = true;
    const tries: number[] = [];
    const runner: JobRunner = {
      resume: async (runId) => {
        assert.equal(runId, 'run_p');
        tries.push(Date.now());
        if (tries.length === 1) throw new LeaseError('HELD', 'run_p is leased to another worker');
        pending = false;
        return { state: 'completed' };
      },
      needsALook: async () => pending,
    };
    assert.equal(await queue.enqueue([{ id: recheckJobId('run_p'), workflowId: 'batch', runId: 'run_p', recheck: true }]), 1);
    const done = await runQueueWorker({ queue, runnerFor: () => runner, worker: 'w', idleMs: 10, stopWhenIdleMs: 300 });
    assert.equal(tries.length, 2, 'tried again once the batch was free');
    assert.ok(tries[1]! - tries[0]! >= 200, `it waited before trying again (${tries[1]! - tries[0]!} ms), not spun`);
    assert.equal(pending, false);
    assert.equal(done, 0, 'a recheck is bookkeeping, not a run');
    assert.deepEqual(await queue.counts(), { ready: 0, claimed: 0, dead: 0 });
  });

  it('an item that ends while the batch is busy queues one recheck for it, however many items do', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-recheck-'));
    const queue = new FsJobQueue(dir);
    const asked: string[] = [];
    let busy = true;
    const runner: JobRunner = {
      resume: async (runId) => {
        if (runId === 'run_p') {
          if (busy) throw new LeaseError('HELD', 'run_p is leased to another worker');
          return { state: 'completed' };
        }
        return { state: 'completed' };
      },
      bringUpToDate: async (runId) => {
        asked.push(runId);
        return busy ? undefined : { state: 'completed' };
      },
      needsALook: async () => busy,
    };
    await queue.enqueue([
      { id: 'i0', workflowId: 'batch', runId: 'fe_0', parent: 'run_p' },
      { id: 'i1', workflowId: 'batch', runId: 'fe_1', parent: 'run_p' },
      { id: 'i2', workflowId: 'batch', runId: 'fe_2', parent: 'run_p' },
    ]);
    // the three items end while the batch is busy; then whoever was looking at it is gone and it is free
    const stop = new AbortController();
    const worker = runQueueWorker({ queue, runnerFor: () => runner, worker: 'w', idleMs: 10, signal: stop.signal });
    const rechecks = async (): Promise<number> => {
      const names = [
        ...(await readdir(join(dir, 'ready')).catch(() => [] as string[])),
        ...(await readdir(join(dir, 'claimed')).catch(() => [] as string[])),
      ];
      return new Set(names.filter((n) => n.startsWith('recheck_'))).size;
    };
    for (let k = 0; k < 200 && (asked.length < 3 || (await queue.counts()).claimed > (await rechecks())); k++)
      await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(asked, ['run_p', 'run_p', 'run_p'], 'each item that ended asked for the batch to be brought up to date');
    assert.equal(await rechecks(), 1, 'one recheck for the batch, not one per item');
    busy = false;
    for (let k = 0; k < 200 && (await queue.counts()).ready + (await queue.counts()).claimed > 0; k++)
      await new Promise((r) => setTimeout(r, 20));
    stop.abort();
    assert.equal(await worker, 3, 'three items finished');
    assert.deepEqual(await queue.counts(), { ready: 0, claimed: 0, dead: 0 });
  });

  it('a deferred job keeps its attempts and is not taken before its time', async () => {
    let now = 5_000_000;
    const dir = await mkdtemp(join(tmpdir(), 'xo-defer-'));
    const q = new FsJobQueue(dir, { now: () => now });
    await q.enqueue([{ id: 'j', workflowId: 'w', runId: 'r' }]);
    const [j] = await q.claim('A', 1);
    await q.defer(j!, 1000);
    assert.deepEqual(await q.claim('A', 1), [], 'not before its time');
    now += 1001;
    const [again] = await q.claim('A', 1);
    assert.equal(again?.id, 'j');
    assert.equal(again?.attempts, 0, 'waiting for something busy is not a failed attempt');
    await q.defer(again!, 0);
    assert.deepEqual(await q.claim('B', 1), [], 'even asked for no wait, it waits a moment');
    now += 60;
    assert.equal((await q.claim('B', 1))[0]?.id, 'j');
  });
});
