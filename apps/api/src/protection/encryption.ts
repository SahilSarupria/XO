/**
 * S4 — encryption at rest, and keys a customer controls.
 *
 * Key hierarchy:
 *   - each workspace has DATA KEYS (random, 256-bit) that seal its stored documents, conversations, settings, compilations, runs
 *     records and approvals (`SealedBlobStore`); one is active, older ones stay to read what they sealed;
 *   - each data key is WRAPPED (AES-256-GCM) by a KEY-ENCRYPTION KEY: the instance's (derived from XO_CREDENTIALS_KEY, the governed
 *     secret), or the organization's own key, which its owner supplies and can rotate or revoke;
 *   - revoking the organization's key makes every workspace of it unreadable at once (crypto-shredding): reads answer 423
 *     XO_ENCRYPTION_KEY_REVOKED until the same key is supplied again. XO never stores the organization's key in the clear: it is
 *     sealed under the instance key, so neither a copy of the data directory nor the instance key alone opens the data once the
 *     owner has revoked it.
 *
 * Default: on in production (`NODE_ENV`/`XO_ENV` production), off in development; `XO_ENCRYPT_AT_REST=on|off` overrides. A blob
 * written while it was off is read as it is and sealed on its next write.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, StorageError, XoError } from '@xo/errors';
import { SealedBlobStore, type DataKey, type DataKeyring } from '@xo/storage';
import { orgDir } from '../organizations/organization.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export type EncryptionMode = 'on' | 'off';

export function encryptionMode(env: Readonly<Record<string, string | undefined>>): EncryptionMode {
  const v = (env['XO_ENCRYPT_AT_REST'] ?? '').trim().toLowerCase();
  if (v === 'on' || v === 'off') return v;
  if (v !== '') throw new Error(`XO_ENCRYPT_AT_REST must be on or off (got "${v}")`);
  return env['NODE_ENV'] === 'production' || env['XO_ENV'] === 'production' ? 'on' : 'off';
}

/** The areas of a workspace that are sealed. Each is a store directory under `<data>/<workspaceId>/`. */
export const SEALED_AREAS = [
  'sources',
  'uploads',
  'compilations',
  'state',
  'executions',
  'workflow-executions',
  'procedures',
  'procedure-executions',
  'approvals',
  'waivers',
  'rulings',
  'compile-cache',
] as const;
export type SealedArea = (typeof SEALED_AREAS)[number];

interface WrappedKey {
  readonly id: string;
  readonly wrapped: string;
  /** `instance:<id>` or `customer:<id>`. */
  readonly kek: string;
  readonly createdAt: string;
}

interface DataKeyFile {
  readonly schema: 'xo.data-keys.v1';
  readonly active: string;
  readonly keys: readonly WrappedKey[];
}

interface CustomerKeyFile {
  readonly schema: 'xo.customer-key.v1';
  readonly keyId: string;
  /** The organization's key, sealed under the instance key (never stored in the clear). */
  readonly sealed: string;
  readonly installedAt: string;
  readonly installedBy: string;
}

const fingerprint = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 16);

function gcm(key: Buffer, plain: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

function ungcm(key: Buffer, text: string, aad: string): Buffer {
  const b = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

async function atomicJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, path);
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

async function instanceKek(config: WorkspaceDataConfig): Promise<{ id: string; key: Buffer }> {
  const creds = await config.credentials?.();
  if (creds === undefined)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'encryption at rest needs XO_CREDENTIALS_KEY (the instance key) to be configured');
  const key = Buffer.from(hkdfSync('sha256', creds.masterKey, Buffer.alloc(0), Buffer.from('xo-at-rest-kek-v1'), 32));
  return { id: `instance:${fingerprint(key)}`, key };
}

const customerKeyPath = (root: string, orgId: string) => join(orgDir(root, orgId), 'keys', 'customer-key.json');
const dataKeyPath = (root: string, workspaceId: string) => join(root, workspaceId, 'keys', 'data-keys.json');

/** The organization's own key, opened, when it has one installed. `revoked` when a data key names a customer key that is gone. */
async function customerKek(config: WorkspaceDataConfig, orgId: string | undefined): Promise<{ id: string; key: Buffer } | undefined> {
  if (orgId === undefined) return undefined;
  const f = await readJson<CustomerKeyFile>(customerKeyPath(config.dataRootDir, orgId));
  if (f === undefined) return undefined;
  const inst = await instanceKek(config);
  const key = ungcm(inst.key, f.sealed, `customer-key\u0000${orgId}`);
  return { id: `customer:${f.keyId}`, key };
}

/** A workspace's data keys. Cheap to build: everything is read again on each call, so a rotation or revocation elsewhere is seen at once. */
export class WorkspaceKeyring implements DataKeyring {
  private readonly opened = new Map<string, { kek: string; key: DataKey }>();
  constructor(
    private readonly workspace: WorkspaceRecord,
    private readonly config: WorkspaceDataConfig,
  ) {}

  private get path(): string {
    return dataKeyPath(this.config.dataRootDir, this.workspace.workspaceId);
  }

  /** The key-encryption key new data keys are wrapped with: the organization's own when it has one, else the instance's. */
  private async currentKek(): Promise<{ id: string; key: Buffer }> {
    const own = await customerKek(this.config, this.workspace.orgId);
    if (own !== undefined) return own;
    // an organization that revoked its key gets no new data keys under anything else until it supplies a key again
    if (this.workspace.orgId !== undefined && (await readJson(revokedPath(this.config.dataRootDir, this.workspace.orgId))) !== undefined)
      throw new StorageError(ErrorCode.ENCRYPTION_KEY_REVOKED, "the organization's key was revoked");
    return instanceKek(this.config);
  }

  private async kekById(id: string): Promise<Buffer | undefined> {
    if (id.startsWith('instance:')) {
      const k = await instanceKek(this.config);
      return k.id === id ? k.key : undefined;
    }
    const c = await customerKek(this.config, this.workspace.orgId);
    return c !== undefined && c.id === id ? c.key : undefined;
  }

  private async file(): Promise<DataKeyFile> {
    const f = await readJson<DataKeyFile>(this.path);
    if (f !== undefined) return f;
    const kek = await this.currentKek();
    const id = `dk_${randomBytes(8).toString('hex')}`;
    const created: DataKeyFile = {
      schema: 'xo.data-keys.v1',
      active: id,
      keys: [
        {
          id,
          wrapped: gcm(kek.key, randomBytes(32), `${this.workspace.workspaceId}\u0000${id}`),
          kek: kek.id,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    try {
      await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 });
      await writeFile(this.path, JSON.stringify(created, null, 2), { flag: 'wx', mode: 0o600 });
      return created;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      return (await readJson<DataKeyFile>(this.path))!; // another request made it first
    }
  }

  async byId(id: string): Promise<DataKey | undefined> {
    const f = await this.file();
    const w = f.keys.find((k) => k.id === id);
    if (w === undefined) return undefined;
    const kek = await this.kekById(w.kek);
    if (kek === undefined) {
      this.opened.delete(id);
      return undefined; // revoked: the key that wraps it is gone
    }
    const cached = this.opened.get(id);
    if (cached !== undefined && cached.kek === w.kek) return cached.key;
    const key = { id, key: ungcm(kek, w.wrapped, `${this.workspace.workspaceId}\u0000${id}`) };
    this.opened.set(id, { kek: w.kek, key });
    return key;
  }

  async active(): Promise<DataKey> {
    const f = await this.file();
    const k = await this.byId(f.active);
    if (k === undefined)
      throw new StorageError(
        ErrorCode.ENCRYPTION_KEY_REVOKED,
        "this workspace's data key cannot be opened: the organization's key was revoked",
      );
    return k;
  }

  /** A new active data key; earlier ones stay so what they sealed can still be read (and resealed). */
  async rotate(): Promise<string> {
    await this.active(); // refuses when revoked
    const f = await this.file();
    const kek = await this.currentKek();
    const id = `dk_${randomBytes(8).toString('hex')}`;
    const next: DataKeyFile = {
      ...f,
      active: id,
      keys: [
        ...f.keys,
        {
          id,
          wrapped: gcm(kek.key, randomBytes(32), `${this.workspace.workspaceId}\u0000${id}`),
          kek: kek.id,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    await atomicJson(this.path, next);
    return id;
  }

  /** The key-encryption keys this workspace's data keys are wrapped by (ids). */
  async wrappedBy(): Promise<ReadonlySet<string>> {
    const f = await readJson<DataKeyFile>(this.path);
    return new Set((f?.keys ?? []).map((k) => k.kek));
  }

  /** Wraps every data key again under `to` (after the organization installs or replaces its key). `from` opens the old wrapping. */
  async rewrap(from: ReadonlyMap<string, Buffer>, to: { readonly id: string; readonly key: Buffer }): Promise<number> {
    const f = await readJson<DataKeyFile>(this.path);
    if (f === undefined) return 0;
    let n = 0;
    const keys = f.keys.map((w) => {
      if (w.kek === to.id) return w;
      const old = from.get(w.kek);
      if (old === undefined)
        throw new StorageError(ErrorCode.ENCRYPTION_KEY_REVOKED, `data key ${w.id} is wrapped by a key that is not available`);
      const aad = `${this.workspace.workspaceId}\u0000${w.id}`;
      n++;
      return { ...w, wrapped: gcm(to.key, ungcm(old, w.wrapped, aad), aad), kek: to.id };
    });
    await atomicJson(this.path, { ...f, keys });
    this.opened.clear();
    return n;
  }

  /** Drops data keys no blob is sealed under any more (after a reseal), keeping the active one. */
  async retire(inUse: ReadonlySet<string>): Promise<number> {
    const f = await this.file();
    const keys = f.keys.filter((k) => k.id === f.active || inUse.has(k.id));
    await atomicJson(this.path, { ...f, keys });
    return f.keys.length - keys.length;
  }

  async describe(): Promise<{ readonly active: string; readonly keys: number; readonly wrappedBy: string; readonly readable: boolean }> {
    const f = await this.file();
    const active = f.keys.find((k) => k.id === f.active)!;
    return { active: f.active, keys: f.keys.length, wrappedBy: active.kek, readable: (await this.byId(f.active)) !== undefined };
  }
}

const keyrings = new Map<string, WorkspaceKeyring>();
export function workspaceKeyring(workspace: WorkspaceRecord, config: WorkspaceDataConfig): WorkspaceKeyring {
  const k = `${config.dataRootDir}\u0000${workspace.workspaceId}`;
  let r = keyrings.get(k);
  if (r === undefined) keyrings.set(k, (r = new WorkspaceKeyring(workspace, config)));
  return r;
}

/** A sealed store for one area of a workspace (what `workspace-context` hands out when encryption is on). */
export function sealedStore(workspace: WorkspaceRecord, config: WorkspaceDataConfig, area: SealedArea): SealedBlobStore {
  const ring = workspaceKeyring(workspace, config);
  return new SealedBlobStore(join(config.dataRootDir, workspace.workspaceId, area), async () => ring, `${workspace.workspaceId}/${area}`);
}

// ---- the organization's own key ------------------------------------------------------------------------------------------------

export interface OrgKeyStatus {
  readonly mode: 'instance' | 'customer';
  readonly keyId?: string;
  readonly installedAt?: string;
  readonly revokedAt?: string;
}

const revokedPath = (root: string, orgId: string) => join(orgDir(root, orgId), 'keys', 'customer-key-revoked.json');

export async function orgKeyStatus(config: WorkspaceDataConfig, orgId: string): Promise<OrgKeyStatus> {
  const f = await readJson<CustomerKeyFile>(customerKeyPath(config.dataRootDir, orgId));
  if (f !== undefined) return { mode: 'customer', keyId: f.keyId, installedAt: f.installedAt };
  const r = await readJson<{ keyId: string; revokedAt: string }>(revokedPath(config.dataRootDir, orgId));
  return r !== undefined ? { mode: 'customer', keyId: r.keyId, revokedAt: r.revokedAt } : { mode: 'instance' };
}

export function parseCustomerKey(v: unknown): Buffer {
  if (typeof v !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"key" must be a 256-bit key, base64 or hex');
  const t = v.trim();
  const b = /^[0-9a-fA-F]{64}$/.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
  if (b.length !== 32) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"key" must be exactly 32 bytes (256 bits), base64 or hex');
  if (b.every((x) => x === b[0])) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"key" must be random, not a repeated byte');
  return b;
}

/**
 * Installs (or replaces) the organization's own key and wraps every data key of its workspaces under it. Supplying a key the
 * organization revoked earlier (the same key: its fingerprint matches) restores access.
 */
export async function installCustomerKey(
  config: WorkspaceDataConfig,
  orgId: string,
  workspaces: readonly WorkspaceRecord[],
  key: Buffer,
  by: string,
): Promise<{ readonly keyId: string; readonly rewrapped: number; readonly restored: boolean }> {
  const inst = await instanceKek(config);
  const previous = await customerKek(config, orgId);
  const revoked = await readJson<{ keyId: string }>(revokedPath(config.dataRootDir, orgId));
  const keyId = fingerprint(key);
  const from = new Map<string, Buffer>([[inst.id, inst.key]]);
  if (previous !== undefined) from.set(previous.id, previous.key);
  // the same key coming back after a revocation opens what it wrapped
  if (revoked !== undefined && revoked.keyId === keyId) from.set(`customer:${keyId}`, key);
  // every data key must open with what we hold before anything changes: a different key cannot "restore" a revoked one
  for (const w of workspaces)
    for (const kek of await workspaceKeyring(w, config).wrappedBy())
      if (kek !== `customer:${keyId}` && !from.has(kek))
        throw new StorageError(
          ErrorCode.ENCRYPTION_KEY_REVOKED,
          'this is not the key the organization revoked: supply that key to restore access (nothing was changed)',
        );
  let rewrapped = 0;
  for (const w of workspaces) rewrapped += await workspaceKeyring(w, config).rewrap(from, { id: `customer:${keyId}`, key });
  const file: CustomerKeyFile = {
    schema: 'xo.customer-key.v1',
    keyId,
    sealed: gcm(inst.key, key, `customer-key\u0000${orgId}`),
    installedAt: new Date().toISOString(),
    installedBy: by,
  };
  await atomicJson(customerKeyPath(config.dataRootDir, orgId), file);
  await rm(revokedPath(config.dataRootDir, orgId), { force: true });
  return { keyId, rewrapped, restored: revoked !== undefined && revoked.keyId === keyId };
}

/** Revokes the organization's key: it is destroyed here, and every workspace of the organization is unreadable until it is supplied again. */
export async function revokeCustomerKey(
  config: WorkspaceDataConfig,
  orgId: string,
): Promise<{ readonly keyId: string; readonly revokedAt: string }> {
  const f = await readJson<CustomerKeyFile>(customerKeyPath(config.dataRootDir, orgId));
  if (f === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this organization has no key of its own to revoke');
  const revokedAt = new Date().toISOString();
  await atomicJson(revokedPath(config.dataRootDir, orgId), { keyId: f.keyId, revokedAt });
  await rm(customerKeyPath(config.dataRootDir, orgId), { force: true });
  return { keyId: f.keyId, revokedAt };
}

/** Rotates every workspace's data key and reseals what it holds under the new one; then retires the old keys. */
export async function rotateDataKeys(
  config: WorkspaceDataConfig,
  workspaces: readonly WorkspaceRecord[],
): Promise<{ readonly workspaces: number; readonly resealed: number; readonly retired: number }> {
  let resealed = 0;
  let retired = 0;
  for (const w of workspaces) {
    const ring = workspaceKeyring(w, config);
    const active = await ring.rotate();
    for (const area of SEALED_AREAS) {
      const dir = join(config.dataRootDir, w.workspaceId, area);
      if ((await stat(dir).catch(() => undefined)) === undefined) continue;
      resealed += (await sealedStore(w, config, area).reseal()).resealed;
    }
    retired += await ring.retire(new Set([active]));
  }
  return { workspaces: workspaces.length, resealed, retired };
}

/** True when the organization revoked its key and has not supplied it again: its workspaces are locked. */
export async function orgLocked(config: WorkspaceDataConfig, orgId: string | undefined): Promise<boolean> {
  if (orgId === undefined || config.encryption !== 'on') return false;
  const revoked = await stat(revokedPath(config.dataRootDir, orgId)).catch(() => undefined);
  if (revoked === undefined) return false;
  return (await stat(customerKeyPath(config.dataRootDir, orgId)).catch(() => undefined)) === undefined;
}
