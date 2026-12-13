import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { err, ok, type Result } from '@xo/types';
import { ErrorCode, StorageError } from '@xo/errors';
import type { BlobMetadata, PutOptions } from './blob-store.interface.js';
import { LocalFsBlobStore } from './local-fs-blob-store.js';

/**
 * S4 — encryption at rest for a blob store. Every blob written is sealed with AES-256-GCM under the store's active data key; the
 * blob's own key path is bound in as additional data, so a sealed blob copied to another key fails to open. Each sealed blob names
 * the data key that sealed it, so a rotation (a new active key) keeps older blobs readable until they are resealed.
 *
 * A blob written before sealing was turned on (no header) is still read as it is and is sealed the next time it is written: turning
 * encryption on needs no migration window. A blob whose key is unavailable (a customer key revoked) is refused with
 * XO_ENCRYPTION_KEY_REVOKED, never returned as ciphertext.
 */

export interface DataKey {
  /** Short, opaque, safe to store next to the data. */
  readonly id: string;
  /** 32 bytes. */
  readonly key: Buffer;
}

export interface DataKeyring {
  /** The key new writes are sealed with. Throws a StorageError (ENCRYPTION_KEY_REVOKED) when the key cannot be opened. */
  active(): Promise<DataKey>;
  /** A key by id, or `undefined` when it is unknown or cannot be opened (revoked). */
  byId(id: string): Promise<DataKey | undefined>;
}

const MAGIC = Buffer.from('XOSEAL1\n', 'ascii');
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isSealed = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= MAGIC.length && Buffer.from(bytes.buffer, bytes.byteOffset, MAGIC.length).equals(MAGIC);

/** `MAGIC | idLen(1) | id | iv(12) | tag(16) | ciphertext`. */
export function sealBytes(plain: Uint8Array, key: DataKey, aad: string): Buffer {
  if (!ID.test(key.id) || key.key.length !== 32) throw new Error('a data key is a 32-byte key with a short id');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key.key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  const id = Buffer.from(key.id, 'ascii');
  return Buffer.concat([MAGIC, Buffer.from([id.length]), id, iv, c.getAuthTag(), ct]);
}

export function sealedKeyId(bytes: Uint8Array): string | undefined {
  if (!isSealed(bytes)) return undefined;
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = b[MAGIC.length]!;
  return b.subarray(MAGIC.length + 1, MAGIC.length + 1 + n).toString('ascii');
}

/** Opens a sealed blob. Throws when it was altered, moved to another key path, or sealed under another key. */
export function unsealBytes(bytes: Uint8Array, key: DataKey, aad: string): Buffer {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = b[MAGIC.length]!;
  let at = MAGIC.length + 1;
  const id = b.subarray(at, at + n).toString('ascii');
  if (id !== key.id) throw new Error('sealed under another key');
  at += n;
  const iv = b.subarray(at, at + 12);
  const tag = b.subarray(at + 12, at + 28);
  const d = createDecipheriv('aes-256-gcm', key.key, iv);
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(b.subarray(at + 28)), d.final()]);
}

const revoked = (what: string) =>
  new StorageError(ErrorCode.ENCRYPTION_KEY_REVOKED, `${what}: the key this data is sealed under is not available (revoked or missing)`);

export class SealedBlobStore extends LocalFsBlobStore {
  constructor(
    rootDir: string,
    private readonly keyring: () => Promise<DataKeyring>,
    /** A name for this store (workspace and area), bound into every blob with its key path. */
    private readonly scope: string,
  ) {
    super(rootDir);
  }

  private aad(key: string): string {
    return `${this.scope}\u0000${key}`;
  }

  private async seal(key: string, data: Uint8Array | string): Promise<Result<Buffer, StorageError>> {
    try {
      const k = await (await this.keyring()).active();
      return ok(sealBytes(typeof data === 'string' ? Buffer.from(data, 'utf8') : data, k, this.aad(key)));
    } catch (cause) {
      return err(cause instanceof StorageError ? cause : revoked(`cannot seal "${key}"`));
    }
  }

  override async put(key: string, data: Uint8Array | string, options?: PutOptions): Promise<Result<BlobMetadata, StorageError>> {
    const sealed = await this.seal(key, data);
    if (!sealed.ok) return sealed;
    const r = await super.put(key, sealed.value, options);
    return r.ok ? ok({ ...r.value, size: typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength }) : r;
  }

  override async putIfAbsent(
    key: string,
    data: Uint8Array | string,
    options?: PutOptions,
  ): Promise<Result<{ readonly created: boolean }, StorageError>> {
    const sealed = await this.seal(key, data);
    if (!sealed.ok) return sealed;
    return super.putIfAbsent(key, sealed.value, options);
  }

  override async replace(key: string, data: Uint8Array | string, options?: PutOptions): Promise<Result<BlobMetadata, StorageError>> {
    const sealed = await this.seal(key, data);
    if (!sealed.ok) return sealed;
    const r = await super.replace(key, sealed.value, options);
    return r.ok ? ok({ ...r.value, size: typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength }) : r;
  }

  override async get(key: string): Promise<Result<Uint8Array, StorageError>> {
    const r = await super.get(key);
    if (!r.ok || !isSealed(r.value)) return r; // a blob from before sealing is read as it is
    const id = sealedKeyId(r.value)!;
    let k: DataKey | undefined;
    try {
      k = await (await this.keyring()).byId(id);
    } catch {
      k = undefined;
    }
    if (k === undefined) return err(revoked(`cannot open "${key}"`));
    try {
      return ok(new Uint8Array(unsealBytes(r.value, k, this.aad(key))));
    } catch (cause) {
      return err(new StorageError(ErrorCode.SERIALIZATION_INTEGRITY_FAILED, `blob "${key}" failed its integrity check`, { cause }));
    }
  }

  /** S4: rewrites every blob under the active key (after a rotation), and reports how many were rewritten. */
  async reseal(): Promise<{ readonly resealed: number; readonly unchanged: number }> {
    const list = await this.list();
    if (!list.ok) throw list.error;
    const active = await (await this.keyring()).active();
    let resealed = 0;
    let unchanged = 0;
    for (const key of list.value) {
      const raw = await super.get(key);
      if (!raw.ok) continue;
      if (sealedKeyId(raw.value) === active.id) {
        unchanged++;
        continue;
      }
      const plain = await this.get(key);
      if (!plain.ok) throw plain.error;
      const w = await this.replace(key, plain.value);
      if (!w.ok) throw w.error;
      resealed++;
    }
    return { resealed, unchanged };
  }
}
