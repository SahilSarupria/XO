/**
 * UW-12a — reading a connected local folder for a workspace source connection.
 *
 * Read-only, bounded and scope-guarded, built on Environment Intelligence's filesystem scope guard (`resolveRoot`, `resolveInside`):
 *   - the approved root is the REAL path (a symlinked root cannot widen what is read) and must lie inside one of the operator's
 *     allowed roots (`XO_SOURCE_FOLDER_ROOTS`); with none configured, folders cannot be connected at all;
 *   - symbolic links are never followed, at any depth; hard-linked files and special files are skipped;
 *   - secret stores and credential-looking files (EI's lists) are never listed or read, only counted;
 *   - a file is opened with O_NOFOLLOW, checked to be a regular file of the size it was listed at, and (where the platform shows it)
 *     its open descriptor is proven to point inside the root, so a file swapped for a link between listing and reading is refused;
 *   - listing is bounded in files, depth and bytes, and says when it stopped early.
 *
 * Windows has no O_NOFOLLOW. There, a file is read with a path-checked fallback (`readFolderItemPathChecked`): every path component is
 * checked not to be a link, the file is opened, its identity (volume and file index) must equal what was found just before opening,
 * and its real path is checked to lie inside the root again after the read. That is weaker than O_NOFOLLOW (a swap between the last
 * check and the open is narrowed, not closed), so it is used only where the flag does not exist.
 *
 * Nothing is ever written, moved or deleted in the folder.
 */
import { constants } from 'node:fs';
import { lstat, open, readdir, readlink, realpath } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { EXCLUDED_DIRECTORY_NAMES, SENSITIVE_FILE_PATTERNS, isInside, resolveInside, resolveRoot } from '@xo/environment-intelligence';

export interface FolderLimits {
  readonly maxFiles: number;
  readonly maxDepth: number;
  /** A single file larger than this is listed as too large and never read. */
  readonly maxFileBytes: number;
  /** All listed files together. */
  readonly maxTotalBytes: number;
}

/** K15: a large shared drive (tens of thousands of files, deep folders) syncs in full. The operator can change each (`folderLimitsFrom`). */
export const DEFAULT_FOLDER_LIMITS: FolderLimits = Object.freeze({
  maxFiles: 50_000,
  maxDepth: 16,
  maxFileBytes: 50 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024 * 1024,
});

/**
 * K15: the limits from the environment: `XO_SYNC_MAX_FILES`, `XO_SYNC_MAX_DEPTH`, `XO_SYNC_MAX_FILE_MB`, `XO_SYNC_MAX_TOTAL_GB`
 * (each a whole number; anything else is refused at start-up by the settings check, and ignored here).
 */
export function folderLimitsFrom(env: Readonly<Record<string, string | undefined>>): FolderLimits {
  const n = (k: string, min: number, max: number): number | undefined => {
    const v = (env[k] ?? '').trim();
    if (!/^\d+$/.test(v)) return undefined;
    const x = Number(v);
    return x >= min && x <= max ? x : undefined;
  };
  const mb = n('XO_SYNC_MAX_FILE_MB', 1, 2048);
  const gb = n('XO_SYNC_MAX_TOTAL_GB', 1, 10_000);
  return {
    maxFiles: n('XO_SYNC_MAX_FILES', 1, 1_000_000) ?? DEFAULT_FOLDER_LIMITS.maxFiles,
    maxDepth: n('XO_SYNC_MAX_DEPTH', 1, 64) ?? DEFAULT_FOLDER_LIMITS.maxDepth,
    maxFileBytes: mb !== undefined ? mb * 1024 * 1024 : DEFAULT_FOLDER_LIMITS.maxFileBytes,
    maxTotalBytes: gb !== undefined ? gb * 1024 * 1024 * 1024 : DEFAULT_FOLDER_LIMITS.maxTotalBytes,
  };
}

export interface FolderItem {
  /** Path relative to the root, `/`-separated. */
  readonly key: string;
  readonly name: string;
  /** Lower case, with the dot (`.xlsx`). */
  readonly extension: string;
  readonly sizeBytes: number;
  readonly modifiedAt: string;
  /** Cloud drives: the provider's id for the file (opaque; never shown). */
  readonly ref?: string;
  /** Agent: the digest the agent computed (verified against the bytes when they arrive). */
  readonly digestSha256?: string;
}

export type FolderSkipReason =
  | 'unsupported_format'
  | 'hidden'
  | 'sensitive_name'
  | 'excluded_directory'
  | 'symlink_not_followed'
  | 'not_regular_file'
  | 'hard_linked_file'
  | 'too_large'
  | 'too_deep'
  | 'unreadable'
  /** Cloud drives: a shortcut to another place (like a link, never followed). */
  | 'shortcut_not_followed'
  /** Cloud drives: a native document with no export XO reads (Slides, Forms, Drawings…). */
  | 'native_not_exportable';

export interface FolderListing {
  readonly items: readonly FolderItem[];
  /** How many entries were skipped, by reason. Names of skipped entries are never reported. */
  readonly skipped: Readonly<Partial<Record<FolderSkipReason, number>>>;
  /** Set when a limit stopped the listing early: what was listed is a prefix, so absence of an item proves nothing. */
  readonly truncated?: 'max_files' | 'max_total_bytes';
  /**
   * Phase 1.1: the listing shows a window of an append-only source (a mailbox since a date), so an item it does not show was not
   * removed. The sync keeps what it holds.
   */
  readonly window?: true;
}

export type FolderErrorCode =
  | 'root_not_allowed'
  | 'root_invalid'
  | 'root_unavailable'
  | 'outside_scope'
  | 'item_changed'
  | 'item_missing'
  /** Cloud drives: the provider could not be reached, or answered with an error. */
  | 'remote_unavailable'
  /** Cloud drives: the credential is not active or lacks the read capability. */
  | 'credential_unusable'
  /** Agent: the bytes for a listed file were not uploaded, or do not match their digest. */
  | 'not_staged';

/**
 * UW-12a part 2 — the one port every kind of connection reads through: local folders, cloud drives and the local agent. A sync
 * never knows which it has.
 */
export interface SourceReader {
  /** What is there now (bounded; says when it stopped early). Throws FolderError when the source itself is unusable. */
  list(): Promise<FolderListing>;
  /** One listed file's bytes. Throws FolderError for that file. */
  read(item: FolderItem): Promise<Uint8Array>;
}

/** A local folder on the instance's machine, re-approved against the allowed roots at every listing. */
export function localFolderReader(
  root: string,
  allowedRoots: readonly string[],
  extensions: ReadonlySet<string>,
  limits: FolderLimits = DEFAULT_FOLDER_LIMITS,
): SourceReader {
  return {
    async list() {
      const real = await approveRoot(root, allowedRoots);
      if (real !== root)
        throw new FolderError('root_invalid', 'the folder now resolves somewhere else (it was moved or replaced by a link)');
      return listFolder(root, extensions, limits);
    },
    read: (item) => readFolderItem(root, item, limits),
  };
}

export class FolderError extends Error {
  constructor(
    readonly code: FolderErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** The approved real root, after checking it against the operator's allowed roots. */
export async function approveRoot(root: string, allowedRoots: readonly string[]): Promise<string> {
  if (allowedRoots.length === 0)
    throw new FolderError('root_not_allowed', 'this instance allows no folders to be connected (the operator sets XO_SOURCE_FOLDER_ROOTS)');
  const r = await resolveRoot(root);
  if (!r.ok)
    throw new FolderError(
      r.error.code === 'EI_SOURCE_UNAVAILABLE' ? 'root_unavailable' : 'root_invalid',
      `the folder cannot be connected: ${r.error.message}`,
    );
  for (const allowed of allowedRoots) {
    let real: string;
    try {
      real = await realpath(allowed);
    } catch {
      continue; // an allowed root that does not exist allows nothing
    }
    if (isInside(real, r.value)) return r.value;
  }
  throw new FolderError('root_not_allowed', 'the folder is not inside a folder this instance allows to be connected');
}

const SENSITIVE = (name: string): boolean => SENSITIVE_FILE_PATTERNS.some((p) => p.test(name));

/** Why a file by this name and size is not taken (the same rules for every kind of connection), or undefined to take it. */
export function fileSkipReason(
  name: string,
  sizeBytes: number,
  extensions: ReadonlySet<string>,
  limits: FolderLimits,
): FolderSkipReason | undefined {
  if (name.startsWith('.') || name.startsWith('~$')) return 'hidden';
  if (SENSITIVE(name)) return 'sensitive_name';
  if (!extensions.has(extname(name).toLowerCase())) return 'unsupported_format';
  if (sizeBytes > limits.maxFileBytes) return 'too_large';
  return undefined;
}

/** Why a folder by this name is not entered, or undefined to enter it. */
export function folderSkipReason(name: string, depth: number, limits: FolderLimits): FolderSkipReason | undefined {
  if (EXCLUDED_DIRECTORY_NAMES.has(name)) return 'excluded_directory';
  if (name.startsWith('.')) return 'hidden';
  if (depth > limits.maxDepth) return 'too_deep';
  return undefined;
}

/**
 * What a person sees when choosing a folder on the instance's machine: the subfolders of an approved folder (names only, never a
 * file's content), how many files in it XO could read, and its parent while that is still inside an allowed root. With no path,
 * the allowed roots themselves. Links are not followed; hidden and excluded folders are not shown.
 */
export async function browseFolders(
  path: string | undefined,
  allowedRoots: readonly string[],
  extensions: ReadonlySet<string>,
  limit = 300,
): Promise<{
  readonly path?: string;
  readonly parent?: string;
  readonly folders: readonly { readonly name: string; readonly path: string }[];
  readonly readableFiles: number;
}> {
  if (path === undefined || path.trim() === '') {
    const roots: { name: string; path: string }[] = [];
    for (const r of allowedRoots) {
      try {
        const real = await realpath(r);
        roots.push({ name: basename(real) || real, path: real });
      } catch {
        // an allowed root that does not exist is not offered
      }
    }
    return { folders: roots, readableFiles: 0 };
  }
  const real = await approveRoot(path.trim(), allowedRoots);
  const entries = await readdir(real, { withFileTypes: true });
  const folders = entries
    .filter((e) => e.isDirectory() && !e.isSymbolicLink() && folderSkipReason(e.name, 0, DEFAULT_FOLDER_LIMITS) === undefined)
    .map((e) => ({ name: e.name, path: join(real, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
  const readableFiles = entries.filter(
    (e) => e.isFile() && fileSkipReason(e.name, 0, extensions, DEFAULT_FOLDER_LIMITS) === undefined,
  ).length;
  const up = join(real, '..');
  let parent: string | undefined;
  if (up !== real)
    try {
      parent = await approveRoot(up, allowedRoots);
    } catch {
      parent = undefined; // above the allowed root: not offered
    }
  return { path: real, ...(parent !== undefined ? { parent } : {}), folders, readableFiles };
}

/** Lists the folder (bounded; never follows a link). `extensions` are the formats the workspace can read. */
export async function listFolder(
  realRoot: string,
  extensions: ReadonlySet<string>,
  limits: FolderLimits = DEFAULT_FOLDER_LIMITS,
): Promise<FolderListing> {
  const items: FolderItem[] = [];
  const skipped: Partial<Record<FolderSkipReason, number>> = {};
  const skip = (r: FolderSkipReason): void => {
    skipped[r] = (skipped[r] ?? 0) + 1;
  };
  let total = 0;
  let truncated: FolderListing['truncated'];
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      skip('unreadable');
      return;
    }
    for (const name of names) {
      if (truncated !== undefined) return;
      const path = join(dir, name);
      const key = rel === '' ? name : `${rel}/${name}`;
      let st;
      try {
        st = await lstat(path);
      } catch {
        skip('unreadable');
        continue;
      }
      if (st.isSymbolicLink()) {
        skip('symlink_not_followed');
        continue;
      }
      if (st.isDirectory()) {
        if (EXCLUDED_DIRECTORY_NAMES.has(name)) skip('excluded_directory');
        else if (name.startsWith('.')) skip('hidden');
        else if (depth + 1 > limits.maxDepth) skip('too_deep');
        else await walk(path, key, depth + 1);
        continue;
      }
      if (!st.isFile()) {
        skip('not_regular_file');
        continue;
      }
      if (name.startsWith('.') || name.startsWith('~$')) {
        skip('hidden'); // dot files and Office lock files
        continue;
      }
      if (SENSITIVE(name)) {
        skip('sensitive_name');
        continue;
      }
      const extension = extname(name).toLowerCase();
      if (!extensions.has(extension)) {
        skip('unsupported_format');
        continue;
      }
      if (st.nlink > 1) {
        skip('hard_linked_file'); // the same bytes reachable from outside the root
        continue;
      }
      if (st.size > limits.maxFileBytes) {
        skip('too_large');
        continue;
      }
      if (items.length >= limits.maxFiles) {
        truncated = 'max_files';
        return;
      }
      if (total + st.size > limits.maxTotalBytes) {
        truncated = 'max_total_bytes';
        return;
      }
      total += st.size;
      items.push({ key, name, extension, sizeBytes: st.size, modifiedAt: st.mtime.toISOString() });
    }
  };
  await walk(realRoot, '', 0);
  return { items, skipped, ...(truncated !== undefined ? { truncated } : {}) };
}

const FILE_FLAGS =
  typeof constants.O_NOFOLLOW === 'number'
    ? constants.O_RDONLY | constants.O_NOFOLLOW | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
    : undefined;

/** Reads one listed file. Refuses anything that is no longer the regular, in-root file of the size it was listed at. */
export async function readFolderItem(
  realRoot: string,
  item: FolderItem,
  limits: FolderLimits = DEFAULT_FOLDER_LIMITS,
): Promise<Uint8Array> {
  if (FILE_FLAGS === undefined) {
    // Windows has no O_NOFOLLOW: use the path-checked fallback there. Any other platform without it stays refused.
    if (process.platform === 'win32') return readFolderItemPathChecked(realRoot, item, limits);
    throw new FolderError('outside_scope', 'this platform cannot open files without following links');
  }
  const inside = await resolveInside(realRoot, item.key);
  if (!inside.ok)
    throw new FolderError(
      inside.error.code === 'EI_SOURCE_UNAVAILABLE' ? 'item_missing' : 'outside_scope',
      `${basename(item.key)} cannot be read: ${inside.error.message}`,
    );
  let fh;
  try {
    fh = await open(inside.value, FILE_FLAGS);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new FolderError('item_missing', `${basename(item.key)} is no longer in the folder`);
    throw new FolderError('outside_scope', `${basename(item.key)} cannot be opened safely (${code ?? 'error'})`);
  }
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.nlink > 1) throw new FolderError('outside_scope', `${basename(item.key)} is not a plain file any more`);
    if (st.size > limits.maxFileBytes) throw new FolderError('item_changed', `${basename(item.key)} grew past the size limit`);
    // Where the platform exposes it, prove the descriptor itself points inside the root (closes the swap-after-check window).
    const fdPath = await readlink(`/proc/self/fd/${fh.fd}`).catch(() => undefined);
    if (fdPath !== undefined && !isInside(realRoot, fdPath))
      throw new FolderError('outside_scope', `${basename(item.key)} resolves outside the folder`);
    const bytes = await fh.readFile();
    if (bytes.length > limits.maxFileBytes) throw new FolderError('item_changed', `${basename(item.key)} grew past the size limit`);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  } finally {
    await fh.close();
  }
}

/**
 * Reads one listed file on a platform without O_NOFOLLOW (Windows). Same refusals as `readFolderItem`, by different means: no path
 * component may be a link (`resolveInside`), the file found by `lstat` must be the very file that is opened (volume and file index,
 * compared as bigints because Windows file indexes exceed 2^53), and its real path must still lie inside the root after the read.
 * A file swapped for a link in the instant between the last check and the open is narrowed, not closed; use a Linux host where that
 * matters. Exported so the fallback is testable on any platform.
 */
export async function readFolderItemPathChecked(
  realRoot: string,
  item: FolderItem,
  limits: FolderLimits = DEFAULT_FOLDER_LIMITS,
): Promise<Uint8Array> {
  const name = basename(item.key);
  const inside = await resolveInside(realRoot, item.key);
  if (!inside.ok)
    throw new FolderError(
      inside.error.code === 'EI_SOURCE_UNAVAILABLE' ? 'item_missing' : 'outside_scope',
      `${name} cannot be read: ${inside.error.message}`,
    );
  const path = inside.value;
  let before;
  try {
    before = await lstat(path, { bigint: true });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new FolderError('item_missing', `${name} is no longer in the folder`);
    throw new FolderError('outside_scope', `${name} cannot be inspected (${code ?? 'error'})`);
  }
  if (before.isSymbolicLink() || !before.isFile() || before.nlink > 1n)
    throw new FolderError('outside_scope', `${name} is not a plain file any more`);
  let fh;
  try {
    fh = await open(path, constants.O_RDONLY);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new FolderError('item_missing', `${name} is no longer in the folder`);
    throw new FolderError('outside_scope', `${name} cannot be opened (${code ?? 'error'})`);
  }
  try {
    const st = await fh.stat({ bigint: true });
    if (!st.isFile() || st.nlink > 1n) throw new FolderError('outside_scope', `${name} is not a plain file any more`);
    if (st.dev !== before.dev || st.ino !== before.ino)
      throw new FolderError('item_changed', `${name} was replaced while it was being read`);
    if (st.size > BigInt(limits.maxFileBytes)) throw new FolderError('item_changed', `${name} grew past the size limit`);
    const bytes = await fh.readFile();
    if (bytes.length > limits.maxFileBytes) throw new FolderError('item_changed', `${name} grew past the size limit`);
    let after: string;
    try {
      after = await realpath(path);
    } catch {
      throw new FolderError('item_changed', `${name} was moved while it was being read`);
    }
    if (!isInside(realRoot, after)) throw new FolderError('outside_scope', `${name} resolves outside the folder`);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  } finally {
    await fh.close();
  }
}

/** The folder's last segment: what is shown, never the full path. */
export const folderDisplayName = (realRoot: string): string => basename(realRoot);
