import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '@xo/capability-layer';
import type { Anchor, AnchorSink } from './anchor.js';
import { acquireEngineLock, type LockHandle } from './lock.js';
import { CHECKPOINT, HashChainLedger } from './ledger.js';
import type { EmitResult, Trigger, TriggerEvent } from './triggers.js';

export type Disposition = 'completed' | 'needs_human' | 'rejected';

export interface WorkflowOutcome {
  readonly disposition: Disposition;
  readonly summary: string;
  readonly output?: unknown;
  /** Where to file the result for people/other systems: `outbox/<lane>/<runId>.json`. */
  readonly lane: string;
}

export interface RunContext {
  readonly runId: string;
  readonly attempt: number;
  readonly workflowId: string;
}

/** Throw this from a handler for a failure that will not get better on retry (bad input, rule violation). */
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentError';
  }
}

export interface WorkflowDefinition {
  readonly id: string;
  readonly triggers: readonly Trigger[];
  readonly run: (event: TriggerEvent, ctx: RunContext) => Promise<WorkflowOutcome>;
  readonly maxAttempts?: number;
  /** Accepting more than this many events per minute returns `rate_limited` (webhooks answer 429). */
  readonly maxRunsPerMinute?: number;
}

export interface EngineOptions {
  /** Root for ledger, pending state and outbox. */
  readonly dir: string;
  readonly workflows: readonly WorkflowDefinition[];
  readonly concurrency?: number;
  readonly maxQueue?: number;
  readonly backoffBaseMs?: number;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Single-writer lock on `dir` (default true). Turn off only in tests that deliberately share a directory. */
  readonly lock?: boolean;
  /** Publish the ledger head to places an attacker with write access to `dir` cannot edit. A publish failure is recorded in the ledger, never fatal. */
  readonly anchors?: { readonly sinks: readonly AnchorSink[]; readonly everyEntries?: number };
  /** Write each outcome to `outbox/<lane>/` (default true). A host that records outcomes itself turns it off so nothing piles up. */
  readonly outbox?: boolean;
  /** RT7: when the ledger is compacted (see `compactIfDue`). */
  readonly compaction?: { readonly afterEntries?: number; readonly keepKeysDays?: number; readonly keepArchives?: number };
}

interface Job {
  readonly runId: string;
  readonly wf: WorkflowDefinition;
  readonly event: TriggerEvent;
  readonly key: string;
}

const h = (v: unknown): string => createHash('sha256').update(canonicalJson(v)).digest('hex').slice(0, 16);

/**
 * Runs XO workflows unattended. Guarantees:
 *  - **at-most-once per idempotency key** (including across restarts — keys are rebuilt from the ledger);
 *  - **no lost work**: an accepted event is persisted before it is acknowledged, and unfinished work is re-queued on startup;
 *  - **bounded**: queue length, concurrency, per-workflow rate limits and retry counts are all capped;
 *  - **auditable**: every state change is appended to a hash-chained ledger;
 *  - **humans stay in the loop**: `needs_human` outcomes land in an outbox lane for a person or another system.
 */
export class AutomationEngine {
  private ledger!: HashChainLedger;
  private readonly seen = new Set<string>();
  private readonly queue: Job[] = [];
  private active = 0;
  /** events being persisted/acknowledged right now — not yet queued, but definitely coming */
  private accepting = 0;
  private stopped = true;
  private lockHandle: LockHandle | undefined;
  private lastAnchoredSeq = 0;
  private compacting = false;
  private readonly recent = new Map<string, number[]>();
  private idleWaiters: (() => void)[] = [];
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  readonly counters = { accepted: 0, completed: 0, failed: 0, duplicates: 0, retries: 0, rejected: 0, anchorFailures: 0 };

  constructor(private readonly opts: EngineOptions) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? (() => new Date());
  }

  get ledgerHead(): string {
    return this.ledger.head;
  }
  get ledgerEntries(): ReturnType<HashChainLedger['entries']> {
    return this.ledger.entries();
  }
  get queueDepth(): number {
    return this.queue.length;
  }
  get activeJobs(): number {
    return this.active;
  }
  get ledgerPath(): string {
    return join(this.opts.dir, 'ledger.jsonl');
  }

  async start(): Promise<void> {
    await Promise.all(['state/pending', 'outbox'].map((d) => mkdir(join(this.opts.dir, d), { recursive: true })));
    if (this.opts.lock !== false) this.lockHandle = await acquireEngineLock(this.opts.dir);
    try {
      this.ledger = await HashChainLedger.open(this.ledgerPath, this.now);
    } catch (e) {
      await this.lockHandle?.release(); // never keep the directory locked after a failed start
      this.lockHandle = undefined;
      throw e;
    }
    for (const e of this.ledger.entries()) {
      if (e.type === 'job.accepted') this.seen.add((e.data as { key: string }).key);
      // RT7: keys carried over by a compaction
      if (e.type === CHECKPOINT) for (const [k] of (e.data as { keys?: [string, string][] }).keys ?? []) this.seen.add(k);
    }
    this.stopped = false;
    await this.compactIfDue();
    await this.ledger.append('engine.started', { workflows: this.opts.workflows.map((w) => w.id) });
    await this.recover();
    for (const wf of this.opts.workflows) for (const t of wf.triggers) await t.start((ev) => this.acceptTracked(wf, ev));
  }

  /** Re-queues work that was accepted but never settled (crash, kill -9, power loss). At-least-once execution of at-most-once-keyed work: handlers must be idempotent in their side effects. */
  private async recover(): Promise<void> {
    const dir = join(this.opts.dir, 'state/pending');
    for (const f of (await readdir(dir)).filter((n) => n.endsWith('.json')).sort()) {
      try {
        const rec = JSON.parse(await readFile(join(dir, f), 'utf8')) as {
          runId: string;
          workflowId: string;
          key: string;
          event: Omit<TriggerEvent, 'onSettled'>;
        };
        const wf = this.opts.workflows.find((w) => w.id === rec.workflowId);
        if (wf === undefined) continue;
        await this.ledger.append('job.recovered', { runId: rec.runId, workflow: rec.workflowId });
        this.enqueue({ runId: rec.runId, wf, event: rec.event, key: rec.key });
      } catch {
        await rename(join(dir, f), join(dir, `${f}.corrupt`)).catch(() => undefined);
      }
    }
  }

  /**
   * RT7: once the ledger holds `compactAfterEntries` entries (default 50,000), its entries are archived under `ledger-archive/`
   * and it starts again with a checkpoint that continues the chain and carries every idempotency key accepted in the last
   * `keepKeysDays` (default 90), so at-most-once still holds for them. The newest `keepArchives` archives (default 12) are kept.
   * Checked at start and after every settled job. Returns whether it compacted.
   */
  async compactIfDue(): Promise<boolean> {
    if (this.compacting || this.ledger.entries().length < (this.opts.compaction?.afterEntries ?? 50_000)) return false;
    this.compacting = true;
    try {
      const since = this.now().getTime() - (this.opts.compaction?.keepKeysDays ?? 90) * 86_400_000;
      const archiveDir = join(this.opts.dir, 'ledger-archive');
      await this.ledger.compact(
        (all) => {
          const keys = new Map<string, string>();
          for (const e of all) {
            if (e.type === CHECKPOINT)
              for (const [k, at] of (e.data as { keys?: [string, string][] }).keys ?? []) if (Date.parse(at) >= since) keys.set(k, at);
            if (e.type === 'job.accepted' && Date.parse(e.ts) >= since) keys.set((e.data as { key: string }).key, e.ts);
          }
          return { keys: [...keys.entries()], counters: { ...this.counters } };
        },
        (first, last) => join(archiveDir, `ledger.${String(first).padStart(12, '0')}-${String(last).padStart(12, '0')}.jsonl`),
      );
      const archives = (await readdir(archiveDir).catch(() => [] as string[]))
        .filter((n) => /^ledger\.\d{12}-\d{12}\.jsonl$/.test(n))
        .sort();
      for (const old of archives.slice(0, Math.max(0, archives.length - (this.opts.compaction?.keepArchives ?? 12))))
        await rm(join(archiveDir, old), { force: true });
      return true;
    } finally {
      this.compacting = false;
    }
  }

  /** Publishes the current head to every sink once enough entries accumulated (or `force`). */
  private async maybeAnchor(force = false): Promise<void> {
    const cfg = this.opts.anchors;
    if (cfg === undefined || cfg.sinks.length === 0) return;
    const entries = this.ledger.entries();
    const last = entries[entries.length - 1];
    if (last === undefined || last.seq === this.lastAnchoredSeq) return;
    if (!force && last.seq - this.lastAnchoredSeq < (cfg.everyEntries ?? 100)) return;
    this.lastAnchoredSeq = last.seq;
    const anchor: Anchor = { seq: last.seq, hash: last.hash, at: this.now().toISOString() };
    for (const sink of cfg.sinks) {
      try {
        await sink.publish(anchor);
      } catch (e) {
        this.counters.anchorFailures++;
        await this.ledger.append('anchor.failed', { sink: sink.id, seq: anchor.seq, error: (e as Error).message });
      }
    }
  }

  private async acceptTracked(wf: WorkflowDefinition, event: TriggerEvent): Promise<EmitResult> {
    this.accepting++;
    try {
      return await this.accept(wf, event);
    } finally {
      this.accepting--;
      this.signalIdle();
    }
  }

  private signalIdle(): void {
    if (this.active === 0 && this.queue.length === 0 && this.accepting === 0) for (const w of this.idleWaiters.splice(0)) w();
  }

  private async accept(wf: WorkflowDefinition, event: TriggerEvent): Promise<EmitResult> {
    if (this.stopped) return { accepted: false, reason: 'stopped' };
    const key = `${wf.id}:${event.idempotencyKey}`;
    if (this.seen.has(key)) {
      this.counters.duplicates++;
      await this.ledger.append('job.duplicate', { workflow: wf.id, key });
      void event.onSettled?.('duplicate');
      return { accepted: false, duplicate: true };
    }
    if (this.queue.length >= (this.opts.maxQueue ?? 1000)) return { accepted: false, reason: 'queue_full' };
    if (wf.maxRunsPerMinute !== undefined) {
      const t = this.now().getTime();
      const win = (this.recent.get(wf.id) ?? []).filter((x) => t - x < 60_000);
      if (win.length >= wf.maxRunsPerMinute) return { accepted: false, reason: 'rate_limited' };
      win.push(t);
      this.recent.set(wf.id, win);
    }
    const runId = `run_${randomUUID().slice(0, 12)}`;
    this.seen.add(key);
    const { onSettled: _omit, ...persistable } = event;
    void _omit;
    // persist BEFORE acknowledging, so an accepted event can never be lost
    await writeFile(
      join(this.opts.dir, 'state/pending', `${runId}.json`),
      JSON.stringify({ runId, workflowId: wf.id, key, event: persistable }),
      'utf8',
    );
    await this.ledger.append('job.accepted', {
      runId,
      workflow: wf.id,
      key,
      source: event.source,
      trigger: event.trigger,
      payloadHash: h(event.payload),
    });
    this.counters.accepted++;
    this.enqueue({ runId, wf, event, key });
    return { accepted: true, runId };
  }

  private enqueue(job: Job): void {
    this.queue.push(job);
    this.pump();
  }

  private pump(): void {
    while (this.active < (this.opts.concurrency ?? 4) && this.queue.length > 0) {
      const job = this.queue.shift() as Job;
      this.active++;
      void this.execute(job).finally(() => {
        this.active--;
        this.pump();
        this.signalIdle();
      });
    }
  }

  private async execute(job: Job): Promise<void> {
    const max = job.wf.maxAttempts ?? 3;
    let lastError = 'unknown';
    for (let attempt = 1; attempt <= max; attempt++) {
      await this.ledger.append('job.started', { runId: job.runId, attempt });
      try {
        const out = await job.wf.run(job.event, { runId: job.runId, attempt, workflowId: job.wf.id });
        await this.writeOutbox(job, out);
        await this.ledger.append('job.completed', {
          runId: job.runId,
          workflow: job.wf.id,
          disposition: out.disposition,
          lane: out.lane,
          summary: out.summary,
          outputHash: h(out.output ?? null),
        });
        await rm(join(this.opts.dir, 'state/pending', `${job.runId}.json`), { force: true });
        this.counters.completed++;
        await this.maybeAnchor();
        await this.compactIfDue().catch(() => false);
        await job.event.onSettled?.('completed');
        return;
      } catch (e) {
        lastError = (e as Error).message;
        const permanent = e instanceof PermanentError;
        if (permanent || attempt === max) break;
        this.counters.retries++;
        await this.ledger.append('job.retry', { runId: job.runId, attempt, error: lastError });
        await this.sleep((this.opts.backoffBaseMs ?? 500) * 2 ** (attempt - 1));
      }
    }
    await this.writeOutbox(job, {
      disposition: 'rejected',
      lane: 'dead-letter',
      summary: `failed: ${lastError}`,
      output: { error: lastError, payload: job.event.payload },
    });
    await this.ledger.append('job.failed', { runId: job.runId, workflow: job.wf.id, error: lastError });
    await rm(join(this.opts.dir, 'state/pending', `${job.runId}.json`), { force: true });
    this.counters.failed++;
    await this.maybeAnchor();
    await this.compactIfDue().catch(() => false);
    await job.event.onSettled?.('failed');
  }

  private async writeOutbox(job: Job, out: WorkflowOutcome): Promise<void> {
    if (this.opts.outbox === false) return;
    const lane = out.lane.replace(/[^A-Za-z0-9_\-/ ]/g, '_').replace(/\.\./g, '_');
    const dir = join(this.opts.dir, 'outbox', lane);
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.${job.runId}.tmp`);
    await writeFile(
      tmp,
      JSON.stringify(
        {
          runId: job.runId,
          workflow: job.wf.id,
          at: this.now().toISOString(),
          disposition: out.disposition,
          summary: out.summary,
          output: out.output,
          trigger: { id: job.event.trigger, source: job.event.source },
        },
        null,
        2,
      ),
      'utf8',
    );
    await rename(tmp, join(dir, `${job.runId}.json`)); // atomic: readers never see half a file
  }

  /** Resolves when no work is queued or running. */
  idle(): Promise<void> {
    return this.active === 0 && this.queue.length === 0 && this.accepting === 0
      ? Promise.resolve()
      : new Promise((r) => this.idleWaiters.push(r));
  }

  /** Stops intake, lets in-flight work finish, then closes. Pending-but-unstarted work stays persisted and is recovered next start. */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.all(this.opts.workflows.flatMap((w) => w.triggers.map((t) => t.stop())));
    await this.idle();
    await this.ledger.append('engine.stopped', { counters: this.counters });
    await this.maybeAnchor(true);
    await this.lockHandle?.release();
    this.lockHandle = undefined;
  }
}
