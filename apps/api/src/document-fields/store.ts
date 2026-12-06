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
   * The confirmed mapping it was read with (brokerage reconciliation vertical, ADR 0078): a person's placement, or a remembered
   * layout (its knowledge claim). Absent when the schema's own names were enough.
   */
  readonly mapping?: { readonly id: string; readonly how: 'person' | 'layout' };
}

const dec = new TextDecoder();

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

  async putReading(r: StoredReading): Promise<void> {
    const res = await this.blobs.put(`readings/${r.sourceId}/${r.schemaId}.json`, JSON.stringify(r));
    if (!res.ok) throw res.error;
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
