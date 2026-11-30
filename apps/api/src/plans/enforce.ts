/**
 * P-3 — the metered points call these. Each refuses with a `QuotaExceededError` (402) in plain words, and records one instance
 * audit event `quota.exceeded` (ids, the limit's name and its numbers only).
 */
import { SYSTEM_ACTOR } from '@xo/audit';
import { newCorrelationId, type AuditService } from '../audit/audit-service.js';
import { organizationStoreFor, type OrganizationRecord } from '../organizations/organization.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { checkGauge, consume, gauges, QuotaExceededError, type Gauges } from './plans.js';

async function refused(audit: AuditService | undefined, orgId: string, e: QuotaExceededError): Promise<never> {
  const c = (e.context ?? {}) as { limit?: string; allowed?: number; used?: number; plan?: string };
  await audit?.tryRecord({
    action: 'quota.check',
    actor: SYSTEM_ACTOR,
    correlationId: newCorrelationId(),
    target: { kind: 'organization', id: orgId },
    type: 'quota.exceeded',
    outcome: 'denied',
    metadata: { limit: c.limit ?? '', allowed: c.allowed ?? 0, used: c.used ?? 0, plan: c.plan ?? '' },
  });
  throw e;
}

async function guard<T>(audit: AuditService | undefined, orgId: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof QuotaExceededError && orgId !== undefined) return refused(audit, orgId, e);
    throw e;
  }
}

/** A workflow run is about to be requested. */
export function meterRun(dataConfig: WorkspaceDataConfig, workspace: WorkspaceRecord, audit?: AuditService): Promise<void> {
  return guard(audit, workspace.orgId, () => consume(dataConfig, workspace.orgId, 'runsPerMonth'));
}

/** A governed model call is about to be reserved; false when the plan has none left (the caller refuses the call). */
export async function meterModelCall(dataConfig: WorkspaceDataConfig, workspace: WorkspaceRecord, audit?: AuditService): Promise<boolean> {
  try {
    await guard(audit, workspace.orgId, () => consume(dataConfig, workspace.orgId, 'modelCallsPerMonth'));
    return true;
  } catch (e) {
    if (e instanceof QuotaExceededError) return false;
    throw e;
  }
}

export async function organizationGauges(dataConfig: WorkspaceDataConfig, org: OrganizationRecord): Promise<Gauges> {
  const records = (await dataConfig.listOrgWorkspaces?.(org.orgId)) ?? [];
  const byId = new Map(records.map((w) => [w.workspaceId, w]));
  return gauges(
    dataConfig.dataRootDir,
    org,
    records.map((w) => w.workspaceId),
    async (id) => (await new FsSourceConnectionStore(byId.get(id)!, dataConfig).list()).filter((c) => c.retiredAt === undefined).length,
  );
}

async function orgOf(dataConfig: WorkspaceDataConfig, orgId: string | undefined): Promise<OrganizationRecord | undefined> {
  return orgId === undefined ? undefined : organizationStoreFor(dataConfig.dataRootDir).get(orgId);
}

/** `adding` bytes are about to be stored in a workspace. */
export async function checkStorage(
  dataConfig: WorkspaceDataConfig,
  workspace: WorkspaceRecord,
  adding: number,
  audit?: AuditService,
): Promise<void> {
  const org = await orgOf(dataConfig, workspace.orgId);
  if (org === undefined) return;
  const g = await organizationGauges(dataConfig, org);
  await guard(audit, org.orgId, () => checkGauge(dataConfig, org, 'storageBytes', g.storageBytes, adding));
}

/** A source connection is about to be made in a workspace. */
export async function checkConnections(dataConfig: WorkspaceDataConfig, workspace: WorkspaceRecord, audit?: AuditService): Promise<void> {
  const org = await orgOf(dataConfig, workspace.orgId);
  if (org === undefined) return;
  const g = await organizationGauges(dataConfig, org);
  await guard(audit, org.orgId, () => checkGauge(dataConfig, org, 'connectedSources', g.connectedSources, 1));
}

/** A person is about to join an organization. */
export async function checkMembers(dataConfig: WorkspaceDataConfig, org: OrganizationRecord, audit?: AuditService): Promise<void> {
  await guard(audit, org.orgId, () => checkGauge(dataConfig, org, 'members', org.members.length, 1));
}
