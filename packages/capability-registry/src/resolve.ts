/**
 * ADR 0092 — what a workspace may use now: each capability's state, from what the workspace has connected, declared, checked and
 * stopped. Knowing that a business needs something is not permission to do it: only `authorized` means may be put in a plan that
 * runs; the rest are said with what would change them.
 */
import { CATALOGUE } from './catalogue.js';
import { PROVIDERS } from './providers.js';
import type { CapabilityContract, CapabilityState, Means, Provider, ProviderBinding, ResolvedCapability, WorkspaceMeans } from './types.js';

const RANK: Readonly<Record<CapabilityState, number>> = { authorized: 3, unverified: 2, available: 1, unavailable: 0 };
const PROOF: Readonly<Record<ProviderBinding['evidence'], number>> = { production: 3, sandbox: 2, fake_server: 1, none: 0 };
const MAIL_NAMES: Readonly<Record<string, string>> = { google: 'Google', microsoft: 'Microsoft', smtp: 'SMTP', imap: 'IMAP' };

/** The operation name a capability has on a workflow's connector (Workflow IR ids take no dots). */
export const capabilityOperation = (capability: string): string => capability.replace(/\./g, '_');

/** A stop on the connector, on this capability's operation of it, or on the capability everywhere (`cap:<id>`). */
function stopped(means: WorkspaceMeans, capability: string, connector: string): boolean {
  const s = new Set(means.stopped ?? []);
  return s.has(`cap:${capability}`) || s.has(connector) || s.has(`${connector}.${capabilityOperation(capability)}`);
}

function meansOf(p: Provider, x: ProviderBinding, c: CapabilityContract, w: WorkspaceMeans): Means[] {
  const base = { providerId: p.id, providerName: p.name, via: p.via, evidence: x.evidence };
  if (x.status === 'planned') return [{ ...base, state: 'unavailable', why: `not built yet. ${p.connect}` }];
  const r = x.requires;
  const one = (state: CapabilityState, why: string, extra: Partial<Means> = {}): Means[] => [{ ...base, state, why, ...extra }];
  // XO's own work, its mail and its destinations run on the `xo` connector; an integration runs on its own (below)
  if (p.via !== 'integration' && stopped(w, c.id, 'xo')) return one('unavailable', 'stopped by an emergency stop');
  switch (r.kind) {
    case 'always':
      return one('authorized', 'XO does this itself');
    case 'model':
      return w.model
        ? one('authorized', 'the workspace’s model does it')
        : one('available', 'choose a model under Settings → Models and runtime');
    case 'package':
      // ADR 0094: a judgment runs on the workspace's model with the package's knowledge; without a model it cannot run
      if (c.id.startsWith('judgments.'))
        return w.model
          ? one('authorized', `the installed XO “${p.name}” judges it with this workspace’s model, its knowledge and its safety rules`)
          : one('available', `the installed XO “${p.name}” judges it with a model: choose one in Settings`);
      return one('authorized', `the installed XO “${p.name}” decides it itself, under its safety rules`);
    case 'members':
      return w.members > 0
        ? one('authorized', 'goes to the workspace’s own people')
        : one('available', 'the workspace has no members with an address');
    case 'mail_sending':
      return w.mailSending === r.provider
        ? one('authorized', `the workspace sends mail through ${MAIL_NAMES[r.provider ?? ''] ?? 'its mail account'}`)
        : one('available', p.connect);
    case 'mailbox':
      return w.mailboxes.includes(r.provider ?? 'imap') ? one('authorized', 'a mailbox is connected') : one('available', p.connect);
    case 'drive':
      return w.drives.includes(r.provider ?? 'google') ? one('authorized', 'a folder is connected') : one('available', p.connect);
    case 'destination': {
      const ds = w.destinations.filter((d) => d.kind === r.destination);
      return ds.length === 0
        ? one('available', p.connect)
        : ds.map((d) => ({ ...base, state: 'authorized' as const, why: `to “${d.name}”`, destinationId: d.id }));
    }
    case 'integration': {
      const out: Means[] = [];
      for (const i of w.integrations)
        for (const o of i.operations.filter((o) => o.capability === c.id)) {
          const held = stopped(w, c.id, i.integrationId);
          out.push({
            ...base,
            providerName: i.name,
            state: held ? 'unavailable' : o.verified ? 'authorized' : 'unverified',
            why: held
              ? `“${i.name}” is stopped by an emergency stop`
              : o.verified
                ? `through “${i.name}”, checked by a manager`
                : `through “${i.name}”, not checked yet: a manager checks it under Settings → Your systems`,
            integrationId: i.integrationId,
            operationId: o.operationId,
          });
        }
      return out.length > 0 ? out : one('available', p.connect);
    }
    case 'recipe':
      // a suggestion for a workspace with nothing that does this yet: once it is connected (or another integration does it,
      // even stopped or unchecked), that integration is the means, and its state is the one that counts
      return w.integrations.some((i) => i.recipe === r.recipe || i.operations.some((o) => o.capability === c.id))
        ? []
        : one('available', p.connect);
  }
}

/** The providers installed packages add: each package does its own decisions. */
export function packageProviders(w: WorkspaceMeans): Provider[] {
  return (w.packages ?? []).map((pkg) => ({
    id: `pkg:${pkg.name}`,
    name: pkg.name,
    via: 'package' as const,
    system: 'native' as const,
    // a package's decisions run on XO's own deterministic evaluator; whether its rules are right is its author's to prove
    bindings: pkg.contracts.map((c) => ({
      capability: c.id,
      status: 'implemented' as const,
      requires: { kind: 'package' as const },
      evidence: 'production' as const,
    })),
    connect: `install “${pkg.name}” from the Library`,
  }));
}

/**
 * C9: the provider an attached application is for the contracts it defined itself and a manager accepted. Its operations are the
 * application's integration operations, checked by a manager like any other (ADR 0092).
 */
export function applicationProviders(w: WorkspaceMeans): Provider[] {
  return (w.applications ?? []).map((a) => ({
    id: `app:${a.integrationId}`,
    name: a.name,
    via: 'integration' as const,
    system: 'any' as const,
    bindings: a.contracts.map((c) => ({
      capability: c.id,
      status: 'implemented' as const,
      requires: { kind: 'integration' as const },
      evidence: 'none' as const,
    })),
    connect: `“${a.name}” defines it: once its manifest maps an operation to it, a manager checks that under Settings → Your systems`,
  }));
}

/**
 * The catalogue and what installed packages and attached applications add: the one list goals are read against. XO's own contracts
 * come first and are never replaced; an application's own contract carries its name in its id, so it cannot stand in for another.
 */
export function workspaceCatalogue(w: WorkspaceMeans, catalogue: readonly CapabilityContract[] = CATALOGUE): CapabilityContract[] {
  const seen = new Set(catalogue.map((c) => c.id));
  const extra = [...(w.packages ?? []).flatMap((p) => p.contracts), ...(w.applications ?? []).flatMap((a) => a.contracts)].filter(
    (c) => !seen.has(c.id) && (seen.add(c.id), true),
  );
  return [...catalogue, ...extra];
}

/** Every capability with its state in this workspace and every way it could be done, best first. */
export function resolveCapabilities(w: WorkspaceMeans, catalogue: readonly CapabilityContract[] = CATALOGUE): ResolvedCapability[] {
  const providers = [...PROVIDERS, ...packageProviders(w), ...applicationProviders(w)];
  return workspaceCatalogue(w, catalogue).map((contract) => {
    const means = providers
      .flatMap((p) => p.bindings.filter((x) => x.capability === contract.id).flatMap((x) => meansOf(p, x, contract, w)))
      .map((m) => {
        if (m.via !== 'package') return m;
        const pkg = (w.packages ?? []).find((x) => `pkg:${x.name}` === m.providerId);
        return pkg === undefined
          ? m
          : { ...m, package: { name: pkg.name, version: pkg.version, tree: pkg.trees[contract.id] ?? pkg.judgments?.[contract.id] ?? '' } };
      })
      .sort(
        (a, b) => RANK[b.state] - RANK[a.state] || PROOF[b.evidence] - PROOF[a.evidence] || a.providerName.localeCompare(b.providerName),
      );
    return { contract, state: means[0]?.state ?? 'unavailable', means };
  });
}

/** The best means a plan may use now, when one is authorized. */
export const usableMeans = (r: ResolvedCapability): Means | undefined => r.means.find((m) => m.state === 'authorized');
