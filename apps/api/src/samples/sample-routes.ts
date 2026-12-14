/**
 * P-6 — sample workspaces: the "Try it with a sample workspace" entry of the public site. After sign-up, the app opens one of the
 * three examples as a workspace of the new organization, with its made-up documents stored as ordinary sources (origin `sample`).
 *
 *   GET  /samples                                     the samples (id, name, industry, summary, file count)
 *   POST /organizations/:orgId/sample-workspaces      { sample }  any member; 201 with the workspace and its sources
 *
 * The documents are in `apps/api/config/samples/<id>/`, listed by `index.json`; every one is named "Sample - …" and says it is
 * made up. They count against the organization's storage like any upload, so the plan limits apply.
 */
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf } from '../organizations/organization.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType } from '../sources/source.js';
import { toWireRecord } from '../routes/workspace-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export const SAMPLES_DIR = fileURLToPath(new URL('../../config/samples/', import.meta.url));

export interface SampleSpec {
  readonly id: string;
  readonly name: string;
  readonly industry: string;
  readonly summary: string;
  readonly files: readonly string[];
}

let cached: readonly SampleSpec[] | undefined;
export async function loadSamples(dir = SAMPLES_DIR): Promise<readonly SampleSpec[]> {
  if (cached !== undefined && dir === SAMPLES_DIR) return cached;
  const raw = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')) as { schema?: string; samples?: SampleSpec[] };
  if (raw.schema !== 'xo.samples.v1' || !Array.isArray(raw.samples)) throw new Error(`${dir}index.json is not xo.samples.v1`);
  for (const s of raw.samples) {
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(s.id)) throw new Error(`sample id "${s.id}" is not valid`);
    for (const f of s.files)
      if (!/^Sample - [^/\\]+\.(md|csv)$/.test(f)) throw new Error(`sample file "${f}" must be named "Sample - …" (.md or .csv)`);
  }
  if (dir === SAMPLES_DIR) cached = raw.samples;
  return raw.samples;
}

export function registerSampleRoutes(router: Router, dataConfig: WorkspaceDataConfig, workspaceStore: WorkspaceStore): void {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };

  router.get(
    '/samples',
    guarded(async () => {
      const samples = await loadSamples();
      return json(200, {
        samples: samples.map((s) => ({ id: s.id, name: s.name, industry: s.industry, summary: s.summary, files: s.files.length })),
      });
    }),
  );

  router.post(
    '/organizations/:orgId/sample-workspaces',
    guarded(async (req) => {
      const id = req.params['orgId'] ?? '';
      const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
      const identityId = req.identity?.identityId;
      if (org === undefined || identityId === undefined || orgRoleOf(org, identityId) === undefined)
        throw new NotFoundError(`organization "${id}"`);
      if (org.deletion !== undefined)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this organization is being deleted; an owner can cancel the deletion');
      const body = await req.json<{ sample?: unknown }>();
      if (!body.ok) throw body.error;
      const wanted = body.value.sample;
      const samples = await loadSamples();
      const spec = samples.find((s) => s.id === wanted);
      if (spec === undefined)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"sample" must be one of: ${samples.map((s) => s.id).join(', ')}`);

      const created = await workspaceStore.create(identityId, { name: spec.name, orgId: org.orgId, sample: spec.id });
      if (!created.ok) throw created.error;
      const workspace = created.value;
      await recordAudit(req, workspace, dataConfig, {
        event: 'workspace.created',
        result: 'succeeded',
        target: { kind: 'workspace', id: workspace.workspaceId, label: spec.name },
        detail: { sample: spec.id },
      });
      const sources = await storeSample(req, workspace, dataConfig, identityId, spec);
      return json(201, { workspace: toWireRecord(workspace, identityId), sources });
    }),
  );
}

/** Stores a sample's made-up documents in a workspace as ordinary sources (origin `sample`). */
export async function storeSample(
  req: ApiRequest,
  workspace: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  identityId: string,
  spec: SampleSpec,
): Promise<{ sourceId: string; filename: string }[]> {
  const ctx = {
    workspace,
    dataConfig,
    identityId,
    audit: (entry: Parameters<typeof recordAudit>[3]) => recordAudit(req, workspace, dataConfig, entry),
  };
  const sources: { sourceId: string; filename: string }[] = [];
  for (const f of spec.files) {
    const bytes = new Uint8Array(await readFile(join(SAMPLES_DIR, spec.id, f)));
    const ext = extname(f);
    const s = await storeSourceBytes(ctx, f, ext, inferMediaType(ext, undefined), bytes, { kind: 'sample', sample: spec.id });
    sources.push({ sourceId: s.sourceId, filename: f });
  }
  return sources;
}
