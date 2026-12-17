/**
 * K14 — the Compound File Binary format (MS-CFB): the container of Outlook's own message files (.msg), Excel 97–2003 workbooks
 * (.xls) and password-protected Office files. Read only, dependency-free, and hardened like the ZIP reader: every sector number is
 * checked against the file, every chain is followed with cycle detection, and the directory, the streams and the total read are
 * bounded. A file that breaks any of these is refused with the reason, never half-read.
 */

export class CfbError extends Error {}

export const CFB_SIGNATURE: readonly number[] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const CFB_LIMITS = {
  /** Directory entries (storages and streams). */
  maxEntries: 50_000,
  /** Storages nested inside storages. */
  maxDepth: 32,
  /** Any one stream. */
  maxStreamBytes: 64 * 1024 * 1024,
} as const;

export interface CfbEntry {
  readonly name: string;
  readonly kind: 'root' | 'storage' | 'stream';
  readonly size: number;
  /** Storages and the root: what they hold, by name. */
  readonly children: readonly CfbEntry[];
}

export interface CfbFile {
  readonly root: CfbEntry;
  /** A stream's bytes. */
  read(entry: CfbEntry): Buffer;
}

const FREE = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const DIFAT_SECTOR = 0xfffffffc;
const NO_STREAM = 0xffffffff;

/** Whether the bytes begin as a compound file. */
export function isCfb(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  for (let i = 0; i < CFB_SIGNATURE.length; i++) if (bytes[i] !== CFB_SIGNATURE[i]) return false;
  return true;
}

interface RawEntry {
  readonly id: number;
  readonly name: string;
  readonly type: number;
  readonly left: number;
  readonly right: number;
  readonly child: number;
  readonly start: number;
  readonly size: number;
}

/** Reads a compound file's directory; streams are read on demand through `read`. */
export function readCfb(bytes: Uint8Array, limits: typeof CFB_LIMITS = CFB_LIMITS): CfbFile {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!isCfb(buf)) throw new CfbError('it is not a compound file (no CFB signature)');
  if (buf.readUInt16LE(0x1c) !== 0xfffe) throw new CfbError('the compound file does not declare little-endian byte order');
  const major = buf.readUInt16LE(0x1a);
  const sectorShift = buf.readUInt16LE(0x1e);
  if (!((major === 3 && sectorShift === 9) || (major === 4 && sectorShift === 12)))
    throw new CfbError(`the compound file has an unknown version (${major}) or sector size (2^${sectorShift})`);
  const miniShift = buf.readUInt16LE(0x20);
  if (miniShift !== 6) throw new CfbError('the compound file has an unknown mini sector size');
  const sectorSize = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  const fatSectors = buf.readUInt32LE(0x2c);
  const firstDir = buf.readUInt32LE(0x30);
  const cutoff = buf.readUInt32LE(0x38);
  if (cutoff !== 4096) throw new CfbError('the compound file has an unknown mini stream cutoff');
  const firstMiniFat = buf.readUInt32LE(0x3c);
  const miniFatSectors = buf.readUInt32LE(0x40);
  let difatSector = buf.readUInt32LE(0x44);
  const difatCount = buf.readUInt32LE(0x48);
  // the sectors the file can hold: a version 4 file's header occupies a whole first sector
  const sectorCount = Math.floor((buf.length - sectorSize) / sectorSize) + (buf.length % sectorSize === 0 ? 0 : 1);
  const offsetOf = (sector: number): number => {
    if (sector >= sectorCount) throw new CfbError(`a sector number (${sector}) points past the end of the file`);
    return (sector + 1) * sectorSize;
  };
  const sectorBytes = (sector: number): Buffer => {
    const at = offsetOf(sector);
    return buf.subarray(at, Math.min(at + sectorSize, buf.length));
  };

  // the FAT's own sectors: 109 in the header, the rest in the DIFAT chain
  const fatList: number[] = [];
  for (let i = 0; i < 109 && fatList.length < fatSectors; i++) {
    const s = buf.readUInt32LE(0x4c + i * 4);
    if (s !== FREE) fatList.push(s);
  }
  const perDifat = sectorSize / 4 - 1;
  const seenDifat = new Set<number>();
  for (let n = 0; n < difatCount && difatSector !== END_OF_CHAIN && difatSector !== FREE; n++) {
    if (seenDifat.has(difatSector)) throw new CfbError('the DIFAT chain loops');
    seenDifat.add(difatSector);
    const d = sectorBytes(difatSector);
    for (let i = 0; i < perDifat && fatList.length < fatSectors; i++) {
      const s = d.readUInt32LE(i * 4);
      if (s !== FREE) fatList.push(s);
    }
    difatSector = d.readUInt32LE(perDifat * 4);
  }
  if (fatList.length !== fatSectors) throw new CfbError('the file allocation table is incomplete');
  const fat = new Uint32Array(fatList.length * (sectorSize / 4));
  fatList.forEach((s, i) => {
    const d = sectorBytes(s);
    for (let j = 0; j < sectorSize / 4 && j * 4 + 4 <= d.length; j++) fat[i * (sectorSize / 4) + j] = d.readUInt32LE(j * 4);
  });

  const chain = (start: number, table: Uint32Array, what: string, max: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    let s = start;
    while (s !== END_OF_CHAIN) {
      if (s === FREE || s === FAT_SECTOR || s === DIFAT_SECTOR || s >= table.length)
        throw new CfbError(`the ${what} chain points to a sector that is not part of it`);
      if (seen.has(s)) throw new CfbError(`the ${what} chain loops`);
      seen.add(s);
      out.push(s);
      if (out.length > max) throw new CfbError(`the ${what} is longer than the file`);
      s = table[s]!;
    }
    return out;
  };
  const readChain = (start: number, size: number | undefined, what: string): Buffer => {
    const sectors = chain(start, fat, what, sectorCount);
    const out = Buffer.concat(sectors.map(sectorBytes));
    return size === undefined ? out : out.subarray(0, size);
  };

  // the directory: 128-byte entries
  const dir = readChain(firstDir, undefined, 'directory');
  const entries: RawEntry[] = [];
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    if (entries.length >= limits.maxEntries) throw new CfbError(`it has more than ${limits.maxEntries} entries`);
    const nameLen = dir.readUInt16LE(at + 0x40);
    const type = dir[at + 0x42]!;
    const sizeLow = dir.readUInt32LE(at + 0x78);
    const sizeHigh = major === 4 ? dir.readUInt32LE(at + 0x7c) : 0;
    if (sizeHigh !== 0 && type === 2) throw new CfbError('a stream is larger than 4 GiB');
    entries.push({
      id: entries.length,
      name: nameLen >= 2 && nameLen <= 64 ? dir.toString('utf16le', at, at + nameLen - 2) : '',
      type,
      left: dir.readUInt32LE(at + 0x44),
      right: dir.readUInt32LE(at + 0x48),
      child: dir.readUInt32LE(at + 0x4c),
      start: dir.readUInt32LE(at + 0x74),
      size: sizeLow,
    });
  }
  const rootRaw = entries[0];
  if (rootRaw === undefined || rootRaw.type !== 5) throw new CfbError('the compound file has no root entry');

  // the mini stream (held by the root) and its allocation table, for streams under the cutoff
  const miniFat =
    miniFatSectors === 0 || firstMiniFat === END_OF_CHAIN
      ? new Uint32Array(0)
      : (() => {
          const b = readChain(firstMiniFat, undefined, 'mini FAT');
          const t = new Uint32Array(b.length / 4);
          for (let i = 0; i < t.length; i++) t[i] = b.readUInt32LE(i * 4);
          return t;
        })();
  let miniStream: Buffer | undefined;
  const ministream = (): Buffer =>
    (miniStream ??= rootRaw.size === 0 ? Buffer.alloc(0) : readChain(rootRaw.start, rootRaw.size, 'mini stream'));

  const raw = new Map<CfbEntry, RawEntry>();
  const build = (e: RawEntry, depth: number, seen: Set<number>): CfbEntry => {
    if (depth > limits.maxDepth) throw new CfbError(`its storages are nested more than ${limits.maxDepth} deep`);
    const children: CfbEntry[] = [];
    // the children of a storage are a binary tree (left, right) under its child; walked in order, iteratively
    const stack: number[] = [];
    let at = e.child;
    while (stack.length > 0 || (at !== NO_STREAM && at < entries.length)) {
      while (at !== NO_STREAM && at < entries.length) {
        if (seen.has(at)) throw new CfbError('the directory tree loops');
        seen.add(at);
        stack.push(at);
        at = entries[at]!.left;
      }
      const id = stack.pop();
      if (id === undefined) break;
      const c = entries[id]!;
      if (c.type === 1 || c.type === 2) children.push(build(c, depth + 1, seen));
      at = c.right;
    }
    const entry: CfbEntry = {
      name: e.name,
      kind: e.type === 5 ? 'root' : e.type === 1 ? 'storage' : 'stream',
      size: e.type === 2 ? e.size : 0,
      children,
    };
    raw.set(entry, e);
    return entry;
  };
  const root = build(rootRaw, 0, new Set([0]));

  return {
    root,
    read(entry: CfbEntry): Buffer {
      const e = raw.get(entry);
      if (e === undefined || e.type !== 2) throw new CfbError('only a stream of this file can be read');
      if (e.size > limits.maxStreamBytes) throw new CfbError(`a stream is larger than ${limits.maxStreamBytes} bytes`);
      if (e.size === 0) return Buffer.alloc(0);
      if (e.size >= cutoff) return readChain(e.start, e.size, `stream "${e.name}"`);
      const ms = ministream();
      const sectors = chain(e.start, miniFat, `stream "${e.name}"`, Math.ceil(ms.length / miniSize) + 1);
      const parts = sectors.map((s) => {
        const at = s * miniSize;
        if (at >= ms.length) throw new CfbError('a mini sector points past the mini stream');
        return ms.subarray(at, Math.min(at + miniSize, ms.length));
      });
      return Buffer.concat(parts).subarray(0, e.size);
    },
  };
}

/** The entry at a path of names below `from` (case-insensitive, as CFB compares names), or undefined. */
export function cfbChild(from: CfbEntry, name: string): CfbEntry | undefined {
  const n = name.toUpperCase();
  return from.children.find((c) => c.name.toUpperCase() === n);
}

/** What a compound file is, from its streams: an Outlook message, an Excel 97–2003 workbook, an encrypted Office file, or other. */
export function cfbKind(f: CfbFile): 'msg' | 'xls' | 'doc' | 'encrypted-office' | 'other' {
  const has = (n: string) => cfbChild(f.root, n) !== undefined;
  if (has('EncryptedPackage') || has('EncryptionInfo')) return 'encrypted-office';
  if (has('__properties_version1.0')) return 'msg';
  if (has('Workbook') || has('Book')) return 'xls';
  if (has('WordDocument')) return 'doc';
  return 'other';
}
