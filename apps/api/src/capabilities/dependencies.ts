/**
 * X23 — installing an XO that depends on other XOs: one version of each, chosen so every range holds (`@xo/package-sdk`'s
 * backtracking resolver), what is already installed kept working, the choice written to a lock file, and every later install of the
 * same XO taking exactly the locked versions — the same packages, byte for byte (each checked against the lock's content hash), a
 * day or a year later, whatever has been published since. A person renews the lock on purpose (`relock`).
 *
 * The packages come from the workspace's registry (each one installable only with its retained archive). Each is held to the
 * workspace's trust settings like the XO itself. They are installed dependencies first; if one fails, the ones this install added
 * are removed again, so an install either completes or changes nothing.
 */
import {
  createLockfile,
  fingerprintManifest,
  lockfileKey,
  parseLockfile,
  resolveDependencies,
  serializeLockfile,
  type DependencyResolution,
  type ExternalConstraint,
  type ManifestLookup,
  type PackageBundle,
  type PackageInstaller,
  type XoLockfile,
} from '@xo/package-sdk';
import type { FsPackageRepository } from '@xo/registry';
import type { PackageRecord } from '@xo/registry-core';
import type { BlobStore } from '@xo/storage';
import type { XoManifest } from '@xo/types';
import { ErrorCode, XoError } from '@xo/errors';
import { loadArchive, retainedBundle } from '../library/package-meta.js';

export interface DependencyContext {
  readonly packages: FsPackageRepository;
  readonly archives: BlobStore;
  readonly installer: PackageInstaller;
  /** The workspace's package store (where lock files are kept). */
  readonly store: BlobStore;
}

export interface PlannedPackage {
  readonly name: string;
  readonly version: string;
  readonly packageId: string;
  readonly manifest: XoManifest;
  /** Already installed and active at this version, with the same content: nothing to do. */
  readonly already: boolean;
}

export interface InstallPlan {
  readonly root: PackageRecord;
  readonly resolution: DependencyResolution;
  /** The lock this install follows or writes. */
  readonly lock: XoLockfile;
  /** `followed`: the existing lock was taken as it is. `written`: there was none. `renewed`: a person asked to resolve again. */
  readonly lockState: 'followed' | 'written' | 'renewed';
  /** Every dependency, in install order (each after what it needs). */
  readonly dependencies: readonly PlannedPackage[];
}

/** Every installable version of a name in the workspace's registry, and the registry id of each. */
async function registryLookup(
  c: DependencyContext,
): Promise<{ lookup: ManifestLookup; idOf: (name: string, version: string) => string | undefined }> {
  const all = [...(await c.packages.listAll())].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const byKey = new Map<string, PackageRecord>();
  for (const r of all) {
    const key = `${r.manifest.name}@${r.manifest.version}`;
    if (byKey.has(key)) continue; // the first published is the one the registry vouches for
    if ((await loadArchive(c.archives, r.id)) === undefined) continue; // not installable
    byKey.set(key, r);
  }
  return {
    lookup: async (name) => [...byKey.values()].filter((r) => r.manifest.name === name).map((r) => r.manifest),
    idOf: (name, version) => byKey.get(`${name}@${version}`)?.id,
  };
}

/** What the installed XOs (other than `rootName`) need: ranges the new install must keep. */
async function installedConstraints(installer: PackageInstaller, rootName: string): Promise<ExternalConstraint[]> {
  const out: ExternalConstraint[] = [];
  for (const rec of await installer.listInstalled()) {
    if (rec.name === rootName) continue;
    const m = await installer.getManifest(rec.name, rec.version);
    if (!m.ok) continue;
    // every kind: a required, optional or peer package that is present must be inside the range its requester states
    for (const d of m.value.dependencies ?? [])
      out.push({ requester: `${rec.name}@${rec.version}`, name: d.name, versionRange: d.versionRange });
  }
  return out;
}

export async function readLock(store: BlobStore, name: string, version: string): Promise<XoLockfile | undefined> {
  const raw = await store.get(lockfileKey(name, version));
  if (!raw.ok) return undefined;
  const parsed = parseLockfile(new TextDecoder().decode(raw.value));
  if (!parsed.ok)
    throw new XoError(
      ErrorCode.PACKAGE_LOCKFILE_INVALID,
      `the lock file of "${name}@${version}" cannot be read (${parsed.error.message}); install it with "relock" to resolve again`,
    );
  return parsed.value;
}

/** Resolves (or follows the lock of) `root` and says exactly what installing it does. Writes nothing. */
export async function planInstall(
  c: DependencyContext,
  root: PackageRecord,
  options: { readonly relock?: boolean } = {},
): Promise<InstallPlan> {
  const { lookup, idOf } = await registryLookup(c);
  const { name, version } = root.manifest;
  const existing = await readLock(c.store, name, version);
  const follow = existing !== undefined && options.relock !== true;
  const constraints = await installedConstraints(c.installer, name);
  const locked = existing === undefined ? undefined : new Map(existing.dependencies.map((d) => [d.name, d.version] as const));
  // following a lock takes exactly its versions; renewing it is resolving afresh (the newest versions that fit)
  const resolved = await resolveDependencies(root.manifest, lookup, { constraints, ...(follow ? { only: locked! } : {}) });
  if (!resolved.ok) {
    if (follow)
      throw new XoError(
        resolved.error.code,
        `the lock file of "${name}@${version}" no longer installs: ${resolved.error.message}. Install it with "relock" to resolve again`,
      );
    throw new XoError(resolved.error.code, resolved.error.message);
  }
  const lock = createLockfile(resolved.value);
  if (follow) {
    // the same packages, byte for byte: what the registry holds now must be what the lock recorded
    const recorded = new Map(existing!.dependencies.map((d) => [`${d.name}@${d.version}`, d.contentHash] as const));
    for (const d of lock.dependencies) {
      const want = recorded.get(`${d.name}@${d.version}`);
      if (want !== d.contentHash)
        throw new XoError(
          ErrorCode.PACKAGE_LOCKFILE_STALE,
          `"${d.name}@${d.version}" in the registry is not the package the lock file of "${name}@${version}" recorded`,
        );
    }
  }
  const active = new Map((await c.installer.listInstalled()).map((r) => [r.name, r] as const));
  const dependencies: PlannedPackage[] = resolved.value.installOrder.map((depName) => {
    const dep = resolved.value.resolved.find((r) => r.name === depName)!;
    const packageId = idOf(dep.name, dep.version);
    if (packageId === undefined)
      throw new XoError(ErrorCode.PACKAGE_DEPENDENCY_UNRESOLVED, `"${dep.name}@${dep.version}" has no installable archive here`);
    const installed = active.get(dep.name);
    return {
      name: dep.name,
      version: dep.version,
      packageId,
      manifest: dep.manifest,
      already: installed !== undefined && installed.version === dep.version && installed.manifestHash === fingerprintManifest(dep.manifest),
    };
  });
  return {
    root,
    resolution: resolved.value,
    lock,
    lockState: follow ? 'followed' : existing === undefined ? 'written' : 'renewed',
    dependencies,
  };
}

/**
 * Installs a plan: each dependency not yet installed (in order), then the XO itself, then the lock. When any step fails, what this
 * install added is removed again (and a version it replaced made active again), and the failure is reported.
 */
export async function carryOut(
  c: DependencyContext,
  plan: InstallPlan,
  rootBundle: PackageBundle,
  options: { readonly force?: boolean } = {},
): Promise<{ readonly root: Awaited<ReturnType<PackageInstaller['install']>>; readonly installedNow: readonly PlannedPackage[] }> {
  const before = new Map((await c.installer.listInstalled()).map((r) => [r.name, r.version] as const));
  /** What this install changed: a version whose files it added (removed again on failure), and the version that was active. */
  const changed: { name: string; version: string; addedFiles: boolean }[] = [];
  const undo = async () => {
    for (const a of [...changed].reverse()) {
      if (a.addedFiles) await c.installer.uninstall(a.name, a.version);
      const previous = before.get(a.name);
      if (previous !== undefined && previous !== a.version) await c.installer.rollback(a.name, previous);
    }
  };
  const installedNow: PlannedPackage[] = [];
  for (const dep of plan.dependencies) {
    if (dep.already) continue;
    const bundle = await retainedBundle(c.archives, dep.packageId);
    const wasThere = (await c.installer.getManifest(dep.name, dep.version)).ok;
    const done = await c.installer.install(bundle, wasThere ? { force: true } : {});
    if (!done.ok) {
      await undo();
      throw new XoError(done.error.code, `"${dep.name}@${dep.version}", needed by "${plan.root.manifest.name}": ${done.error.message}`);
    }
    changed.push({ name: dep.name, version: dep.version, addedFiles: !wasThere });
    installedNow.push(dep);
  }
  const root = await c.installer.install(rootBundle, options.force === true ? { force: true } : {});
  if (!root.ok) {
    await undo();
    return { root, installedNow: [] };
  }
  const put = await c.store.put(lockfileKey(plan.root.manifest.name, plan.root.manifest.version), serializeLockfile(plan.lock), {
    contentType: 'application/json',
  });
  if (!put.ok) throw put.error;
  return { root, installedNow };
}

/** The installed XOs that need `name` (by a required dependency): uninstalling it would leave them without it. */
export async function dependents(installer: PackageInstaller, name: string): Promise<string[]> {
  const out: string[] = [];
  for (const rec of await installer.listInstalled()) {
    if (rec.name === name) continue;
    const m = await installer.getManifest(rec.name, rec.version);
    if (!m.ok) continue;
    if ((m.value.dependencies ?? []).some((d) => d.name === name && d.kind === 'required')) out.push(`${rec.name} ${rec.version}`);
  }
  return out.sort();
}
