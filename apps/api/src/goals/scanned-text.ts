/**
 * G2h — the text of a scanned PDF or a photo, for the planner: when a document has no text layer (a scanned certificate, a phone
 * photo of a form), the instance's page-recovery tiers read it (local OCR by default; `XO_OCR=off` reads nothing), exactly as a
 * compilation would. What was read is kept per workspace by the file's content hash, so a scan is read once, not at every plan.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { heicToPng, imageAsRecoverableDocument, NodePdfLoader, needsRecovery, recoverUnreadPages } from '@xo/compiler';
import type { CompileExtraction } from '../compilations/extraction-tiers.js';

const IMAGES: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.heic': 'image/heic',
  '.heif': 'image/heic',
};
/** Pages read from one scan: a long scanned bundle is read to here (the planner reads at most 60,000 characters of it anyway). */
const MAX_PAGES = 40;

export interface ScannedReading {
  readonly text: string;
  readonly pages: number;
  readonly recovered: number;
}

/** Whether this kind of file can hold a scan or a photo worth reading. */
export const mayBeScanned = (extension: string): boolean =>
  extension.toLowerCase() === '.pdf' || IMAGES[extension.toLowerCase()] !== undefined;

/** K1: what an earlier reading found in this file (by its content hash), without reading it again; undefined if it was never read. */
export async function cachedScanned(cacheDir: string, bytes: Uint8Array): Promise<ScannedReading | undefined> {
  const sha = createHash('sha256').update(bytes).digest('hex');
  const had = await readFile(join(cacheDir, `${sha}.json`), 'utf8')
    .then((t) => JSON.parse(t) as ScannedReading)
    .catch(() => undefined);
  return had !== undefined && typeof had.text === 'string' ? had : undefined;
}

/**
 * The text of a scan or a photo, read by the instance's tiers, or undefined when there is nothing to read this way (the file has a
 * text layer, no tier is configured, or nothing could be read). Never throws.
 */
export async function readScanned(
  cacheDir: string,
  file: { readonly extension: string; readonly name: string },
  bytes: Uint8Array,
  extraction: CompileExtraction | undefined,
): Promise<ScannedReading | undefined> {
  if (extraction === undefined || extraction.pageTiers.length === 0 || !mayBeScanned(file.extension)) return undefined;
  const sha = createHash('sha256').update(bytes).digest('hex');
  const cached = join(cacheDir, `${sha}.json`);
  const had = await readFile(cached, 'utf8')
    .then((t) => JSON.parse(t) as ScannedReading)
    .catch(() => undefined);
  if (had !== undefined && typeof had.text === 'string') return had;
  try {
    const ext = file.extension.toLowerCase();
    let reading: ScannedReading | undefined;
    if (ext === '.pdf') {
      const loaded = new NodePdfLoader().load(bytes, file.name);
      if (!loaded.ok || !loaded.value.pages.some(needsRecovery)) return undefined;
      const doc = { ...loaded.value, pages: loaded.value.pages.slice(0, MAX_PAGES) };
      const { document } = await recoverUnreadPages(doc, bytes, extraction.pageTiers, extraction.extractionBudget ?? {});
      reading = {
        text: document.pages
          .map((p) => p.plainText.trim())
          .filter((t) => t !== '')
          .join('\n\n'),
        pages: document.pages.length,
        recovered: document.pages.filter((p) => p.recovery !== undefined).length,
      };
    } else {
      let readable = bytes;
      let type = IMAGES[ext]!;
      if (type === 'image/heic') {
        if (extraction.readHeic === false) return undefined;
        const decoded = await heicToPng(bytes);
        if (!decoded.ok) return undefined;
        readable = decoded.png;
        type = 'image/png';
      }
      const { document } = await recoverUnreadPages(
        imageAsRecoverableDocument(file.name, type),
        readable,
        extraction.pageTiers,
        extraction.extractionBudget ?? {},
      );
      reading = {
        text: document.pages.map((p) => p.plainText.trim()).join('\n\n'),
        pages: 1,
        recovered: document.pages.filter((p) => p.recovery !== undefined).length,
      };
    }
    // only what was read is kept: an engine missing today is tried again tomorrow
    if (reading.text.trim() === '') return undefined;
    await mkdir(cacheDir, { recursive: true });
    const tmp = `${cached}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(reading), { mode: 0o600 });
    await rename(tmp, cached);
    return reading;
  } catch {
    return undefined;
  }
}
