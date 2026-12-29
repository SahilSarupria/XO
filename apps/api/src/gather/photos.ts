/** ADR 0169, 0175 — photos sent through a page that has no account: kept as documents of the workspace, in a folder of what they belong to. */
import { extname } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType } from '../sources/source.js';
import type { Where } from '../ways/service.js';

const PHOTOS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
const BY_TYPE: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
export interface PhotoIn {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}
export async function photosOf(form: FormData, most: number): Promise<PhotoIn[]> {
  const out: PhotoIn[] = [];
  for (const f of form.getAll('file').slice(0, most))
    if (typeof f !== 'string' && f.size > 0)
      out.push({ name: f.name.slice(0, 200), type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
  return out;
}
export const plainName = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** The photos as they are kept, or why they cannot be. No list is read out of them. */
export async function keepPhotos(
  c: Where,
  files: readonly PhotoIn[],
  o: {
    readonly by: string;
    readonly actor: string;
    readonly id: string;
    readonly folder: string;
    readonly name: string;
    readonly bytes: number;
  },
): Promise<readonly { readonly sourceId: string; readonly name: string }[] | string> {
  const kept: { sourceId: string; name: string }[] = [];
  for (const [i, f] of files.entries()) {
    const ext = PHOTOS.has(extname(f.name).toLowerCase())
      ? extname(f.name).toLowerCase()
      : BY_TYPE[f.type.toLowerCase().split(';')[0]!.trim()];
    if (ext === undefined) return 'That is no photo XO can keep. A JPG or PNG is';
    if (f.bytes.length > o.bytes) return 'That photo is too large: up to 15 MB';
    const name = `${plainName(o.name).slice(0, 100)}${files.length > 1 ? ` ${i + 1}` : ''}${ext}`;
    try {
      const source = await storeSourceBytes(
        {
          workspace: c.workspace,
          dataConfig: c.dataConfig,
          identityId: o.by,
          audit: async (entry) => {
            await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({ ...entry, actor: { identityId: o.actor, kind: 'system' } });
          },
        },
        name,
        ext,
        inferMediaType(ext, undefined),
        f.bytes,
        { kind: 'gathered', gatherId: o.id, folder: o.folder },
      );
      kept.push({ sourceId: source.sourceId, name });
    } catch (e) {
      if (e instanceof XoError && e.code === ErrorCode.INVALID_ARGUMENT) return 'That photo cannot be opened. Please take it again';
      throw e;
    }
  }
  return kept;
}
