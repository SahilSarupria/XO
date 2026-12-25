/**
 * Small JSON documents in a workspace's sealed state store (S4): read whole, replaced whole, one writer at a time per document in
 * this process, so two requests never lose each other's change and a reader never sees half of one.
 */
import { ErrorCode, XoError } from '@xo/errors';
import type { AtomicBlobStore, BlobStore } from '@xo/storage';

const chains = new Map<string, Promise<unknown>>();

export async function readDoc<T>(store: BlobStore, key: string): Promise<T | undefined> {
  const raw = await store.get(key);
  if (!raw.ok) {
    if (raw.error.code === ErrorCode.STORAGE_OBJECT_NOT_FOUND) return undefined;
    throw raw.error;
  }
  try {
    return JSON.parse(new TextDecoder().decode(raw.value)) as T;
  } catch {
    throw new XoError(ErrorCode.SERIALIZATION_PARSE_FAILED, `a stored record cannot be read (${key.split('/')[0]})`);
  }
}

/** `compute` gets the document as it is and returns the next one, or `undefined` to leave it alone. `scope` is the workspace's id. */
export function updateDoc<T>(
  store: AtomicBlobStore,
  scope: string,
  key: string,
  compute: (current: T | undefined) => T | undefined | Promise<T | undefined>,
): Promise<T | undefined> {
  const k = `${scope}\u0000${key}`;
  const run = (chains.get(k) ?? Promise.resolve()).then(async () => {
    const current = await readDoc<T>(store, key);
    const next = await compute(current);
    if (next === undefined) return current;
    const put = await store.replace(key, JSON.stringify(next), { contentType: 'application/json' });
    if (!put.ok) throw put.error;
    return next;
  });
  const settled = run.catch(() => undefined);
  chains.set(k, settled);
  void settled.then(() => {
    if (chains.get(k) === settled) chains.delete(k);
  });
  return run;
}

/** Every document under a prefix that can be read (one that cannot is left out: a list is never refused for one bad file). */
export async function listDocs<T>(store: BlobStore, prefix: string): Promise<T[]> {
  const keys = await store.list(prefix);
  if (!keys.ok) return [];
  const out: T[] = [];
  for (const k of keys.value.filter((x) => x.endsWith('.json')).sort()) {
    const d = await readDoc<T>(store, k).catch(() => undefined);
    if (d !== undefined) out.push(d);
  }
  return out;
}
