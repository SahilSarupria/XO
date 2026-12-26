import { readBytes } from '../platform/client';

/**
 * Hands text to the browser as a file download. The text is written exactly as given: an audit evidence pack is
 * delivered byte-for-byte as the server produced it, never re-serialized here.
 */
export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Hands bytes to the browser as a file download, exactly as received (a document is never re-encoded). */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** A file's bytes as base64, for a request that carries them. */
export const base64Of = async (f: File): Promise<string> => base64OfBytes(new Uint8Array(await readBytes(f)));
export function base64OfBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
/** Bytes that came as base64, handed to the browser as the file they are. */
export const downloadBase64 = (filename: string, base64: string): void =>
  downloadBlob(filename, new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]));
