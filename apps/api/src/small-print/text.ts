/** The whole text of a document of the workspace, line by line as it stands: a scan or a photo is read by the server's OCR, as elsewhere. */
import { join } from 'node:path';
import { documentInputOf } from '../document-fields/input.js';
import { mayBeScanned, readScanned } from '../goals/scanned-text.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { Where } from '../ways/service.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { PRINTS } from './store.js';

export interface PaperText {
  readonly text: string;
  readonly file: string;
  readonly sourceId: string;
  readonly ocr?: true;
  readonly cut?: true;
}
const PAPERS = /^\.(?:pdf|docx|txt|md|html?|eml|msg|png|jpe?g|webp|gif|heic|heif|rtf|odt)$/i;
export async function textOf(c: Pick<Where, 'workspace' | 'dataConfig'>, id: string): Promise<PaperText | undefined> {
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const [rec, bytes] = [await store.get(id), await store.getContent(id)];
  if (!rec.ok || !bytes.ok || !PAPERS.test(rec.value.extension)) return undefined;
  const input = documentInputOf(rec.value.extension, bytes.value, rec.value.originalFilename);
  let text = 'problem' in input ? '' : input.text.trim();
  let ocr = false;
  if (text === '' && mayBeScanned(rec.value.extension)) {
    const read = await readScanned(
      join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'document-text'),
      { extension: rec.value.extension, name: rec.value.originalFilename },
      bytes.value,
      c.dataConfig.extraction,
    );
    if (read !== undefined) [text, ocr] = [read.text, true];
  }
  if (text === '') return undefined;
  return {
    text: text.slice(0, PRINTS.text),
    file: rec.value.originalFilename,
    sourceId: id,
    ...(ocr ? { ocr: true as const } : {}),
    ...(text.length > PRINTS.text ? { cut: true as const } : {}),
  };
}
