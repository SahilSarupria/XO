/**
 * C7 — the daily cap, the pacing and a provider's "daily limit" for one sending connection, kept on disk and shared by every API
 * process of the instance. Before this, each send built its connector afresh, so a cap held only within one call.
 *
 * One small JSON record per connection (`<data>/<workspace>/state/send-ledger/<key>.json`, the key a digest of the sending
 * address), changed only under a lock file created exclusively (`wx`), so two processes never count the same slot. A lock left
 * by a process that died is taken over after `STALE_LOCK_MS`. The record holds a day, a count and two times: no address, subject
 * or recipient.
 *
 * G14: `sendCapacity` reads the records of a workspace so a run can be refused at its start when every sending connection has
 * reached its cap or its provider's limit for the day.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reserveIn, utcDay, type SendDay, type SendLedger, type SendLimits } from '@xo/connectors';

const STALE_LOCK_MS = 10_000;
const LOCK_WAIT_MS = 15_000;

export const sendLedgerDir = (dataRootDir: string, workspaceId: string): string => join(dataRootDir, workspaceId, 'state', 'send-ledger');

export const ledgerKeyOf = (sender: string): string => createHash('sha256').update(sender.toLowerCase()).digest('hex').slice(0, 32);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const h = await open(lock, 'wx', 0o600);
      await h.close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const age = await stat(lock).then(
        (s) => Date.now() - s.mtimeMs,
        () => 0,
      );
      if (age > STALE_LOCK_MS) await rm(lock, { force: true });
      else if (Date.now() > deadline) throw new Error('the send ledger is busy; this send was not made');
      else await sleep(5 + Math.floor(Math.random() * 10));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { force: true });
  }
}

async function readDay(file: string): Promise<SendDay | undefined> {
  try {
    const v = JSON.parse(await readFile(file, 'utf8')) as Partial<SendDay>;
    if (typeof v.day !== 'string' || typeof v.count !== 'number') return undefined;
    return {
      day: v.day,
      count: v.count,
      providerLimited: v.providerLimited === true,
      lastSlotAt: Number(v.lastSlotAt ?? 0),
      ...(typeof v.cap === 'number' ? { cap: v.cap } : {}),
    };
  } catch {
    return undefined;
  }
}

async function writeDay(file: string, d: SendDay): Promise<void> {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(d), { mode: 0o600 });
  await rename(tmp, file);
}

export class FileSendLedger implements SendLedger {
  private readonly file: string;
  constructor(
    private readonly dir: string,
    key: string,
  ) {
    this.file = join(dir, `${key}.json`);
  }

  async reserve(now: number, limits: SendLimits) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    return withLock(this.file, async () => {
      const { next, result } = reserveIn(await readDay(this.file), now, limits);
      if (result.ok) await writeDay(this.file, next);
      return result;
    });
  }

  async markProviderLimited(now: number): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await withLock(this.file, async () => {
      const cur = await readDay(this.file);
      const day = utcDay(now);
      const d = cur !== undefined && cur.day === day ? cur : { day, count: 0, providerLimited: false, lastSlotAt: cur?.lastSlotAt ?? 0 };
      await writeDay(this.file, { ...d, providerLimited: true });
    });
  }

  async refund(now: number): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await withLock(this.file, async () => {
      const cur = await readDay(this.file);
      if (cur === undefined || cur.day !== utcDay(now) || cur.count === 0) return;
      await writeDay(this.file, { ...cur, count: cur.count - 1 });
    });
  }

  async today(now: number): Promise<SendDay> {
    const cur = await readDay(this.file);
    const day = utcDay(now);
    return cur !== undefined && cur.day === day ? cur : { day, count: 0, providerLimited: false, lastSlotAt: cur?.lastSlotAt ?? 0 };
  }
}

/** G14: where the workspace's sending stands today: each connection that sent, and whether any can still send. */
export interface SendCapacity {
  readonly connections: number;
  readonly exhausted: number;
  readonly reason?: string;
}

export async function sendCapacity(dataRootDir: string, workspaceId: string, dailyCap: number, now = Date.now()): Promise<SendCapacity> {
  const dir = sendLedgerDir(dataRootDir, workspaceId);
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => /^[0-9a-f]{32}\.json$/.test(n));
  let exhausted = 0;
  let provider = 0;
  for (const n of names) {
    const d = await new FileSendLedger(dir, n.slice(0, -5)).today(now);
    if (d.providerLimited) {
      exhausted++;
      provider++;
    } else if (d.count >= (d.cap ?? dailyCap)) exhausted++;
  }
  if (names.length === 0 || exhausted < names.length) return { connections: names.length, exhausted };
  const renews = new Date(`${utcDay(now)}T00:00:00Z`).getTime() + 86_400_000;
  const hours = Math.max(1, Math.ceil((renews - now) / 3_600_000));
  return {
    connections: names.length,
    exhausted,
    reason:
      provider === names.length
        ? `the email provider's daily limit was reached for today; sending resumes at 00:00 UTC (in about ${hours} h)`
        : `the daily send cap was reached for today; sending resumes at 00:00 UTC (in about ${hours} h)`,
  };
}
