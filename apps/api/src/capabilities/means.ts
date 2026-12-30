/**
 * ADR 0092 — what a workspace has connected, declared, checked and stopped, as the capability registry reads it: the mail account
 * it sends through, the mailboxes and drives it reads, its destinations, its declared integrations and which of their operations a
 * manager checked, whether a model is chosen, its people, and its emergency stops. Facts only: no secret, no address.
 */
import {
  resolveCapabilities,
  type ApplicationCapabilities,
  type CapabilityContract,
  type MailProvider,
  type ResolvedCapability,
  type WorkspaceMeans,
} from '@xo/capability-registry';
import { loadCredentialsConfig, workspaceBroker } from '../credentials/credentials.js';
import { listDestinations } from '../goals/destinations.js';
import { planMembers } from '../goals/members.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import { readStops } from '../workflow-controls/emergency-stops.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { contractOf, listIntegrations, type Integration } from './integrations.js';
import { installedPackages } from './packages.js';

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}

const mailProvider = (provider: string, kind: string): MailProvider | undefined =>
  provider === 'google' ? 'google' : provider === 'microsoft' ? 'microsoft' : kind === 'basic' ? 'smtp' : undefined;

/**
 * C9: the contracts attached applications defined themselves and a manager accepted, from the operations that carry them (each
 * integration operation holds its accepted contract, so this never disagrees with what a run would call).
 */
function applicationsOf(integrations: readonly Integration[]): ApplicationCapabilities[] {
  const out: ApplicationCapabilities[] = [];
  for (const i of integrations) {
    const contracts = new Map<string, CapabilityContract>();
    for (const o of i.operations) {
      const contract = o.own !== undefined ? contractOf(o) : undefined;
      if (contract !== undefined) contracts.set(contract.id, contract);
    }
    if (contracts.size > 0) out.push({ name: i.name, integrationId: i.integrationId, contracts: [...contracts.values()] });
  }
  return out;
}

export async function workspaceMeans(c: Ctx, callerId: string): Promise<WorkspaceMeans> {
  // the mail account a workflow can send through: an active connection allowed to send
  let mailSending: MailProvider | undefined;
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))().catch(
    () => undefined,
  );
  if (config !== undefined) {
    const creds = await workspaceBroker(c.workspace, c.dataConfig.dataRootDir, config)
      .list()
      .catch(() => []);
    const sender = creds.find((x) => x.state === 'active' && x.capabilities.includes('mail.send'));
    if (sender !== undefined) mailSending = mailProvider(sender.provider, sender.kind);
  }
  const connections = (await new FsSourceConnectionStore(c.workspace, c.dataConfig).list().catch(() => [])).filter(
    (x) => x.retiredAt === undefined,
  );
  const mailboxes = connections
    .filter((x) => x.kind === 'mailbox' && x.mailbox !== undefined)
    .map((x): MailProvider =>
      x.mailbox!.protocol === 'gmail_api' ? 'google' : x.mailbox!.protocol === 'microsoft_graph' ? 'microsoft' : 'imap',
    );
  const drives = connections
    .filter((x) => x.kind === 'google_drive' || x.kind === 'microsoft_drive')
    .map((x): MailProvider => (x.kind === 'google_drive' ? 'google' : 'microsoft'));
  const settings = await new FsSettingsStore(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId)
    .get()
    .catch(() => undefined);
  const stops = await readStops(c.dataConfig.dataRootDir, c.workspace.workspaceId);
  const integrations = await listIntegrations(c).catch(() => []);
  return {
    ...(mailSending !== undefined ? { mailSending } : {}),
    mailboxes,
    drives,
    destinations: (await listDestinations(c).catch(() => [])).map((d) => ({ id: d.destinationId, name: d.name, kind: d.kind })),
    applications: applicationsOf(integrations),
    integrations: integrations.map((i) => ({
      integrationId: i.integrationId,
      name: i.name,
      system: i.system,
      ...(i.recipe !== undefined ? { recipe: i.recipe } : {}),
      operations: i.operations.map((o) => ({
        operationId: o.operationId,
        capability: o.capability,
        label: o.label,
        verified: o.verified !== undefined,
      })),
    })),
    // ADR 0093: what installed XO packages decide
    packages: (await installedPackages(c).catch(() => [])).map((p) => p.capabilities),
    model: settings?.model.primary !== null && settings?.model.primary !== undefined,
    members: (await planMembers(c.workspace, callerId)).length,
    // a stop on the whole workspace stops every outside system; otherwise connector and capability stops by their target
    stopped: stops.some((s) => s.scope === 'workflow' && s.target === '*')
      ? ['xo', ...integrations.map((i) => i.integrationId)]
      : stops.filter((s) => s.scope === 'connector' || s.scope === 'capability').map((s) => s.target),
  };
}

export async function workspaceCapabilities(c: Ctx, callerId: string): Promise<{ means: WorkspaceMeans; resolved: ResolvedCapability[] }> {
  const means = await workspaceMeans(c, callerId);
  return { means, resolved: resolveCapabilities(means) };
}
