/**
 * RT10 — an event that arrives while a plan's previous run still waits for a person (or runs) is queued, not skipped: up to a
 * limit (`XO_EVENT_QUEUE_MAX`, default 10), in the order they came, each started when the run before it has finished. One past
 * the limit is refused with the reason, and the sender is told. The queue is kept on disk beside the plan's runs, so it outlives
 * a restart; one writer at a time (in this process, and a lock file across processes).
 *
 * What a queued entry holds: what started it (a schedule slot, new documents, an application's event), when, who, and for an
 * application event the rows it named (its focus). Never the event's payload.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { engineDir } from '../constructed/engine.js';
import type { PlanContext, RunEvent, RunFocus } from './operations.js';
import type { RunTrigger } from './runs.js';

export interface QueuedEvent {
  readonly id: string;
  readonly trigger: Exclude<RunTrigger, 'person' | 'retry'>;
  readonly at: string;
  readonly by: string;
  /** What the sender said it is (an application's event name), for the list; never its content. */
  readonly event?: string;
  readonly focus?: RunFocus;
  /** G9: the event's fields, kept until its run starts (then they live with the run). */
  readonly started?: RunEvent;
}

export function eventQueueMax(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env['XO_EVENT_QUEUE_MAX'] ?? '').trim();
  if (raw === '') return 10;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 1000) throw new Error(`XO_EVENT_QUEUE_MAX must be 0 to 1000 (got "${raw}")`);
  return n;
}

const fileOf = (c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>, workflowId: string) =>
  join(engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`), 'event-queue.json');

const queues = new Map<string, Promise<unknown>>();

async function locked<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(file) ?? Promise.resolve();
  const run = prev.then(async () => {
    await mkdir(join(file, '..'), { recursive: true });
    const lock = `${file}.lock`;
    for (let i = 0; ; i++) {
      try {
        await (await open(lock, 'wx')).close();
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const age = await stat(lock).then(
          (s) => Date.now() - s.mtimeMs,
          () => 0,
        );
        if (age > 10_000) await rm(lock, { force: true });
        else if (i > 2000) throw new Error('the event queue is busy');
        else await new Promise((r) => setTimeout(r, 5));
      }
    }
    try {
      return await fn();
    } finally {
      await rm(lock, { force: true });
    }
  });
  queues.set(
    file,
    run.catch(() => undefined),
  );
  return run;
}

async function readQueue(file: string): Promise<QueuedEvent[]> {
  try {
    const v = JSON.parse(await readFile(file, 'utf8')) as { events?: QueuedEvent[] };
    return Array.isArray(v.events) ? v.events : [];
  } catch {
    return [];
  }
}

async function writeQueue(file: string, events: readonly QueuedEvent[]): Promise<void> {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify({ events }), { mode: 0o600 });
  await rename(tmp, file);
}

/** Adds an event behind the ones already waiting, or refuses it when the queue is full. */
export async function enqueueEvent(
  c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>,
  workflowId: string,
  e: Omit<QueuedEvent, 'id' | 'at'>,
): Promise<{ readonly queued: true; readonly position: number; readonly id: string } | { readonly queued: false; readonly why: string }> {
  const max = eventQueueMax(c.env);
  const file = fileOf(c, workflowId);
  return locked(file, async () => {
    const q = await readQueue(file);
    if (q.length >= max)
      return {
        queued: false as const,
        why: `${q.length} event${q.length === 1 ? ' is' : 's are'} already waiting for this workflow's current run to finish (the limit is ${max})`,
      };
    const entry: QueuedEvent = { ...e, id: `evq_${randomBytes(8).toString('hex')}`, at: new Date().toISOString() };
    await writeQueue(file, [...q, entry]);
    return { queued: true as const, position: q.length + 1, id: entry.id };
  });
}

/** The events waiting, oldest first. */
export async function queuedEvents(c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>, workflowId: string): Promise<QueuedEvent[]> {
  return readQueue(fileOf(c, workflowId));
}

/** Takes the oldest waiting event, if any, for the caller to start (only when the run before it has finished). */
export async function takeNextEvent(
  c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>,
  workflowId: string,
): Promise<QueuedEvent | undefined> {
  const file = fileOf(c, workflowId);
  return locked(file, async () => {
    const q = await readQueue(file);
    if (q.length === 0) return undefined;
    await writeQueue(file, q.slice(1));
    return q[0];
  });
}

/** Puts an event back at the front (its start was refused for now: a stop, a full day of sending). */
export async function requeueFront(
  c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>,
  workflowId: string,
  e: QueuedEvent,
): Promise<void> {
  const file = fileOf(c, workflowId);
  await locked(file, async () => writeQueue(file, [e, ...(await readQueue(file)).filter((x) => x.id !== e.id)]));
}
