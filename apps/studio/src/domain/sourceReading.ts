/**
 * U6 — how XO reads each source, in a person's words, instead of "Not analysed". A list (a spreadsheet or a CSV) is read as rows the
 * moment it arrives; a document is read for its text when a goal or a question needs it (a scan or a photo by OCR, once), and is read
 * as a procedure only when someone analyses it. "Not analysed" said a list had not been read at all, which was never true.
 */
export type SourceTone = 'success' | 'neutral' | 'danger' | 'warning';
export interface SourceReading {
  readonly tone: SourceTone;
  readonly label: string;
  /** One sentence on what XO does with it. */
  readonly detail: string;
}

const LIST = new Set(['csv', 'tsv', 'xlsx', 'xls', 'xlsm', 'xlsb', 'ods']);
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic', 'heif']);
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

export const isList = (filename: string): boolean => LIST.has(extOf(filename));

export function howXoReads(
  filename: string,
  compilation: { readonly status: 'running' | 'succeeded' | 'failed' | string } | undefined,
): SourceReading {
  if (compilation?.status === 'succeeded')
    return { tone: 'success', label: 'Read as a procedure', detail: 'XO found its steps and rules; workflows can be built from them.' };
  if (compilation?.status === 'failed')
    return { tone: 'danger', label: 'Could not be read', detail: 'XO could not finish reading it as a procedure.' };
  if (compilation !== undefined) return { tone: 'neutral', label: 'Reading…', detail: 'XO is reading it as a procedure.' };
  if (isList(filename)) return { tone: 'success', label: 'Read as a list', detail: 'XO reads its rows directly, as they are.' };
  if (IMAGE.has(extOf(filename)))
    return { tone: 'neutral', label: 'Read when needed', detail: 'XO reads its text the first time a goal or a question needs it.' };
  return {
    tone: 'neutral',
    label: 'Read when needed',
    detail: 'XO reads its text when a goal or a question needs it. Analyse it to read it as a procedure.',
  };
}
