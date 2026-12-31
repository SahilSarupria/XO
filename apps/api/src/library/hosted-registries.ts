/**
 * X4 — a workspace's connections to hosted XO registries (another XO instance's catalogue, `registry-hosting/`): find XOs there,
 * bring them into this workspace's registry (with what they need), publish this workspace's XOs there, and see newer versions of
 * what is installed.
 *
 * Nothing a registry says is taken on its word. Every archive brought in is unpacked and checked here as a local publish is — its
 * schema, every component's hash, its Merkle root (which must be the id the registry gave it), this instance's trust policy and
 * this workspace's signature requirement — and only then added to the workspace's registry, where installing it is the ordinary
 * install (X23: resolved, locked, held to the workspace's trust settings).
 *
 * A registry is reached at its HTTPS address only (plain HTTP and private addresses where the instance allows private systems, for
 * development), through a connection whose DNS answer is vetted and used in one step; redirects are refused; answers are capped in
 * size and time. A token, when the catalogue is private, is kept sealed with the workspace's key (`XO_CREDENTIALS_KEY`).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pinnedFetch, tenantKey } from '@xo/connectors';
import { compareSemVer, parseSemVer, resolveDependencies, unpackArchive } from '@xo/package-sdk';
import { FsPackageRepository, RegistryClient } from '@xo/registry';
import type { DependencyDeclaration, XoManifest } from '@xo/types';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { checkUrl } from '../events/outbound.js';
import { logSecretRead } from '../secrets/read-log.js';
import {
  workspaceArchivesStore,
  workspacePackageValidator,
  workspaceRegistryStore,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { loadArchive, retainArchive } from './package-meta.js';

export const MAX_REGISTRIES = 10;
const JSON_CAP = 4 * 1024 * 1024;
const ARCHIVE_CAP = 32 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const CATALOGUE_PATH = /^(.*)\/registry\/v1\/catalogues\/([A-Za-z0-9._-]{1,128})\/?$/;

export interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export interface HostedRegistry {
  readonly registryId: string;
  /** The catalogue's address: `https://<host>/registry/v1/catalogues/<organisation>`. */
  readonly url: string;
  /** What the catalogue calls itself. */
  readonly name: string;
  readonly visibility: 'private' | 'public';
  readonly withToken: boolean;
  readonly addedBy: string;
  readonly addedAt: string;
}
interface Stored extends HostedRegistry {
  readonly sealed?: { readonly iv: string; readonly tag: string; readonly data: string };
}

export interface RemotePackage {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly creatorDid: string;
  readonly publishedAt: string;
  readonly summary: string | null;
  readonly signed: boolean;
  readonly dependencies: readonly DependencyDeclaration[];
  readonly search?: { readonly score: number; readonly relevance: number; readonly matched: readonly unknown[] };
}

const file = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'registries.json');
const provenanceFile = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'fetched.json');
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const upstream = (m: string): never => {
  throw new XoError(ErrorCode.IO_ERROR, m);
};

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
async function readJson<T>(f: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(f, 'utf8')) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(f: string, v: unknown): Promise<void> {
  await mkdir(join(f, '..'), { recursive: true });
  const tmp = `${f}.${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, JSON.stringify(v), { mode: 0o600 });
  await rename(tmp, f);
}

async function key(c: Ctx): Promise<Buffer> {
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  if (config === undefined)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a registry token needs XO_CREDENTIALS_KEY on this instance (it is kept sealed)');
  return tenantKey(config.masterKey, `\u0000hosted-registries:${c.workspace.workspaceId}`);
}
async function seal(c: Ctx, id: string, token: string): Promise<NonNullable<Stored['sealed']>> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await key(c), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
async function tokenOf(c: Ctx, s: Stored, purpose: string): Promise<string | undefined> {
  if (s.sealed === undefined) return undefined;
  await logSecretRead(c.dataConfig.dataRootDir, c.workspace.workspaceId, { kind: 'credential', id: s.registryId, purpose });
  const de = createDecipheriv('aes-256-gcm', await key(c), Buffer.from(s.sealed.iv, 'base64'));
  de.setAAD(Buffer.from(s.registryId));
  de.setAuthTag(Buffer.from(s.sealed.tag, 'base64'));
  return Buffer.concat([de.update(Buffer.from(s.sealed.data, 'base64')), de.final()]).toString('utf8');
}

const view = ({ sealed: _s, ...r }: Stored): HostedRegistry => r;

/** One call to a registry: vetted address, no redirects, capped. */
async function call(
  c: Ctx,
  url: string,
  init: { readonly method?: 'GET' | 'POST'; readonly token?: string; readonly body?: Uint8Array; readonly cap?: number } = {},
): Promise<{ readonly status: number; readonly bytes: Uint8Array; readonly headers: Headers }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await pinnedFetch(
      new URL(url),
      {
        method: init.method ?? 'GET',
        headers: {
          accept: 'application/json, application/vnd.xo.package',
          'user-agent': 'XO-Registry-Client/1',
          ...(init.token !== undefined ? { authorization: `Bearer ${init.token}` } : {}),
          ...(init.body !== undefined ? { 'content-type': 'application/vnd.xo.package' } : {}),
        },
        ...(init.body !== undefined ? { body: init.body } : {}),
        signal: ac.signal,
      },
      { allowPrivate: c.env['XO_ALLOW_PRIVATE_SYSTEMS'] === 'true' },
    );
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      return upstream(`the registry answered with a redirect (${res.status}); XO does not follow redirects to registries`);
    }
    const cap = init.cap ?? JSON_CAP;
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (res.body !== null)
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > cap) {
          ac.abort();
          return upstream(`the registry's answer is larger than ${cap / 1024 / 1024} MB`);
        }
        chunks.push(chunk);
      }
    return { status: res.status, bytes: Buffer.concat(chunks), headers: res.headers };
  } catch (e) {
    if (e instanceof XoError) throw e;
    return upstream(`the registry could not be reached: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

async function callJson<T>(c: Ctx, url: string, token: string | undefined): Promise<T> {
  const r = await call(c, url, token !== undefined ? { token } : {});
  if (r.status === 401 || r.status === 403)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the registry refused this connection’s token');
  if (r.status === 404) throw new NotFoundError('that, at the registry');
  if (r.status !== 200) upstream(`the registry answered ${r.status}`);
  try {
    return JSON.parse(new TextDecoder().decode(r.bytes)) as T;
  } catch {
    return upstream('the registry did not answer with JSON');
  }
}

/** A catalogue address as pasted: checked (HTTPS, a public host) and reduced to `…/registry/v1/catalogues/<id>`. */
export function catalogueUrl(raw: unknown, env: Ctx['env']): string {
  const checked = checkUrl(raw, env);
  const u = new URL(checked);
  if (u.search !== '' || u.hash !== '')
    bad('"url" is a catalogue address with no query: https://<host>/registry/v1/catalogues/<organisation>');
  const m = CATALOGUE_PATH.exec(`${u.origin}${u.pathname}`);
  if (m === null) return bad('"url" is a catalogue address: https://<host>/registry/v1/catalogues/<organisation>');
  return `${m[1]}/registry/v1/catalogues/${m[2]}`;
}

async function all(c: Ctx): Promise<Stored[]> {
  return readJson<Stored[]>(file(c), []);
}
async function find(c: Ctx, registryId: string): Promise<Stored> {
  const s = (await all(c)).find((r) => r.registryId === registryId);
  if (s === undefined) throw new NotFoundError(`registry "${registryId}"`);
  return s;
}

export async function listRegistries(c: Ctx): Promise<HostedRegistry[]> {
  return (await all(c)).map(view);
}

/** Connects a catalogue, after reading it once with the token (so a wrong address or token is said now, not later). */
export async function addRegistry(c: Ctx, input: { readonly url: unknown; readonly token?: unknown }, by: string): Promise<HostedRegistry> {
  const url = catalogueUrl(input.url, c.env);
  const token = input.token === undefined || input.token === null || input.token === '' ? undefined : input.token;
  if (token !== undefined && (typeof token !== 'string' || !/^xoreg_[A-Za-z0-9_-]{20,100}$/.test(token)))
    bad('"token" is a registry token (xoreg_…) its organisation made');
  const info = await callJson<{ protocol?: string; name?: string; visibility?: string }>(c, url, token as string | undefined);
  if (info.protocol !== 'xo-registry/1') upstream('that address is not an XO registry catalogue');
  const registryId = `hr_${randomBytes(8).toString('hex')}`;
  const made: Stored = {
    registryId,
    url,
    name: typeof info.name === 'string' && info.name.trim() !== '' ? info.name.slice(0, 120) : url,
    visibility: info.visibility === 'public' ? 'public' : 'private',
    withToken: token !== undefined,
    addedBy: by,
    addedAt: new Date().toISOString(),
    ...(token !== undefined ? { sealed: await seal(c, registryId, token as string) } : {}),
  };
  await serial(file(c), async () => {
    const now = await all(c);
    if (now.length >= MAX_REGISTRIES)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `a workspace connects at most ${MAX_REGISTRIES} registries`);
    if (now.some((r) => r.url === url)) throw new XoError(ErrorCode.ALREADY_EXISTS, 'this catalogue is already connected');
    await writeJson(file(c), [...now, made]);
  });
  return view(made);
}

export async function removeRegistry(c: Ctx, registryId: string): Promise<HostedRegistry> {
  return serial(file(c), async () => {
    const now = await all(c);
    const s = now.find((r) => r.registryId === registryId);
    if (s === undefined) throw new NotFoundError(`registry "${registryId}"`);
    await writeJson(
      file(c),
      now.filter((r) => r.registryId !== registryId),
    );
    return view(s);
  });
}

function parseRemote(v: unknown): RemotePackage | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o['id'] !== 'string' || typeof o['name'] !== 'string' || typeof o['version'] !== 'string') return undefined;
  if (!parseSemVer(o['version']).ok) return undefined;
  const deps = Array.isArray(o['dependencies'])
    ? (o['dependencies'] as unknown[]).filter(
        (d): d is DependencyDeclaration =>
          typeof d === 'object' &&
          d !== null &&
          typeof (d as DependencyDeclaration).name === 'string' &&
          typeof (d as DependencyDeclaration).versionRange === 'string' &&
          ['required', 'optional', 'peer'].includes(String((d as DependencyDeclaration).kind)),
      )
    : [];
  return {
    id: o['id'],
    name: o['name'],
    version: o['version'],
    creatorDid: typeof o['creatorDid'] === 'string' ? o['creatorDid'] : '',
    publishedAt: typeof o['publishedAt'] === 'string' ? o['publishedAt'] : '',
    summary: typeof o['summary'] === 'string' ? o['summary'] : null,
    signed: o['signed'] === true,
    dependencies: deps,
    ...(typeof o['search'] === 'object' && o['search'] !== null ? { search: o['search'] as RemotePackage['search'] & object } : {}),
  };
}

/** What a catalogue holds (ranked when `q` is given), each marked with whether it is already in this workspace. */
export async function remotePackages(
  c: Ctx,
  registryId: string,
  q?: string,
): Promise<{ readonly registry: HostedRegistry; readonly packages: readonly (RemotePackage & { readonly here: boolean })[] }> {
  const s = await find(c, registryId);
  const token = await tokenOf(c, s, 'search');
  const body = await callJson<{ packages?: unknown[] }>(
    c,
    `${s.url}/packages${q !== undefined && q.trim() !== '' ? `?q=${encodeURIComponent(q)}` : ''}`,
    token,
  );
  const local = new Set((await new FsPackageRepository(workspaceRegistryStore(c.workspace, c.dataConfig)).listAll()).map((r) => r.id));
  const packages = (body.packages ?? []).map(parseRemote).filter((p): p is RemotePackage => p !== undefined);
  return { registry: view(s), packages: packages.map((p) => ({ ...p, here: local.has(p.id) })) };
}

async function versionsOf(c: Ctx, s: Stored, token: string | undefined, name: string): Promise<RemotePackage[]> {
  try {
    const body = await callJson<{ versions?: unknown[] }>(c, `${s.url}/packages/${encodeURIComponent(name)}`, token);
    return (body.versions ?? []).map(parseRemote).filter((p): p is RemotePackage => p !== undefined && p.name === name);
  } catch (e) {
    if (e instanceof NotFoundError) return [];
    throw e;
  }
}

export interface FetchedPackage {
  readonly name: string;
  readonly version: string;
  readonly packageId: string;
  /** `fetched`: brought in now and checked. `already_here`: this workspace's registry had it. */
  readonly state: 'fetched' | 'already_here';
}

/**
 * Brings `name@version` from the catalogue into this workspace's registry, with every XO it needs at the versions the resolver
 * chooses from that catalogue (X23). Each archive is checked here before it is added; nothing is installed.
 */
export async function fetchInto(
  c: Ctx,
  registryId: string,
  want: { readonly name: string; readonly version: string },
): Promise<{ readonly root: FetchedPackage; readonly dependencies: readonly FetchedPackage[] }> {
  const s = await find(c, registryId);
  const token = await tokenOf(c, s, 'fetch');
  const remote = new Map<string, RemotePackage[]>();
  const versions = async (name: string) => {
    const known = remote.get(name);
    if (known !== undefined) return known;
    const v = await versionsOf(c, s, token, name);
    remote.set(name, v);
    return v;
  };
  const root = (await versions(want.name)).find((p) => p.version === want.version);
  if (root === undefined) throw new NotFoundError(`${want.name} ${want.version} in ${s.name}`);
  const asManifest = (p: RemotePackage) => ({ name: p.name, version: p.version, dependencies: p.dependencies }) as unknown as XoManifest;
  const resolved = await resolveDependencies(asManifest(root), async (name) => (await versions(name)).map(asManifest));
  if (!resolved.ok) throw new XoError(resolved.error.code, `${want.name} ${want.version} cannot be brought in: ${resolved.error.message}`);

  const ordered = [
    ...resolved.value.installOrder.map((n) => resolved.value.resolved.find((r) => r.name === n)!),
    { name: root.name, version: root.version },
  ];
  const settings = await new FsSettingsStore(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId).get();
  const registry = new RegistryClient(workspaceRegistryStore(c.workspace, c.dataConfig), {
    validator: workspacePackageValidator(c.dataConfig),
  });
  const packages = new FsPackageRepository(workspaceRegistryStore(c.workspace, c.dataConfig));
  const archives = workspaceArchivesStore(c.workspace, c.dataConfig);
  const out: FetchedPackage[] = [];
  for (const { name, version } of ordered) {
    const listed = (await versions(name)).find((p) => p.version === version)!;
    const here = await packages.get(listed.id);
    if (here.ok && (await loadArchive(archives, listed.id)) !== undefined) {
      out.push({ name, version, packageId: listed.id, state: 'already_here' });
      continue;
    }
    const r = await call(c, `${s.url}/archives/${encodeURIComponent(listed.id)}`, {
      ...(token !== undefined ? { token } : {}),
      cap: ARCHIVE_CAP,
    });
    if (r.status !== 200) upstream(`the registry did not give ${name} ${version} (${r.status})`);
    const unpacked = await unpackArchive(r.bytes);
    if (!unpacked.ok)
      throw new XoError(
        ErrorCode.PACKAGE_MANIFEST_INVALID,
        `${name} ${version} from ${s.name} is not a valid package: ${unpacked.error.message}`,
      );
    const m = unpacked.value.manifest;
    if (m.merkleRoot !== listed.id || m.name !== name || m.version !== version)
      throw new XoError(
        ErrorCode.REGISTRY_PACKAGE_UNVERIFIED,
        `${s.name} gave a package that is not ${name} ${version} as it listed it; nothing was added`,
      );
    if (settings.trust.requireSignedPackages && (m.signatures ?? []).length === 0)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `this workspace requires signed packages (Settings → Trust and signing); ${name} ${version} carries no signature entries`,
      );
    if (!here.ok) {
      const published = await registry.publish(unpacked.value);
      if (!published.ok && published.error.code !== ErrorCode.REGISTRY_PACKAGE_ALREADY_PUBLISHED) throw published.error;
    }
    await retainArchive(archives, listed.id, r.bytes);
    out.push({ name, version, packageId: listed.id, state: 'fetched' });
  }
  await serial(provenanceFile(c), async () => {
    const was = await readJson<Record<string, unknown>>(provenanceFile(c), {});
    for (const p of out.filter((x) => x.state === 'fetched'))
      was[p.packageId] = { registryId, url: s.url, name: p.name, version: p.version, fetchedAt: new Date().toISOString() };
    await writeJson(provenanceFile(c), was);
  });
  return { root: out[out.length - 1]!, dependencies: out.slice(0, -1) };
}

/** Publishes one of this workspace's XOs (its kept archive) to the catalogue. */
export async function publishTo(
  c: Ctx,
  registryId: string,
  packageId: string,
): Promise<{ readonly name: string; readonly version: string; readonly alreadyPublished: boolean }> {
  const s = await find(c, registryId);
  const bytes = await loadArchive(workspaceArchivesStore(c.workspace, c.dataConfig), packageId);
  if (bytes === undefined)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this XO’s package file was not kept here, so it cannot be published elsewhere');
  const token = await tokenOf(c, s, 'publish');
  if (token === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, `publishing to ${s.name} needs a publish token`);
  const r = await call(c, `${s.url}/packages`, { method: 'POST', token, body: bytes });
  const body = (() => {
    try {
      return JSON.parse(new TextDecoder().decode(r.bytes)) as {
        package?: { name?: string; version?: string };
        alreadyPublished?: boolean;
        error?: { message?: string };
      };
    } catch {
      return {};
    }
  })();
  if (r.status === 401 || r.status === 403)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `${s.name} refused this connection’s token for publishing`);
  if (r.status === 409)
    throw new XoError(ErrorCode.ALREADY_EXISTS, body.error?.message ?? `${s.name} already holds this version with other content`);
  if (r.status !== 200 && r.status !== 201) upstream(`${s.name} did not take it: ${body.error?.message ?? `it answered ${r.status}`}`);
  return { name: body.package?.name ?? '', version: body.package?.version ?? '', alreadyPublished: body.alreadyPublished === true };
}

/** For each XO installed here that the catalogue holds a newer version of: the newest. */
export async function updatesFrom(
  c: Ctx,
  registryId: string,
  installed: readonly { readonly name: string; readonly version: string }[],
): Promise<{ readonly name: string; readonly installed: string; readonly available: string; readonly packageId: string }[]> {
  const s = await find(c, registryId);
  const token = await tokenOf(c, s, 'updates');
  const out: { name: string; installed: string; available: string; packageId: string }[] = [];
  for (const i of installed) {
    const mine = parseSemVer(i.version);
    if (!mine.ok) continue;
    let best: RemotePackage | undefined;
    for (const v of await versionsOf(c, s, token, i.name)) {
      const p = parseSemVer(v.version);
      if (!p.ok || compareSemVer(p.value, mine.value) <= 0) continue;
      const b = best === undefined ? undefined : parseSemVer(best.version);
      if (b === undefined || (b.ok && compareSemVer(p.value, b.value) > 0)) best = v;
    }
    if (best !== undefined) out.push({ name: i.name, installed: i.version, available: best.version, packageId: best.id });
  }
  return out;
}
