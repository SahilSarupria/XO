/**
 * Phase 1.2 (ADR 0069) — a workspace's document schemas (every version kept: a reading names the version it used) and the
 * readings of its sources (the latest per source and schema, with the digest of the bytes read).
 */
import type { DocumentReading, DocumentSchema } from '@xo/document-fields';
import type { LocalFsBlobStore } from '@xo/storage';

export interface StoredReading extends DocumentReading {
  readonly sourceId: string;
  readonly sourceDigestSha256: string;
  readonly readAt: string;
  readonly readBy: string;
  /** Why no model read the rest, when none did. */
  readonly modelUnavailable?: string;
  /**
   * The confirmed mapping it was read with (understanding workstream, ADR 0079): a person's placement, or a remembered
   * layout (its knowledge claim). Absent when the schema's own names were enough.
   */
  readonly mapping?: { readonly id: string; readonly how: 'person' | 'layout' };
}

const dec = new TextDecoder();
const stampKey = (sourceId: string, schemaId: string) => `readings/${sourceId}/${schemaId}.stamp`;
/** When and from which bytes a reading was made, and with which mapping: equal stamps, the same reading. */
export const stampOf = (r: StoredReading): string =>
  JSON.stringify([r.readAt, r.sourceDigestSha256, r.schemaVersion, r.mapping?.id ?? null]);

export class DocumentFieldsStore {
  constructor(private readonly blobs: LocalFsBlobStore) {}

  private async json<T>(key: string): Promise<T | undefined> {
    const r = await this.blobs.get(key);
    if (!r.ok) return undefined;
    return JSON.parse(dec.decode(r.value)) as T;
  }

  /** All versions of a schema, oldest first. */
  async schemaVersions(id: string): Promise<DocumentSchema[]> {
    return (await this.json<{ versions: DocumentSchema[] }>(`document-schemas/${id}.json`))?.versions ?? [];
  }

  async schema(id: string, version?: number): Promise<DocumentSchema | undefined> {
    const all = await this.schemaVersions(id);
    return version === undefined ? all.at(-1) : all.find((s) => s.version === version);
  }

  async schemas(): Promise<DocumentSchema[]> {
    const keys = await this.blobs.list('document-schemas/');
    if (!keys.ok) return [];
    const out: DocumentSchema[] = [];
    for (const k of keys.value.filter((x) => x.endsWith('.json')).sort()) {
      const v = (await this.json<{ versions: DocumentSchema[] }>(k))?.versions.at(-1);
      if (v !== undefined) out.push(v);
    }
    return out;
  }

  /** Adds a version. Its number must be the next one: a schema's past versions never change. */
  async putSchema(s: DocumentSchema): Promise<'created' | 'stale_version'> {
    const all = await this.schemaVersions(s.id);
    if (s.version !== (all.at(-1)?.version ?? 0) + 1) return 'stale_version';
    const r = await this.blobs.put(`document-schemas/${s.id}.json`, JSON.stringify({ versions: [...all, s] }));
    if (!r.ok) throw r.error;
    return 'created';
  }

  /**
   * Stores a reading, and beside it a small stamp (when and from which bytes it was read, and with which mapping) that says
   * whether it changed without loading it (G16). The stamp is removed first and written last: a reading whose stamp is missing
   * is loaded to find out, never taken as unchanged.
   */
  async putReading(r: StoredReading): Promise<void> {
    await this.blobs.delete(stampKey(r.sourceId, r.schemaId));
    const res = await this.blobs.put(`readings/${r.sourceId}/${r.schemaId}.json`, JSON.stringify(r));
    if (!res.ok) throw res.error;
    await this.putStamp(r);
  }

  /** Writes the stamp of a stored reading (also for one stored before stamps). */
  async putStamp(r: StoredReading): Promise<void> {
    const res = await this.blobs.put(stampKey(r.sourceId, r.schemaId), stampOf(r));
    if (!res.ok) throw res.error;
  }

  /** The stamp of a source's reading as a schema, or undefined when there is none (no reading, or one stored before stamps). */
  async readingStamp(sourceId: string, schemaId: string): Promise<string | undefined> {
    const r = await this.blobs.get(stampKey(sourceId, schemaId));
    return r.ok ? dec.decode(r.value) : undefined;
  }

  /** A source's reading as one schema. */
  async reading(sourceId: string, schemaId: string): Promise<StoredReading | undefined> {
    return this.json<StoredReading>(`readings/${sourceId}/${schemaId}.json`);
  }

  async readings(sourceId: string): Promise<StoredReading[]> {
    const keys = await this.blobs.list(`readings/${sourceId}/`);
    if (!keys.ok) return [];
    const out: StoredReading[] = [];
    for (const k of keys.value.filter((x) => x.endsWith('.json')).sort()) {
      const v = await this.json<StoredReading>(k);
      if (v !== undefined) out.push(v);
    }
    return out;
  }
}
