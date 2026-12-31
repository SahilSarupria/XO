/**
 * S15 — an organisation's export and import through the API, at any size.
 *
 * The export is a tar stream (`xo.organization-export.v2`) produced while it downloads: nothing is assembled in memory and no
 * copy of the data is left on disk (a copy would sit outside the encryption at rest, S4). Each file of the organisation is an
 * entry named by its number (`f/000000001`), streamed and hashed as it goes; the last entry, `manifest.json`, lists every
 * entry's path in the organisation, size and SHA-256. An archive cut short has no manifest and is refused on import.
 *
 * The import reads the upload as it arrives, writing each entry to a staging folder and hashing it, then checks the manifest
 * (every entry present, sizes and digests equal, no path that leaves its root, the organisation and its workspaces not already
 * here) before anything is restored. A refused import leaves nothing behind.
 *
 * What is exported is what the v1 JSON export held: the organisation's record and audit log (not its invites, whose digests are
 * secrets), each workspace's record and files (sealed areas opened, data keys left out), and each knowledge base through its
 * verified copy.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ErrorCode, XoError } from '@xo/errors';
import { copyKnowledge, FsKnowledgeStore, isKnowledgeStoreEmpty } from '@xo/knowledge-base';
import { isSealed } from '@xo/storage';
import { isValidOrgId, orgDir, type OrganizationRecord } from '../organizations/organization.js';
import { SEALED_AREAS, sealedStore, type SealedArea } from '../protection/encryption.js';
import { workspaceKnowledgeStore } from '../routes/knowledge-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export const ARCHIVE_SCHEMA = 'xo.organization-export.v2';

export interface ManifestEntry {
  readonly entry: string;
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export interface ArchiveManifest {
  readonly schema: typeof ARCHIVE_SCHEMA;
  readonly orgId: string;
  readonly exportedAt: string;
  readonly workspaces: readonly string[];
  readonly files: readonly ManifestEntry[];
  readonly totalBytes: number;
}

// ---- tar (POSIX ustar), only what the archive needs ------------------------------------------------------------------------

const BLOCK = 512;
const MAX_ENTRY = 8 ** 11 - 1; // 8 GiB less a byte: the ustar size field

function octal(n: number, width: number): string {
  return `${n.toString(8).padStart(width - 1, '0')}\0`;
}

function tarHeader(name: string, size: number, mtime: number): Buffer {
  if (Buffer.byteLength(name) > 99) throw new Error('tar entry name too long');
  if (size > MAX_ENTRY) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'one file is larger than an archive entry carries (8 GiB)');
  const h = Buffer.alloc(BLOCK, 0);
  h.write(name, 0, 'utf8');
  h.write(octal(0o600, 8), 100);
  h.write(octal(0, 8), 108);
  h.write(octal(0, 8), 116);
  h.write(octal(size, 12), 124);
  h.write(octal(Math.floor(mtime / 1000), 12), 136);
  h.write('        ', 148);
  h.write('0', 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

const padding = (size: number): Buffer => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK, 0);

// ---- what the organisation holds -------------------------------------------------------------------------------------------

async function filesUnder(root: string, skip: (rel: string) => boolean = () => false): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      const rel = relative(root, p).split(sep).join('/');
      if (skip(rel)) continue;
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.push(rel);
    }
  }
  await walk(root);
  return out.sort();
}

/** One thing to put in the archive: its path there, and either a file to stream or bytes already in hand. */
type Item = { readonly path: string; readonly file: string } | { readonly path: string; readonly bytes: Buffer };

async function* itemsOf(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  org: OrganizationRecord,
  workspaces: readonly WorkspaceRecord[],
  cleanup: string[],
): AsyncGenerator<Item> {
  const od = orgDir(dataConfig.dataRootDir, org.orgId);
  for (const rel of await filesUnder(od, (r) => r.startsWith('invites') || r.startsWith('knowledge.sqlite')))
    yield { path: `org/${rel}`, file: join(od, rel) };
  for (const w of workspaces) {
    yield { path: `workspaces/${w.workspaceId}/record.json`, bytes: Buffer.from(JSON.stringify(w)) };
    const wd = join(dataConfig.dataRootDir, w.workspaceId);
    for (const rel of await filesUnder(
      wd,
      (r) => r === 'keys' || r.startsWith('keys/') || r === 'compile-cache' || r.startsWith('compile-cache/'),
    )) {
      const area = rel.split('/')[0] as SealedArea;
      const path = `workspaces/${w.workspaceId}/data/${rel}`;
      if ((SEALED_AREAS as readonly string[]).includes(area)) {
        // S4: a sealed file is exported opened (the archive is restored under the other instance's own keys)
        const head = Buffer.alloc(16);
        const fh = await open(join(wd, rel), 'r');
        try {
          await fh.read(head, 0, 16, 0);
        } finally {
          await fh.close();
        }
        if (isSealed(head)) {
          const opened = await sealedStore(w, dataConfig, area).get(rel.slice(area.length + 1));
          if (!opened.ok) throw opened.error;
          yield { path, bytes: Buffer.from(opened.value) };
          continue;
        }
      }
      yield { path, file: join(wd, rel) };
    }
    const source = await workspaceKnowledgeStore(w, dataConfig);
    if (!(await isKnowledgeStoreEmpty(source))) {
      const tmp = await mkdtemp(join(tmpdir(), 'xo-export-kb-'));
      cleanup.push(tmp);
      await copyKnowledge(source, await FsKnowledgeStore.open(tmp, w.workspaceId));
      for (const rel of await filesUnder(tmp)) yield { path: `workspaces/${w.workspaceId}/knowledge/${rel}`, file: join(tmp, rel) };
    }
  }
  void workspaceStore;
}

/**
 * The organisation as a tar stream, produced while it is read. `onDone` is told the manifest once the last byte is out (for the
 * audit record: counts and sizes only).
 */
export function organizationArchiveStream(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  org: OrganizationRecord,
  workspaces: readonly WorkspaceRecord[],
  onDone?: (m: ArchiveManifest) => void | Promise<void>,
): Readable {
  async function* gen(): AsyncGenerator<Buffer> {
    const cleanup: string[] = [];
    const files: ManifestEntry[] = [];
    let total = 0;
    try {
      let n = 0;
      for await (const item of itemsOf(dataConfig, workspaceStore, org, workspaces, cleanup)) {
        const entry = `f/${String(++n).padStart(9, '0')}`;
        const hash = createHash('sha256');
        if ('bytes' in item) {
          yield tarHeader(entry, item.bytes.length, Date.now());
          hash.update(item.bytes);
          yield item.bytes;
          yield padding(item.bytes.length);
          files.push({ entry, path: item.path, size: item.bytes.length, sha256: hash.digest('hex') });
          total += item.bytes.length;
          continue;
        }
        const fh = await open(item.file, 'r');
        try {
          const { size, mtimeMs } = await fh.stat();
          yield tarHeader(entry, size, mtimeMs);
          // exactly the size the header promised: a file that grows while it is read is cut at that size; one that shrinks stops
          // the export (the archive is then refused on import: it has no manifest)
          let left = size;
          const buf = Buffer.alloc(1024 * 1024);
          while (left > 0) {
            const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, left), size - left);
            if (bytesRead === 0) throw new Error(`a file changed while it was exported: ${item.path}`);
            const chunk = Buffer.from(buf.subarray(0, bytesRead));
            hash.update(chunk);
            left -= bytesRead;
            yield chunk;
          }
          yield padding(size);
          files.push({ entry, path: item.path, size, sha256: hash.digest('hex') });
          total += size;
        } finally {
          await fh.close();
        }
      }
      const manifest: ArchiveManifest = {
        schema: ARCHIVE_SCHEMA,
        orgId: org.orgId,
        exportedAt: new Date().toISOString(),
        workspaces: workspaces.map((w) => w.workspaceId).sort(),
        files,
        totalBytes: total,
      };
      const m = Buffer.from(JSON.stringify(manifest));
      yield tarHeader('manifest.json', m.length, Date.now());
      yield m;
      yield padding(m.length);
      yield Buffer.alloc(BLOCK * 2, 0);
      await onDone?.(manifest);
    } finally {
      for (const d of cleanup) await rm(d, { recursive: true, force: true });
    }
  }
  return Readable.from(gen(), { objectMode: false });
}

// ---- import ------------------------------------------------------------------------------------------------------------------

const ENTRY = /^f\/\d{9}$/;

/** Reads a tar stream into `staging` (`<staging>/<n>` per entry), hashing each; returns the manifest and what was read. */
export async function stageArchive(
  input: AsyncIterable<Buffer | Uint8Array | string>,
  staging: string,
  maxBytes: number,
): Promise<{ manifest: ArchiveManifest; read: Map<string, { size: number; sha256: string }> }> {
  await mkdir(staging, { recursive: true, mode: 0o700 });
  const read = new Map<string, { size: number; sha256: string }>();
  let manifestBytes: Buffer | undefined;
  let pending = Buffer.alloc(0);
  let seen = 0;
  let cur:
    | {
        name: string;
        left: number;
        pad: number;
        hash: ReturnType<typeof createHash>;
        out?: ReturnType<typeof createWriteStream>;
        mem?: Buffer[];
      }
    | undefined;
  let ended = false;
  const bad = (why: string) => new XoError(ErrorCode.INVALID_ARGUMENT, `not an organisation archive: ${why}`);
  const writeOut = (out: ReturnType<typeof createWriteStream>, b: Buffer) =>
    new Promise<void>((res, rej) => {
      out.write(b, (e) => (e ? rej(e) : res()));
    });
  for await (const raw of input) {
    const chunk = typeof raw === 'string' ? Buffer.from(raw) : Buffer.from(raw);
    seen += chunk.length;
    if (seen > maxBytes)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `the archive is larger than this instance accepts (${maxBytes} bytes)`);
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    for (;;) {
      if (ended) {
        pending = Buffer.alloc(0);
        break;
      }
      if (cur !== undefined && cur.left > 0) {
        if (pending.length === 0) break;
        const take = pending.subarray(0, Math.min(pending.length, cur.left));
        pending = pending.subarray(take.length);
        cur.left -= take.length;
        cur.hash.update(take);
        if (cur.out !== undefined) await writeOut(cur.out, Buffer.from(take));
        else cur.mem!.push(Buffer.from(take));
        if (cur.left > 0) break;
      }
      if (cur !== undefined && cur.left === 0) {
        if (pending.length < cur.pad) break;
        pending = pending.subarray(cur.pad);
        const done = cur;
        const sha256 = done.hash.digest('hex');
        if (done.out !== undefined) await new Promise<void>((res, rej) => done.out!.end((e?: Error | null) => (e ? rej(e) : res())));
        if (done.name === 'manifest.json') manifestBytes = Buffer.concat(done.mem ?? []);
        else read.set(done.name, { size: done.out!.bytesWritten, sha256 });
        cur = undefined;
      }
      if (pending.length < BLOCK) break;
      const h = pending.subarray(0, BLOCK);
      pending = pending.subarray(BLOCK);
      if (h.every((b) => b === 0)) {
        ended = true;
        continue;
      }
      if (h.subarray(257, 262).toString('latin1') !== 'ustar') throw bad('an entry is not a tar entry');
      let sum = 0;
      for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
      if (sum !== parseInt(h.subarray(148, 156).toString('latin1').replace(/\0.*$/, '').trim(), 8)) throw bad('an entry header is damaged');
      const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
      const size = parseInt(h.subarray(124, 136).toString('latin1').replace(/\0.*$/, '').trim(), 8);
      if (h[156] !== 0x30 && h[156] !== 0) throw bad(`entry "${name}" is not a plain file`);
      if (!ENTRY.test(name) && name !== 'manifest.json') throw bad(`unexpected entry "${name}"`);
      if (!Number.isFinite(size) || size < 0) throw bad('an entry has no size');
      if (read.has(name) || (name === 'manifest.json' && manifestBytes !== undefined)) throw bad(`entry "${name}" appears twice`);
      if (name === 'manifest.json' && size > 256 * 1024 * 1024) throw bad('the manifest is too large');
      cur = {
        name,
        left: size,
        pad: (BLOCK - (size % BLOCK)) % BLOCK,
        hash: createHash('sha256'),
        ...(name === 'manifest.json' ? { mem: [] } : { out: createWriteStream(join(staging, name.slice(2)), { mode: 0o600 }) }),
      };
    }
  }
  if (cur !== undefined) throw bad('the archive ends inside an entry');
  if (manifestBytes === undefined) throw bad('it has no manifest (it was cut short)');
  let manifest: ArchiveManifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8')) as ArchiveManifest;
  } catch {
    throw bad('its manifest cannot be read');
  }
  return { manifest, read };
}

function checkManifest(m: ArchiveManifest, read: ReadonlyMap<string, { size: number; sha256: string }>): void {
  const bad = (why: string) => new XoError(ErrorCode.INVALID_ARGUMENT, `the archive does not check out: ${why}`);
  if (m.schema !== ARCHIVE_SCHEMA || !isValidOrgId(m.orgId) || !Array.isArray(m.files) || !Array.isArray(m.workspaces))
    throw bad('not an organisation export');
  if (m.files.length !== read.size) throw bad(`the manifest lists ${m.files.length} files and the archive holds ${read.size}`);
  const paths = new Set<string>();
  for (const f of m.files) {
    const got = read.get(f.entry);
    if (got === undefined) throw bad(`${f.entry} is missing`);
    if (got.size !== f.size || got.sha256 !== f.sha256) throw bad(`${f.path} does not match its digest`);
    if (typeof f.path !== 'string' || f.path.includes('..') || f.path.startsWith('/') || f.path.includes('\\') || f.path.includes('\0'))
      throw bad('a path leaves its root');
    if (!/^(org\/|workspaces\/[^/]+\/(record\.json$|data\/|knowledge\/))/.test(f.path)) throw bad(`unexpected path ${f.path}`);
    if (paths.has(f.path)) throw bad(`${f.path} appears twice`);
    paths.add(f.path);
  }
  for (const id of m.workspaces) if (!paths.has(`workspaces/${id}/record.json`)) throw bad(`workspace ${id} has no record`);
}

/**
 * Restores a staged archive. Refused, with nothing written, when the organisation or one of its workspaces already exists here.
 * `allowed` decides whether the person importing may (given the archived organisation record).
 */
export async function importStagedArchive(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  staging: string,
  m: ArchiveManifest,
  read: ReadonlyMap<string, { size: number; sha256: string }>,
  allowed: (org: OrganizationRecord | undefined) => boolean,
): Promise<{ readonly orgId: string; readonly workspaces: number; readonly files: number; readonly bytes: number }> {
  checkManifest(m, read);
  const fileOf = (f: ManifestEntry) => join(staging, f.entry.slice(2));
  const recordEntry = m.files.find((f) => f.path === 'org/organization.json');
  const org = recordEntry !== undefined ? (JSON.parse(await readFile(fileOf(recordEntry), 'utf8')) as OrganizationRecord) : undefined;
  if (org !== undefined && org.orgId !== m.orgId) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the archive names two organisations');
  if (!allowed(org))
    throw new XoError(
      ErrorCode.RUNTIME_PERMISSION_DENIED,
      'only an owner of the exported organisation, or the instance operator, can import it',
    );
  if ((await stat(orgDir(dataConfig.dataRootDir, m.orgId)).catch(() => undefined)) !== undefined)
    throw new XoError(ErrorCode.ALREADY_EXISTS, 'this organisation already exists here');
  const records: WorkspaceRecord[] = [];
  for (const id of m.workspaces) {
    const f = m.files.find((x) => x.path === `workspaces/${id}/record.json`)!;
    const record = JSON.parse(await readFile(fileOf(f), 'utf8')) as WorkspaceRecord;
    if (record.workspaceId !== id) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a workspace record does not match its place');
    if ((await workspaceStore.get(id)).ok) throw new XoError(ErrorCode.ALREADY_EXISTS, `workspace ${id} already exists here`);
    records.push(record);
  }
  if (workspaceStore.restore === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this workspace store cannot restore');
  const place = async (f: ManifestEntry, target: string) => {
    await mkdir(dirname(target), { recursive: true });
    // a rename where it can (same volume), a copy otherwise
    await rename(fileOf(f), target).catch(async () => {
      await pipeline(createReadStream(fileOf(f)), createWriteStream(target, { mode: 0o600 }));
    });
  };
  for (const f of m.files.filter((x) => x.path.startsWith('org/')))
    await place(f, join(orgDir(dataConfig.dataRootDir, m.orgId), f.path.slice(4)));
  for (const record of records) {
    const pre = `workspaces/${record.workspaceId}/`;
    const restored = await workspaceStore.restore(record);
    if (!restored.ok) throw restored.error;
    for (const f of m.files.filter((x) => x.path.startsWith(`${pre}data/`)))
      await place(f, join(dataConfig.dataRootDir, record.workspaceId, f.path.slice(`${pre}data/`.length)));
    const kb = m.files.filter((x) => x.path.startsWith(`${pre}knowledge/`));
    if (kb.length > 0) {
      const tmp = await mkdtemp(join(tmpdir(), 'xo-import-kb-'));
      try {
        for (const f of kb) await place(f, join(tmp, f.path.slice(`${pre}knowledge/`.length)));
        await copyKnowledge(await FsKnowledgeStore.open(tmp, record.workspaceId), await workspaceKnowledgeStore(record, dataConfig));
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
  }
  return { orgId: m.orgId, workspaces: records.length, files: m.files.length, bytes: m.totalBytes };
}

/** A staging folder on the data volume (so restoring is a rename), removed by the caller. */
export async function newStaging(dataRootDir: string): Promise<string> {
  const d = join(dataRootDir, '_instance', 'imports', `imp_${randomBytes(12).toString('hex')}`);
  await mkdir(d, { recursive: true, mode: 0o700 });
  return d;
}

export function importMaxBytes(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env['XO_ORG_IMPORT_MAX_GB'] ?? '').trim();
  if (raw === '') return 100 * 1024 ** 3;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 10_000) throw new Error(`XO_ORG_IMPORT_MAX_GB must be a positive number of GB (got "${raw}")`);
  return Math.floor(n * 1024 ** 3);
}
