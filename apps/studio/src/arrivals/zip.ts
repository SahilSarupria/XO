/**
 * ADR 0122 — reading a downloaded .zip in the person's own browser. The file is never sent anywhere: only its directory and the entries
 * asked for are read, each inflated under a cap. Entry names are compared and shown, never used as paths.
 */
export interface Bytes {
  readonly size: number;
  readonly read: (from: number, to: number) => Promise<Uint8Array>;
}
export interface Entry {
  readonly name: string;
  readonly size: number;
  readonly read: () => Promise<Uint8Array>;
}
export class ZipProblem extends Error {}

const MAX_ENTRIES = 50_000;
/** What one entry may unpack to: a few years of chats are some hundred megabytes. */
export const MAX_ENTRY = 600 * 1024 * 1024;
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

export const bytesOf = (blob: Blob): Bytes => ({
  size: blob.size,
  read: async (from, to) => {
    const part = blob.slice(from, to);
    if (typeof part.arrayBuffer === 'function') return new Uint8Array(await part.arrayBuffer());
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
      r.onerror = () => reject(r.error ?? new Error('unreadable file'));
      r.readAsArrayBuffer(part);
    });
  },
});
export const bytesIn = (b: Uint8Array): Bytes => ({ size: b.length, read: async (from, to) => b.subarray(from, to) });

async function inflate(data: Uint8Array, max: number, name: string): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  // the writing side fails with the reading side, which is where it is said
  void w.write(data as unknown as BufferSource).catch(() => undefined);
  void w.close().catch(() => undefined);
  const r = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        void r.cancel().catch(() => undefined);
        throw new ZipProblem(`“${name}” is too large to read here.`);
      }
      parts.push(value);
    }
  } catch (e) {
    throw e instanceof ZipProblem ? e : new ZipProblem(`“${name}” is damaged and could not be read.`);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const looksLikeZip = async (b: Bytes): Promise<boolean> => b.size >= 22 && u32(await b.read(0, 4), 0) === 0x04034b50;

export async function readZip(b: Bytes): Promise<Entry[]> {
  const tail = await b.read(Math.max(0, b.size - 65_557), b.size);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--)
    if (u32(tail, i) === 0x06054b50) {
      e = i;
      break;
    }
  if (e < 0) throw new ZipProblem('This is not a whole .zip file. Download it again.');
  const [count, size, start] = [u16(tail, e + 10), u32(tail, e + 12), u32(tail, e + 16)];
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff)
    throw new ZipProblem('This .zip is in a form for very large files. Unpack it and choose the files in it.');
  if (count > MAX_ENTRIES || start + size > b.size) throw new ZipProblem('This .zip is damaged. Download it again.');
  const dir = await b.read(start, start + size);
  const names = new TextDecoder();
  const out: Entry[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > dir.length || u32(dir, p) !== 0x02014b50) throw new ZipProblem('This .zip is damaged. Download it again.');
    const [flags, method, packed, unpacked] = [u16(dir, p + 8), u16(dir, p + 10), u32(dir, p + 20), u32(dir, p + 24)];
    const [nameLen, extra, comment, at] = [u16(dir, p + 28), u16(dir, p + 30), u16(dir, p + 32), u32(dir, p + 42)];
    const name = names.decode(dir.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extra + comment;
    if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
    out.push({
      name,
      size: unpacked,
      read: async () => {
        if ((flags & 1) !== 0) throw new ZipProblem(`“${name}” is protected by a password.`);
        if (unpacked > MAX_ENTRY) throw new ZipProblem(`“${name}” is too large to read here.`);
        const head = await b.read(at, at + 30);
        if (head.length < 30 || u32(head, 0) !== 0x04034b50) throw new ZipProblem(`“${name}” is damaged and could not be read.`);
        const from = at + 30 + u16(head, 26) + u16(head, 28);
        const raw = await b.read(from, from + packed);
        if (raw.length !== packed) throw new ZipProblem(`“${name}” is damaged and could not be read.`);
        if (method === 0) return raw;
        if (method !== 8) throw new ZipProblem(`“${name}” is packed in a way XO does not read.`);
        return inflate(raw, MAX_ENTRY, name);
      },
    });
  }
  return out;
}
