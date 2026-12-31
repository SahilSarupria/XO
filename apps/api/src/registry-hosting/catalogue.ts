/**
 * X4 — a hosted registry: this instance serves each organisation's catalogue of XOs to other XO instances, so an XO is published
 * from one instance, found, installed and upgraded on another.
 *
 * - On only where the instance says so (`XO_REGISTRY_HOSTING=on`). Each organisation has one catalogue, private by default: it is
 *   read and published to with tokens its owners and admins make (`read` or `publish`; shown once, kept as their SHA-256, revocable
 *   at once). A public catalogue is read by anyone; publishing always needs a token.
 * - What is published is checked as a local publish is (schema, every component's hash, the Merkle root, the instance's trust
 *   policy) and kept with its archive, content-addressed by its Merkle root. A name and version is published once: the same bytes
 *   again are accepted as already there, different bytes are refused (publish a new version).
 * - Readers get the archive itself and check it themselves (`library/hosted-registries.ts`): nothing here is trusted on its word.
 * - The catalogue lives with its organisation (`<org>/registry-hosting/`), so it goes when the organisation is deleted.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unpackArchive, type PackageBundle, type PackageValidator } from '@xo/package-sdk';
import { FsPackageRepository, RegistryClient, profileOf, rankByCapability, type RankedXo } from '@xo/registry';
import type { PackageRecord } from '@xo/registry-core';
import { LocalFsBlobStore } from '@xo/storage';
import type { XoMetadata } from '@xo/types';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { orgDir } from '../organizations/organization.js';
import { loadArchive, retainArchive } from '../library/package-meta.js';
import { CatalogueSales } from './licensing.js';
import { CatalogueVerification, suiteDigestOf } from './verification.js';

export const REGISTRY_PUBLIC_PREFIX = '/registry/v1';
export const REGISTRY_PROTOCOL = 'xo-registry/1';
/** The largest archive a catalogue takes. */
export const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
export const MAX_TOKENS = 50;

/** `read` reads; `publish` also publishes; X6: `runner` reads and re-runs challenged scores, as an independent runner whose key is given. */
export type TokenScope = 'read' | 'publish' | 'runner';
export type Visibility = 'private' | 'public';

export function hostingEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env['XO_REGISTRY_HOSTING'] === 'on';
}

export interface RegistryToken {
  readonly tokenId: string;
  readonly scope: TokenScope;
  readonly label: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
  readonly revokedAt?: string;
  readonly revokedBy?: string;
  /** X6: a runner token's signing key: score reports it signs are certified by this catalogue. */
  readonly runnerKey?: { readonly keyId: string; readonly publicKeyPem: string };
}
interface StoredToken extends RegistryToken {
  readonly hash: string;
}
interface CatalogueState {
  readonly visibility: Visibility;
  readonly updatedAt?: string;
  readonly updatedBy?: string;
  readonly tokens: readonly StoredToken[];
  /** X6: how far, in percentage points, a re-measured score may differ from the claim before the claim is revised. */
  readonly tolerancePoints?: number;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(key, run);
  // the caller sees a failure; the chain only forgets the step (never an unhandled rejection)
  const forget = () => {
    if (chains.get(key) === run) chains.delete(key);
  };
  run.then(forget, forget);
  return run;
}

/** Unpacked archives, for search (packages never change once published). */
const BUNDLES = new Map<string, PackageBundle | null>();

export class Catalogue {
  private readonly dir: string;
  readonly registry: RegistryClient;
  readonly packages: FsPackageRepository;
  readonly archives: LocalFsBlobStore;

  constructor(
    dataRootDir: string,
    readonly orgId: string,
    validator: PackageValidator,
  ) {
    this.dir = join(orgDir(dataRootDir, orgId), 'registry-hosting');
    const store = new LocalFsBlobStore(join(this.dir, 'registry'));
    this.registry = new RegistryClient(store, { validator });
    this.packages = new FsPackageRepository(store);
    this.archives = new LocalFsBlobStore(join(this.dir, 'archives'));
  }

  /** X5: the catalogue's licences, orders and settlement. */
  sales(name: string): CatalogueSales {
    return new CatalogueSales(join(this.dir, 'sales'), { id: this.orgId, name });
  }

  /** X6: the catalogue's published scores and their challenges. */
  verification(): CatalogueVerification {
    return new CatalogueVerification(join(this.dir, 'verification'));
  }

  /** X6: the digest of the suite this package holds. */
  async suiteDigest(packageId: string): Promise<string> {
    const bundle = await this.bundleOf(packageId);
    if (bundle === undefined) throw new NotFoundError(`package "${packageId}"`);
    return suiteDigestOf(bundle.components.find((c) => c.kind === 'benchmark_suite')?.data);
  }

  /** The package with this id, when the catalogue has it. */
  async record(packageId: string): Promise<PackageRecord | undefined> {
    const r = await this.packages.get(packageId);
    return r.ok ? r.value : undefined;
  }

  private get stateFile(): string {
    return join(this.dir, 'catalogue.json');
  }

  async state(): Promise<CatalogueState> {
    try {
      const s = JSON.parse(await readFile(this.stateFile, 'utf8')) as CatalogueState;
      return { ...s, visibility: s.visibility === 'public' ? 'public' : 'private', tokens: Array.isArray(s.tokens) ? s.tokens : [] };
    } catch {
      return { visibility: 'private', tokens: [] };
    }
  }

  private change<T>(f: (s: CatalogueState) => { state: CatalogueState; result: T }): Promise<T> {
    return serial(this.stateFile, async () => {
      const { state, result } = f(await this.state());
      await mkdir(this.dir, { recursive: true });
      const tmp = `${this.stateFile}.${randomBytes(4).toString('hex')}`;
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
      await rename(tmp, this.stateFile);
      return result;
    });
  }

  async tokens(): Promise<RegistryToken[]> {
    return (await this.state()).tokens.map(({ hash: _h, ...t }) => t);
  }

  async setVisibility(visibility: Visibility, by: string): Promise<void> {
    await this.change((s) => ({ state: { ...s, visibility, updatedAt: new Date().toISOString(), updatedBy: by }, result: undefined }));
  }

  /** A new token: its secret is returned once and kept only as its hash. */
  async createToken(
    scope: TokenScope,
    label: string,
    by: string,
    runnerKey?: { readonly keyId: string; readonly publicKeyPem: string },
  ): Promise<{ token: RegistryToken; secret: string }> {
    if ((scope === 'runner') !== (runnerKey !== undefined))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a runner token is made with the runner’s signing key, and only a runner token is');
    const secret = `xoreg_${randomBytes(32).toString('base64url')}`;
    const token: StoredToken = {
      tokenId: `rt_${randomBytes(8).toString('hex')}`,
      scope,
      label,
      createdBy: by,
      createdAt: new Date().toISOString(),
      hash: sha(secret),
      ...(runnerKey !== undefined ? { runnerKey } : {}),
    };
    await this.change((s) => {
      if (s.tokens.filter((t) => t.revokedAt === undefined).length >= MAX_TOKENS)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `a catalogue holds at most ${MAX_TOKENS} tokens in force; revoke one first`);
      if (runnerKey !== undefined && s.tokens.some((t) => t.revokedAt === undefined && t.runnerKey?.keyId === runnerKey.keyId))
        throw new XoError(ErrorCode.ALREADY_EXISTS, 'a runner with this signing key already has a token in force');
      return { state: { ...s, tokens: [...s.tokens, token] }, result: undefined };
    });
    const { hash: _h, ...view } = token;
    return { token: view, secret };
  }

  async revokeToken(tokenId: string, by: string): Promise<RegistryToken> {
    return this.change((s) => {
      const t = s.tokens.find((x) => x.tokenId === tokenId);
      if (t === undefined) throw new NotFoundError(`registry token "${tokenId}"`);
      const revoked: StoredToken = t.revokedAt !== undefined ? t : { ...t, revokedAt: new Date().toISOString(), revokedBy: by };
      const { hash: _h, ...view } = revoked;
      return { state: { ...s, tokens: s.tokens.map((x) => (x.tokenId === tokenId ? revoked : x)) }, result: view };
    });
  }

  /**
   * Who may do this: a token in force with the scope (a publish token also reads), or anyone reading a public catalogue. Throws
   * 401 with no hint of which part failed.
   */
  async authorize(
    bearer: string | undefined,
    need: TokenScope,
  ): Promise<{ readonly tokenId?: string; readonly scope?: TokenScope; readonly runnerKey?: RegistryToken['runnerKey'] }> {
    const s = await this.state();
    if (bearer === undefined || bearer === '') {
      if (need === 'read' && s.visibility === 'public') return {};
      throw new AuthError(ErrorCode.AUTH_KEY_MISSING, 'this catalogue needs a registry token');
    }
    const h = Buffer.from(sha(bearer), 'hex');
    const found = s.tokens.find((t) => {
      const th = Buffer.from(t.hash, 'hex');
      return th.length === h.length && timingSafeEqual(th, h);
    });
    if (found === undefined || found.revokedAt !== undefined || (need !== 'read' && found.scope !== need))
      throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this registry token is not valid for this');
    // when it was last used, at most once a minute
    if (found.lastUsedAt === undefined || Date.now() - Date.parse(found.lastUsedAt) > 60_000)
      void this.change((st) => ({
        state: { ...st, tokens: st.tokens.map((t) => (t.tokenId === found.tokenId ? { ...t, lastUsedAt: new Date().toISOString() } : t)) },
        result: undefined,
      })).catch(() => undefined);
    return { tokenId: found.tokenId, scope: found.scope, ...(found.runnerKey !== undefined ? { runnerKey: found.runnerKey } : {}) };
  }

  /** X6: the tolerance, in percentage points (3 unless the owners set another). */
  async tolerancePoints(): Promise<number> {
    return (await this.state()).tolerancePoints ?? 3;
  }

  async setTolerance(points: number, by: string): Promise<void> {
    await this.change((s) => ({
      state: { ...s, tolerancePoints: points, updatedAt: new Date().toISOString(), updatedBy: by },
      result: undefined,
    }));
  }

  /** Publishes an archive: checked in full, kept with its bytes. The same bytes again are already there. */
  async publish(
    bytes: Uint8Array,
    /** M10: who may publish this name (a partner only in its namespace); throws to refuse. */
    admit?: (identity: { readonly name: string; readonly version: string }) => Promise<void>,
  ): Promise<{ readonly record: PackageRecord; readonly already: boolean }> {
    if (bytes.length === 0 || bytes.length > MAX_ARCHIVE_BYTES)
      throw new XoError(
        ErrorCode.INVALID_ARGUMENT,
        `the body is the raw bytes of a .xo archive, at most ${MAX_ARCHIVE_BYTES / 1024 / 1024} MB`,
      );
    const unpacked = await unpackArchive(bytes);
    if (!unpacked.ok) throw unpacked.error;
    const { name, version, merkleRoot } = unpacked.value.manifest;
    if (admit !== undefined) await admit({ name, version });
    return serial(`${this.dir}:publish`, async () => {
      const same = (await this.packages.listAll()).find((r) => r.manifest.name === name && r.manifest.version === version);
      if (same !== undefined) {
        if (same.id === merkleRoot) return { record: same, already: true };
        throw new XoError(
          ErrorCode.ALREADY_EXISTS,
          `${name} ${version} is already in this catalogue with other content; publish it as a new version`,
        );
      }
      const published = await this.registry.publish(unpacked.value);
      if (!published.ok) throw published.error;
      await retainArchive(this.archives, published.value.id, bytes);
      const { ledgerEntryHash: _l, ...record } = published.value;
      return { record, already: false };
    });
  }

  async archive(packageId: string): Promise<Uint8Array> {
    const bytes = await loadArchive(this.archives, packageId);
    if (bytes === undefined) throw new NotFoundError(`package "${packageId}"`);
    return bytes;
  }

  /** Every package (each version), newest version first within a name; with a query, ranked by what each can do. */
  async list(query?: string): Promise<{ readonly record: PackageRecord; readonly search?: RankedXo }[]> {
    const all = await this.packages.listAll();
    if (query === undefined || query.trim() === '') {
      return [...all]
        .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name) || b.publishedAt.localeCompare(a.publishedAt))
        .map((record) => ({ record }));
    }
    const candidates = [];
    for (const r of all) {
      const bundle = await this.bundleOf(r.id);
      candidates.push({
        id: r.id,
        profile:
          bundle === undefined
            ? profileOf(r.manifest)
            : profileOf(
                bundle.manifest,
                metadataOf(bundle),
                bundle.components.map((c) => ({ kind: c.kind, data: c.data })),
              ),
        // a reader checks signatures under its own keys and fit with its own model; here only what the package carries counts
        trust:
          (r.manifest.signatures ?? []).length > 0
            ? { score: 0.7, because: ['signature entries present (the installing workspace checks them)'] }
            : { score: 0.5, because: ['not signed'] },
        fit: { score: 1, because: ['fit is measured by the installing workspace'] },
      });
    }
    const byId = new Map(all.map((r) => [r.id, r] as const));
    return rankByCapability(query, candidates).map((search) => ({ record: byId.get(search.id)!, search }));
  }

  private async bundleOf(packageId: string): Promise<PackageBundle | undefined> {
    const key = `${this.dir}:${packageId}`;
    const known = BUNDLES.get(key);
    if (known !== undefined) return known ?? undefined;
    const bytes = await loadArchive(this.archives, packageId);
    const unpacked = bytes === undefined ? undefined : await unpackArchive(bytes);
    const b = unpacked !== undefined && unpacked.ok ? unpacked.value : null;
    if (BUNDLES.size >= 500) BUNDLES.delete(BUNDLES.keys().next().value!);
    BUNDLES.set(key, b);
    return b ?? undefined;
  }
}

export function metadataOf(bundle: PackageBundle): XoMetadata | undefined {
  try {
    const m = JSON.parse(new TextDecoder().decode(bundle.ancillary.metadataJson)) as XoMetadata;
    return typeof m?.domain === 'string' && Array.isArray(m.scope) ? m : undefined;
  } catch {
    return undefined;
  }
}

/** What a reader sees of a package. */
export function packageView(r: PackageRecord) {
  const m = r.manifest;
  return {
    id: r.id,
    name: m.name,
    version: m.version,
    creatorDid: m.creatorDid,
    publishedAt: r.publishedAt,
    summary: (m.capabilities ?? [])[0]?.description ?? null,
    capabilities: (m.capabilities ?? []).map((c) => ({ id: c.id, name: c.name })),
    dependencies: (m.dependencies ?? []).map((d) => ({ name: d.name, versionRange: d.versionRange, kind: d.kind })),
    signed: (m.signatures ?? []).length > 0,
  };
}
