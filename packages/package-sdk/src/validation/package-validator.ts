import { decodeLoraContainer } from '../weights/lora.js';
import type { XoManifest } from '@xo/types';
import type { Hasher } from '@xo/crypto';
import { Sha256Hasher, buildMerkleRoot } from '@xo/crypto';
import { hashComponent } from '../hashing/component-hasher.js';
import { isValidSemVer, isValidSemVerRange } from '../manifest/semver.js';
import { PackageVerifier } from '../signing/package-signer.js';
import type { PackageTrustPolicy } from '../trust/trust-policy.js';
import { evaluatePackageTrust, type TrustVerdict } from '../trust/verify-trust.js';
import { componentCollisionProblem, componentPathProblem, packageSegmentProblem } from './safe-path.js';
import { isXoManifest, isXoMetadata } from './schema.js';
import type { PackageBundle, ValidationIssue, ValidationReport } from '../types.js';

export interface PackageValidatorOptions {
  readonly hasher?: Hasher;
  readonly verifier?: PackageVerifier;
  /**
   * Development-compatibility only: resolves a signer DID to a public key PEM so manifest.signatures can be checked cryptographically. Requires an explicit `PackageTrustPolicy.development()` — it can never be combined with an enforcing policy or stand in for one, and packages checked this way are still never `trusted` (the key is caller-supplied, not operator-trusted).
   */
  readonly resolvePublicKey?: (signerDid: string) => string | undefined;
  /**
   * The trust policy this validator applies (P1.0 M5). REQUIRED for any protected operation: an enforcing policy verifies signatures against its keys only and enforces its requirements (required signature, roles, publisher binding, revocation); `PackageTrustPolicy.development()` is the explicit local-development mode that verifies nothing and never reports `trusted`. When omitted the validator is *unconfigured* and fails closed — `validateAll` reports a `TRUST_NOT_CONFIGURED` error and `evaluateTrust` is never acceptable — so no protected caller can silently run without trust.
   */
  readonly trustPolicy?: PackageTrustPolicy;
  /** Clock for key validity windows; injectable for tests. */
  readonly now?: () => Date;
}

function issue(severity: ValidationIssue['severity'], code: string, message: string, path?: string): ValidationIssue {
  return path !== undefined ? { severity, code, message, path } : { severity, code, message };
}

/**
 * Runs every structural, cryptographic, and consistency check a
 * {@link PackageBundle} needs before it can be packed, published, or
 * installed. Each `validate*` method is independently callable (e.g. the
 * installer's `verifyInstallation()` only needs hash + Merkle, not
 * compatibility); `validateAll` runs the full suite and never short-circuits,
 * so a caller sees every problem in one pass instead of fixing issues
 * one validation run at a time.
 */
export class PackageValidator {
  private readonly hasher: Hasher;
  private readonly verifier: PackageVerifier;
  private readonly resolvePublicKey?: (signerDid: string) => string | undefined;
  /** `undefined` = unconfigured: every trust-dependent check fails closed. */
  readonly trustPolicy: PackageTrustPolicy | undefined;
  private readonly now: () => Date;

  constructor(options: PackageValidatorOptions = {}) {
    if (options.resolvePublicKey !== undefined && options.trustPolicy?.mode !== 'development') {
      throw new TypeError(
        'PackageValidator: resolvePublicKey is a development-compatibility option and requires an explicit PackageTrustPolicy.development(); it cannot be combined with an enforcing policy or used without a policy',
      );
    }
    this.trustPolicy = options.trustPolicy;
    this.now = options.now ?? (() => new Date());
    this.hasher = options.hasher ?? new Sha256Hasher();
    this.verifier = options.verifier ?? new PackageVerifier();
    if (options.resolvePublicKey) this.resolvePublicKey = options.resolvePublicKey;
  }

  validateSchema(manifest: unknown): readonly ValidationIssue[] {
    if (!isXoManifest(manifest)) {
      return [issue('error', 'SCHEMA_INVALID_MANIFEST', 'manifest.json does not match the XoManifest schema', 'manifest.json')];
    }
    return [];
  }

  validateVersion(manifest: XoManifest): readonly ValidationIssue[] {
    return isValidSemVer(manifest.version)
      ? []
      : [issue('error', 'VERSION_INVALID', `"${manifest.version}" is not a valid semantic version`, 'manifest.json#version')];
  }

  /**
   * Rejects any package name, version, or component path that could address
   * a location outside this package's own `<name>/<version>/` install
   * directory (path traversal, absolute or Windows-style paths, reserved
   * installer filenames). Checks both `manifest.components[*].path` and the
   * bundle's own `components[*].path`, because the installer writes the
   * latter while manifest-only checks would see the former.
   */
  validatePathSafety(bundle: PackageBundle): readonly ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (const label of ['name', 'version'] as const) {
      const problem = packageSegmentProblem(label, bundle.manifest[label]);
      if (problem) issues.push(issue('error', 'PACKAGE_IDENTITY_UNSAFE', problem, `manifest.json#${label}`));
    }
    const declared = Object.entries(bundle.manifest.components ?? {}).map(([kind, entry]) => [kind, entry.path] as const);
    const carried = bundle.components.map((c) => [c.kind, c.path] as const);
    const seen = new Set<string>();
    for (const [kind, path] of [...declared, ...carried]) {
      const key = `${kind}\u0000${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const problem = componentPathProblem(path);
      if (problem)
        issues.push(
          issue('error', 'COMPONENT_PATH_UNSAFE', `Component "${kind}": ${problem}`, typeof path === 'string' ? path : undefined),
        );
    }
    const collisions = new Set([
      componentCollisionProblem(declared.map(([, path]) => path)),
      componentCollisionProblem(carried.map(([, path]) => path)),
    ]);
    for (const problem of collisions) if (problem) issues.push(issue('error', 'COMPONENT_PATH_COLLISION', problem));
    return issues;
  }

  /** Detects two components declaring the same archive path — an archive that would silently overwrite one component's file with another's on extraction. */
  validateNoDuplicatePaths(manifest: XoManifest): readonly ValidationIssue[] {
    const seen = new Map<string, string>();
    const issues: ValidationIssue[] = [];
    for (const [kind, entry] of Object.entries(manifest.components)) {
      const owner = seen.get(entry.path);
      if (owner) {
        issues.push(
          issue('error', 'COMPONENT_DUPLICATE_PATH', `Components "${owner}" and "${kind}" both declare path "${entry.path}"`, entry.path),
        );
      } else {
        seen.set(entry.path, kind);
      }
    }
    return issues;
  }

  validateRequiredComponents(bundle: PackageBundle): readonly ValidationIssue[] {
    const present = new Set(bundle.components.map((c) => c.kind));
    const issues: ValidationIssue[] = [];
    for (const [kind, entry] of Object.entries(bundle.manifest.components)) {
      if (entry.required && !present.has(kind as (typeof bundle.components)[number]['kind'])) {
        issues.push(
          issue('error', 'REQUIRED_COMPONENT_MISSING', `Required component "${kind}" (${entry.path}) is not present`, entry.path),
        );
      }
    }
    // The two components SPECIFICATION.md §1.2 hard-enforces for every publicly admitted XO.
    for (const mandatory of ['safety_rules', 'benchmark_suite'] as const) {
      if (!(mandatory in bundle.manifest.components)) {
        issues.push(
          issue(
            'error',
            'MANDATORY_COMPONENT_ABSENT',
            `"${mandatory}" must be declared for a package to be admitted to the public marketplace`,
          ),
        );
      }
    }
    return issues;
  }

  /**
   * Checks internal consistency of each declared capability against the
   * rest of the manifest — not against reality (that's the benchmark/
   * challenge system SPECIFICATION.md §3 describes, a later concern).
   * A capability that claims a `requiredComponents` entry the package
   * doesn't actually carry is exactly the kind of inconsistency
   * `@xo/runtime`'s mounter needs caught here, before it ever tries to
   * mount the package and offer a capability it can't back.
   */
  validateCapabilities(manifest: XoManifest): readonly ValidationIssue[] {
    const capabilities = manifest.capabilities ?? [];
    const issues: ValidationIssue[] = [];
    const seenIds = new Set<string>();

    for (const capability of capabilities) {
      const path = `manifest.json#capabilities[${capability.id}]`;
      if (seenIds.has(capability.id)) {
        issues.push(issue('error', 'CAPABILITY_DUPLICATE_ID', `Capability id "${capability.id}" is declared more than once`, path));
      }
      seenIds.add(capability.id);

      for (const kind of capability.requiredComponents) {
        if (!(kind in manifest.components)) {
          issues.push(
            issue(
              'error',
              'CAPABILITY_REQUIRED_COMPONENT_UNDECLARED',
              `Capability "${capability.id}" requires component "${kind}", which is not declared in manifest.components`,
              path,
            ),
          );
        }
      }

      if (capability.confidence.score < 0 || capability.confidence.score > 1) {
        issues.push(
          issue(
            'error',
            'CAPABILITY_CONFIDENCE_OUT_OF_RANGE',
            `Capability "${capability.id}" confidence.score (${capability.confidence.score}) must be between 0 and 1`,
            path,
          ),
        );
      }
      if (capability.estimatedLatencyMs < 0) {
        issues.push(
          issue('error', 'CAPABILITY_NEGATIVE_LATENCY', `Capability "${capability.id}" estimatedLatencyMs must not be negative`, path),
        );
      }
      if (capability.estimatedCost.amount < 0) {
        issues.push(
          issue('error', 'CAPABILITY_NEGATIVE_COST', `Capability "${capability.id}" estimatedCost.amount must not be negative`, path),
        );
      }
      if (capability.providerCompatibility.length === 0) {
        issues.push(
          issue(
            'warning',
            'CAPABILITY_NO_PROVIDER_COMPATIBILITY',
            `Capability "${capability.id}" declares no providerCompatibility — no host family can ever resolve it`,
            path,
          ),
        );
      }
    }
    return issues;
  }

  validateDependencies(manifest: XoManifest): readonly ValidationIssue[] {
    const dependencies = manifest.dependencies ?? [];
    const issues: ValidationIssue[] = [];
    const seenNames = new Set<string>();

    for (const dependency of dependencies) {
      const path = `manifest.json#dependencies[${dependency.name}]`;

      if (seenNames.has(dependency.name)) {
        issues.push(issue('error', 'DEPENDENCY_DUPLICATE_NAME', `Dependency "${dependency.name}" is declared more than once`, path));
      }

      seenNames.add(dependency.name);

      if (dependency.name === manifest.name) {
        issues.push(issue('error', 'DEPENDENCY_SELF_REFERENCE', `Package "${manifest.name}" cannot declare itself as a dependency`, path));
      }

      if (!isValidSemVerRange(dependency.versionRange)) {
        issues.push(
          issue(
            'error',
            'DEPENDENCY_RANGE_INVALID',
            `Dependency "${dependency.name}" has an invalid semver range "${dependency.versionRange}"`,
            path,
          ),
        );
      }
    }

    return issues;
  }

  validateHashes(bundle: PackageBundle): readonly ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (const component of bundle.components) {
      const entry = bundle.manifest.components[component.kind];
      if (!entry) {
        issues.push(
          issue(
            'warning',
            'COMPONENT_NOT_IN_MANIFEST',
            `Component "${component.kind}" is present but not declared in manifest.components`,
            component.path,
          ),
        );
        continue;
      }
      const actual = hashComponent(component, this.hasher);
      if (actual !== entry.hash) {
        issues.push(
          issue(
            'error',
            'HASH_MISMATCH',
            `Component "${component.kind}" hash does not match manifest (expected ${entry.hash}, got ${actual})`,
            entry.path,
          ),
        );
      }
    }
    return issues;
  }

  validateMerkleRoot(bundle: PackageBundle): readonly ValidationIssue[] {
    if (!bundle.manifest.merkleRoot) return [];
    const leaves = Object.entries(bundle.manifest.components)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, entry]) => entry.hash);
    if (leaves.length === 0) return [];
    const expected = buildMerkleRoot(leaves, this.hasher);
    if (expected !== bundle.manifest.merkleRoot) {
      return [
        issue(
          'error',
          'MERKLE_ROOT_MISMATCH',
          `Manifest merkleRoot (${bundle.manifest.merkleRoot}) does not match the root computed from component hashes (${expected})`,
          'manifest.json#merkleRoot',
        ),
      ];
    }
    return [];
  }

  /** Evaluates the manifest against this validator's trust policy. Development-mode verdicts verify nothing (`unverified`); an unconfigured validator is never acceptable. */
  evaluateTrust(manifest: XoManifest): TrustVerdict {
    return evaluatePackageTrust(manifest, this.trustPolicy, this.now());
  }

  validateSignatures(manifest: XoManifest): readonly ValidationIssue[] {
    const policy = this.trustPolicy;
    if (policy === undefined) {
      // Fail closed: an unconfigured validator can never vouch for a package.
      return this.evaluateTrust(manifest).failures.map((f) => issue('error', f.code, f.message, 'signatures/signatures.json'));
    }
    if (policy.mode === 'enforce') {
      const verdict = this.evaluateTrust(manifest);
      return verdict.failures.map((f) => issue('error', f.code, f.message, 'signatures/signatures.json'));
    }
    // Explicit development mode: always visible in the report, never silent.
    const issues: ValidationIssue[] = [
      issue(
        'warning',
        'TRUST_DEVELOPMENT_MODE',
        'package trust is in DEVELOPMENT mode: signatures are NOT verified against any trust policy and this package is NOT trusted',
      ),
    ];
    if (!manifest.signatures || manifest.signatures.length === 0) return issues;
    if (!this.resolvePublicKey) {
      issues.push(
        issue(
          'warning',
          'SIGNATURES_UNVERIFIED',
          'Manifest carries signatures but development mode verifies none of them — signatures were NOT verified and the package is not trusted',
        ),
      );
      return issues;
    }
    // Development-only code-supplied resolver (constructor argument, never package data): a cryptographic self-check, not trust.
    const result = this.verifier.verifyAll(manifest, [], this.resolvePublicKey);
    if (!result.ok) issues.push(issue('error', 'SIGNATURE_INVALID', result.error.message, 'signatures/signatures.json'));
    return issues;
  }

  /**
   * X13 (SPECIFICATION §8): a package's weight adapters are checked before it is packed, published or installed: the container, and
   * every adapter file (safetensors or GGUF only; a pickled or zipped PyTorch file, which can run code when loaded, is refused).
   */
  validateWeights(bundle: PackageBundle): readonly ValidationIssue[] {
    const lora = bundle.components.find((c) => c.kind === 'lora');
    if (lora === undefined) return [];
    const decoded = decodeLoraContainer(lora.data);
    return decoded.ok ? [] : decoded.problems.slice(0, 10).map((p) => issue('error', 'WEIGHTS_INVALID', `Weight adapter: ${p}`, lora.path));
  }

  validateAll(bundle: PackageBundle): ValidationReport {
    const issues = [
      ...this.validateSchema(bundle.manifest),
      ...this.validateVersion(bundle.manifest),
      ...this.validatePathSafety(bundle),
      ...this.validateNoDuplicatePaths(bundle.manifest),
      ...this.validateRequiredComponents(bundle),
      ...this.validateCapabilities(bundle.manifest),
      ...this.validateDependencies(bundle.manifest),
      ...this.validateHashes(bundle),
      ...this.validateMerkleRoot(bundle),
      ...this.validateWeights(bundle),
      ...this.validateSignatures(bundle.manifest),
      ...(isXoMetadata(JSON.parse(new TextDecoder().decode(bundle.ancillary.metadataJson)))
        ? []
        : [issue('error', 'METADATA_INVALID', 'metadata.json does not match the XoMetadata schema', 'metadata.json')]),
    ];
    return { valid: issues.every((i) => i.severity !== 'error'), issues };
  }
}
