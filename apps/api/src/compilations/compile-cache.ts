/**
 * X21 — what a workspace's compilations keep between them, so a compilation of a changed document reads again only what changed
 * (EXPERIENCE_COMPILER §8.2): each unit's readings (knowledge, steps, rules; `@xo/compiler`'s `UnitMemo`) and the text recovered
 * from each scanned page (kept by what the page draws).
 *
 * It lives in the workspace's `compile-cache` area (sealed like its sources when encryption at rest is on), bounded in size
 * (`XO_COMPILE_CACHE_MB`, default 512; 0 turns it off): when a compilation leaves it larger, the entries used longest ago go first.
 * Every entry remembers which sources used it, so deleting a source removes what only that source used. An entry the index does
 * not know (another instance wrote it while this one rewrote the index) is removed by the next sweep: nothing derived from a
 * document outlives the index that ties it to its source.
 *
 * Only an optimisation: a missing or unreadable entry is read again, and a failure to keep one never fails a compilation.
 */
import { createHash } from 'node:crypto';
import type { PageRecovery, RecoveryCache, UnitExtractionCache } from '@xo/compiler';
import type { AtomicBlobStore } from '@xo/storage';

export const COMPILE_CACHE_DEFAULT_MB = 512;
const INDEX_KEY = 'index.json';
/** How often, at most, a workspace's cache is swept for entries its index does not know. */
const SWEEP_EVERY_MS = 10 * 60_000;

/** `XO_COMPILE_CACHE_MB`: the most a workspace's compile cache may hold, in bytes; 0 when it is off. */
export function compileCacheBytes(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env['XO_COMPILE_CACHE_MB'] ?? '').trim();
  if (raw === '') return COMPILE_CACHE_DEFAULT_MB * 1024 * 1024;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 1024 * 1024)
    throw new Error(`XO_COMPILE_CACHE_MB must be a whole number of megabytes (got "${raw}")`);
  return n * 1024 * 1024;
}

interface Entry {
  /** Bytes held. */
  s: number;
  /** When it was last used, in minutes since the epoch. */
  u: number;
  /** The sources (by id) whose compilations used it. */
  src: string[];
}
interface Index {
  readonly v: 1;
  entries: Record<string, Entry>;
}

/** What one compilation took from and gave to the cache. */
export interface CompileCacheUse {
  readonly reused: number;
  readonly kept: number;
}

const locks = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  locks.set(key, run);
  // the caller sees a failure; the chain only forgets the step (never an unhandled rejection)
  const forget = () => {
    if (locks.get(key) === run) locks.delete(key);
  };
  run.then(forget, forget);
  return run;
}
const lastSweep = new Map<string, number>();
/** Keys a compilation in this process has written and not yet entered in the index; a sweep leaves them alone. */
const inFlight = new Map<string, Set<string>>();

const blobKey = (kind: 'u' | 'p', key: string) => `${kind}/${key.slice(0, 2)}/${key}`;

export class CompileCache {
  constructor(
    private readonly store: AtomicBlobStore,
    /** Distinguishes this workspace's cache from others in this process (its directory). */
    private readonly scope: string,
    private readonly maxBytes: number,
    private readonly now: () => number = Date.now,
  ) {}

  get enabled(): boolean {
    return this.maxBytes > 0;
  }

  /** The caches one compilation of these sources hands the compiler; `finish` enters what it used in the index. */
  session(sourceIds: readonly string[]): CompileCacheSession {
    return new CompileCacheSession(this, sourceIds);
  }

  /** Removes what only `sourceId`'s compilations used; entries other sources also used stay, without it. Returns how many went. */
  async forget(sourceId: string): Promise<number> {
    return serial(this.scope, async () => {
      const index = await this.readIndex();
      let removed = 0;
      for (const [key, e] of Object.entries(index.entries)) {
        if (!e.src.includes(sourceId)) continue;
        e.src = e.src.filter((s) => s !== sourceId);
        if (e.src.length === 0) {
          await this.store.delete(key).catch(() => undefined);
          delete index.entries[key];
          removed++;
        }
      }
      await this.writeIndex(index);
      await this.sweep(index, true);
      return removed;
    });
  }

  /** How much the cache holds now. */
  async size(): Promise<{ readonly entries: number; readonly bytes: number }> {
    const index = await this.readIndex();
    const all = Object.values(index.entries);
    return { entries: all.length, bytes: all.reduce((a, e) => a + e.s, 0) };
  }

  /** @internal */
  async read(key: string): Promise<Uint8Array | undefined> {
    const got = await this.store.get(key).catch(() => undefined);
    return got !== undefined && got.ok ? got.value : undefined;
  }

  /** @internal */
  async write(key: string, value: Uint8Array): Promise<boolean> {
    if (value.length > this.maxBytes) return false;
    let pending = inFlight.get(this.scope);
    if (pending === undefined) inFlight.set(this.scope, (pending = new Set()));
    pending.add(key);
    const put = await this.store.replace(key, value).catch(() => undefined);
    return put !== undefined && put.ok;
  }

  /** @internal Enters a compilation's use in the index, then trims the cache to its bound. */
  async record(used: ReadonlyMap<string, number>, sourceIds: readonly string[]): Promise<void> {
    if (used.size === 0) return;
    await serial(this.scope, async () => {
      const index = await this.readIndex();
      const minute = Math.floor(this.now() / 60_000);
      for (const [key, bytes] of used) {
        const e = index.entries[key];
        if (e === undefined) index.entries[key] = { s: bytes, u: minute, src: [...new Set(sourceIds)].sort() };
        else {
          e.u = minute;
          if (bytes > 0) e.s = bytes;
          e.src = [...new Set([...e.src, ...sourceIds])].sort();
        }
      }
      // the bound: the entries used longest ago go first
      let total = Object.values(index.entries).reduce((a, e) => a + e.s, 0);
      if (total > this.maxBytes) {
        const oldest = Object.entries(index.entries).sort((a, b) => a[1].u - b[1].u || a[0].localeCompare(b[0]));
        for (const [key, e] of oldest) {
          if (total <= this.maxBytes * 0.9) break;
          await this.store.delete(key).catch(() => undefined);
          delete index.entries[key];
          total -= e.s;
        }
      }
      await this.writeIndex(index);
      const pending = inFlight.get(this.scope);
      for (const key of used.keys()) pending?.delete(key);
      await this.sweep(index, false);
    });
  }

  private async sweep(index: Index, force: boolean): Promise<void> {
    const at = this.now();
    if (!force && at - (lastSweep.get(this.scope) ?? 0) < SWEEP_EVERY_MS) return;
    lastSweep.set(this.scope, at);
    const pending = inFlight.get(this.scope) ?? new Set<string>();
    for (const kind of ['u', 'p'] as const) {
      const listed = await this.store.list(kind).catch(() => undefined);
      if (listed === undefined || !listed.ok) continue;
      for (const key of listed.value) {
        if (index.entries[key] === undefined && !pending.has(key)) await this.store.delete(key).catch(() => undefined);
      }
    }
  }

  private async readIndex(): Promise<Index> {
    const got = await this.store.get(INDEX_KEY).catch(() => undefined);
    if (got === undefined || !got.ok) return { v: 1, entries: {} };
    try {
      const parsed = JSON.parse(new TextDecoder().decode(got.value)) as Index;
      if (parsed.v === 1 && typeof parsed.entries === 'object' && parsed.entries !== null) return parsed;
    } catch {
      // an unreadable index starts again; the sweep removes what it no longer knows
    }
    return { v: 1, entries: {} };
  }

  private async writeIndex(index: Index): Promise<void> {
    await this.store.replace(INDEX_KEY, JSON.stringify(index)).catch(() => undefined);
  }
}

/** One compilation's view of the cache. */
export class CompileCacheSession {
  private readonly used = new Map<string, number>();
  private reused = 0;
  private kept = 0;

  constructor(
    private readonly cache: CompileCache,
    private readonly sourceIds: readonly string[],
  ) {}

  /** Each unit's readings. */
  readonly unitReadings: UnitExtractionCache = {
    get: async (key) => this.get(blobKey('u', key)),
    set: async (key, value) => this.set(blobKey('u', key), value),
  };

  /** Text recovered from scanned pages, kept by what each page draws. */
  readonly pageRecoveries: RecoveryCache = {
    get: async (key) => {
      const bytes = await this.get(blobKey('p', key));
      if (bytes === undefined) return undefined;
      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as PageRecovery;
      } catch {
        return undefined;
      }
    },
    set: async (key, value) => this.set(blobKey('p', key), new TextEncoder().encode(JSON.stringify(value))),
  };

  private async get(key: string): Promise<Uint8Array | undefined> {
    const bytes = await this.cache.read(key);
    if (bytes !== undefined) {
      this.reused++;
      this.used.set(key, bytes.length);
    }
    return bytes;
  }

  private async set(key: string, value: Uint8Array): Promise<void> {
    if (await this.cache.write(key, value)) {
      this.kept++;
      this.used.set(key, value.length);
    }
  }

  /** Enters what this compilation used in the cache's index. Never throws. */
  async finish(): Promise<CompileCacheUse> {
    await this.cache.record(this.used, this.sourceIds).catch(() => undefined);
    return { reused: this.reused, kept: this.kept };
  }
}

/** A short, stable name for a workspace's cache scope (its directory), for in-process locks. */
export const cacheScope = (dir: string): string => createHash('sha256').update(dir).digest('hex').slice(0, 24);
