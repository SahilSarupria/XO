/**
 * P-5 — backups off the machine, and the drill that proves one restores.
 *
 * `pushBackup` takes a live backup (the instance keeps running), encrypts it when a key is given, uploads it to the object store as
 * `backups/<instanceId>/<stamp>.tar.gz[.xoenc]` with a small JSON sidecar, and keeps the newest `keep` (default 14). `restoreDrill`
 * downloads the newest one, decrypts it, verifies the archive against its manifest, restores it into a scratch folder, opens the
 * restored instance, and compares what it finds with the manifest. Both write their outcome to `<data>/_ops/` so `/metrics` and an
 * alert can see how old the last good backup and the last good drill are.
 *
 * Encryption (`XO_BACKUP_ENCRYPTION_KEY`, 32 bytes base64): AES-256-GCM in 1 MiB chunks, each with its own nonce and tag; the chunk
 * index and a final-chunk flag are authenticated, so reordering, cutting or appending is detected. Keep the key away from the store:
 * a backup in a bucket is only as private as the key.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackup, restoreBackup, verifyBackup, directoryUsage } from './backup.js';
import { readInstance } from './metadata.js';
import type { ObjectStore } from './object-store.js';

const MAGIC = Buffer.from('XOENC1\n');
const CHUNK = 1024 * 1024;

export class OffsiteError extends Error {}

export function parseBackupKey(raw: string | undefined): Buffer | undefined {
  const v = (raw ?? '').trim();
  if (v === '') return undefined;
  const k = Buffer.from(v, 'base64');
  if (k.length !== 32) throw new OffsiteError('XO_BACKUP_ENCRYPTION_KEY must be 32 bytes, base64 (for example: openssl rand -base64 32)');
  return k;
}

const aad = (prefix: Buffer, i: number, final: boolean) => {
  const b = Buffer.alloc(prefix.length + 5);
  prefix.copy(b);
  b.writeUInt32BE(i, prefix.length);
  b[prefix.length + 4] = final ? 1 : 0;
  return b;
};
const nonce = (prefix: Buffer, i: number) => {
  const n = Buffer.alloc(12);
  prefix.copy(n, 0, 0, 8);
  n.writeUInt32BE(i, 8);
  return n;
};

export async function sealFile(input: string, output: string, key: Buffer): Promise<void> {
  const size = (await stat(input)).size;
  const prefix = randomBytes(8);
  const out = await open(output, 'wx', 0o600);
  try {
    await out.write(Buffer.concat([MAGIC, prefix]));
    const inp = await open(input, 'r');
    try {
      const chunks = Math.max(1, Math.ceil(size / CHUNK));
      const buf = Buffer.alloc(CHUNK);
      for (let i = 0; i < chunks; i++) {
        const { bytesRead } = await inp.read(buf, 0, CHUNK, i * CHUNK);
        const c = createCipheriv('aes-256-gcm', key, nonce(prefix, i));
        c.setAAD(aad(prefix, i, i === chunks - 1));
        const ct = Buffer.concat([c.update(buf.subarray(0, bytesRead)), c.final()]);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(ct.length);
        await out.write(Buffer.concat([len, ct, c.getAuthTag()]));
      }
    } finally {
      await inp.close();
    }
  } finally {
    await out.close();
  }
}

export async function openSealedFile(input: string, output: string, key: Buffer): Promise<void> {
  const inp = await open(input, 'r');
  const out = await open(output, 'wx', 0o600);
  try {
    const head = Buffer.alloc(MAGIC.length + 8);
    await inp.read(head, 0, head.length, 0);
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new OffsiteError('this is not an encrypted XO backup');
    const prefix = head.subarray(MAGIC.length);
    let pos = head.length;
    const size = (await inp.stat()).size;
    for (let i = 0; ; i++) {
      const len = Buffer.alloc(4);
      if ((await inp.read(len, 0, 4, pos)).bytesRead !== 4) throw new OffsiteError('the encrypted backup is cut short');
      const n = len.readUInt32BE();
      if (n > CHUNK + 64) throw new OffsiteError('the encrypted backup is damaged');
      const ct = Buffer.alloc(n);
      const tag = Buffer.alloc(16);
      if ((await inp.read(ct, 0, n, pos + 4)).bytesRead !== n || (await inp.read(tag, 0, 16, pos + 4 + n)).bytesRead !== 16)
        throw new OffsiteError('the encrypted backup is cut short');
      pos += 4 + n + 16;
      const final = pos === size;
      const d = createDecipheriv('aes-256-gcm', key, nonce(prefix, i));
      d.setAAD(aad(prefix, i, final));
      d.setAuthTag(tag);
      let pt: Buffer;
      try {
        pt = Buffer.concat([d.update(ct), d.final()]);
      } catch {
        throw new OffsiteError(
          final
            ? 'the backup does not decrypt with this key, or was changed'
            : 'the backup does not decrypt with this key, or was changed or cut',
        );
      }
      await out.write(pt);
      if (final) break;
    }
  } catch (e) {
    await out.close();
    await rm(output, { force: true });
    throw e;
  } finally {
    await inp.close().catch(() => undefined);
    await out.close().catch(() => undefined);
  }
}

async function sha256OfFile(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const c of createReadStream(file)) h.update(c as Buffer);
  return h.digest('hex');
}

export interface BackupSidecar {
  readonly format: 'xo-offsite/1';
  readonly instanceId: string;
  readonly createdAt: string;
  readonly archiveSha256: string;
  readonly archiveBytes: number;
  readonly files: number;
  readonly encrypted: boolean;
}

export interface OpsStatus {
  readonly at: string;
  readonly ok: boolean;
  readonly key?: string;
  readonly message?: string;
  readonly durationMs?: number;
}

const OPS_DIR = '_ops';
export async function readOpsStatus(
  dataDir: string,
  name: 'offsite-backup' | 'restore-drill',
): Promise<{ last?: OpsStatus; lastOk?: OpsStatus }> {
  try {
    return JSON.parse(await readFile(join(dataDir, OPS_DIR, `${name}.json`), 'utf8')) as { last?: OpsStatus; lastOk?: OpsStatus };
  } catch {
    return {};
  }
}
/** The same, synchronously, for a metrics scrape. */
export function readOpsStatusSync(dataDir: string, name: 'offsite-backup' | 'restore-drill'): { last?: OpsStatus; lastOk?: OpsStatus } {
  try {
    return JSON.parse(readFileSync(join(dataDir, OPS_DIR, `${name}.json`), 'utf8')) as { last?: OpsStatus; lastOk?: OpsStatus };
  } catch {
    return {};
  }
}
async function writeOpsStatus(dataDir: string, name: 'offsite-backup' | 'restore-drill', s: OpsStatus): Promise<void> {
  const prev = await readOpsStatus(dataDir, name);
  await mkdir(join(dataDir, OPS_DIR), { recursive: true, mode: 0o700 });
  await writeFile(join(dataDir, OPS_DIR, `${name}.json`), JSON.stringify({ last: s, lastOk: s.ok ? s : prev.lastOk }, null, 2), {
    mode: 0o600,
  });
}

export interface PushOptions {
  readonly dataDir: string;
  readonly store: ObjectStore;
  readonly xoVersion: string;
  readonly encryptionKey?: Buffer;
  readonly keep?: number;
  readonly now?: () => Date;
}

export interface PushResult {
  readonly key: string;
  readonly archiveBytes: number;
  readonly files: number;
  readonly encrypted: boolean;
  readonly pruned: readonly string[];
}

const stampOf = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');

export async function pushBackup(o: PushOptions): Promise<PushResult> {
  const started = Date.now();
  const now = (o.now ?? (() => new Date()))();
  const meta = await readInstance(o.dataDir);
  if (meta === undefined) throw new OffsiteError(`${o.dataDir} is not an XO instance`);
  const scratch = await mkdtemp(join(tmpdir(), 'xo-offsite-'));
  try {
    const archive = join(scratch, 'backup.tar.gz');
    const b = await createBackup({ dataDir: o.dataDir, outFile: archive, xoVersion: o.xoVersion, live: true, now: () => now });
    let upload = archive;
    if (o.encryptionKey !== undefined) {
      upload = join(scratch, 'backup.tar.gz.xoenc');
      await sealFile(archive, upload, o.encryptionKey);
    }
    const base = `backups/${meta.instanceId}/${stampOf(now)}`;
    const key = `${base}.tar.gz${o.encryptionKey !== undefined ? '.xoenc' : ''}`;
    const sidecar: BackupSidecar = {
      format: 'xo-offsite/1',
      instanceId: meta.instanceId,
      createdAt: now.toISOString(),
      archiveSha256: b.archiveSha256,
      archiveBytes: b.archiveBytes,
      files: b.manifest.files.length,
      encrypted: o.encryptionKey !== undefined,
    };
    const sidecarFile = join(scratch, 'sidecar.json');
    await writeFile(sidecarFile, JSON.stringify(sidecar, null, 2));
    await o.store.put(key, upload);
    await o.store.put(`${base}.json`, sidecarFile); // last: a backup without its sidecar is not listed as complete
    const pruned = await prune(o.store, meta.instanceId, o.keep ?? 14);
    await writeOpsStatus(o.dataDir, 'offsite-backup', { at: now.toISOString(), ok: true, key, durationMs: Date.now() - started });
    return { key, archiveBytes: b.archiveBytes, files: b.manifest.files.length, encrypted: sidecar.encrypted, pruned };
  } catch (e) {
    await writeOpsStatus(o.dataDir, 'offsite-backup', {
      at: now.toISOString(),
      ok: false,
      message: (e as Error).message.slice(0, 300),
      durationMs: Date.now() - started,
    }).catch(() => undefined);
    throw e;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Complete backups (archive and sidecar both present), oldest first. */
export async function listOffsiteBackups(
  store: ObjectStore,
  instanceId?: string,
): Promise<{ key: string; sidecarKey: string; createdAt: string; size: number }[]> {
  const objects = await store.list(instanceId !== undefined ? `backups/${instanceId}/` : 'backups/');
  const sidecars = new Set(objects.filter((x) => x.key.endsWith('.json')).map((x) => x.key));
  return objects
    .filter((x) => /\.tar\.gz(\.xoenc)?$/.test(x.key))
    .map((x) => ({ x, sidecarKey: x.key.replace(/\.tar\.gz(\.xoenc)?$/, '.json') }))
    .filter(({ sidecarKey }) => sidecars.has(sidecarKey))
    .map(({ x, sidecarKey }) => ({ key: x.key, sidecarKey, createdAt: /(\d{8}T\d{6}Z)/.exec(x.key)?.[1] ?? '', size: x.size }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.key.localeCompare(b.key));
}

async function prune(store: ObjectStore, instanceId: string, keep: number): Promise<string[]> {
  if (keep < 1) return [];
  const all = await listOffsiteBackups(store, instanceId);
  const drop = all.slice(0, Math.max(0, all.length - keep));
  for (const d of drop) {
    await store.delete(d.key);
    await store.delete(d.sidecarKey);
  }
  return drop.map((d) => d.key);
}

export interface DrillOptions {
  readonly store: ObjectStore;
  readonly encryptionKey?: Buffer;
  readonly instanceId?: string;
  /** Where to record the outcome (the live instance's data folder); optional for a drill run elsewhere. */
  readonly recordIn?: string;
  /** Refuse a newest backup older than this (default 48 hours): a drill of a stale backup proves the wrong thing. */
  readonly maxAgeHours?: number;
  readonly now?: () => Date;
}

export interface DrillReport {
  readonly ok: boolean;
  readonly key?: string;
  readonly ageHours?: number;
  readonly files?: number;
  readonly bytes?: number;
  readonly durationMs: number;
  readonly problems: readonly string[];
}

export async function restoreDrill(o: DrillOptions): Promise<DrillReport> {
  const started = Date.now();
  const now = (o.now ?? (() => new Date()))();
  const problems: string[] = [];
  const scratch = await mkdtemp(join(tmpdir(), 'xo-drill-'));
  let key: string | undefined;
  let ageHours: number | undefined;
  let files: number | undefined;
  let bytes: number | undefined;
  try {
    const all = await listOffsiteBackups(o.store, o.instanceId);
    const newest = all.at(-1);
    if (newest === undefined) problems.push('there is no complete backup in the store');
    else {
      key = newest.key;
      const created = Date.parse(newest.createdAt.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'));
      ageHours = Math.round(((now.getTime() - created) / 3_600_000) * 10) / 10;
      if (ageHours > (o.maxAgeHours ?? 48)) problems.push(`the newest backup is ${ageHours} hours old`);
      const sidecarFile = join(scratch, 'sidecar.json');
      await o.store.get(newest.sidecarKey, sidecarFile);
      const sidecar = JSON.parse(await readFile(sidecarFile, 'utf8')) as BackupSidecar;
      const downloaded = join(scratch, 'download');
      await o.store.get(newest.key, downloaded);
      let archive = downloaded;
      if (sidecar.encrypted) {
        if (o.encryptionKey === undefined) throw new OffsiteError('the backup is encrypted and no XO_BACKUP_ENCRYPTION_KEY was given');
        archive = join(scratch, 'backup.tar.gz');
        await openSealedFile(downloaded, archive, o.encryptionKey);
      }
      if ((await sha256OfFile(archive)) !== sidecar.archiveSha256)
        problems.push('the archive is not the one that was uploaded (checksum differs)');
      const v = await verifyBackup(archive);
      if (!v.ok || v.manifest === undefined) problems.push(...v.problems.map((p) => `verification: ${p}`));
      else {
        const target = join(scratch, 'restored');
        await restoreBackup({ file: archive, dataDir: target });
        const meta = await readInstance(target);
        if (meta === undefined) problems.push('the restored folder does not open as an XO instance');
        else if (meta.instanceId !== sidecar.instanceId) problems.push('the restored instance is a different instance');
        const usage = await directoryUsage(target);
        files = usage.files;
        bytes = usage.bytes;
        if (usage.files < v.manifest.files.length)
          problems.push(`restored ${usage.files} files, the manifest lists ${v.manifest.files.length}`);
      }
    }
  } catch (e) {
    problems.push((e as Error).message.slice(0, 300));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  const report: DrillReport = {
    ok: problems.length === 0,
    ...(key !== undefined ? { key } : {}),
    ...(ageHours !== undefined ? { ageHours } : {}),
    ...(files !== undefined ? { files } : {}),
    ...(bytes !== undefined ? { bytes } : {}),
    durationMs: Date.now() - started,
    problems,
  };
  if (o.recordIn !== undefined)
    await writeOpsStatus(o.recordIn, 'restore-drill', {
      at: now.toISOString(),
      ok: report.ok,
      ...(key !== undefined ? { key } : {}),
      ...(problems.length > 0 ? { message: problems.join('; ').slice(0, 300) } : {}),
      durationMs: report.durationMs,
    });
  return report;
}
