import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * RT6 — a durable queue of jobs, on a directory several worker processes share, and the loop a worker runs.
 *
 * A job is "drive run R of workflow W": the run's journal is the work's record, so a job is small and a job done twice changes
 * nothing (the run's lease lets one worker drive it at a time, and a finished run is not driven again). The queue gives each job
 * to one worker at a time, and gives it again only when that worker stopped heartbeating (it died) or let it go.
 *
 * - `ready/<id>.json`: waiting. Enqueuing a job whose id is already queued or claimed does nothing.
 * - `claimed/<id>.json`: taken, by an atomic rename from `ready/` — of several workers trying, exactly one succeeds. While a
 *   worker works on it, it touches the file; one untouched for longer than the lease goes back to `ready/` (its worker is gone).
 * - Done: the file is removed. Failed: back to `ready/` with a later `notBefore` and one more attempt; after `maxAttempts`, into
 *   `dead/` with the reason, for a person. Deferred (what it waits for is busy, not a failure): back to `ready/` with a later
 *   `notBefore`, attempts unchanged.
 */
export interface Job {
  readonly id: string;
  readonly workflowId: string;
  readonly runId: string;
  /** The batch run this item belongs to: brought up to date when the item ends. */
  readonly parent?: string;
  /**
   * Not a run to drive but a batch to look at again: one of its items ended while someone else was looking at it. Kept until the
   * batch has been looked at since (taken again a little later while it is busy), so a batch's last item is never left unnoticed,
   * even when whoever was looking at it stops.
   */
  readonly recheck?: true;
  readonly attempts: number;
  /** Not before this time (epoch ms): a job let go after a failure waits a little before it is taken again. */
  readonly notBefore: number;
  readonly enqueuedAt: number;
}

export interface JobQueue {
  enqueue(jobs: readonly Omit<Job, 'attempts' | 'notBefore' | 'enqueuedAt'>[]): Promise<number>;
  claim(worker: string, max: number): Promise<Job[]>;
  heartbeat(job: Job): Promise<void>;
  complete(job: Job): Promise<void>;
  release(job: Job, reason: string): Promise<'retry' | 'dead'>;
  /** Back to the queue as it is, to be taken again after `ms`: what it waits for is busy right now, which is not a failure. */
  defer(job: Job, ms: number): Promise<void>;
  /** Jobs whose worker stopped heartbeating go back to the queue. Returns how many. */
  reclaim(): Promise<number>;
  counts(): Promise<{ readonly ready: number; readonly claimed: number; readonly dead: number }>;
}

const JOB_ID = /^[A-Za-z0-9_-]{1,120}$/;
/** A deferred job waits at least this long: never taken again in the moment its claim is being dropped. */
const MIN_DEFER_MS = 50;
/** How long a recheck waits while the batch is busy (someone is looking at it), before it tries again. */
const RECHECK_MS = 250;

/** The recheck of a batch: one per batch at a time (queuing it again while it waits or is taken does nothing). */
export function recheckJobId(batchRunId: string): string {
  return `recheck_${batchRunId}`;
}

export class FsJobQueue implements JobQueue {
  constructor(
    private readonly dir: string,
    private readonly opts: { readonly leaseMs?: number; readonly maxAttempts?: number; readonly now?: () => number } = {},
  ) {}

  private get leaseMs(): number {
    return this.opts.leaseMs ?? 30_000;
  }
  private now(): number {
    return (this.opts.now ?? Date.now)();
  }
  private path(where: 'ready' | 'claimed' | 'dead', id: string): string {
    if (!JOB_ID.test(id)) throw new Error(`not a job id: ${id}`);
    return join(this.dir, where, `${id}.json`);
  }
  private async ensure(): Promise<void> {
    for (const d of ['ready', 'claimed', 'dead', 'tmp']) await mkdir(join(this.dir, d), { recursive: true });
  }

  async enqueue(jobs: readonly Omit<Job, 'attempts' | 'notBefore' | 'enqueuedAt'>[]): Promise<number> {
    await this.ensure();
    let added = 0;
    const now = this.now();
    for (const j of jobs) {
      const claimed = await stat(this.path('claimed', j.id)).then(
        () => true,
        () => false,
      );
      if (claimed) continue;
      const job: Job = { ...j, attempts: 0, notBefore: now, enqueuedAt: now };
      try {
        // written whole first, then created exclusively under its name: a reader never sees half a job, and a job is queued once
        await writeFile(this.path('ready', j.id), JSON.stringify(job), { flag: 'wx' });
        added++;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    return added;
  }

  async claim(worker: string, max: number): Promise<Job[]> {
    await this.ensure();
    const names = (await readdir(join(this.dir, 'ready'))).filter((n) => n.endsWith('.json'));
    // start at a random place, so several workers do not all race for the same first jobs
    const start = names.length === 0 ? 0 : randomBytes(4).readUInt32BE(0) % names.length;
    const out: Job[] = [];
    const now = this.now();
    for (let k = 0; k < names.length && out.length < max; k++) {
      const n = names[(start + k) % names.length]!;
      const id = n.slice(0, -5);
      let job: Job;
      try {
        job = JSON.parse(await readFile(join(this.dir, 'ready', n), 'utf8')) as Job;
      } catch {
        continue; // taken meanwhile, or not written yet
      }
      if (job.notBefore > now) continue;
      try {
        await rename(join(this.dir, 'ready', n), this.path('claimed', id));
      } catch {
        continue; // another worker took it first
      }
      await writeFile(this.path('claimed', id), JSON.stringify({ ...job, worker, claimedAt: now })).catch(() => undefined);
      // the file's time is the worker's last sign of life, on the queue's clock
      await utimes(this.path('claimed', id), new Date(now), new Date(now)).catch(() => undefined);
      out.push(job);
    }
    return out;
  }

  async heartbeat(job: Job): Promise<void> {
    const t = new Date(this.now());
    await utimes(this.path('claimed', job.id), t, t).catch(() => undefined);
  }

  async complete(job: Job): Promise<void> {
    await rm(this.path('claimed', job.id), { force: true });
  }

  async release(job: Job, reason: string): Promise<'retry' | 'dead'> {
    const attempts = job.attempts + 1;
    if (attempts >= (this.opts.maxAttempts ?? 5)) {
      await writeFile(this.path('dead', job.id), JSON.stringify({ ...job, attempts, reason: reason.slice(0, 500), at: this.now() }));
      await rm(this.path('claimed', job.id), { force: true });
      return 'dead';
    }
    // backs off: 1 s, 2 s, 4 s … at most a minute
    await this.putBack(job, { ...job, attempts, notBefore: this.now() + Math.min(60_000, 1000 * 2 ** (attempts - 1)) });
    return 'retry';
  }

  async defer(job: Job, ms: number): Promise<void> {
    await this.putBack(job, { ...job, notBefore: this.now() + Math.max(MIN_DEFER_MS, ms) });
  }

  /**
   * Written whole under a temporary name, moved into `ready/`, then the claim is dropped. Its `notBefore` is always ahead, so no
   * worker takes it in the moment between the two (which would have its claim dropped with this one).
   */
  private async putBack(job: Job, next: Job): Promise<void> {
    const tmp = join(this.dir, 'tmp', `${job.id}.${randomBytes(4).toString('hex')}`);
    await writeFile(tmp, JSON.stringify(next));
    await rename(tmp, this.path('ready', job.id));
    await rm(this.path('claimed', job.id), { force: true });
  }

  async reclaim(): Promise<number> {
    await this.ensure();
    let n = 0;
    const now = this.now();
    for (const name of await readdir(join(this.dir, 'claimed'))) {
      if (!name.endsWith('.json')) continue;
      const file = join(this.dir, 'claimed', name);
      const s = await stat(file).catch(() => undefined);
      if (s === undefined || now - s.mtimeMs <= this.leaseMs) continue;
      try {
        await rename(file, join(this.dir, 'ready', name));
        n++;
      } catch {
        // its worker finished it meanwhile, or another reclaimed it
      }
    }
    return n;
  }

  async counts(): Promise<{ ready: number; claimed: number; dead: number }> {
    await this.ensure();
    const count = async (d: string) => (await readdir(join(this.dir, d))).filter((n) => n.endsWith('.json')).length;
    return { ready: await count('ready'), claimed: await count('claimed'), dead: await count('dead') };
  }
}

/** What a worker needs to drive one job's run. */
export interface JobRunner {
  resume(runId: string): Promise<{ readonly state: string }>;
  /**
   * Leaves a note that something the run waits on changed and looks at it now; undefined when someone else is looking at it right
   * then (they look again when done, because of the note). Absent: the worker resumes the run itself.
   */
  bringUpToDate?(runId: string): Promise<{ readonly state: string } | undefined>;
  /** Whether notes are left that the run has not been looked at since. Absent: a recheck looks once. */
  needsALook?(runId: string): Promise<boolean>;
}

export interface WorkerOptions {
  readonly queue: JobQueue;
  /** A runner for the workflow a job names (with the options every runner here shares: the store, leases, connectors). */
  readonly runnerFor: (workflowId: string) => JobRunner;
  readonly worker: string;
  /** Jobs driven at once by this worker. */
  readonly concurrency?: number;
  /** How long to sleep when there is nothing to do. */
  readonly idleMs?: number;
  /** Stop when the queue has been empty this long (for a drain); absent: run until `signal` aborts. */
  readonly stopWhenIdleMs?: number;
  readonly signal?: AbortSignal;
  readonly log?: (line: string) => void;
}

const TERMINAL = new Set(['completed', 'failed', 'escalated', 'cancelled', 'compensated']);
const isHeld = (e: unknown) =>
  e instanceof Error && (/HELD/.test((e as { code?: string }).code ?? '') || /already being driven/.test(e.message));

/**
 * A worker: takes jobs and drives their runs until there is nothing left (or it is told to stop). An item run that ends brings its
 * batch up to date. If someone else is looking at the batch right then, the note the item leaves makes them look again when done,
 * and a recheck is queued in case they stop before they do: the batch's last item is never left unnoticed. Returns how many run
 * jobs it finished (rechecks are not counted).
 */
export async function runQueueWorker(o: WorkerOptions): Promise<number> {
  const concurrency = Math.max(1, o.concurrency ?? 4);
  let done = 0;
  let idleSince: number | undefined;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Looks at a run that something it waits on changed for; false: someone else is looking at it right now. */
  const lookAt = async (runner: JobRunner, runId: string, note: boolean): Promise<boolean> => {
    try {
      if (note && runner.bringUpToDate !== undefined) return (await runner.bringUpToDate(runId)) !== undefined;
      await runner.resume(runId);
      return true;
    } catch (e) {
      if (isHeld(e)) return false;
      throw e;
    }
  };
  const recheck = async (job: Job): Promise<void> => {
    const runner = o.runnerFor(job.workflowId);
    if (runner.needsALook === undefined || (await runner.needsALook(job.runId))) {
      if (!(await lookAt(runner, job.runId, false))) {
        // someone is looking at the batch now: they look again when done; this stays queued in case they stop first
        await o.queue.defer(job, RECHECK_MS);
        return;
      }
    }
    await o.queue.complete(job);
    // an item that ended after the look above, and found this recheck still taken, queued nothing: queue it again for that one
    if (runner.needsALook !== undefined && (await runner.needsALook(job.runId)))
      await o.queue.enqueue([{ id: job.id, workflowId: job.workflowId, runId: job.runId, recheck: true }]);
  };
  const one = async (job: Job): Promise<void> => {
    const beat = setInterval(() => void o.queue.heartbeat(job), 5_000);
    try {
      if (job.recheck === true) return await recheck(job);
      const runner = o.runnerFor(job.workflowId);
      const r = await runner.resume(job.runId);
      if (job.parent !== undefined && TERMINAL.has(r.state) && !(await lookAt(runner, job.parent, true)))
        await o.queue.enqueue([{ id: recheckJobId(job.parent), workflowId: job.workflowId, runId: job.parent, recheck: true }]);
      await o.queue.complete(job);
      done++;
    } catch (e) {
      if (isHeld(e)) {
        // the run is driven by another worker right now (a job queued twice): that worker finishes it
        await o.queue.complete(job);
        return;
      }
      const outcome = await o.queue.release(job, e instanceof Error ? e.message : String(e));
      o.log?.(`job ${job.id}: ${outcome === 'dead' ? 'given up' : 'will be tried again'}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearInterval(beat);
    }
  };
  // a pool: as soon as one job ends, the next is taken, so a slow job never holds the others back
  const active = new Set<Promise<void>>();
  let reclaimed = 0;
  for (;;) {
    if (o.signal?.aborted === true) {
      await Promise.all(active);
      return done;
    }
    if (active.size < concurrency) {
      // jobs of a worker that died: looked for every few seconds, not on every turn
      if (Date.now() - reclaimed > 5_000) {
        reclaimed = Date.now();
        await o.queue.reclaim();
      }
      const jobs = await o.queue.claim(o.worker, concurrency - active.size);
      for (const job of jobs) {
        const p: Promise<void> = one(job).finally(() => active.delete(p));
        active.add(p);
      }
      if (jobs.length > 0) idleSince = undefined;
    }
    if (active.size === 0) {
      const now = Date.now();
      idleSince ??= now;
      if (o.stopWhenIdleMs !== undefined && now - idleSince >= o.stopWhenIdleMs) {
        const c = await o.queue.counts();
        if (c.ready === 0 && c.claimed === 0) return done;
      }
      await sleep(o.idleMs ?? 50);
      continue;
    }
    // wait for one to finish (or a short while, to take new jobs as they come)
    await Promise.race([...active, sleep(o.idleMs ?? 50)]);
  }
}
