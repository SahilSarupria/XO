import { randomUUID, createHash } from 'node:crypto';
import type { Result } from '@xo/types';
import { err, ok } from '@xo/types';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { BlobStore } from '@xo/storage';
import { isValidSourceId, type CreateSourceInput, type SourceRecord, type SourceStore } from './source.js';

function contentKey(sourceId: string): string {
  return `${sourceId}/content`;
}

function metadataKey(sourceId: string): string {
  return `${sourceId}/metadata.json`;
}

function mintSourceId(): string {
  return `src_${randomUUID().replace(/-/g, '')}`;
}

/** A fresh source id, for a record that others must reference before it is created (an email and its attachments). */
export function newSourceId(): string {
  return mintSourceId();
}

function decodeRecord(bytes: Uint8Array): SourceRecord | undefined {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as SourceRecord;
  } catch {
    return undefined;
  }
}

/**
 * `BlobStore`-backed `SourceStore` — same shape as `FsWorkspaceStore`
 * (P0.1) and `FsApiKeyStore`: one JSON metadata record per entity, plus
 * here, one additional raw-bytes key per entity for content. Every
 * instance is constructed already scoped to exactly one workspace's own
 * sources directory (see `workspace/workspace-context.ts#workspaceSourcesStore`)
 * — this class has no notion of `workspaceId` as a filter, only as a
 * field recorded onto each `SourceRecord` for the caller's own
 * bookkeeping/response shape.
 */
/** Records read at once when listing. */
const LIST_READ_AHEAD = 64;

export class FsSourceStore implements SourceStore {
  constructor(private readonly store: BlobStore) {}

  async create(workspaceId: string, identityId: string, input: CreateSourceInput): Promise<Result<SourceRecord, XoError>> {
    if (input.sourceId !== undefined) {
      if (!isValidSourceId(input.sourceId)) return err(new XoError(ErrorCode.INVALID_ARGUMENT, 'invalid pre-minted source id'));
      if (await this.store.has(metadataKey(input.sourceId))) return err(new XoError(ErrorCode.ALREADY_EXISTS, 'source id already in use'));
    }
    let sourceId = input.sourceId ?? mintSourceId();
    let attempts = 0;
    while (input.sourceId === undefined && (await this.store.has(metadataKey(sourceId)))) {
      if (++attempts > 5) return err(new XoError(ErrorCode.UNKNOWN, 'could not mint a unique source id'));
      sourceId = mintSourceId();
    }

    const digestSha256 = createHash('sha256').update(input.bytes).digest('hex');

    const putContent = await this.store.put(contentKey(sourceId), input.bytes, { contentType: input.mediaType });
    if (!putContent.ok) return err(putContent.error);

    const record: SourceRecord = {
      sourceId,
      workspaceId,
      identityId,
      originalFilename: input.originalFilename,
      mediaType: input.mediaType,
      extension: input.extension,
      byteSize: input.bytes.length,
      digestSha256,
      createdAt: new Date().toISOString(),
      contentStorageKey: contentKey(sourceId),
      status: 'stored',
      ...(input.origin !== undefined ? { origin: input.origin } : {}),
      ...(input.ingestNotes !== undefined && input.ingestNotes.length > 0 ? { ingestNotes: input.ingestNotes } : {}),
      ...(input.stats !== undefined && Object.keys(input.stats).length > 0 ? { stats: input.stats } : {}),
      ...(input.attachments !== undefined && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
    };

    const putMetadata = await this.store.put(metadataKey(sourceId), JSON.stringify(record), { contentType: 'application/json' });
    if (!putMetadata.ok) {
      // Best-effort cleanup of the content we just wrote — an orphaned
      // content blob with no metadata record is inert (never listed,
      // never resolvable by id) but there is no reason to leave it.
      await this.store.delete(contentKey(sourceId));
      return err(putMetadata.error);
    }

    return ok(record);
  }

  async get(sourceId: string): Promise<Result<SourceRecord, NotFoundError>> {
    if (!isValidSourceId(sourceId)) return err(new NotFoundError(`source "${sourceId}"`));
    const raw = await this.store.get(metadataKey(sourceId));
    if (!raw.ok) return err(new NotFoundError(`source "${sourceId}"`));
    const record = decodeRecord(raw.value);
    if (record === undefined) return err(new NotFoundError(`source "${sourceId}" (stored record is corrupt)`));
    return ok(record);
  }

  async getContent(sourceId: string): Promise<Result<Uint8Array, NotFoundError>> {
    // Confirm the metadata record exists first — a content blob with no
    // (or a since-deleted) metadata record is never reachable through
    // this method, even if bytes happen to still be on disk (e.g. a
    // half-finished `delete()` — see below).
    const found = await this.get(sourceId);
    if (!found.ok) return err(found.error);
    const raw = await this.store.get(contentKey(sourceId));
    if (!raw.ok) return err(new NotFoundError(`source "${sourceId}" content`));
    return ok(raw.value);
  }

  async list(): Promise<Result<readonly SourceRecord[], XoError>> {
    const listed = await this.store.list();
    if (!listed.ok) {
      // No sources uploaded to this workspace yet at all — a normal
      // state, never an error a caller of `GET .../sources` should have
      // to special-case (same reasoning as `FsWorkspaceStore.listByIdentity`).
      if (listed.error.code === ErrorCode.STORAGE_OBJECT_NOT_FOUND) return ok([]);
      return err(listed.error);
    }

    // K17: read a few dozen records at a time (a workspace of 50,000 files is listed in seconds, not one read after another)
    const keys = listed.value.filter((key) => key.endsWith('/metadata.json'));
    const records: SourceRecord[] = [];
    for (let i = 0; i < keys.length; i += LIST_READ_AHEAD) {
      const read = await Promise.all(keys.slice(i, i + LIST_READ_AHEAD).map((key) => this.store.get(key)));
      for (const raw of read) {
        if (!raw.ok) continue;
        const record = decodeRecord(raw.value);
        if (record !== undefined) records.push(record);
      }
    }
    records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return ok(records);
  }

  async retire(sourceId: string, retired: NonNullable<SourceRecord['retired']>): Promise<Result<SourceRecord, NotFoundError | XoError>> {
    const found = await this.get(sourceId);
    if (!found.ok) return err(found.error);
    if (found.value.retired !== undefined) return ok(found.value);
    const next: SourceRecord = { ...found.value, retired };
    const put = await this.store.put(metadataKey(sourceId), JSON.stringify(next), { contentType: 'application/json' });
    if (!put.ok) return err(put.error);
    return ok(next);
  }

  async file(sourceId: string, filedIn: NonNullable<SourceRecord['filedIn']>): Promise<Result<SourceRecord, NotFoundError | XoError>> {
    const found = await this.get(sourceId);
    if (!found.ok) return err(found.error);
    const next: SourceRecord = { ...found.value, filedIn };
    const put = await this.store.put(metadataKey(sourceId), JSON.stringify(next), { contentType: 'application/json' });
    if (!put.ok) return err(put.error);
    return ok(next);
  }

  async delete(sourceId: string): Promise<Result<void, NotFoundError>> {
    const found = await this.get(sourceId);
    if (!found.ok) return err(found.error);

    const deleteContent = await this.store.delete(contentKey(sourceId));
    // Always attempt to remove the metadata record too, even if content
    // deletion reported a failure — an orphaned metadata record pointing
    // at now-missing content is strictly worse (it would show up in
    // listings and 200 on `get()`, then 404 only on `.../content`) than
    // an orphaned content blob, which is already inert (see `create`'s
    // own comment above).
    const deleteMetadata = await this.store.delete(metadataKey(sourceId));
    if (!deleteContent.ok) return err(new NotFoundError(`source "${sourceId}" content (delete failed)`));
    if (!deleteMetadata.ok) return err(new NotFoundError(`source "${sourceId}" metadata (delete failed)`));
    return ok(undefined);
  }
}
