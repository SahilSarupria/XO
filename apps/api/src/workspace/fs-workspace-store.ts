import { randomUUID } from 'node:crypto';
import type { Result } from '@xo/types';
import { err, ok } from '@xo/types';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { BlobStore } from '@xo/storage';
import {
  isValidWorkspaceId,
  type CreateWorkspaceInput,
  type WorkspacePatch,
  type WorkspaceRecord,
  type WorkspaceStore,
} from './workspace.js';

const RECORD_PREFIX = 'workspaces/by-id/';

function recordKey(workspaceId: string): string {
  return `${RECORD_PREFIX}${encodeURIComponent(workspaceId)}.json`;
}

/**
 * O10 — indexes, so listing a person's or an organisation's workspaces reads only theirs, not every workspace of the instance.
 * One empty marker per (person, workspace) and (organisation, workspace): adding or removing one is a single write, so two
 * processes never lose each other's change. A marker is written BEFORE the record that needs it and removed AFTER the record
 * that no longer does, so the index is always a superset; a reader checks each record it finds. An instance written before the
 * index builds it once (`INDEX_COMPLETE`).
 */
const INDEX_PREFIX = 'workspaces/index/';
const INDEX_COMPLETE = `${INDEX_PREFIX}complete-v1`;
const byIdentity = (identityId: string, workspaceId?: string) =>
  `${INDEX_PREFIX}by-identity/${encodeURIComponent(identityId)}/${workspaceId !== undefined ? encodeURIComponent(workspaceId) : ''}`;
const byOrg = (orgId: string, workspaceId?: string) =>
  `${INDEX_PREFIX}by-org/${encodeURIComponent(orgId)}/${workspaceId !== undefined ? encodeURIComponent(workspaceId) : ''}`;
const peopleOf = (r: Pick<WorkspaceRecord, 'identityId' | 'members'>): Set<string> =>
  new Set([r.identityId, ...(r.members ?? []).map((m) => m.identityId)]);

function mintWorkspaceId(): string {
  return `ws_${randomUUID().replace(/-/g, '')}`;
}

function decodeRecord(bytes: Uint8Array): WorkspaceRecord | undefined {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as WorkspaceRecord;
  } catch {
    return undefined;
  }
}

/**
 * Local-filesystem `WorkspaceStore`, built on `@xo/storage`'s
 * `BlobStore` — the exact same shape `FsApiKeyStore` uses (one JSON
 * record per file, `Result`-returning throughout, no new persistence
 * abstraction invented, per the milestone's "do not introduce Postgres/
 * Redis/S3/queues" instruction). Every write goes through the injected
 * `BlobStore`, which is what actually enforces "no path escapes the
 * store root" (`LocalFsBlobStore.resolveKey`) — this class never
 * touches `node:fs` directly and never builds a filesystem path itself.
 */
export class FsWorkspaceStore implements WorkspaceStore {
  constructor(private readonly store: BlobStore) {}

  async create(identityId: string, input: CreateWorkspaceInput = {}): Promise<Result<WorkspaceRecord, XoError>> {
    // Collision odds on a 128-bit random id are negligible, but the
    // store still checks rather than silently overwriting — same
    // defensive posture `FsApiKeyStore.create` takes for `keyHash`.
    let workspaceId = mintWorkspaceId();
    let attempts = 0;
    while (await this.store.has(recordKey(workspaceId))) {
      if (++attempts > 5) return err(new XoError(ErrorCode.UNKNOWN, 'could not mint a unique workspace id'));
      workspaceId = mintWorkspaceId();
    }

    const record: WorkspaceRecord = {
      workspaceId,
      identityId,
      ...(input.orgId !== undefined ? { orgId: input.orgId } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.region !== undefined ? { region: input.region } : {}),
      ...(input.sample !== undefined ? { sample: input.sample } : {}),
      ...(input.sandbox !== undefined ? { sandbox: input.sandbox } : {}),
      createdAt: new Date().toISOString(),
      storageKeyPrefix: `workspace-data/${workspaceId}/`,
    };

    await this.indexAdd(record);
    const putResult = await this.store.put(recordKey(workspaceId), JSON.stringify(record), { contentType: 'application/json' });
    if (!putResult.ok) return err(putResult.error);
    return ok(record);
  }

  private async mark(key: string): Promise<void> {
    const r = await this.store.put(key, '', { contentType: 'application/octet-stream' });
    if (!r.ok) throw r.error;
  }
  private async unmark(key: string): Promise<void> {
    await this.store.delete(key).catch(() => undefined);
  }
  private async indexAdd(r: WorkspaceRecord): Promise<void> {
    for (const id of peopleOf(r)) await this.mark(byIdentity(id, r.workspaceId));
    if (r.orgId !== undefined) await this.mark(byOrg(r.orgId, r.workspaceId));
  }
  private async indexRemove(r: WorkspaceRecord, keep?: WorkspaceRecord): Promise<void> {
    const still = keep !== undefined ? peopleOf(keep) : new Set<string>();
    for (const id of peopleOf(r)) if (!still.has(id)) await this.unmark(byIdentity(id, r.workspaceId));
    if (r.orgId !== undefined && keep?.orgId !== r.orgId) await this.unmark(byOrg(r.orgId, r.workspaceId));
  }

  /** O10: builds the index from every record, once per instance (an instance written before it existed). */
  private building: Promise<void> | undefined;
  private async ensureIndex(): Promise<void> {
    if (await this.store.has(INDEX_COMPLETE)) return;
    this.building ??= (async () => {
      const listed = await this.store.list(RECORD_PREFIX);
      if (listed.ok)
        for (const key of listed.value) {
          const raw = await this.store.get(key);
          const record = raw.ok ? decodeRecord(raw.value) : undefined;
          if (record !== undefined) await this.indexAdd(record);
        }
      await this.mark(INDEX_COMPLETE);
    })().finally(() => {
      this.building = undefined;
    });
    await this.building;
  }

  /** The records an index prefix names, each read and checked (the index may name a workspace that has since left). */
  private async fromIndex(prefix: string, keep: (r: WorkspaceRecord) => boolean): Promise<Result<readonly WorkspaceRecord[], XoError>> {
    await this.ensureIndex();
    const listed = await this.store.list(prefix);
    if (!listed.ok) return ok([]);
    const records: WorkspaceRecord[] = [];
    for (const key of [...listed.value].sort()) {
      const workspaceId = decodeURIComponent(key.slice(key.lastIndexOf('/') + 1));
      const r = await this.get(workspaceId);
      if (r.ok && keep(r.value)) records.push(r.value);
    }
    return ok(records);
  }

  async get(workspaceId: string): Promise<Result<WorkspaceRecord, NotFoundError>> {
    // Reject a syntactically-invalid id before ever touching storage —
    // see `isValidWorkspaceId`'s doc comment for why this is
    // defense-in-depth on top of, not instead of, the storage layer's
    // own traversal guard.
    if (!isValidWorkspaceId(workspaceId)) return err(new NotFoundError(`workspace "${workspaceId}"`));

    const raw = await this.store.get(recordKey(workspaceId));
    if (!raw.ok) return err(new NotFoundError(`workspace "${workspaceId}"`));
    const record = decodeRecord(raw.value);
    if (record === undefined) return err(new NotFoundError(`workspace "${workspaceId}" (stored record is corrupt)`));
    return ok(record);
  }

  async restore(record: WorkspaceRecord): Promise<Result<WorkspaceRecord, XoError>> {
    if (!isValidWorkspaceId(record.workspaceId)) return err(new XoError(ErrorCode.INVALID_ARGUMENT, 'not a workspace id'));
    if (await this.store.has(recordKey(record.workspaceId)))
      return err(new XoError(ErrorCode.ALREADY_EXISTS, `workspace ${record.workspaceId} already exists here`));
    await this.indexAdd(record);
    const put = await this.store.put(recordKey(record.workspaceId), JSON.stringify(record), { contentType: 'application/json' });
    return put.ok ? ok(record) : err(put.error);
  }

  async remove(workspaceId: string): Promise<Result<void, XoError>> {
    if (!isValidWorkspaceId(workspaceId)) return ok(undefined);
    const before = await this.get(workspaceId);
    const r = await this.store.delete(recordKey(workspaceId));
    if (!(r.ok || r.error.code === ErrorCode.STORAGE_OBJECT_NOT_FOUND)) return err(r.error);
    if (before.ok) await this.indexRemove(before.value);
    return ok(undefined);
  }

  async listByOrg(orgId: string): Promise<Result<readonly WorkspaceRecord[], XoError>> {
    return this.fromIndex(byOrg(orgId), (r) => r.orgId === orgId);
  }

  async listByIdentity(identityId: string): Promise<Result<readonly WorkspaceRecord[], XoError>> {
    return this.fromIndex(byIdentity(identityId), (r) => peopleOf(r).has(identityId));
  }

  async listUnorganized(): Promise<Result<readonly WorkspaceRecord[], XoError>> {
    const listed = await this.store.list(RECORD_PREFIX);
    if (!listed.ok) return err(listed.error);
    const out: WorkspaceRecord[] = [];
    for (const key of listed.value) {
      const raw = await this.store.get(key);
      const record = raw.ok ? decodeRecord(raw.value) : undefined;
      if (record !== undefined && record.orgId === undefined) out.push(record);
    }
    return ok(out.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  }

  async adoptIntoOrganization(workspaceId: string, orgId: string): Promise<Result<WorkspaceRecord, NotFoundError | XoError>> {
    const previous = this.queues.get(workspaceId) ?? Promise.resolve();
    const run = previous.then(async (): Promise<Result<WorkspaceRecord, NotFoundError | XoError>> => {
      const current = await this.get(workspaceId);
      if (!current.ok) return err(current.error);
      if (current.value.orgId !== undefined)
        return err(new XoError(ErrorCode.PRECONDITION_FAILED, `workspace "${workspaceId}" already belongs to an organization`));
      const next: WorkspaceRecord = { ...current.value, orgId };
      await this.indexAdd(next);
      const put = await this.store.put(recordKey(workspaceId), JSON.stringify(next), { contentType: 'application/json' });
      if (!put.ok) return err(put.error);
      return ok(next);
    });
    this.queues.set(
      workspaceId,
      run.catch(() => undefined),
    );
    return run;
  }

  /** Per-workspace in-process write queue: two concurrent `update`s of one workspace apply one after the other rather than clobbering each other. */
  private readonly queues = new Map<string, Promise<unknown>>();

  async update(workspaceId: string, patch: WorkspacePatch): Promise<Result<WorkspaceRecord, NotFoundError | XoError>> {
    const previous = this.queues.get(workspaceId) ?? Promise.resolve();
    const run = previous.then(() => this.applyUpdate(workspaceId, patch));
    this.queues.set(
      workspaceId,
      run.catch(() => undefined),
    );
    return run;
  }

  private async applyUpdate(workspaceId: string, patch: WorkspacePatch): Promise<Result<WorkspaceRecord, NotFoundError | XoError>> {
    const current = await this.get(workspaceId);
    if (!current.ok) return err(current.error);
    const next: WorkspaceRecord = {
      ...current.value,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.region !== undefined ? { region: patch.region } : {}),
      ...(patch.members !== undefined ? { members: patch.members } : {}),
    };
    if (patch.members !== undefined) await this.indexAdd(next);
    const put = await this.store.put(recordKey(workspaceId), JSON.stringify(next), { contentType: 'application/json' });
    if (!put.ok) return err(put.error);
    if (patch.members !== undefined) await this.indexRemove(current.value, next);
    return ok(next);
  }
}
