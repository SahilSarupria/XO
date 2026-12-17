/**
 * K14 — HEIC/HEIF photos, the iPhone camera's own format. The reading tiers (local OCR, a vision model) take PNG, so a HEIC photo is
 * decoded on this machine and handed to them as a PNG; the stored source keeps the bytes it arrived as, so what is cited is still
 * the photo that was sent.
 *
 * Decoding uses libheif (`libheif-js`, LGPL-3.0, WebAssembly), an optional dependency loaded only when a HEIC photo is read, like
 * the OCR engine. HEIC is HEVC-compressed: an instance whose owner does not want an HEVC decoder turns it off
 * (`XO_HEIC=off`), and HEIC photos then stay visibly unread with the reason. Bounded: the photo's declared size is checked before
 * any pixel is decoded.
 */
import { deflateSync } from 'node:zlib';

export const HEIC_LIMITS = { maxPixels: 64 * 1024 * 1024, maxBytes: 64 * 1024 * 1024 } as const;

const BRANDS = /^(?:heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/;

/** Whether the bytes are a HEIC/HEIF image (an ISO base media `ftyp` box with a HEIF brand). */
export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const ascii = (a: number, b: number) => String.fromCharCode(...bytes.subarray(a, b));
  if (ascii(4, 8) !== 'ftyp') return false;
  if (BRANDS.test(ascii(8, 12))) return true;
  // a compatible brand further in the box
  const size = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  for (let at = 16; at + 4 <= Math.min(size, bytes.length, 64); at += 4) if (BRANDS.test(ascii(at, at + 4))) return true;
  return false;
}

interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (d: { data: Uint8ClampedArray } | null) => void): void;
  free(): void;
}
interface Libheif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] };
}

let loaded: Promise<Libheif | undefined> | undefined;
/** libheif, or undefined where it is not installed. */
async function libheif(): Promise<Libheif | undefined> {
  loaded ??= (async () => {
    try {
      const name = 'libheif-js/wasm-bundle.js';
      const m = (await import(name)) as { default?: Libheif } & Libheif;
      return m.default ?? m;
    } catch {
      return undefined;
    }
  })();
  return loaded;
}

export type HeicDecoded =
  | { readonly ok: true; readonly png: Uint8Array; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly why: string };

/** A HEIC photo as a PNG, or why it cannot be. */
export async function heicToPng(bytes: Uint8Array, limits: typeof HEIC_LIMITS = HEIC_LIMITS): Promise<HeicDecoded> {
  if (!isHeic(bytes)) return { ok: false, why: 'it is not a HEIC image' };
  if (bytes.length > limits.maxBytes) return { ok: false, why: `the photo is larger than ${limits.maxBytes} bytes` };
  const lib = await libheif();
  if (lib === undefined)
    return { ok: false, why: 'HEIC photos are not read on this server (its HEIC decoder, libheif-js, is not installed)' };
  let images: HeifImage[];
  try {
    images = new lib.HeifDecoder().decode(bytes);
  } catch (e) {
    return { ok: false, why: `the HEIC photo could not be decoded: ${(e as Error).message}` };
  }
  try {
    // the primary image, where this build of libheif can say which it is; libheif lists it first otherwise
    const primary = (i: HeifImage) => {
      try {
        return i.is_primary();
      } catch {
        return false;
      }
    };
    const image = images.find(primary) ?? images[0];
    if (image === undefined) return { ok: false, why: 'the HEIC file holds no image' };
    const width = image.get_width();
    const height = image.get_height();
    if (!(width > 0 && height > 0) || width * height > limits.maxPixels)
      return { ok: false, why: `the photo is ${width}×${height}, larger than ${limits.maxPixels} pixels` };
    const rgba = await new Promise<Uint8ClampedArray>((resolve, reject) =>
      image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (d) =>
        d === null ? reject(new Error('libheif could not render it')) : resolve(d.data),
      ),
    );
    return { ok: true, png: encodePng(width, height, rgba), width, height };
  } catch (e) {
    return { ok: false, why: `the HEIC photo could not be decoded: ${(e as Error).message}` };
  } finally {
    for (const i of images) i.free();
  }
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** RGBA pixels as a PNG (8-bit, no filter): what the reading tiers take. */
export function encodePng(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
