/**
 * ADR 0144 — a paper as its words, each with its place on the page, so that a value read from it can be shown where it stands. A PDF that
 * holds text gives its own letters; a scan or a photo is read by the engine on this machine. Nothing leaves it.
 */
import { extractDimensions } from '../sources/image-frontend.js';
import { cleanPicture, jpegAsPdf, jpegColours } from './clean-picture.js';
import { heicToPng, encodePng, isHeic } from './heic.js';
import { rotateGray } from './adapters/png.js';
import { pageLetters, renderPageColour, renderPageGray, type PageLetter } from './adapters/pdfium.js';
import { wordsOfPicture, type PictureWord } from './adapters/tesseract.js';

/** In parts of the page, from its top left: 0 to 1 across and down. */
export interface PlacedWord {
  readonly text: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** 1 for a word the file itself holds; what the engine says of its least sure letter for one read off a picture. */
  readonly sure: number;
}
export interface PlacedPage {
  readonly page: number;
  /** Width by height; only their proportion matters. */
  readonly width: number;
  readonly height: number;
  readonly from: 'text' | 'picture';
  readonly words: readonly PlacedWord[];
}
export interface PlacedPaper {
  readonly pages: number;
  readonly read: readonly PlacedPage[];
  /** It is longer than is read at once: only its first pages were. */
  readonly cut?: true;
}
export const PAPER_LIMITS = { pages: 12, picturePages: 6 } as const;

const place = (w: { text: string; x0: number; y0: number; x1: number; y1: number; sure: number }, W: number, H: number): PlacedWord => {
  const r = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 1e5) / 1e5;
  return { text: w.text, x0: r(w.x0 / W), y0: r(w.y0 / H), x1: r(w.x1 / W), y1: r(w.y1 / H), sure: Math.round(w.sure * 100) / 100 };
};

/** Letters in the order the file shows them, put together into words: a space, a new line or a wide gap ends one. */
export function wordsFromLetters(letters: readonly PageLetter[]): Omit<PlacedWord, 'sure'>[] {
  const out: { text: string; x0: number; y0: number; x1: number; y1: number }[] = [];
  let w: { text: string; x0: number; y0: number; x1: number; y1: number } | undefined;
  /**
   * What stood between this letter and the one before: a space, or a new line in the middle of a line, which some files hold between nearly
   * all of their letters. Either may only seem to be there: what shows is the gap, and after a new line it takes a wider one.
   */
  let gap: 'none' | 'line' | 'space' = 'none';
  const end = () => {
    if (w !== undefined && w.text.trim() !== '') out.push(w);
    w = undefined;
    gap = 'none';
  };
  for (const c of letters) {
    if (c.text === '' || /^[\s\u0000-\u001f\u00ad\ufffe\uffff]$/u.test(c.text) || c.x1 - c.x0 <= 0) {
      // a letter with no width of its own (an accent) belongs to the one before it
      if (/\p{M}/u.test(c.text) && w !== undefined) w.text += c.text;
      else if (gap !== 'space') gap = /[\r\n]/.test(c.text) ? 'line' : 'space';
      continue;
    }
    const h = Math.max(c.y1 - c.y0, 1);
    if (w !== undefined) {
      const tall = Math.max(w.y1 - w.y0, h);
      const same = c.y0 < w.y1 + tall * 0.2 && c.y1 > w.y0 - tall * 0.2;
      if (!same || c.x0 - w.x1 > tall * (gap === 'space' ? 0.15 : gap === 'line' ? 0.28 : 1.1) || c.x0 < w.x0 - tall * 0.5) end();
      gap = 'none';
    }
    if (w === undefined) w = { text: c.text, x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
    else
      w = {
        text: w.text + c.text,
        x0: Math.min(w.x0, c.x0),
        y0: Math.min(w.y0, c.y0),
        x1: Math.max(w.x1, c.x1),
        y1: Math.max(w.y1, c.y1),
      };
  }
  end();
  return out;
}

/** A page with no text of its own, read as a picture; turned the right way up when it lies on its side. */
async function readPicture(bytes: Uint8Array, page: number, signal?: AbortSignal, longEdge?: number): Promise<PlacedPage | undefined> {
  const drawn = await renderPageGray(
    bytes,
    page,
    longEdge === undefined ? { dpi: 200, maxLongEdge: 3200 } : { dpi: 720, maxLongEdge: longEdge },
  );
  if (drawn === undefined) return undefined;
  const g = cleanPicture(drawn);
  let best: { words: readonly PictureWord[]; sure: number; turned: 0 | 90 | 180 | 270 } | undefined;
  for (const turned of [0, 90, 270, 180] as const) {
    const r = await wordsOfPicture(turned === 0 ? g : rotateGray(g, turned), signal !== undefined ? { signal } : {});
    if (r === undefined) return undefined;
    if (best === undefined || r.sure * Math.min(1, r.words.length / 12) > best.sure * Math.min(1, best.words.length / 12))
      best = { ...r, turned };
    if (best.sure >= 0.6 && best.words.length >= 8) break;
  }
  if (best === undefined) return undefined;
  // back onto the page as it lies in the file, which is how it is shown
  const { width: W, height: H } = g;
  const back = (w: PictureWord): PictureWord =>
    best!.turned === 90
      ? { ...w, x0: w.y0, x1: w.y1, y0: H - w.x1, y1: H - w.x0 }
      : best!.turned === 270
        ? { ...w, x0: W - w.y1, x1: W - w.y0, y0: w.x0, y1: w.x1 }
        : best!.turned === 180
          ? { ...w, x0: W - w.x1, x1: W - w.x0, y0: H - w.y1, y1: H - w.y0 }
          : w;
  return { page, width: W, height: H, from: 'picture', words: best.words.map((w) => place(back(w), W, H)) };
}

const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.tif', '.tiff', '.bmp']);
export const isPicture = (extension: string): boolean => IMAGE.has(extension.toLowerCase());

/** The words of a PDF, a scan or a photo with their places, or `undefined` when this machine cannot read it. */
export async function placedWords(
  extension: string,
  bytes: Uint8Array,
  o: {
    readonly signal?: AbortSignal;
    /** Read what has no text of its own (default yes). */ readonly pictures?: boolean;
    readonly heic?: boolean;
  } = {},
): Promise<PlacedPaper | undefined> {
  if (isPicture(extension)) {
    if (o.pictures === false || (o.heic === false && isHeic(bytes))) return undefined;
    let image: Uint8Array = bytes;
    let size: { readonly width: number; readonly height: number } | undefined;
    if (isHeic(bytes)) {
      const x = await heicToPng(bytes);
      if (!x.ok) return undefined;
      [image, size] = [x.png, x];
    } else size = uprightSize(bytes);
    if (image[0] === 0xff && image[1] === 0xd8) {
      // drawn by the page engine, so that it can be made fit to read first
      const d = extractDimensions(image, 'image/jpeg');
      const turn = exifTurn(Buffer.from(image.buffer, image.byteOffset, image.byteLength));
      const long = d === undefined ? 0 : Math.max(d.width, d.height);
      const pdf = d === undefined ? undefined : jpegAsPdf(image, d.width, d.height, turn, jpegColours(image));
      const page = pdf === undefined ? undefined : await readPicture(pdf, 1, o.signal, Math.min(2600, Math.max(long, 1400)));
      if (page !== undefined) return { pages: 1, read: page.words.length > 0 ? [page] : [] };
    }
    const r = await wordsOfPicture(Buffer.from(image), o.signal !== undefined ? { signal: o.signal } : {});
    if (r === undefined) return undefined;
    const W = size?.width ?? Math.max(1, ...r.words.map((w) => w.x1));
    const H = size?.height ?? Math.max(1, ...r.words.map((w) => w.y1));
    return { pages: 1, read: [{ page: 1, width: W, height: H, from: 'picture', words: r.words.map((w) => place(w, W, H)) }] };
  }
  if (extension.toLowerCase() !== '.pdf') return undefined;
  const text = await pageLetters(bytes, { maxPages: PAPER_LIMITS.pages });
  if (text === undefined) return undefined;
  const read: PlacedPage[] = [];
  let pictures = 0;
  for (const [i, p] of text.read.entries()) {
    const words = wordsFromLetters(p.letters);
    if (words.reduce((n, w) => n + w.text.length, 0) >= 12) {
      read.push({
        page: i + 1,
        width: p.width,
        height: p.height,
        from: 'text',
        words: words.map((w) => place({ ...w, sure: 1 }, p.width, p.height)),
      });
      continue;
    }
    if (o.pictures === false || pictures++ >= PAPER_LIMITS.picturePages) continue;
    const x = await readPicture(bytes, i + 1, o.signal);
    if (x !== undefined && x.words.length > 0) read.push(x);
  }
  const cut = text.pages > PAPER_LIMITS.pages || pictures > PAPER_LIMITS.picturePages;
  return { pages: text.pages, read, ...(cut ? { cut: true as const } : {}) };
}

/** A page as a picture for a person to look at: a PNG, or the photo itself where a browser can show it. */
export async function pagePicture(
  extension: string,
  bytes: Uint8Array,
  page: number,
  o: { readonly longEdge?: number } = {},
): Promise<{ readonly type: string; readonly bytes: Uint8Array } | undefined> {
  if (isPicture(extension)) {
    if (page !== 1) return undefined;
    if (isHeic(bytes)) {
      const x = await heicToPng(bytes);
      return x.ok ? { type: 'image/png', bytes: x.png } : undefined;
    }
    const type = (
      { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' } as const
    )[extension.toLowerCase() as '.png'];
    return type === undefined ? undefined : { type, bytes };
  }
  if (extension.toLowerCase() !== '.pdf') return undefined;
  const r = await renderPageColour(bytes, page, { dpi: 150, maxLongEdge: o.longEdge ?? 1600 });
  return r === undefined ? undefined : { type: 'image/png', bytes: encodePng(r.width, r.height, r.rgba) };
}

/** A photo's size as it is shown: a phone often stores it on its side and says so (EXIF), and the browser and the engine both turn it. */
function uprightSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mime =
    b[0] === 0xff && b[1] === 0xd8
      ? 'image/jpeg'
      : b[0] === 0x89
        ? 'image/png'
        : b.toString('latin1', 0, 4) === 'RIFF'
          ? 'image/webp'
          : 'image/gif';
  const d = extractDimensions(bytes, mime);
  if (d === undefined) return undefined;
  return mime === 'image/jpeg' && [5, 6, 7, 8].includes(exifTurn(b)) ? { width: d.height, height: d.width } : d;
}
/** The orientation a JPEG says it has, 1 where it says nothing. */
export function exifTurn(b: Buffer): number {
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const size = b.readUInt16BE(i + 2);
    if (b[i + 1] === 0xe1 && b.toString('latin1', i + 4, i + 8) === 'Exif') {
      const t = i + 10;
      if (t + 8 > b.length) return 1;
      const little = b.toString('latin1', t, t + 2) === 'II';
      const u16 = (o: number) => (o + 2 > b.length ? 0 : little ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const u32 = (o: number) => (o + 4 > b.length ? 0 : little ? b.readUInt32LE(o) : b.readUInt32BE(o));
      const ifd = t + u32(t + 4);
      for (let k = 0; k < u16(ifd); k++) if (u16(ifd + 2 + k * 12) === 0x0112) return u16(ifd + 2 + k * 12 + 8) || 1;
      return 1;
    }
    if (b[i + 1] === 0xda) break;
    i += 2 + size;
  }
  return 1;
}
