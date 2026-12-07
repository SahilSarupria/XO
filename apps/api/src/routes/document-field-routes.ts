/**
 * Phase 1.2 (ADR 0069) — reading typed fields out of a workspace's documents.
 *
 *   GET  /workspaces/:ws/document-schemas                         the workspace's schemas, latest version of each (read role)
 *   GET  /workspaces/:ws/document-schemas/:id                     every version of one (read role)
 *   POST /workspaces/:ws/document-schemas                         add a schema, or its next version (author role)
 *   POST /workspaces/:ws/sources/:sourceId/field-readings          read a source against a schema (author role)
 *   GET  /workspaces/:ws/sources/:sourceId/field-readings          the readings of a source (read role)
 *
 * A reading says what was read, how (table, label or model), the quote behind every value, what was not read and why, and how the
 * schema's checks came out. Audit carries ids and counts only: never a value, a quote or the document's text.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readDocumentFields, SchemaError, validateSchema } from '@xo/document-fields';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { LocalFsBlobStore } from '@xo/storage';
import { recordAudit } from '../audit/record.js';
import type { AuditService } from '../audit/audit-service.js';
import { documentInputOf } from '../document-fields/input.js';
import { governedFieldModel } from '../document-fields/model.js';
import { DocumentFieldsStore, type StoredReading } from '../document-fields/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export function documentFieldsStore(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): DocumentFieldsStore {
  return new DocumentFieldsStore(new LocalFsBlobStore(join(dataConfig.dataRootDir, w.workspaceId, 'document-fields')));
}

/** Reads one stored source against a schema and keeps the reading. Used by the route and by workflows. */
export async function readSourceFields(
  ctx: {
    readonly workspace: WorkspaceRecord;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly audit?: AuditService;
    readonly readBy: string;
  },
  sourceId: string,
  schemaId: string,
  schemaVersion?: number,
  mapped?: {
    readonly id: string;
    readonly how: 'person' | 'layout';
    readonly columnMaps?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly fieldLabels?: Readonly<Record<string, string>>;
  },
  constants?: Readonly<Record<string, Readonly<Record<string, { readonly value: string; readonly from: string }>>>>,
): Promise<StoredReading> {
  const store = documentFieldsStore(ctx.workspace, ctx.dataConfig);
  const schema = await store.schema(schemaId, schemaVersion);
  if (schema === undefined)
    throw new NotFoundError(`no document schema ${schemaId}${schemaVersion !== undefined ? ` v${schemaVersion}` : ''}`);
  const sources = new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig));
  const record = await sources.get(sourceId);
  if (!record.ok) throw new NotFoundError(`no source ${sourceId}`);
  const bytes = await sources.getContent(sourceId);
  if (!bytes.ok) throw new NotFoundError(`the content of source ${sourceId} is missing`);
  const digest = createHash('sha256').update(bytes.value).digest('hex');
  if (digest !== record.value.digestSha256)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the stored bytes no longer match the source’s digest; nothing was read');
  const doc = documentInputOf(record.value.extension, bytes.value, record.value.originalFilename);
  if ('problem' in doc) throw new XoError(ErrorCode.PRECONDITION_FAILED, doc.problem);
  const governed = await governedFieldModel({
    workspace: ctx.workspace,
    dataConfig: ctx.dataConfig,
    env: ctx.env,
    ...(ctx.audit !== undefined ? { audit: ctx.audit } : {}),
    sourceId,
    schemaId: schema.id,
  });
  const reading = await readDocumentFields(doc, schema, {
    ...('model' in governed ? { model: governed.model, maxModelChars: governed.maxChars } : {}),
    ...(mapped?.columnMaps !== undefined ? { columnMaps: mapped.columnMaps } : {}),
    ...(mapped?.fieldLabels !== undefined ? { fieldLabels: mapped.fieldLabels } : {}),
    ...(constants !== undefined ? { constants } : {}),
  });
  const stored: StoredReading = {
    ...reading,
    sourceId,
    sourceDigestSha256: digest,
    readAt: new Date().toISOString(),
    readBy: ctx.readBy,
    ...('unavailable' in governed && reading.notRead.length > 0 ? { modelUnavailable: governed.unavailable } : {}),
    ...(mapped !== undefined ? { mapping: { id: mapped.id, how: mapped.how } } : {}),
  };
  await store.putReading(stored);
  return stored;
}

export function registerDocumentFieldRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be an object');
    return b.value;
  };

  router.get('/workspaces/:workspaceId/document-schemas', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { schemas: await documentFieldsStore(w, dataConfig).schemas() });
  });

  router.get('/workspaces/:workspaceId/document-schemas/:schemaId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const versions = await documentFieldsStore(w, dataConfig).schemaVersions(req.params['schemaId'] ?? '');
    if (versions.length === 0) throw new NotFoundError('no such document schema');
    return json(200, { versions });
  });

  router.post('/workspaces/:workspaceId/document-schemas', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'add a document schema' });
    let schema;
    try {
      schema = validateSchema((await body(req))['schema']);
    } catch (e) {
      if (e instanceof SchemaError) throw new XoError(ErrorCode.INVALID_ARGUMENT, `"schema": ${e.message}`);
      throw e;
    }
    const outcome = await documentFieldsStore(w, dataConfig).putSchema(schema);
    if (outcome === 'stale_version')
      throw new XoError(
        ErrorCode.ALREADY_EXISTS,
        `version ${schema.version} is not the next version of ${schema.id}; past versions never change`,
      );
    await recordAudit(req, w, dataConfig, {
      event: 'document_schema.added',
      result: 'succeeded',
      target: { kind: 'document-schema', id: schema.id },
      detail: { version: schema.version, fields: schema.fields.length, tables: schema.tables.length, checks: schema.checks.length },
    });
    return json(201, { schema });
  });

  router.post('/workspaces/:workspaceId/sources/:sourceId/field-readings', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'read fields out of a document' });
    const b = await body(req);
    if (typeof b['schemaId'] !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"schemaId" names a document schema');
    if (b['schemaVersion'] !== undefined && !Number.isInteger(b['schemaVersion']))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"schemaVersion" is a whole number');
    const sourceId = req.params['sourceId'] ?? '';
    const reading = await readSourceFields(
      { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}), readBy: callerIdentityId(req) },
      sourceId,
      b['schemaId'],
      b['schemaVersion'] as number | undefined,
    );
    await recordAudit(req, w, dataConfig, {
      event: 'document_fields.read',
      result: 'succeeded',
      target: { kind: 'source', id: sourceId },
      detail: {
        schemaId: reading.schemaId,
        schemaVersion: reading.schemaVersion,
        status: reading.status,
        fields: Object.keys(reading.fields).length,
        rows: Object.values(reading.tables).reduce((n, rows) => n + rows.length, 0),
        notRead: reading.notRead.length,
        checksFailed: reading.checks.filter((c) => c.outcome === 'failed').length,
        modelCalls: reading.modelCalls,
      },
    });
    return json(201, { reading });
  });

  router.get('/workspaces/:workspaceId/sources/:sourceId/field-readings', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { readings: await documentFieldsStore(w, dataConfig).readings(req.params['sourceId'] ?? '') });
  });
}
