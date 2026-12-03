import { join } from 'node:path';
import { readdir, unlink } from 'node:fs/promises';
import { ensureDir, isErrno, moveExclusive, randomCredential, readJson, sha256Hex, writeJsonAtomic } from '../session/fs-util.js';

/**
 * Single-use, expiring secrets kept as files: an emailed sign-in link, the `state` of a sign-in that went to GitHub, Google or
 * a company's identity provider. Same discipline as the login challenges (`session/challenge-store.ts`):
 *
 *  - the token is 256 bits from the CSPRNG and is never stored: the file is named by its SHA-256;
 *  - `take` is an atomic rename out of `pending`, so of any number of concurrent callers exactly one gets the record, and a
 *    token is spent whether or not what the caller then does with it succeeds;
 *  - the number of outstanding records is capped, and expired ones are swept on every `put`.
 */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export class VaultFull extends Error {
  constructor() {
    super('too many outstanding sign-in records');
  }
}

export interface VaultOptions {
  readonly ttlMs: number;
  readonly max?: number;
  readonly now?: () => number;
}

interface Stored<T> {
  readonly expiresAt: string;
  readonly data: T;
}

export class FsVault<T> {
  private readonly pending: string;
  private readonly used: string;
  private readonly ttl: number;
  private readonly max: number;
  private readonly now: () => number;

  constructor(rootDir: string, name: string, options: VaultOptions) {
    this.pending = join(rootDir, name, 'pending');
    this.used = join(rootDir, name, 'used');
    this.ttl = options.ttlMs;
    this.max = options.max ?? 2000;
    this.now = options.now ?? ((): number => Date.now());
  }

  /** Stores `data` under a new token and returns the token and when it stops working. */
  async put(data: T): Promise<{ readonly token: string; readonly expiresAt: string }> {
    await ensureDir(this.pending);
    await ensureDir(this.used);
    await this.sweep();
    if ((await readdir(this.pending)).filter((n) => n.endsWith('.json')).length >= this.max) throw new VaultFull();
    const token = randomCredential('');
    const expiresAt = new Date(this.now() + this.ttl).toISOString();
    await writeJsonAtomic(this.pending, `${sha256Hex(token)}.json`, { expiresAt, data } satisfies Stored<T>);
    return { token, expiresAt };
  }

  /** The record if `token` was pending and unexpired. Spent either way; `undefined` for unknown, used, expired or malformed. */
  async take(token: string): Promise<T | undefined> {
    if (!TOKEN.test(token)) return undefined;
    const name = `${sha256Hex(token)}.json`;
    const usedPath = join(this.used, name);
    await ensureDir(this.used);
    if (!(await moveExclusive(join(this.pending, name), usedPath))) return undefined;
    const record = await readJson<Stored<T>>(usedPath);
    if (record === undefined || typeof record.expiresAt !== 'string' || Date.parse(record.expiresAt) <= this.now()) return undefined;
    return record.data;
  }

  async sweep(): Promise<void> {
    const cutoff = this.now() - this.ttl * 2;
    for (const [dir, limit] of [
      [this.pending, this.now()],
      [this.used, cutoff],
    ] as const) {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (cause) {
        if (isErrno(cause, 'ENOENT')) continue;
        throw cause;
      }
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        const path = join(dir, name);
        const r = await readJson<Stored<T>>(path).catch(() => undefined);
        if (r === undefined || Date.parse(r.expiresAt) <= limit) await unlink(path).catch(() => undefined);
      }
    }
  }
}
