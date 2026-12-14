import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { PassThrough, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { acquireInstanceLock, type InstanceLock, type LockOptions } from './lock.js';
import { InstanceError, LATEST_SCHEMA_VERSION, LOCK_FILE, readInstance } from './metadata.js';
import { END_OF_ARCHIVE, entryHeader, padding, readTar, TarError, type TarEntryHeader } from './tar.js';

/**
 * UW-17 — instance backups. One `.tar.gz` holds the whole data directory under `data/`, a header first (`xo-backup/BACKUP.json`:
 * which instance, which schema) and a manifest last (`xo-backup/MANIFEST.json`: every file with its size and SHA-256). A restore
 * checks the whole archive against its manifest BEFORE it writes anything, and checks each file again as it writes it.
 *
 * The secrets key is not in the backup (it never lives in the data directory), so a backup restores only where that key is provided.
 *
 * O8 — a live backup is taken from a snapshot of the running instance: every file is hard-linked into a staging folder inside the
 * data directory in one pass (a file XO replaces by renaming keeps its old content in the link; a file XO appends to is copied
 * up to the length it had then), and every SQLite database is copied through SQLite itself (`VACUUM INTO`), so each file is as
 * it was at the snapshot and a database is never torn. An incremental backup names the backup before it (by its SHA-256) and
 * holds only the files that changed since; its manifest still lists the whole state, so a restore from the chain gives exactly
 * what a full backup taken at the same moment would.
 */
export const BACKUP_FORMAT = 'xo-backup/1';
const HEADER_PATH = 'xo-backup/BACKUP.json';
const MANIFEST_PATH = 'xo-backup/MANIFEST.json';
const MAX_META_BYTES = 64 * 1024 * 1024;

export interface BackupHeader {
  readonly format: typeof BACKUP_FORMAT;
  readonly instanceId: string;
  readonly schemaVersion: number;
  readonly createdAt: string;
  readonly xoVersion: string;
  /**
   * `stopped`: taken while nothing else held the instance. `snapshot` (O8): taken while it ran, from a point-in-time snapshot.
   * `live`: an older live backup, copied file by file while the instance ran.
   */
  readonly consistency: 'stopped' | 'live' | 'snapshot';
  /** O8: `incremental` holds only what changed since `base`; absent means full. */
  readonly kind?: 'full' | 'incremental';
  readonly base?: { readonly archiveSha256: string; readonly createdAt: string };
}

export interface BackupFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
  /** O8: the file's modification time when it was backed up (how the next incremental backup sees it unchanged). */
  readonly mtimeMs?: number;
  /** O8: unchanged since the base backup, so its content is there and not in this archive. */
  readonly inBase?: true;
}

export interface BackupManifest extends BackupHeader {
  readonly directories: readonly string[];
  readonly files: readonly BackupFile[];
  readonly totalBytes: number;
}

export class BackupError extends Error {}

/** Every path in an archive must be one of ours, relative, and free of anything that could escape the folder it is restored into. */
export function safeArchivePath(p: string): boolean {
  if (p.length === 0 || p.length > 4096 || p.includes('\0') || p.includes('\\') || p.startsWith('/')) return false;
  if (!(p.startsWith('data/') || p === 'data' || p === HEADER_PATH || p === MANIFEST_PATH)) return false;
  return p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

async function walk(root: string): Promise<{ dirs: string[]; files: { rel: string; size: number; mode: number; mtime: Date }[] }> {
  const dirs: string[] = [];
  const files: { rel: string; size: number; mode: number; mtime: Date }[] = [];
  const visit = async (rel: string) => {
    const names = (await readdir(join(root, rel))).sort();
    for (const name of names) {
      const r = rel === '' ? name : `${rel}/${name}`;
      if (r === LOCK_FILE || /\.\d+\.tmp$/.test(name) || name.startsWith(SNAPSHOT_PREFIX)) continue;
      const s = await lstat(join(root, r));
      if (s.isSymbolicLink())
        throw new BackupError(`${join(root, r)} is a symbolic link; the data directory must hold only files and folders`);
      if (s.isDirectory()) {
        dirs.push(r);
        await visit(r);
      } else if (s.isFile()) files.push({ rel: r, size: s.size, mode: s.mode, mtime: s.mtime });
      else throw new BackupError(`${join(root, r)} is not a regular file or folder`);
    }
  };
  await visit('');
  return { dirs, files };
}

const SNAPSHOT_PREFIX = '.xo-snapshot-';
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');

async function isSqlite(p: string): Promise<boolean> {
  const fh = await open(p, 'r').catch(() => undefined);
  if (fh === undefined) return false;
  try {
    const b = Buffer.alloc(16);
    const { bytesRead } = await fh.read(b, 0, 16, 0);
    return bytesRead === 16 && b.equals(SQLITE_MAGIC);
  } finally {
    await fh.close();
  }
}

interface SnapshotFile {
  readonly rel: string;
  readonly size: number;
  readonly mode: number;
  readonly mtime: Date;
}

/**
 * O8: a point-in-time snapshot of a running instance's data directory, inside it (so hard links stay on one file system). Files
 * are linked in one pass; SQLite databases are copied by SQLite (their -wal and -shm files are folded into the copy). Each
 * file's size and modification time are taken at the snapshot: a later append is not read, and a file changed in place is
 * caught when it is copied.
 */
async function takeSnapshot(
  dataDir: string,
): Promise<{ root: string; dirs: string[]; files: SnapshotFile[]; cleanup: () => Promise<void> }> {
  const root = join(dataDir, `${SNAPSHOT_PREFIX}${randomBytes(6).toString('hex')}`);
  const cleanup = () => rm(root, { recursive: true, force: true });
  try {
    const { dirs, files } = await walk(dataDir);
    await mkdir(root, { mode: 0o700 });
    for (const d of dirs) await mkdir(join(root, d), { recursive: true, mode: 0o700 });
    const all = new Set(files.map((f) => f.rel));
    const out: SnapshotFile[] = [];
    type Db = { exec(sql: string): void; close(): void };
    let DatabaseSync: (new (p: string, o: { readOnly: boolean }) => Db) | undefined;
    for (const f of files) {
      const companion = /^(.*)-(wal|shm|journal)$/.exec(f.rel);
      if (companion !== null && all.has(companion[1]!)) continue; // folded into the database's own copy
      const src = join(dataDir, f.rel);
      const dest = join(root, f.rel);
      if (await isSqlite(src)) {
        // Node's built-in SQLite, loaded only when a database is there
        const moduleName = 'node:sqlite';
        DatabaseSync ??= (createRequire(import.meta.url)(moduleName) as { DatabaseSync: NonNullable<typeof DatabaseSync> }).DatabaseSync;
        const db = new DatabaseSync(src, { readOnly: true });
        try {
          db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
        } finally {
          db.close();
        }
      } else if (f.size <= SMALL_FILE) {
        // a small file (settings, records XO rewrites whole): read until two looks agree, so the copy is one state it had
        if (!(await stableCopy(src, dest))) continue; // removed since the walk
      } else {
        // a large file (journals and logs XO appends to): linked, and read up to the length it has now
        try {
          await link(src, dest);
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (code === 'ENOENT') continue; // removed since the walk
          await copyFile(src, dest); // a file system without hard links: a copy, checked like any other below
        }
      }
      const st = await lstat(dest);
      out.push({ rel: f.rel, size: st.size, mode: f.mode, mtime: st.mtime });
    }
    return { root, dirs, files: out, cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

const SMALL_FILE = 4 * 1024 * 1024;

/** Copies a file whose size and modification time are the same before and after it is read (up to 10 tries). */
async function stableCopy(src: string, dest: string): Promise<boolean> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const before = await lstat(src).catch(() => undefined);
    if (before === undefined) return false;
    let body: Buffer;
    try {
      body = await readFile(src);
    } catch {
      return false;
    }
    const after = await lstat(src).catch(() => undefined);
    if (after === undefined) return false;
    if (after.size === before.size && after.mtimeMs === before.mtimeMs && after.ino === before.ino && body.length === after.size) {
      await writeFile(dest, body, { mode: 0o600 });
      await utimes(dest, after.atime, after.mtime);
      return true;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new BackupError(`${src} kept changing while it was being backed up; take the backup again`);
}

async function exists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

export interface CreateBackupOptions {
  readonly dataDir: string;
  readonly outFile: string;
  readonly xoVersion: string;
  readonly now?: () => Date;
  /**
   * Back up while the instance runs, from a point-in-time snapshot (O8). Without it, a running instance is refused (the lock is
   * held) so the copy is consistent.
   */
  readonly live?: boolean;
  /** O8: the backup before this one (full or incremental); only what changed since it is stored. */
  readonly base?: string;
  readonly lock?: Omit<LockOptions, 'purpose'>;
}

export interface BackupResult {
  readonly file: string;
  readonly manifest: BackupManifest;
  readonly archiveSha256: string;
  readonly archiveBytes: number;
}

export async function createBackup(opts: CreateBackupOptions): Promise<BackupResult> {
  const meta = await readInstance(opts.dataDir);
  if (meta === undefined) throw new InstanceError(`${opts.dataDir} is not an XO instance`);
  if (await exists(opts.outFile)) throw new BackupError(`${opts.outFile} already exists; choose another name`);
  const outResolved = opts.outFile;
  if (outResolved.startsWith(opts.dataDir.replace(/[\\/]+$/, '') + sep))
    throw new BackupError('the backup file must be outside the data directory');
  // O8: the base this backup builds on, checked whole first
  let base: { sha256: string; createdAt: string; files: Map<string, BackupFile> } | undefined;
  if (opts.base !== undefined) {
    const v = await verifyBackup(opts.base);
    if (!v.ok || v.manifest === undefined) throw new BackupError(`the base backup failed verification: ${v.problems.join('; ')}`);
    if (v.manifest.instanceId !== meta.instanceId) throw new BackupError('the base backup is of another instance');
    base = {
      sha256: await fileSha256(opts.base),
      createdAt: v.manifest.createdAt,
      files: new Map(v.manifest.files.map((f) => [f.path, f])),
    };
  }
  let lock: InstanceLock | undefined;
  if (opts.live !== true) lock = await acquireInstanceLock(opts.dataDir, { ...opts.lock, purpose: 'backup' });
  const partial = `${opts.outFile}.partial`;
  let snapshot: Awaited<ReturnType<typeof takeSnapshot>> | undefined;
  try {
    const now = (opts.now ?? (() => new Date()))();
    const header: BackupHeader = {
      format: BACKUP_FORMAT,
      instanceId: meta.instanceId,
      schemaVersion: meta.schemaVersion,
      createdAt: now.toISOString(),
      xoVersion: opts.xoVersion,
      consistency: opts.live === true ? 'snapshot' : 'stopped',
      ...(base !== undefined
        ? { kind: 'incremental' as const, base: { archiveSha256: base.sha256, createdAt: base.createdAt } }
        : { kind: 'full' as const }),
    };
    if (opts.live === true) snapshot = await takeSnapshot(opts.dataDir);
    const source = snapshot?.root ?? opts.dataDir;
    const { dirs, files } = snapshot ?? (await walk(opts.dataDir));
    await mkdir(dirname(opts.outFile), { recursive: true });
    const gzip = createGzip({ level: 6 });
    const archiveHash = createHash('sha256');
    let archiveBytes = 0;
    const tap = new Transform({
      transform(chunk: Buffer, _e, cb) {
        archiveHash.update(chunk);
        archiveBytes += chunk.length;
        cb(null, chunk);
      },
    });
    const done = pipeline(gzip, tap, createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
    const write = async (b: Buffer) => {
      if (!gzip.write(b)) await new Promise<void>((r) => gzip.once('drain', r));
    };
    const addBuffer = async (path: string, body: Buffer) => {
      await write(entryHeader({ path, type: 'file', size: body.length, mode: 0o600, mtime: now }));
      await write(body);
      await write(Buffer.alloc(padding(body.length)));
    };

    await addBuffer(HEADER_PATH, Buffer.from(`${JSON.stringify(header, null, 2)}\n`));
    await write(entryHeader({ path: 'data', type: 'directory', size: 0, mode: 0o700, mtime: now }));
    for (const d of dirs) await write(entryHeader({ path: `data/${d}`, type: 'directory', size: 0, mode: 0o700, mtime: now }));
    const manifestFiles: BackupFile[] = [];
    let totalBytes = 0;
    for (const f of files) {
      const mtimeMs = Math.round(f.mtime.getTime());
      // O8: unchanged since the base (same size, same modification time): its content is in the base
      const before = base?.files.get(`data/${f.rel}`);
      if (before !== undefined && before.size === f.size && before.mtimeMs === mtimeMs) {
        manifestFiles.push({ path: before.path, size: before.size, sha256: before.sha256, mtimeMs, inBase: true });
        totalBytes += f.size;
        continue;
      }
      await write(entryHeader({ path: `data/${f.rel}`, type: 'file', size: f.size, mode: f.mode & 0o777, mtime: f.mtime }));
      const hash = createHash('sha256');
      let read = 0;
      for await (const chunk of createReadStream(join(source, f.rel), { end: f.size > 0 ? f.size - 1 : 0 })) {
        const b = chunk as Buffer;
        const piece = f.size === 0 ? Buffer.alloc(0) : b.subarray(0, Math.min(b.length, f.size - read));
        read += piece.length;
        hash.update(piece);
        await write(piece);
        if (read >= f.size) break;
      }
      if (read !== f.size)
        throw new BackupError(`${f.rel} changed size while it was being backed up; take the backup with the instance stopped`);
      if (snapshot !== undefined) {
        // appended to since the snapshot: the copy is the prefix it had then. Rewritten in place: not a state it ever had whole.
        const after = await lstat(join(source, f.rel));
        if (Math.round(after.mtimeMs) !== mtimeMs && after.size <= f.size)
          throw new BackupError(`${f.rel} was rewritten in place while it was being backed up; take the backup again`);
      }
      await write(Buffer.alloc(padding(f.size)));
      manifestFiles.push({ path: `data/${f.rel}`, size: f.size, sha256: hash.digest('hex'), mtimeMs });
      totalBytes += f.size;
    }
    const manifest: BackupManifest = {
      ...header,
      directories: ['data', ...dirs.map((d) => `data/${d}`)],
      files: manifestFiles,
      totalBytes,
    };
    await addBuffer(MANIFEST_PATH, Buffer.from(`${JSON.stringify(manifest)}\n`));
    await write(END_OF_ARCHIVE);
    gzip.end();
    await done;
    await rename(partial, opts.outFile);
    return { file: opts.outFile, manifest, archiveSha256: archiveHash.digest('hex'), archiveBytes };
  } catch (cause) {
    await rm(partial, { force: true });
    throw cause;
  } finally {
    await snapshot?.cleanup();
    await lock?.release();
  }
}

async function fileSha256(p: string): Promise<string> {
  const h = createHash('sha256');
  for await (const c of createReadStream(p)) h.update(c as Buffer);
  return h.digest('hex');
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly header?: BackupHeader;
  readonly manifest?: BackupManifest;
  readonly problems: readonly string[];
}

/** Reads the whole archive and checks it against its manifest: every file present, the right size, the right hash, nothing extra. */
export async function verifyBackup(file: string): Promise<VerifyResult> {
  const problems: string[] = [];
  const seen = new Map<string, { size: number; sha256: string }>();
  const dirsSeen = new Set<string>();
  let headerText = '';
  let manifestText = '';
  try {
    await readTar(createReadStream(file).pipe(createGunzip()), (entry: TarEntryHeader) => {
      if (!safeArchivePath(entry.path)) {
        problems.push(`unsafe or unexpected path in the archive: ${JSON.stringify(entry.path.slice(0, 200))}`);
        return undefined;
      }
      if (entry.type === 'directory') {
        dirsSeen.add(entry.path);
        return undefined;
      }
      if (
        seen.has(entry.path) ||
        (entry.path === HEADER_PATH && headerText !== '') ||
        (entry.path === MANIFEST_PATH && manifestText !== '')
      ) {
        problems.push(`${entry.path} appears twice`);
      }
      if (entry.path === HEADER_PATH || entry.path === MANIFEST_PATH) {
        if (entry.size > MAX_META_BYTES) {
          problems.push(`${entry.path} is too large`);
          return undefined;
        }
        const parts: Buffer[] = [];
        return {
          write: (c) => void parts.push(c),
          end: () => {
            if (entry.path === HEADER_PATH) headerText = Buffer.concat(parts).toString('utf8');
            else manifestText = Buffer.concat(parts).toString('utf8');
          },
        };
      }
      const hash = createHash('sha256');
      let size = 0;
      return {
        write: (c) => {
          size += c.length;
          hash.update(c);
        },
        end: () => void seen.set(entry.path, { size, sha256: hash.digest('hex') }),
      };
    });
  } catch (cause) {
    const message =
      cause instanceof TarError
        ? cause.message
        : cause instanceof Error
          ? `cannot read the archive: ${cause.message}`
          : 'cannot read the archive';
    return { ok: false, problems: [...problems, message] };
  }
  let header: BackupHeader | undefined;
  let manifest: BackupManifest | undefined;
  try {
    header = JSON.parse(headerText) as BackupHeader;
  } catch {
    problems.push('the archive has no readable backup header (is it an XO backup?)');
  }
  try {
    manifest = JSON.parse(manifestText) as BackupManifest;
  } catch {
    problems.push('the archive has no readable manifest (it may be truncated)');
  }
  if (header !== undefined && header.format !== BACKUP_FORMAT) problems.push(`unknown backup format "${String(header.format)}"`);
  if (header !== undefined && manifest !== undefined) {
    for (const k of ['instanceId', 'schemaVersion', 'createdAt'] as const)
      if (header[k] !== manifest[k]) problems.push(`the header and manifest disagree on ${k}`);
    const listed = new Set<string>();
    for (const f of manifest.files) {
      listed.add(f.path);
      if (f.inBase === true) {
        // O8: in the base backup, not here
        if (header.kind !== 'incremental') problems.push(`${f.path} is said to be in a base, but this is not an incremental backup`);
        if (seen.has(f.path)) problems.push(`${f.path} is said to be in the base but is also here`);
        continue;
      }
      const got = seen.get(f.path);
      if (got === undefined) problems.push(`${f.path} is listed but missing`);
      else if (got.size !== f.size || got.sha256 !== f.sha256)
        problems.push(`${f.path} does not match its recorded hash (the archive was altered or damaged)`);
    }
    for (const p of seen.keys()) if (!listed.has(p)) problems.push(`${p} is in the archive but not in the manifest`);
    for (const d of manifest.directories) if (!dirsSeen.has(d)) problems.push(`folder ${d} is listed but missing`);
  }
  return {
    ok: problems.length === 0,
    ...(header !== undefined ? { header } : {}),
    ...(manifest !== undefined ? { manifest } : {}),
    problems,
  };
}

export interface RestoreOptions {
  readonly file: string;
  /** O8: when `file` is incremental, the backups it builds on, oldest (the full one) first. */
  readonly bases?: readonly string[];
  readonly dataDir: string;
  /** Replace a non-empty data directory. The old one is moved aside (never deleted) and its new location reported. */
  readonly force?: boolean;
  readonly now?: () => Date;
  readonly latestSchemaVersion?: number;
  readonly lock?: Omit<LockOptions, 'purpose'>;
}

export interface RestoreResult {
  readonly header: BackupHeader;
  readonly files: number;
  readonly bytes: number;
  /** Where the directory that was replaced now is (only with `force`). */
  readonly replacedDirMovedTo?: string;
}

export async function restoreBackup(opts: RestoreOptions): Promise<RestoreResult> {
  // every backup of the chain is checked whole, and each must name the one before it, before anything is written
  const chain = [...(opts.bases ?? []), opts.file];
  const checked: { file: string; header: BackupHeader; manifest: BackupManifest }[] = [];
  for (const [i, file] of chain.entries()) {
    const v = await verifyBackup(file);
    if (!v.ok || v.header === undefined || v.manifest === undefined)
      throw new BackupError(`the backup ${file} failed verification; nothing was written:\n  - ${v.problems.join('\n  - ')}`);
    if (i === 0 && v.header.kind === 'incremental')
      throw new BackupError(`${file} is an incremental backup: give the backups it builds on (the full one first); nothing was written`);
    if (i > 0) {
      const prev = checked[i - 1]!;
      if (v.header.kind !== 'incremental' || v.header.base?.archiveSha256 !== (await fileSha256(prev.file)))
        throw new BackupError(`${file} does not build on ${prev.file}; nothing was written`);
      if (v.header.instanceId !== prev.header.instanceId) throw new BackupError(`${file} is of another instance; nothing was written`);
    }
    checked.push({ file, header: v.header, manifest: v.manifest });
  }
  const last = checked[checked.length - 1]!;
  const latest = opts.latestSchemaVersion ?? LATEST_SCHEMA_VERSION;
  if (last.header.schemaVersion > latest) {
    throw new BackupError(
      `the backup is at schema ${last.header.schemaVersion}, newer than this XO understands (${latest}); restore it with a newer XO`,
    );
  }
  const stamp = (opts.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, '-');
  const target = opts.dataDir.replace(/[\\/]+$/, '');
  let movedTo: string | undefined;
  if (await exists(target)) {
    const entries = await readdir(target);
    if (entries.length > 0) {
      if (opts.force !== true)
        throw new BackupError(`${target} is not empty; restore into an empty folder, or pass --force to move it aside first`);
      // Refuses while the instance runs; the lock moves aside with the folder and is removed there.
      await acquireInstanceLock(target, { ...opts.lock, purpose: 'restore' });
      movedTo = `${target}.replaced-${stamp}`;
      await rename(target, movedTo);
      await rm(join(movedTo, LOCK_FILE), { force: true });
    } else await rm(target, { recursive: true });
  }
  const staging = `${target}.restoring-${stamp}`;
  await mkdir(staging, { recursive: true, mode: 0o700 });
  // what the newest backup says the instance held: each file is taken from the newest backup that carries it
  const wanted = new Map(last.manifest.files.map((f) => [f.path, f]));
  let files = 0;
  let bytes = 0;
  try {
    for (const d of last.manifest.directories) {
      const rel = d === 'data' ? '' : d.slice('data/'.length);
      await mkdir(rel === '' ? staging : join(staging, ...rel.split('/')), { recursive: true, mode: 0o700 });
    }
    for (const c of [...checked].reverse()) {
      const here = new Map(c.manifest.files.filter((f) => f.inBase !== true).map((f) => [f.path, f]));
      await readTar(createReadStream(c.file).pipe(createGunzip()), async (entry) => {
        if (!safeArchivePath(entry.path)) throw new BackupError(`unsafe path ${entry.path}`);
        if (!entry.path.startsWith('data') || entry.type === 'directory') return undefined;
        const want = wanted.get(entry.path);
        const mine = here.get(entry.path);
        if (mine === undefined) throw new BackupError(`${entry.path} appeared that verification did not see`);
        if (want === undefined || want.sha256 !== mine.sha256) return undefined; // not what the instance held at the end
        const rel = entry.path.slice('data/'.length);
        const dest = join(staging, ...rel.split('/'));
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        const out = createWriteStream(dest, { flags: 'wx', mode: (entry.mode & 0o700) | 0o600 });
        const hash = createHash('sha256');
        const pass = new PassThrough();
        const written = pipeline(pass, out);
        return {
          write: async (chunk) => {
            hash.update(chunk);
            if (!pass.write(chunk)) await new Promise<void>((r) => pass.once('drain', r));
          },
          end: async () => {
            pass.end();
            await written;
            if (hash.digest('hex') !== want.sha256) throw new BackupError(`${entry.path} changed between verification and restore`);
            wanted.delete(entry.path);
            files++;
            bytes += want.size;
          },
        };
      });
    }
    if (wanted.size > 0)
      throw new BackupError(
        `${wanted.size} file(s) are in no backup of the chain (first: ${[...wanted.keys()][0]}); give every base backup`,
      );
    if ((await readInstance(staging)) === undefined)
      throw new BackupError('the backup holds no instance.json; it is not an instance backup');
    await rename(staging, target);
  } catch (cause) {
    await rm(staging, { recursive: true, force: true });
    if (movedTo !== undefined && !(await exists(target))) await rename(movedTo, target).catch(() => undefined);
    throw cause;
  }
  return { header: last.header, files, bytes, ...(movedTo !== undefined ? { replacedDirMovedTo: movedTo } : {}) };
}

/** Files and bytes under a directory (for status and erasure receipts). */
export async function directoryUsage(dir: string): Promise<{ readonly files: number; readonly bytes: number }> {
  let files = 0;
  let bytes = 0;
  const visit = async (p: string) => {
    let s;
    try {
      s = await lstat(p);
    } catch {
      return;
    }
    if (s.isDirectory()) for (const n of await readdir(p)) await visit(join(p, n));
    else {
      files++;
      bytes += s.size;
    }
  };
  await visit(dir);
  return { files, bytes };
}
