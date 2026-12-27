import { createRequire } from 'node:module';
import { needsEngineHelp } from '../router.js';
import type { PageRecovery, PageTier, RecoveredLine } from '../types.js';
import { cropToContent, encodeGrayPng, rotateGray, type GrayImage } from './png.js';
import { renderPageGray } from './pdfium.js';

/**
 * Local OCR with tesseract.js (Apache-2.0, WASM) over pages rasterised by pdfium. Fully offline: the English
 * traineddata comes from the `@tesseract.js-data/eng` package, so nothing is fetched at runtime. Both packages are
 * `optionalDependencies`; without them the tier reports itself unavailable and the default path is unchanged.
 */
interface TessWord {
  readonly confidence: number;
  readonly text?: string;
  readonly bbox?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly symbols?: readonly { readonly confidence: number }[];
}
interface TessLine {
  readonly text: string;
  readonly confidence: number;
  readonly bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly words?: readonly TessWord[];
}
interface TessBlock {
  readonly paragraphs?: readonly { readonly lines?: readonly TessLine[] }[];
}
interface TessWorker {
  recognize(
    image: Buffer,
    options: Record<string, unknown>,
    output: Record<string, boolean>,
  ): Promise<{ data: { text: string; confidence: number; blocks?: readonly TessBlock[] | null } }>;
  terminate(): Promise<unknown>;
  setParameters?(params: Record<string, string>): Promise<unknown>;
}

export interface TesseractOptions {
  /** Directory with `<lang>.traineddata[.gz]`. Default: the `@tesseract.js-data/eng` package. */
  readonly langPath?: string;
  readonly lang?: string;
  /** Workers (each a separate WASM instance). Default 2. */
  readonly workers?: number;
  /** OCR resolution. Default 200 dpi. */
  readonly dpi?: number;
  /** A first pass below this mean confidence (0..1) triggers trying the other three orientations. Default 0.6. */
  readonly rotationRetryBelow?: number;
  /** Hard limit for OCR of one page across all orientation attempts; a hung recognition is terminated. Default 20_000 ms. */
  readonly maxMsPerPage?: number;
}

let engineVersion: string | undefined;
function tesseractVersion(): string {
  if (engineVersion === undefined) {
    try {
      engineVersion = (createRequire(import.meta.url)('tesseract.js/package.json') as { version: string }).version;
    } catch {
      engineVersion = 'unavailable';
    }
  }
  return engineVersion;
}

function defaultLangPath(): string | undefined {
  try {
    const data = createRequire(import.meta.url)('@tesseract.js-data/eng') as { langPath: string };
    return data.langPath;
  } catch {
    return undefined;
  }
}

export async function isTesseractAvailable(): Promise<boolean> {
  try {
    const name = 'tesseract.js';
    await import(name);
    return defaultLangPath() !== undefined;
  } catch {
    return false;
  }
}

class WorkerPool {
  private readonly idle: TessWorker[] = [];
  private readonly waiters: { resolve: (w: TessWorker) => void; reject: (e: unknown) => void }[] = [];
  private created = 0;
  private all: TessWorker[] = [];
  constructor(
    private readonly size: number,
    private readonly make: () => Promise<TessWorker>,
  ) {}
  private async spawn(): Promise<TessWorker> {
    this.created += 1;
    try {
      const nw = await this.make();
      this.all.push(nw);
      return nw;
    } catch (e) {
      this.created -= 1;
      throw e;
    }
  }
  async acquire(): Promise<TessWorker> {
    const w = this.idle.pop();
    if (w !== undefined) return w;
    if (this.created < this.size) return this.spawn();
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }
  release(w: TessWorker): void {
    const next = this.waiters.shift();
    if (next !== undefined) next.resolve(w);
    else this.idle.push(w);
  }
  /** Terminates a worker that is stuck in a recognition (aborted/timed out) and replaces it if anyone is waiting. */
  async discard(w: TessWorker): Promise<void> {
    this.all = this.all.filter((x) => x !== w);
    this.created -= 1;
    void w.terminate().catch(() => undefined);
    const next = this.waiters.shift();
    if (next !== undefined) this.spawn().then(next.resolve, next.reject);
  }
  async shutdown(): Promise<void> {
    const all = this.all;
    this.all = [];
    this.idle.length = 0;
    this.created = 0;
    await Promise.all(all.map((w) => w.terminate().catch(() => undefined)));
  }
}

const pools = new Map<string, WorkerPool>();

function poolFor(options: TesseractOptions): WorkerPool {
  const lang = options.lang ?? 'eng';
  const langPath = options.langPath ?? defaultLangPath() ?? '';
  const key = `${lang}|${langPath}|${options.workers ?? 2}`;
  let pool = pools.get(key);
  if (pool === undefined) {
    pool = new WorkerPool(options.workers ?? 2, async () => {
      const name = 'tesseract.js';
      const t = (await import(name)) as { createWorker(lang: string, oem: number, opts: Record<string, unknown>): Promise<TessWorker> };
      return t.createWorker(lang, 1, { langPath, gzip: true, cacheMethod: 'none' });
    });
    pools.set(key, pool);
  }
  return pool;
}

export async function shutdownTesseract(): Promise<void> {
  await Promise.all([...pools.values()].map((p) => p.shutdown()));
  pools.clear();
}

class OcrAborted extends Error {}

async function ocr(
  pool: WorkerPool,
  img: GrayImage | Buffer,
  signal: AbortSignal | undefined,
  /**
   * How the page is taken apart: "6" as one block of text, which is how pages of running text have always been read here (and measured in
   * `evaluation/`), "3" finds its blocks, "11" takes whatever text there is anywhere. A worker keeps what it was told last, so it is always said.
   */
  mode: '6' | '3' | '11',
): Promise<{ lines: readonly TessLine[]; confidence: number; text: string }> {
  if (signal?.aborted === true) throw new OcrAborted();
  const w = await pool.acquire();
  let discarded = false;
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      discarded = true;
      void pool.discard(w);
      reject(new OcrAborted());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => undefined);
  try {
    // tesseract.js only returns the block/paragraph/line tree when asked for it.
    // A photo (Buffer) goes to the engine as-is: it decodes JPEG, PNG, WebP and GIF itself and applies EXIF orientation.
    await w.setParameters?.({ tessedit_pageseg_mode: mode, user_defined_dpi: mode === '6' ? '0' : '300' });
    const work = w.recognize(Buffer.isBuffer(img) ? img : encodeGrayPng(img.width, img.height, img.data), {}, { blocks: true });
    work.catch(() => undefined);
    const r = await Promise.race([work, aborted]);
    const lines = (r.data.blocks ?? []).flatMap((b) => (b.paragraphs ?? []).flatMap((p) => p.lines ?? []));
    return { lines, confidence: r.data.confidence / 100, text: r.data.text };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!discarded) pool.release(w);
  }
}

/** A word read off a picture, in the picture's pixels, and how sure the engine is of its least sure letter (0 to 1). */
export interface PictureWord {
  readonly text: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly sure: number;
}
const overlap = (a: PictureWord, b: PictureWord): number => {
  const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const y = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return x <= 0 || y <= 0 ? 0 : (x * y) / Math.max(1, Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)));
};
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/**
 * The same picture read in two ways, held against each other: what only one of them saw is added, and a word they read differently is no
 * longer sure, whichever of the two is kept.
 */
export function twice(a: readonly PictureWord[], b: readonly PictureWord[]): PictureWord[] {
  const out: PictureWord[] = [];
  const used = new Set<PictureWord>();
  for (const w of a) {
    const over = b.filter((v) => overlap(w, v) > 0.45);
    over.forEach((v) => used.add(v));
    const other = [...over].sort((x, y) => x.x0 - y.x0);
    if (other.length === 0) {
      out.push(w);
      continue;
    }
    const joined = bare(other.map((v) => v.text).join(''));
    const least = Math.min(...other.map((v) => v.sure));
    if (joined === bare(w.text)) out.push({ ...w, sure: Math.max(w.sure, least) });
    else if (other.length === 1 && least > w.sure + 0.12) out.push({ ...other[0]!, sure: Math.min(least, 0.55) });
    // one word in one reading, several in the other: the finer one is right where the pieces are well read
    else if (other.length > 1 && least > 0.6 && joined.length >= bare(w.text).length) out.push(...other);
    else out.push({ ...w, sure: /\d/.test(w.text + joined) ? Math.min(w.sure, 0.55) : w.sure });
  }
  out.push(
    ...b.filter(
      (v) => !used.has(v) && v.sure > 0.45 && bare(v.text).length > 0 && !a.some((w) => bare(w.text) === bare(v.text) && overlap(w, v) > 0),
    ),
  );
  // a word with a line under it is read once with the line and once without: the same word, a little lower
  const again = (v: PictureWord, w: PictureWord): boolean =>
    bare(v.text) !== '' &&
    bare(v.text) === bare(w.text) &&
    Math.min(v.x1, w.x1) - Math.max(v.x0, w.x0) > Math.min(v.x1 - v.x0, w.x1 - w.x0) * 0.6 &&
    Math.min(v.y1, w.y1) - Math.max(v.y0, w.y0) > -0.25 * Math.min(v.y1 - v.y0, w.y1 - w.y0);
  return out.filter((v, i) => !out.some((w, j) => i !== j && again(v, w) && (w.sure > v.sure || (w.sure === v.sure && j < i))));
}

/** Every word of a picture with its place. The original bytes of a photo, or a grey page; `undefined` without the engine or in time. */
export async function wordsOfPicture(
  image: GrayImage | Buffer,
  options: TesseractOptions & { readonly signal?: AbortSignal; readonly once?: boolean } = {},
): Promise<{ readonly words: readonly PictureWord[]; readonly sure: number } | undefined> {
  if (!(await isTesseractAvailable())) return undefined;
  const limit = AbortSignal.timeout(options.maxMsPerPage ?? 60_000);
  try {
    const signal = options.signal === undefined ? limit : AbortSignal.any([options.signal, limit]);
    const pool = poolFor(options);
    const [r, again] = await Promise.all([
      ocr(pool, image, signal, '3'),
      options.once === true ? undefined : ocr(pool, image, signal, '11'),
    ]);
    const wordsOf = (lines: readonly TessLine[]) =>
      lines.flatMap((l) =>
        (l.words ?? []).flatMap((w): PictureWord[] =>
          w.bbox === undefined || w.text === undefined || w.text.trim() === ''
            ? []
            : [
                {
                  text: w.text.trim(),
                  ...w.bbox,
                  sure: Math.max(0, Math.min(w.confidence, ...(w.symbols ?? []).map((x) => x.confidence))) / 100,
                },
              ],
        ),
      );
    const first = wordsOf(r.lines);
    return {
      words: again === undefined ? first : twice(first, wordsOf(again.lines)),
      sure: Math.max(r.confidence, again?.confidence ?? 0),
    };
  } catch (e) {
    if (e instanceof OcrAborted) return undefined;
    throw e;
  }
}

/** Tier `local`: OCR on this machine. Time, no tokens, no network. */
export function createTesseractTier(options: TesseractOptions = {}): PageTier {
  const dpi = options.dpi ?? 200;
  const retryBelow = options.rotationRetryBelow ?? 0.6;
  const lang = options.lang ?? 'eng';
  return {
    name: 'tesseract-ocr',
    // Output depends on the engine, language data and settings; bump any of them and old cache entries stop matching.
    version: `2|${tesseractVersion()}|${lang}|${dpi}`, // 2: UW-3c type-size and bullet normalisation
    costClass: 'local',
    acceptsImages: true,
    handles: needsEngineHelp,
    async recover({ page, document, bytes, signal: outer }): Promise<PageRecovery | undefined> {
      const limit = AbortSignal.timeout((options.maxMsPerPage ?? 20_000) * (document.sourceImage !== undefined ? 3 : 1));
      const signal = outer === undefined ? limit : AbortSignal.any([outer, limit]);
      const aborted = (): boolean => signal?.aborted === true;
      if (aborted() || !(await isTesseractAvailable())) return undefined;
      if (document.sourceImage !== undefined) return recoverImage(poolFor(options), Buffer.from(bytes), page.mediaBox, signal);
      const rendered = await renderPageGray(bytes, page.pageNumber, { dpi });
      if (rendered === undefined) return undefined;
      const pool = poolFor(options);
      const content = cropToContent(rendered);
      let best: { lines: readonly TessLine[]; confidence: number; text: string; rotation: number } | undefined;
      for (const rotation of [0, 90, 180, 270] as const) {
        if (aborted()) return undefined;
        let res: Awaited<ReturnType<typeof ocr>>;
        try {
          res = await ocr(pool, rotateGray(content, rotation), signal, '6');
        } catch (e) {
          if (e instanceof OcrAborted) return undefined;
          throw e;
        }
        if (best === undefined || res.confidence > best.confidence) best = { ...res, rotation };
        if (best.confidence >= retryBelow) break;
      }
      if (best === undefined || best.text.trim().length === 0) return undefined;
      // Line positions are used for reading order only: they are relative to the cropped, possibly rotated OCR image
      // and mapped top-to-bottom into the page's point space.
      const pt = (v: number): number => v / rendered.scale;
      const [, , , top] = page.mediaBox;
      const out: RecoveredLine[] = normalizeRecoveredLines(
        best.lines
          .filter((l) => l.text.trim().length > 0)
          .map((l) => ({
            text: l.text.trim(),
            x: pt(l.bbox.x0),
            y: top - pt(l.bbox.y1),
            fontSizePt: Math.max(6, pt(l.bbox.y1 - l.bbox.y0) * 0.8),
          })),
      );
      if (out.length === 0) return undefined;
      return { lines: out, confidence: Number(Math.max(0, Math.min(1, best.confidence)).toFixed(3)) };
    },
  };
}

/**
 * UW-3 — a photographed or scanned image: one recognition over the original bytes (photos are large; a phone camera's EXIF orientation is
 * honoured by the engine). Positions are in the image's pixel grid, which is the wrapped page's point space.
 */
async function recoverImage(
  pool: WorkerPool,
  image: Buffer,
  mediaBox: readonly [number, number, number, number],
  signal: AbortSignal,
): Promise<PageRecovery | undefined> {
  let res: Awaited<ReturnType<typeof ocr>>;
  try {
    res = await ocr(pool, image, signal, '6');
  } catch (e) {
    if (e instanceof OcrAborted) return undefined;
    throw e;
  }
  if (res.text.trim().length === 0) return undefined;
  const [, , , top] = mediaBox;
  const lines: RecoveredLine[] = normalizeRecoveredLines(
    res.lines
      .filter((l) => l.text.trim().length > 0)
      .map((l) => ({ text: l.text.trim(), x: l.bbox.x0, y: top - l.bbox.y1, fontSizePt: Math.max(6, (l.bbox.y1 - l.bbox.y0) * 0.8) })),
  );
  if (lines.length === 0) return undefined;
  return { lines, confidence: Number(Math.max(0, Math.min(1, res.confidence)).toFixed(3)) };
}

/**
 * UW-3c — two corrections every OCR'd page needs before layout reading.
 *
 * Type size: a line's box height depends on which letters it holds (capitals, descenders), so raw estimates scatter around
 * the body size and every slightly tall line would read as a heading. Sizes within a band of the page's median are the body
 * size; only clearly larger lines keep their own size.
 *
 * Bullets: the recogniser reads a bullet glyph as whatever it resembles ("e", "@", "®", "©", "°", "*", "+", "»"). A short run
 * of such characters at the start of a line, followed by the start of a word, is a bullet, and is written as one.
 */
const BODY_BAND_LOW = 0.75;
const BODY_BAND_HIGH = 1.3;
const OCR_BULLET = /^(?:[•·∙●○◦▪■□►▸*+»«@®©°º¢%~]{1,3}|[eo][®©°]?|\(?[e@]\)?)\s+(?=["“'‘(\[]?[\p{Lu}\d])/u;

export function normalizeRecoveredLines(lines: readonly RecoveredLine[]): RecoveredLine[] {
  if (lines.length === 0) return [];
  const sizes = lines
    .map((l) => l.fontSizePt ?? 0)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)];
  return lines.map((l) => {
    const text = l.text.replace(OCR_BULLET, '• ');
    if (median === undefined || l.fontSizePt === undefined) return { ...l, text };
    const ratio = l.fontSizePt / median;
    return { ...l, text, fontSizePt: ratio >= BODY_BAND_LOW && ratio <= BODY_BAND_HIGH ? median : l.fontSizePt };
  });
}
