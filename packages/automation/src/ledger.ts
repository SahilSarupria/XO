import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { canonicalJson } from '@xo/capability-layer';

export interface LedgerEntry {
  readonly seq: number;
  readonly ts: string;
  readonly type: string;
  readonly data: unknown;
  readonly prev: string;
  readonly hash: string;
}

const GENESIS = '0'.repeat(64);
const hashOf = (seq: number, ts: string, type: string, data: unknown, prev: string): string =>
  createHash('sha256')
    .update(`${seq}|${ts}|${type}|${canonicalJson(data)}|${prev}`)
    .digest('hex');

export interface VerifyResult {
  readonly ok: boolean;
  readonly entries: number;
  readonly brokenAt?: number;
  readonly reason?: string;
}

/**
 * RT7: the first entry of a ledger that was compacted. It continues the chain of the archived part (its `prev` is the archived
 * part's last hash and its seq follows on), and carries what must outlive the archive (the idempotency keys still in force).
 */
export const CHECKPOINT = 'ledger.checkpoint';
export interface CheckpointData {
  readonly previous: { readonly seq: number; readonly hash: string; readonly archive: string };
  readonly [k: string]: unknown;
}

export function verifyEntries(entries: readonly LedgerEntry[]): VerifyResult {
  let prev = GENESIS;
  let base = 0;
  const first = entries[0];
  if (first?.type === CHECKPOINT) {
    const d = first.data as Partial<CheckpointData> | null;
    if (d?.previous === undefined || d.previous.seq !== first.seq - 1 || d.previous.hash !== first.prev)
      return { ok: false, entries: entries.length, brokenAt: first.seq, reason: 'checkpoint does not continue the archived chain' };
    prev = first.prev;
    base = first.seq - 1;
  }
  for (const [i, e] of entries.entries()) {
    if (e.seq !== base + i + 1)
      return { ok: false, entries: entries.length, brokenAt: e.seq, reason: `sequence gap or reorder at position ${i + 1}` };
    if (e.prev !== prev)
      return {
        ok: false,
        entries: entries.length,
        brokenAt: e.seq,
        reason: 'prev hash does not match the preceding entry (entry removed or inserted)',
      };
    if (hashOf(e.seq, e.ts, e.type, e.data, e.prev) !== e.hash)
      return { ok: false, entries: entries.length, brokenAt: e.seq, reason: 'entry content does not match its hash (entry edited)' };
    prev = e.hash;
  }
  return { ok: true, entries: entries.length };
}

/**
 * Append-only, hash-chained JSONL audit log. Each entry commits to the previous
 * one, so editing, deleting, inserting or reordering any past entry breaks every
 * later hash — tamper-*evident* (not tamper-proof: an attacker who can rewrite
 * the whole file can rebuild the chain, which is why the head hash can be
 * anchored elsewhere via {@link head}). Opening a ledger verifies it first and
 * refuses to continue on a broken chain rather than appending to a lie.
 */
export class HashChainLedger {
  private last = GENESIS;
  private seq = 0;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly cache: LedgerEntry[] = [];

  private constructor(
    private readonly path: string,
    private readonly now: () => Date,
  ) {}

  static async open(path: string, now: () => Date = () => new Date()): Promise<HashChainLedger> {
    await mkdir(dirname(path), { recursive: true });
    // a compaction that stopped between archiving the old part and putting the checkpoint in place is finished here
    const next = `${path}.next`;
    if ((await stat(path).catch(() => undefined)) === undefined && (await stat(next).catch(() => undefined)) !== undefined)
      await rename(next, path);
    const ledger = new HashChainLedger(path, now);
    const raw = await readFile(path, 'utf8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? '' : Promise.reject(e)));
    const entries = raw
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as LedgerEntry);
    const v = verifyEntries(entries);
    if (!v.ok) throw new Error(`ledger ${path} failed verification at entry ${v.brokenAt}: ${v.reason}`);
    ledger.cache.push(...entries);
    const lastEntry = entries[entries.length - 1];
    if (lastEntry !== undefined) {
      ledger.last = lastEntry.hash;
      ledger.seq = lastEntry.seq;
    }
    return ledger;
  }

  static async verifyFile(path: string): Promise<VerifyResult> {
    const raw = await readFile(path, 'utf8');
    try {
      return verifyEntries(
        raw
          .split('\n')
          .filter((l) => l.trim() !== '')
          .map((l) => JSON.parse(l) as LedgerEntry),
      );
    } catch (e) {
      return { ok: false, entries: 0, reason: `unparseable ledger: ${(e as Error).message}` };
    }
  }

  /** Hash of the newest entry — publish/anchor this externally to make rewriting history detectable. */
  get head(): string {
    return this.last;
  }

  entries(): readonly LedgerEntry[] {
    return this.cache;
  }

  /**
   * RT7: moves every entry so far to `archivePath` and starts the ledger again with one checkpoint entry that continues the chain
   * and carries what `carry` reads from the entries (what must outlive the archive). Crash-safe: the checkpoint is written to `<path>.next` first, the old
   * file is renamed to the archive, then the checkpoint file takes its place; `open` finishes a compaction cut short.
   */
  compact(
    carry: (entries: readonly LedgerEntry[]) => Readonly<Record<string, unknown>>,
    /** Where the archived entries go, from the first and last seq they hold. */
    archive: (first: number, last: number) => string,
  ): Promise<LedgerEntry> {
    const run = async (): Promise<LedgerEntry> => {
      const archivePath = archive(this.cache[0]?.seq ?? 1, this.seq);
      const seq = this.seq + 1;
      const ts = this.now().toISOString();
      // what is carried is read from the entries as they are now, inside the same queue as appends: nothing slips between
      const data = { ...carry(this.cache), previous: { seq: this.seq, hash: this.last, archive: basename(archivePath) } };
      const entry: LedgerEntry = { seq, ts, type: CHECKPOINT, data, prev: this.last, hash: hashOf(seq, ts, CHECKPOINT, data, this.last) };
      const next = `${this.path}.next`;
      await writeFile(next, `${JSON.stringify(entry)}\n`, 'utf8');
      await mkdir(dirname(archivePath), { recursive: true });
      await rename(this.path, archivePath);
      await rename(next, this.path);
      this.seq = seq;
      this.last = entry.hash;
      this.cache.length = 0;
      this.cache.push(entry);
      return entry;
    };
    const p = this.tail.then(run, run);
    this.tail = p.catch(() => undefined);
    return p;
  }

  append(type: string, data: unknown): Promise<LedgerEntry> {
    const run = async (): Promise<LedgerEntry> => {
      const seq = this.seq + 1;
      const ts = this.now().toISOString();
      const entry: LedgerEntry = { seq, ts, type, data, prev: this.last, hash: hashOf(seq, ts, type, data, this.last) };
      await appendFile(this.path, `${JSON.stringify(entry)}\n`, 'utf8');
      this.seq = seq;
      this.last = entry.hash;
      this.cache.push(entry);
      return entry;
    };
    const p = this.tail.then(run, run); // strictly serialized: a failed write must not let a later one skip the chain
    this.tail = p.catch(() => undefined);
    return p;
  }
}
