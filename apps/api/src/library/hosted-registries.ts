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
 * X5: a commercial XO is licensed before it is brought in. A license is ordered from the catalogue (the price is the catalogue's),
 * paid where the catalogue's payment provider says, and checked here when issued: its signature against the keys the catalogue
 * publishes, and that it names this order and this XO. Its key is kept sealed like a token; each workspace using a per-seat
 * license takes one seat (an opaque hash of the workspace, never its id).
 *
 * A registry is reached at its HTTPS address only (plain HTTP and private addresses where the instance allows private systems, for
 * development), through a connection whose DNS answer is vetted and used in one step; redirects are refused; answers are capped in
 * size and time. A token, when the catalogue is private, is kept sealed with the workspace's key (`XO_CREDENTIALS_KEY`).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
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
import type { DsseEnvelope } from '../compilations/attestation.js';
import { verifyLicense, type LicenseStatement, type LicenseTerms } from '../registry-hosting/licensing.js';
import { checkRegistry, type RoleReport } from '@xo/conformance';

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
  /** X6: what this connection's token may do there (`runner`: re-run challenged scores); absent for connections made before. */
  readonly access?: 'public' | 'read' | 'publish' | 'runner';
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
  /** X5: how the catalogue licenses it (free when it says nothing). */
  readonly license: RemoteLicense;
}

export interface RemoteLicense {
  readonly licenseType: 'free' | 'commercial_per_seat' | 'commercial_org';
  readonly price: { readonly amount: number; readonly currency: string } | null;
  readonly maxSeats: number | null;
  readonly terms: LicenseTerms | null;
  readonly royaltySplit: readonly { readonly role: string; readonly recipient: string; readonly bps: number }[];
}

/** X5: a license this workspace ordered. */
export interface WorkspaceLicense {
  readonly orderId: string;
  readonly registryId: string;
  readonly registryName: string;
  readonly name: string;
  readonly licenseType: 'commercial_per_seat' | 'commercial_org';
  readonly seats: number | null;
  readonly amount: number;
  readonly currency: string;
  readonly licensee: string;
  readonly status: 'pending' | 'paid' | 'cancelled' | 'refunded' | 'revoked';
  readonly orderedBy: string;
  readonly orderedAt: string;
  readonly checkoutUrl?: string;
  readonly licenseId?: string;
  readonly terms?: LicenseTerms;
  /** Issued for a test payment (no money moved). */
  readonly test?: boolean;
  readonly issuedAt?: string;
  readonly checkedAt?: string;
}
interface StoredLicense extends WorkspaceLicense {
  readonly sealedKey: { readonly iv: string; readonly tag: string; readonly data: string };
  readonly envelope?: DsseEnvelope;
}

const file = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'registries.json');
const provenanceFile = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'fetched.json');
const licensesFile = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'licenses.json');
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
function call(c: Ctx, url: string, init: Parameters<typeof registryFetch>[2] = {}) {
  return registryFetch(c.env, url, init);
}

/** X20: one call to a registry, for any caller on this instance (a workspace's connection, an organisation's mirror). */
export async function registryFetch(
  env: Readonly<Record<string, string | undefined>>,
  url: string,
  init: {
    readonly method?: 'GET' | 'POST' | 'PUT';
    readonly token?: string;
    readonly body?: Uint8Array;
    readonly contentType?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly cap?: number;
  } = {},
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
          ...(init.body !== undefined ? { 'content-type': init.contentType ?? 'application/vnd.xo.package' } : {}),
          ...(init.headers ?? {}),
        },
        ...(init.body !== undefined ? { body: init.body } : {}),
        signal: ac.signal,
      },
      { allowPrivate: env['XO_ALLOW_PRIVATE_SYSTEMS'] === 'true' },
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

/** X6: a connection's catalogue address and its token (read for a purpose, which is logged), for the score-verification client. */
export async function connectionOf(
  c: Ctx,
  registryId: string,
  purpose: string,
): Promise<{ readonly registry: HostedRegistry; readonly url: string; readonly token: string | undefined }> {
  const s = await find(c, registryId);
  return { registry: view(s), url: s.url, token: await tokenOf(c, s, purpose) };
}

/** X20: runs the Registry conformance suite (XO_PROTOCOL §8) against a connected catalogue, through this instance's vetted fetch. */
export async function registryConformance(c: Ctx, registryId: string): Promise<RoleReport> {
  const s = await find(c, registryId);
  const token = await tokenOf(c, s, 'check conformance');
  return checkRegistry({
    catalogueUrl: s.url,
    ...(token !== undefined ? { token } : {}),
    fetch: async (url, init) => {
      const auth = init?.headers?.['authorization'];
      const r = await registryFetch(c.env, url, {
        ...(auth !== undefined ? { token: auth.replace(/^Bearer\s+/i, '') } : {}),
        cap: ARCHIVE_CAP,
      });
      return new Response(r.bytes.byteLength === 0 ? null : new Uint8Array(r.bytes), { status: r.status, headers: r.headers });
    },
  });
}

/** X6: one JSON call to a catalogue (POST with a JSON body, or GET), its status and parsed answer. */
export async function registryJson(
  c: Ctx,
  url: string,
  token: string | undefined,
  body?: unknown,
): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const r = await call(c, url, {
    ...(token !== undefined ? { token } : {}),
    ...(body !== undefined
      ? { method: 'POST' as const, contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify(body)) }
      : {}),
  });
  let parsed: Record<string, unknown> = {};
  try {
    const v = JSON.parse(new TextDecoder().decode(r.bytes)) as unknown;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) parsed = v as Record<string, unknown>;
  } catch {
    // not JSON: the status says what happened
  }
  return { status: r.status, body: parsed };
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
  const info = await callJson<{ protocol?: string; name?: string; visibility?: string; access?: string }>(
    c,
    url,
    token as string | undefined,
  );
  if (info.protocol !== 'xo-registry/1') upstream('that address is not an XO registry catalogue');
  const registryId = `hr_${randomBytes(8).toString('hex')}`;
  const made: Stored = {
    registryId,
    url,
    name: typeof info.name === 'string' && info.name.trim() !== '' ? info.name.slice(0, 120) : url,
    visibility: info.visibility === 'public' ? 'public' : 'private',
    withToken: token !== undefined,
    ...(info.access === 'public' || info.access === 'read' || info.access === 'publish' || info.access === 'runner'
      ? { access: info.access }
      : {}),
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
  // L6: a connection whose trust list this workspace relies on stays until it no longer does
  const { readAnchors } = await import('../capabilities/trust-anchors.js');
  const anchored = (await readAnchors(c.workspace, c.dataConfig)).find((a) => a.registryId === registryId);
  if (anchored !== undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `this workspace relies on ${anchored.catalogue.name}’s trust list through this connection; stop relying on it first`,
    );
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
    license: parseLicense(o['license']),
  };
}

const FREE: RemoteLicense = { licenseType: 'free', price: null, maxSeats: null, terms: null, royaltySplit: [] };

function parseLicense(v: unknown): RemoteLicense {
  if (typeof v !== 'object' || v === null) return FREE;
  const o = v as Record<string, unknown>;
  const type = o['licenseType'];
  if (type !== 'commercial_per_seat' && type !== 'commercial_org') return FREE;
  const p = o['price'] as { amount?: unknown; currency?: unknown } | null;
  const t = o['terms'] as Record<string, unknown> | null;
  return {
    licenseType: type,
    price:
      p !== null && typeof p === 'object' && Number.isInteger(p.amount) && typeof p.currency === 'string'
        ? { amount: p.amount as number, currency: p.currency }
        : null,
    maxSeats: Number.isInteger(o['maxSeats']) ? (o['maxSeats'] as number) : null,
    terms:
      t !== null && typeof t === 'object'
        ? {
            redistribution: t['redistribution'] === true,
            derivativeWorks: t['derivativeWorks'] === true,
            trainingOnOutputs: t['trainingOnOutputs'] === true,
            jurisdictionRestrictions: Array.isArray(t['jurisdictionRestrictions'])
              ? (t['jurisdictionRestrictions'] as unknown[]).filter((c): c is string => typeof c === 'string')
              : [],
          }
        : null,
    royaltySplit: Array.isArray(o['royaltySplit'])
      ? (o['royaltySplit'] as unknown[]).flatMap((r) => {
          const x = r as { role?: unknown; recipient?: unknown; bps?: unknown };
          return typeof x?.role === 'string' && typeof x.recipient === 'string' && Number.isInteger(x.bps)
            ? [{ role: x.role, recipient: x.recipient, bps: x.bps as number }]
            : [];
        })
      : [],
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
    const body = await callJson<{ versions?: unknown[]; license?: unknown }>(c, `${s.url}/packages/${encodeURIComponent(name)}`, token);
    // X5: the license is the XO's (every version), given once beside its versions
    return (body.versions ?? [])
      .map((v) => parseRemote(typeof v === 'object' && v !== null ? { ...v, license: body.license } : v))
      .filter((p): p is RemotePackage => p !== undefined && p.name === name);
  } catch (e) {
    if (e instanceof NotFoundError) return [];
    throw e;
  }
}

// ---- X5: licenses ------------------------------------------------------------------------------------------------------

async function storedLicenses(c: Ctx): Promise<StoredLicense[]> {
  const v = await readJson<StoredLicense[]>(licensesFile(c), []);
  return Array.isArray(v) ? v : [];
}
const licenseView = ({ sealedKey: _k, envelope: _e, ...l }: StoredLicense): WorkspaceLicense => l;

export async function listLicenses(c: Ctx): Promise<WorkspaceLicense[]> {
  return (await storedLicenses(c)).map(licenseView).reverse();
}

async function sealLicenseKey(c: Ctx, orderId: string, licenseKey: string) {
  return seal(c, `license:${orderId}`, licenseKey);
}
async function licenseKeyOf(c: Ctx, l: StoredLicense, purpose: string): Promise<string> {
  await logSecretRead(c.dataConfig.dataRootDir, c.workspace.workspaceId, { kind: 'credential', id: l.orderId, purpose });
  const de = createDecipheriv('aes-256-gcm', await key(c), Buffer.from(l.sealedKey.iv, 'base64'));
  de.setAAD(Buffer.from(`license:${l.orderId}`));
  de.setAuthTag(Buffer.from(l.sealedKey.tag, 'base64'));
  return Buffer.concat([de.update(Buffer.from(l.sealedKey.data, 'base64')), de.final()]).toString('utf8');
}

/** The seat this workspace takes of a per-seat license: a hash the catalogue cannot turn back into the workspace. */
const seatOf = (c: Ctx, orderId: string): string =>
  createHash('sha256').update(`xo-seat\u0000${c.workspace.workspaceId}\u0000${orderId}`).digest('hex');

/** The catalogue's license keys (it publishes every key it has signed licenses with). */
async function licenseKeys(c: Ctx, s: Stored, token: string | undefined): Promise<Map<string, string>> {
  const info = await callJson<{ licensing?: { keys?: { keyId?: unknown; publicKeyPem?: unknown }[] } }>(c, s.url, token);
  const out = new Map<string, string>();
  for (const k of info.licensing?.keys ?? [])
    if (typeof k.keyId === 'string' && typeof k.publicKeyPem === 'string' && k.publicKeyPem.includes('PUBLIC KEY'))
      out.set(k.keyId, k.publicKeyPem);
  return out;
}

/** A license as the catalogue issued it: signed by one of its keys, naming this order, this XO and this catalogue. */
async function checkIssued(
  c: Ctx,
  s: Stored,
  token: string | undefined,
  envelope: unknown,
  orderId: string,
  name: string,
): Promise<LicenseStatement> {
  const checked = verifyLicense(envelope, await licenseKeys(c, s, token));
  if (!checked.ok)
    throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, `${s.name} gave a license that does not check out: ${checked.why}`);
  const l = checked.license;
  const catalogue = /\/catalogues\/([^/]+)$/.exec(s.url)?.[1];
  if (l.orderId !== orderId || l.xo.name !== name || l.catalogue.id !== catalogue)
    throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, `${s.name} gave a license for something other than this order`);
  return l;
}

interface OrderAnswer {
  order?: {
    orderId?: string;
    status?: WorkspaceLicense['status'];
    seats?: number | null;
    amount?: number;
    currency?: string;
    licenseType?: string;
    licenseId?: string;
    licensee?: { name?: string };
    terms?: LicenseTerms;
  };
  licenseKey?: string;
  checkoutUrl?: string;
  license?: unknown;
  error?: { message?: string };
}
const answerOf = (bytes: Uint8Array): OrderAnswer => {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as OrderAnswer;
  } catch {
    return {};
  }
};

/** Orders a license for `name` from the catalogue. Paid at once when the catalogue takes test payments; otherwise pay at `checkoutUrl`. */
export async function orderLicense(
  c: Ctx,
  registryId: string,
  input: { readonly name: string; readonly seats?: number; readonly licensee: string },
  by: string,
): Promise<WorkspaceLicense> {
  const s = await find(c, registryId);
  // the license key is kept sealed: make sure it can be before the catalogue makes the order
  await key(c);
  const token = await tokenOf(c, s, 'order a license');
  const r = await call(c, `${s.url}/orders`, {
    method: 'POST',
    ...(token !== undefined ? { token } : {}),
    contentType: 'application/json',
    body: new TextEncoder().encode(
      JSON.stringify({ name: input.name, licensee: input.licensee, ...(input.seats !== undefined ? { seats: input.seats } : {}) }),
    ),
  });
  const a = answerOf(r.bytes);
  if (r.status === 401 || r.status === 403) throw new XoError(ErrorCode.PRECONDITION_FAILED, `${s.name} refused this connection’s token`);
  if (r.status === 404) throw new NotFoundError(`${input.name} in ${s.name}`);
  if (r.status === 400 || r.status === 412 || r.status === 429)
    throw new XoError(
      r.status === 400 ? ErrorCode.INVALID_ARGUMENT : r.status === 429 ? ErrorCode.QUOTA_EXCEEDED : ErrorCode.PRECONDITION_FAILED,
      a.error?.message ?? `${s.name} would not take the order`,
    );
  if (
    r.status !== 201 ||
    typeof a.order?.orderId !== 'string' ||
    !/^ord_[0-9a-f]{16}$/.test(a.order.orderId) ||
    typeof a.licenseKey !== 'string' ||
    !/^xolic_[A-Za-z0-9_-]{43}$/.test(a.licenseKey)
  )
    return upstream(`${s.name} did not take the order (${a.error?.message ?? `it answered ${r.status}`})`);
  const orderId = a.order.orderId;
  const issued = a.license !== undefined ? await checkIssued(c, s, token, a.license, orderId, input.name) : undefined;
  const type = a.order.licenseType === 'commercial_org' ? 'commercial_org' : 'commercial_per_seat';
  const made: StoredLicense = {
    orderId,
    registryId,
    registryName: s.name,
    name: input.name,
    licenseType: type,
    seats: typeof a.order.seats === 'number' ? a.order.seats : null,
    amount: Number(a.order.amount ?? 0),
    currency: String(a.order.currency ?? ''),
    licensee: input.licensee,
    status: issued !== undefined ? 'paid' : 'pending',
    orderedBy: by,
    orderedAt: new Date().toISOString(),
    ...(typeof a.checkoutUrl === 'string' && a.checkoutUrl.startsWith('https://') ? { checkoutUrl: a.checkoutUrl } : {}),
    ...(a.order.terms !== undefined ? { terms: a.order.terms } : {}),
    ...(issued !== undefined
      ? {
          licenseId: issued.licenseId,
          test: issued.test,
          issuedAt: issued.issuedAt,
          terms: issued.terms,
          envelope: a.license as DsseEnvelope,
        }
      : {}),
    sealedKey: await sealLicenseKey(c, orderId, a.licenseKey),
  };
  await serial(licensesFile(c), async () => writeJson(licensesFile(c), [...(await storedLicenses(c)), made]));
  return licenseView(made);
}

/** Asks the catalogue where an order stands; a license issued since is checked and kept. */
export async function checkLicense(c: Ctx, orderId: string): Promise<{ readonly license: WorkspaceLicense; readonly changed: boolean }> {
  const l = (await storedLicenses(c)).find((x) => x.orderId === orderId);
  if (l === undefined) throw new NotFoundError(`license order "${orderId}"`);
  const s = await find(c, l.registryId);
  const token = await tokenOf(c, s, 'check a license');
  const r = await call(c, `${s.url}/orders/${orderId}`, { headers: { 'x-xo-license-key': await licenseKeyOf(c, l, 'check a license') } });
  const a = answerOf(r.bytes);
  if (r.status === 401) throw new XoError(ErrorCode.PRECONDITION_FAILED, `${s.name} no longer recognises this order’s key`);
  if (r.status !== 200 || a.order === undefined) return upstream(`${s.name} did not say where the order stands (${r.status})`);
  const status = a.order.status ?? l.status;
  const issued =
    l.envelope === undefined && a.license !== undefined ? await checkIssued(c, s, token, a.license, orderId, l.name) : undefined;
  const next: StoredLicense = {
    ...l,
    status,
    checkedAt: new Date().toISOString(),
    ...(issued !== undefined
      ? {
          licenseId: issued.licenseId,
          test: issued.test,
          issuedAt: issued.issuedAt,
          terms: issued.terms,
          envelope: a.license as DsseEnvelope,
        }
      : {}),
  };
  await serial(licensesFile(c), async () =>
    writeJson(
      licensesFile(c),
      (await storedLicenses(c)).map((x) => (x.orderId === orderId ? next : x)),
    ),
  );
  return { license: licenseView(next), changed: next.status !== l.status || issued !== undefined };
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
  /** X6: brought in by a verified runner to re-run a challenged score (its token reads without a license). */
  opts: { readonly asRunner?: boolean } = {},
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
  // X5: every commercial XO to bring in has a paid license here, checked before anything is fetched
  const licenses = await storedLicenses(c);
  const licenseFor = new Map<string, StoredLicense>();
  const unlicensed: string[] = [];
  for (const { name, version } of ordered) {
    const listed = (await versions(name)).find((p) => p.version === version)!;
    if (listed.license.licenseType === 'free' || opts.asRunner === true) continue;
    if ((await packages.get(listed.id)).ok && (await loadArchive(archives, listed.id)) !== undefined) continue;
    const l = licenses.filter((x) => x.registryId === registryId && x.name === name && x.status === 'paid').pop();
    if (l === undefined) unlicensed.push(name);
    else licenseFor.set(name, l);
  }
  if (unlicensed.length > 0)
    throw new XoError(
      ErrorCode.REGISTRY_LICENSE_REQUIRED,
      `${unlicensed.join(', ')} from ${s.name} ${unlicensed.length === 1 ? 'needs' : 'need'} a license: order one first`,
      { context: { names: unlicensed, registryId } },
    );
  const out: (FetchedPackage & { readonly licenseId?: string })[] = [];
  for (const { name, version } of ordered) {
    const listed = (await versions(name)).find((p) => p.version === version)!;
    const here = await packages.get(listed.id);
    if (here.ok && (await loadArchive(archives, listed.id)) !== undefined) {
      out.push({ name, version, packageId: listed.id, state: 'already_here' });
      continue;
    }
    const lic = licenseFor.get(name);
    const r = await call(c, `${s.url}/archives/${encodeURIComponent(listed.id)}`, {
      ...(token !== undefined ? { token } : {}),
      ...(lic !== undefined
        ? { headers: { 'x-xo-license-key': await licenseKeyOf(c, lic, 'fetch a licensed XO'), 'x-xo-seat': seatOf(c, lic.orderId) } }
        : {}),
      cap: ARCHIVE_CAP,
    });
    if (r.status === 402) {
      const why = answerOf(r.bytes).error?.message;
      throw new XoError(
        ErrorCode.REGISTRY_LICENSE_REQUIRED,
        `${s.name} refused the license for ${name}${why !== undefined ? `: ${why}` : ''}`,
        {
          context: { names: [name], registryId },
        },
      );
    }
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
    out.push({
      name,
      version,
      packageId: listed.id,
      state: 'fetched',
      ...(lic?.licenseId !== undefined ? { licenseId: lic.licenseId } : {}),
    });
  }
  await serial(provenanceFile(c), async () => {
    const was = await readJson<Record<string, unknown>>(provenanceFile(c), {});
    for (const p of out.filter((x) => x.state === 'fetched'))
      was[p.packageId] = {
        registryId,
        url: s.url,
        name: p.name,
        version: p.version,
        fetchedAt: new Date().toISOString(),
        ...(p.licenseId !== undefined ? { licenseId: p.licenseId } : {}),
      };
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
  if (r.status === 401) throw new XoError(ErrorCode.PRECONDITION_FAILED, `${s.name} refused this connection’s token for publishing`);
  // M10: a partner publishing outside its namespace, or anyone publishing in a partner's: the catalogue says which
  if (r.status === 403)
    throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, body.error?.message ?? `${s.name} does not let this connection publish that`);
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
